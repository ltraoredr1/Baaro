-- BAARO feed: agrégation sécurisée des reposts sans limite implicite de lignes.
BEGIN;

CREATE OR REPLACE FUNCTION public.get_post_repost_counts(p_post_ids uuid[])
RETURNS TABLE(post_id uuid, repost_count bigint)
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
  SELECT r.post_id, count(*)::bigint
  FROM public.post_reposts AS r
  INNER JOIN public.posts AS p ON p.id = r.post_id
  WHERE r.post_id = ANY (p_post_ids)
    AND public.can_view_post(p.author_id, p.audience)
    AND NOT COALESCE(public.is_blocked(auth.uid(), p.author_id), false)
  GROUP BY r.post_id;
END;
$$;

ALTER FUNCTION public.get_post_repost_counts(uuid[]) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_post_repost_counts(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_post_repost_counts(uuid[])
  TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
