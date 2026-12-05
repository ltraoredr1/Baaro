-- BAARO vues : accès contrôlé, auteur exclu, compteurs protégés (rejouable)
begin;

create or replace function public.register_video_view(p_video_id uuid) returns jsonb
language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
declare uid uuid := auth.uid(); v record; n bigint;
begin
  if uid is null then raise exception 'AUTH_REQUIRED'; end if;
  select author_id, visibility, views into v from public.videos where id = p_video_id;
  if not found or not public.can_view_video(v.visibility, v.author_id)
     or public.is_blocked(uid, v.author_id) then
    raise exception 'VIDEO_NOT_FOUND';
  end if;
  if v.author_id = uid then
    return jsonb_build_object('counted', false, 'views', v.views);
  end if;
  insert into public.video_views(video_id, viewer_id, view_date)
  values (p_video_id, uid, current_date)
  on conflict (video_id, viewer_id, view_date) do nothing;
  if not found then
    return jsonb_build_object('counted', false, 'views', v.views);
  end if;
  update public.videos set views = coalesce(views, 0) + 1
  where id = p_video_id returning views into n;
  return jsonb_build_object('counted', true, 'views', n);
end $$;

create or replace function public.register_post_view(p_post_id uuid) returns jsonb
language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
declare uid uuid := auth.uid(); p record; n bigint;
begin
  if uid is null then raise exception 'AUTH_REQUIRED'; end if;
  select author_id, audience, views_count into p from public.posts where id = p_post_id;
  if not found or not public.can_view_post(p.author_id, p.audience)
     or public.is_blocked(uid, p.author_id) then
    raise exception 'POST_NOT_FOUND';
  end if;
  if p.author_id = uid then
    return jsonb_build_object('counted', false, 'views', p.views_count);
  end if;
  insert into public.post_views(post_id, viewer_id, view_date)
  values (p_post_id, uid, current_date)
  on conflict (post_id, viewer_id, view_date) do nothing;
  if not found then
    return jsonb_build_object('counted', false, 'views', p.views_count);
  end if;
  -- une vue ne modifie pas la publication : updated_at inchangé
  update public.posts set views_count = coalesce(views_count, 0) + 1
  where id = p_post_id returning views_count into n;
  return jsonb_build_object('counted', true, 'views', n);
end $$;

create or replace function public.record_story_view(p_story_id uuid) returns void
language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
declare uid uuid := auth.uid(); a uuid;
begin
  if uid is null then raise exception 'AUTH_REQUIRED'; end if;
  select author_id into a from public.stories where id = p_story_id;
  if a is null or not public.can_view_story(p_story_id) or public.is_blocked(uid, a) then
    raise exception 'STORY_NOT_FOUND';
  end if;
  if a = uid then return; end if;
  insert into public.story_views(story_id, viewer_id) values (p_story_id, uid)
  on conflict (story_id, viewer_id) do update set viewed_at = now();
end $$;

create or replace function public.record_video_watch(p_video_id uuid, p_ratio real) returns void
language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
declare
  uid uuid := auth.uid();
  r real := least(1, greatest(0, coalesce(p_ratio, 0)));
  v record; old real; is_new boolean;
begin
  if uid is null or r < 0.03 or r = 'NaN'::real then return; end if;
  select author_id, visibility into v from public.videos where id = p_video_id;
  if not found or not public.can_view_video(v.visibility, v.author_id)
     or public.is_blocked(uid, v.author_id) then return; end if;

  insert into public.video_watch_events(user_id, video_id, ratio)
  values (uid, p_video_id, r)
  on conflict (user_id, video_id) do nothing;
  is_new := found;

  if not is_new then
    select ratio into old from public.video_watch_events
    where user_id = uid and video_id = p_video_id for update;
    if old is not null and r <= old then return; end if;
    update public.video_watch_events set ratio = r, updated_at = now()
    where user_id = uid and video_id = p_video_id;
    is_new := old is null;
  end if;

  if v.author_id <> uid then
    update public.videos
    set watch_ratio_sum = watch_ratio_sum + case when is_new then r else r - old end,
        watch_ratio_count = watch_ratio_count + case when is_new then 1 else 0 end
    where id = p_video_id;
  end if;
end $$;

revoke all on function public.register_video_view(uuid), public.register_post_view(uuid),
  public.record_story_view(uuid), public.record_video_watch(uuid, real) from public, anon;
grant execute on function public.register_video_view(uuid), public.register_post_view(uuid),
  public.record_story_view(uuid), public.record_video_watch(uuid, real) to authenticated, service_role;

-- Ancienne surcharge sans aucun contrôle
revoke all on function public.record_video_watch(uuid, integer, integer, boolean, boolean, boolean, boolean, text)
  from public, anon, authenticated;

-- Les tables de vues ne s'écrivent que par les fonctions ci-dessus
revoke insert, update, delete, truncate on public.video_views, public.post_views,
  public.story_views, public.video_watch_events from anon, authenticated;

-- Un auteur ne peut plus fixer lui-même ses compteurs.
-- SECURITY INVOKER volontaire : les fonctions ci-dessus (propriétaire) passent.
create or replace function public.protect_video_view_counters() returns trigger
language plpgsql set search_path to 'public' as $$
begin
  if current_user in ('anon', 'authenticated') then
    if tg_op = 'INSERT' then
      new.views := 0; new.watch_ratio_sum := 0; new.watch_ratio_count := 0;
    else
      new.views := old.views;
      new.watch_ratio_sum := old.watch_ratio_sum;
      new.watch_ratio_count := old.watch_ratio_count;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists videos_protect_view_counters on public.videos;
create trigger videos_protect_view_counters before insert or update on public.videos
  for each row execute function public.protect_video_view_counters();

create or replace function public.protect_post_view_counter() returns trigger
language plpgsql set search_path to 'public' as $$
begin
  if current_user in ('anon', 'authenticated') then new.views_count := 0; end if;
  return new;
end $$;
drop trigger if exists posts_protect_view_counter on public.posts;
create trigger posts_protect_view_counter before insert on public.posts
  for each row execute function public.protect_post_view_counter();

commit;
