-- BAARO — amis : limite anti-spam, suggestions, temps réel (rejouable sans risque)
begin;

create or replace function public.send_friend_request(p_target uuid) returns boolean
language plpgsql security definer set search_path to 'public' as $$
declare v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'NOT_AUTHENTICATED'; end if;
  if p_target is null then raise exception 'INVALID_TARGET'; end if;
  if v_user = p_target then raise exception 'CANNOT_FRIEND_SELF'; end if;
  if public.is_blocked(v_user, p_target) then raise exception 'USER_BLOCKED'; end if;
  perform pg_advisory_xact_lock(hashtext(least(v_user, p_target)::text || greatest(v_user, p_target)::text));

  if exists (select 1 from follows where follower_id = v_user and followed_id = p_target
              and is_friend and status in ('accepted', 'pending')) then
    return true;
  end if;

  -- L'autre a déjà envoyé une demande : on devient amis directement
  if exists (select 1 from follows where follower_id = p_target and followed_id = v_user
              and is_friend and status = 'pending') then
    update follows set status = 'accepted', was_following = false
     where follower_id = p_target and followed_id = v_user;
    insert into follows (follower_id, followed_id, status, is_friend)
    values (v_user, p_target, 'accepted', true)
    on conflict (follower_id, followed_id) do update set status = 'accepted', is_friend = true;
    return true;
  end if;

  if (select count(*) from follows where follower_id = v_user and is_friend and status = 'pending') >= 100 then
    raise exception 'TOO_MANY_PENDING_REQUESTS';
  end if;

  insert into follows as f (follower_id, followed_id, status, is_friend)
  values (v_user, p_target, 'pending', true)
  on conflict (follower_id, followed_id) do update
    set was_following = (f.status = 'accepted'), status = 'pending', is_friend = true;
  return true;
end $$;

-- Amis d'amis, sans relation d'amitié en cours ni blocage
create or replace function public.get_friend_suggestions(p_limit integer default 10)
returns table(id uuid, display_name text, handle text, avatar_url text, flag text, mutual_count bigint)
language sql stable security definer set search_path to 'public' as $$
  with mine as (
    select f.followed_id as uid from follows f
     where f.follower_id = auth.uid() and f.is_friend and f.status = 'accepted'
  )
  select p.id, p.display_name, p.handle, p.avatar_url, p.flag, count(*) as mutual_count
    from mine m
    join follows f on f.follower_id = m.uid and f.is_friend and f.status = 'accepted'
    join profiles p on p.id = f.followed_id
   where p.id <> auth.uid()
     and coalesce(p.restricted, false) is false
     and coalesce(p.is_private, false) is false
     and not exists (select 1 from follows x where x.is_friend
           and ((x.follower_id = auth.uid() and x.followed_id = p.id)
             or (x.follower_id = p.id and x.followed_id = auth.uid())))
     and not coalesce(public.is_blocked(auth.uid(), p.id), false)
   group by p.id
   order by count(*) desc, p.display_name
   limit least(greatest(coalesce(p_limit, 10), 1), 30);
$$;

revoke all on function public.send_friend_request(uuid), public.get_friend_suggestions(integer) from public, anon;
grant execute on function public.send_friend_request(uuid), public.get_friend_suggestions(integer)
  to authenticated, service_role;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'follows') then
    alter publication supabase_realtime add table public.follows;
  end if;
end $$;

notify pgrst, 'reload schema';
commit;
