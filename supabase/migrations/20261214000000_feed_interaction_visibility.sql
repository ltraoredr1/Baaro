-- BAARO feed: les interactions suivent la visibilité de la publication.
BEGIN;

-- Les anciennes policies permissives autorisaient la lecture publique des lignes.
-- Une policy restrictive les contraint aussi aux règles RLS de posts.
DROP POLICY IF EXISTS post_likes_visible_post_select ON public.post_likes;
CREATE POLICY post_likes_visible_post_select
  ON public.post_likes AS RESTRICTIVE
  FOR SELECT TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.posts p
      WHERE p.id = post_likes.post_id
    )
  );

DROP POLICY IF EXISTS post_reposts_visible_post_select ON public.post_reposts;
CREATE POLICY post_reposts_visible_post_select
  ON public.post_reposts AS RESTRICTIVE
  FOR SELECT TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.posts p
      WHERE p.id = post_reposts.post_id
    )
  );

-- Cette RPC SECURITY DEFINER contourne les policies de posts : appliquer
-- explicitement la même règle d’audience avant de retourner un agrégat.
CREATE OR REPLACE FUNCTION public.get_post_share_counts(p_post_ids uuid[])
RETURNS TABLE(post_id uuid, share_count bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $$
BEGIN
  IF p_post_ids IS NULL OR cardinality(p_post_ids) = 0 THEN
    RETURN;
  END IF;
  IF cardinality(p_post_ids) > 100 THEN
    RAISE EXCEPTION 'TOO_MANY_POST_IDS'
      USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT s.post_id, count(*)::bigint
  FROM public.post_shares AS s
  INNER JOIN public.posts AS p ON p.id = s.post_id
  WHERE s.post_id = ANY (p_post_ids)
    AND public.can_view_post(p.author_id, p.audience)
    AND NOT COALESCE(public.is_blocked(auth.uid(), p.author_id), false)
  GROUP BY s.post_id;
END;
$$;

ALTER FUNCTION public.get_post_share_counts(uuid[]) OWNER TO postgres;
NOTIFY pgrst, 'reload schema';
COMMIT;
