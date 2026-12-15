-- BAARO : classement hashtag sans doublons et avec respect de la RLS.
begin;

create or replace function public.get_hashtag_leaderboard(
  p_tag text,
  p_limit integer default 30
)
returns table (
  video_id uuid,
  title text,
  video_url text,
  thumbnail_url text,
  author_id uuid,
  views bigint,
  likes bigint,
  comments_count bigint,
  score numeric,
  handle text,
  display_name text,
  avatar_url text
)
language sql
stable
security invoker
set search_path = public, pg_temp
as $function$
  with matching_videos as (
    select distinct h.video_id
    from public.video_hashtags h
    where lower(h.tag) = lower(trim(both '#' from coalesce(p_tag, '')))
  )
  select
    v.id,
    v.title,
    v.video_url,
    v.thumbnail_url,
    v.author_id,
    coalesce(v.views, 0)::bigint,
    coalesce(v.likes, 0)::bigint,
    coalesce(v.comments_count, 0)::bigint,
    (
      coalesce(v.views, 0)
      + coalesce(v.likes, 0) * 4
      + coalesce(v.comments_count, 0) * 6
    )::numeric,
    p.handle,
    p.display_name,
    p.avatar_url
  from matching_videos mv
  join public.videos v on v.id = mv.video_id
  left join public.profiles p on p.id = v.author_id
  order by
    (
      coalesce(v.views, 0)
      + coalesce(v.likes, 0) * 4
      + coalesce(v.comments_count, 0) * 6
    ) desc,
    v.created_at desc
  limit greatest(1, least(coalesce(p_limit, 30), 100));
$function$;

commit;
