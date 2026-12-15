-- BAARO : aligner la confidentialité du classement hashtag sur la recherche globale.
BEGIN;

CREATE OR REPLACE FUNCTION public.get_hashtag_leaderboard(
  p_tag text,
  p_limit integer DEFAULT 30
)
RETURNS TABLE (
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
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $function$
  WITH matching_videos AS (
    SELECT DISTINCT h.video_id
    FROM public.video_hashtags h
    WHERE lower(normalize(h.tag, NFC)) =
      lower(normalize(
        trim(both '#' FROM btrim(coalesce(p_tag, ''))),
        NFC
      ))
  )
  SELECT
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
  FROM matching_videos mv
  INNER JOIN public.videos v ON v.id = mv.video_id
  INNER JOIN public.profiles p ON p.id = v.author_id
  WHERE v.visibility = 'public'
    AND p.restricted IS FALSE
    AND (
      p.is_private IS NOT TRUE
      OR p.id = auth.uid()
      OR EXISTS (
        SELECT 1
        FROM public.follows f
        WHERE f.follower_id = auth.uid()
          AND f.followed_id = p.id
          AND f.status = 'accepted'
      )
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.user_blocks b
      WHERE auth.uid() IS NOT NULL
        AND (
          (b.blocker_id = auth.uid() AND b.blocked_id = p.id)
          OR (b.blocker_id = p.id AND b.blocked_id = auth.uid())
        )
    )
  ORDER BY
    (
      coalesce(v.views, 0)
      + coalesce(v.likes, 0) * 4
      + coalesce(v.comments_count, 0) * 6
    ) DESC,
    v.created_at DESC
  LIMIT greatest(1, least(coalesce(p_limit, 30), 100));
$function$;

COMMIT;
