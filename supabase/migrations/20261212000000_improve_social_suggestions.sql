-- BAARO — Amélioration get_social_suggestions : champs cohérents, diversité, sécurité
BEGIN;

CREATE OR REPLACE FUNCTION public.get_social_suggestions(
  p_limit integer DEFAULT 6
)
RETURNS TABLE (
  id uuid,
  full_name text,
  display_name text,
  handle text,
  avatar_url text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS \( function \)
  SELECT
    p.id,
    p.display_name AS full_name,
    p.display_name,
    p.handle,
    p.avatar_url
  FROM public.profiles AS p
  LEFT JOIN public.follows AS f
    ON f.followed_id = p.id
   AND f.status = 'accepted'
  WHERE (SELECT auth.uid()) IS NOT NULL
    AND p.id <> (SELECT auth.uid())
    AND COALESCE(p.restricted, FALSE) IS FALSE
    AND COALESCE(p.is_private, FALSE) IS FALSE
    AND NOT EXISTS (
      SELECT 1
      FROM public.follows AS own_follow
      WHERE own_follow.follower_id = (SELECT auth.uid())
        AND own_follow.followed_id = p.id
    )
    AND NOT COALESCE(
      public.is_blocked((SELECT auth.uid()), p.id),
      FALSE
    )
  GROUP BY p.id, p.display_name, p.handle, p.avatar_url
  ORDER BY COUNT(f.follower_id) DESC, md5(p.id::text || (SELECT auth.uid())::text)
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
