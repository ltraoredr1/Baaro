-- BAARO — module amis : failles et bugs restants (rejouable sans risque)
begin;

alter table public.follows add column if not exists was_following boolean not null default false;

-- Nettoyage : lignes refusées (bloquaient le réabonnement) et amitiés à sens unique
delete from public.follows where status = 'rejected';
update public.follows f set is_friend = false
 where f.is_friend and f.status = 'accepted'
   and not exists (select 1 from public.follows r
                    where r.follower_id = f.followed_id and r.followed_id = f.follower_id
                      and r.is_friend and r.status = 'accepted');

-- Le graphe n'est plus public ; plus de modification directe (auto-acceptation)
drop policy if exists "follows_read_all" on public.follows;
drop policy if exists "follows_update" on public.follows;
revoke update on public.follows from anon, authenticated;
drop policy if exists "follows_insert_plain_only" on public.follows;
create policy "follows_insert_plain_only" on public.follows as restrictive
  for insert to authenticated with check (is_friend = false and status = 'accepted');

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

  insert into follows as f (follower_id, followed_id, status, is_friend)
  values (v_user, p_target, 'pending', true)
  on conflict (follower_id, followed_id) do update
    set was_following = (f.status = 'accepted'), status = 'pending', is_friend = true;
  return true;
end $$;

-- Annulation (expéditeur) : on restaure l'abonnement s'il existait
create or replace function public.cancel_friend_request(p_target uuid) returns boolean
language plpgsql security definer set search_path to 'public' as $$
declare v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'NOT_AUTHENTICATED'; end if;
  update follows set status = 'accepted', is_friend = false, was_following = false
   where follower_id = v_user and followed_id = p_target
     and is_friend and status = 'pending' and was_following;
  if found then return true; end if;
  delete from follows where follower_id = v_user and followed_id = p_target
     and is_friend and status = 'pending';
  if not found then raise exception 'FRIEND_REQUEST_NOT_FOUND'; end if;
  return true;
end $$;

create or replace function public.reject_friend_request(p_follow_id uuid) returns boolean
language plpgsql security definer set search_path to 'public' as $$
begin
  update follows set status = 'accepted', is_friend = false, was_following = false
   where id = p_follow_id and followed_id = auth.uid()
     and is_friend and status = 'pending' and was_following;
  if found then return true; end if;
  delete from follows where id = p_follow_id and followed_id = auth.uid()
     and is_friend and status = 'pending';
  if not found then raise exception 'FRIEND_REQUEST_NOT_FOUND'; end if;
  return true;
end $$;

-- Abonnement : blocages respectés (la fonction contourne les politiques RLS)
create or replace function public.toggle_follow(p_target uuid) returns boolean
language plpgsql security definer set search_path to 'public' as $$
declare v_user uuid := auth.uid(); v_row follows%rowtype;
begin
  if v_user is null then raise exception 'NOT_AUTHENTICATED'; end if;
  if p_target is null or p_target = v_user then raise exception 'INVALID_TARGET'; end if;
  select * into v_row from follows where follower_id = v_user and followed_id = p_target for update;
  if found then
    if v_row.is_friend or v_row.status = 'pending' then raise exception 'FRIEND_RELATION_EXISTS'; end if;
    delete from follows where follower_id = v_user and followed_id = p_target;
    return false;
  end if;
  if public.is_blocked(v_user, p_target) then raise exception 'USER_BLOCKED'; end if;
  insert into follows (follower_id, followed_id, status, is_friend)
  values (v_user, p_target, 'accepted', false) on conflict (follower_id, followed_id) do nothing;
  return true;
end $$;

-- Recherche par contacts : connecté uniquement, lot limité, blocages respectés
create or replace function public.find_users_by_contact_hashes(hashes text[])
returns table(id uuid, display_name text, handle text, avatar_url text, flag text, matched_via text, matched_hash text)
language sql security definer set search_path to 'public' as $$
  select p.id, p.display_name, p.handle, p.avatar_url, p.flag, ch.kind, ch.hash
    from contact_hashes ch
    join profiles p on p.id = ch.profile_id
   where auth.uid() is not null
     and cardinality(hashes) <= 500
     and ch.hash = any(hashes)
     and p.id <> auth.uid()
     and not public.is_blocked(auth.uid(), p.id);
$$;

revoke all on function public.send_friend_request(uuid), public.cancel_friend_request(uuid),
  public.reject_friend_request(uuid), public.toggle_follow(uuid),
  public.find_users_by_contact_hashes(text[]) from public, anon;
grant execute on function public.send_friend_request(uuid), public.cancel_friend_request(uuid),
  public.reject_friend_request(uuid), public.toggle_follow(uuid),
  public.find_users_by_contact_hashes(text[]) to authenticated, service_role;

notify pgrst, 'reload schema';
commit;
