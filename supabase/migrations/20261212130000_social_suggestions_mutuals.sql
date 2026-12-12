-- BAARO — Évolution get_social_suggestions : mutuels prioritaires + popularité
BEGIN;

CREATE OR REPLACE FUNCTION public.get_social_suggestions(
  p_limit integer DEFAULT 6
)
RETURNS TABLE (
  id uuid,
  full_name text,
  display_name text,
  handle text,
  avatar_url text,
  mutual_count bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS \( function \)
  WITH
  me AS (
    SELECT auth.uid() AS uid
  ),
  mutuals AS (
    SELECT
      p.id,
      p.display_name,
      p.handle,
      p.avatar_url,
      COUNT(*)::bigint AS mutual_count
    FROM me
    JOIN public.follows AS f1
      ON f1.follower_id = me.uid
     AND f1.status = 'accepted'
    JOIN public.follows AS f2
      ON f2.follower_id = f1.followed_id
     AND f2.status = 'accepted'
     AND f2.followed_id <> me.uid
    JOIN public.profiles AS p
      ON p.id = f2.followed_id
    WHERE COALESCE(p.restricted, FALSE) IS FALSE
      AND COALESCE(p.is_private, FALSE) IS FALSE
      AND NOT EXISTS (
        SELECT 1 FROM public.follows AS own
        WHERE own.follower_id = me.uid AND own.followed_id = p.id
      )
      AND NOT COALESCE(public.is_blocked(me.uid, p.id), FALSE)
    GROUP BY p.id, p.display_name, p.handle, p.avatar_url
  ),
  popular AS (
    SELECT
      p.id,
      p.display_name,
      p.handle,
      p.avatar_url,
      0::bigint AS mutual_count,
      COUNT(f.follower_id)::bigint AS followers
    FROM me
    JOIN public.profiles AS p ON TRUE
    LEFT JOIN public.follows AS f
      ON f.followed_id = p.id AND f.status = 'accepted'
    WHERE p.id <> me.uid
      AND COALESCE(p.restricted, FALSE) IS FALSE
      AND COALESCE(p.is_private, FALSE) IS FALSE
      AND NOT EXISTS (
        SELECT 1 FROM public.follows AS own
        WHERE own.follower_id = me.uid AND own.followed_id = p.id
      )
      AND NOT COALESCE(public.is_blocked(me.uid, p.id), FALSE)
      AND NOT EXISTS (SELECT 1 FROM mutuals m WHERE m.id = p.id)
    GROUP BY p.id, p.display_name, p.handle, p.avatar_url
  ),
  ranked AS (
    SELECT id, display_name, handle, avatar_url, mutual_count, 1 AS prio, mutual_count AS score
    FROM mutuals
    UNION ALL
    SELECT id, display_name, handle, avatar_url, mutual_count, 2 AS prio, followers AS score
    FROM popular
  )
  SELECT
    r.id,
    r.display_name AS full_name,
    r.display_name,
    r.handle,
    r.avatar_url,
    r.mutual_count
  FROM ranked r
  ORDER BY r.prio ASC, r.score DESC, md5(r.id::text || (SELECT uid FROM me)::text)
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 6), 1), 20);
\( function \);

REVOKE ALL
  ON FUNCTION public.get_social_suggestions(integer)
  FROM PUBLIC, anon;

GRANT EXECUTE
  ON FUNCTION public.get_social_suggestions(integer)
  TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
