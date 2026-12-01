-- BAARO — amis : acceptation sûre, amis en commun, droits (rejouable sans risque)
begin;

create or replace function public.accept_friend_request(p_follow_id uuid) returns boolean
language plpgsql security definer set search_path to 'public' as $$
declare v_user uuid := auth.uid(); v_follower uuid;
begin
  if v_user is null then raise exception 'NOT_AUTHENTICATED'; end if;

  select follower_id into v_follower from follows
   where id = p_follow_id and followed_id = v_user and is_friend and status = 'pending'
   for update;
  if v_follower is null then raise exception 'FRIEND_REQUEST_NOT_FOUND'; end if;
  if public.is_blocked(v_user, v_follower) then raise exception 'USER_BLOCKED'; end if;

  update follows set status = 'accepted', was_following = false where id = p_follow_id;
  insert into follows (follower_id, followed_id, status, is_friend)
  values (v_user, v_follower, 'accepted', true)
  on conflict (follower_id, followed_id)
  do update set status = 'accepted', is_friend = true, was_following = false;
  return true;
end $$;

-- Amis en commun, uniquement pour les personnes qui m'ont envoyé une demande
create or replace function public.get_mutual_friend_counts(p_ids uuid[])
returns table(id uuid, mutual_count bigint)
language sql stable security definer set search_path to 'public' as $$
  select r.follower_id, count(*)
    from follows r
    join follows theirs on theirs.follower_id = r.follower_id
     and theirs.is_friend and theirs.status = 'accepted'
    join follows mine on mine.follower_id = auth.uid() and mine.followed_id = theirs.followed_id
     and mine.is_friend and mine.status = 'accepted'
   where r.followed_id = auth.uid() and r.is_friend and r.status = 'pending'
     and cardinality(p_ids) <= 100 and r.follower_id = any(p_ids)
   group by r.follower_id;
$$;

revoke all on function public.accept_friend_request(uuid), public.get_mutual_friend_counts(uuid[]),
  public.get_friends(), public.remove_friend(uuid) from public, anon;
grant execute on function public.accept_friend_request(uuid), public.get_mutual_friend_counts(uuid[]),
  public.get_friends(), public.remove_friend(uuid) to authenticated, service_role;

create index if not exists follows_pending_in_idx
  on public.follows (followed_id, created_at desc) where is_friend and status = 'pending';

notify pgrst, 'reload schema';
commit;
