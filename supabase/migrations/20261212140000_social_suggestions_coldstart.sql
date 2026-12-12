-- BAARO — Suggestions adaptées aux nouveaux utilisateurs (cold-start)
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
    SELECT
      auth.uid() AS uid,
      p.country AS country
    FROM public.profiles p
    WHERE p.id = auth.uid()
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
  candidates AS (
    SELECT
      p.id,
      p.display_name,
      p.handle,
      p.avatar_url,
      0::bigint AS mutual_count,
      COUNT(f.follower_id)::bigint AS followers,
      CASE
        WHEN me.country IS NOT NULL
         AND p.country IS NOT NULL
         AND lower(p.country) = lower(me.country) THEN 1
        ELSE 0
      END AS same_country,
      CASE WHEN COALESCE(p.is_verified, FALSE) THEN 1 ELSE 0 END AS verified,
      CASE
        WHEN p.last_seen_at IS NOT NULL
         AND p.last_seen_at > now() - interval '14 days' THEN 1
        ELSE 0
      END AS recently_active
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
    GROUP BY
      p.id, p.display_name, p.handle, p.avatar_url,
      p.country, p.is_verified, p.last_seen_at, me.country
  ),
  ranked AS (
    SELECT
      id, display_name, handle, avatar_url, mutual_count,
      1 AS prio,
      mutual_count AS score
    FROM mutuals
    UNION ALL
    SELECT
      id, display_name, handle, avatar_url, mutual_count,
      2 AS prio,
      (same_country * 100000)
        + (verified * 10000)
        + (recently_active * 1000)
        + followers AS score
    FROM candidates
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
