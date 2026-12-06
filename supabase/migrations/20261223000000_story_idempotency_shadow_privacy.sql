BEGIN;

-- Les reprises réseau d’un même lot réutilisent la même clé et le même index.
-- NULL sur les anciennes stories est autorisé et n’entre pas en conflit.
ALTER TABLE public.stories
  ADD COLUMN IF NOT EXISTS client_request_id uuid,
  ADD COLUMN IF NOT EXISTS client_request_index integer;

CREATE UNIQUE INDEX IF NOT EXISTS stories_client_request_unique
  ON public.stories (author_id, client_request_id, client_request_index);

-- L’identité des publications Ombre ne doit pas être lisible via l’API table.
-- Le fil passe par get_visible_feed_posts, qui anonymise author_id côté serveur.
DROP POLICY IF EXISTS posts_shadow_author_only ON public.posts;
CREATE POLICY posts_shadow_author_only
  ON public.posts AS RESTRICTIVE
  FOR SELECT TO anon, authenticated
  USING (is_shadow IS NOT TRUE OR author_id = auth.uid());

CREATE OR REPLACE FUNCTION public.get_visible_feed_posts(
  p_cursor_created_at timestamptz DEFAULT NULL,
  p_cursor_id uuid DEFAULT NULL,
  p_page_size integer DEFAULT 30,
  p_author_id uuid DEFAULT NULL,
  p_post_id uuid DEFAULT NULL
)
RETURNS TABLE (
  id uuid,
  text text,
  media_url text,
  media_type text,
  media_urls jsonb,
  created_at timestamptz,
  author_id uuid,
  audience text,
  likes_count integer,
  reposts_count integer,
  comments_count integer,
  views_count integer,
  is_shadow boolean,
  shadow_village text,
  profiles jsonb
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $$
  SELECT
    p.id,
    p.text,
    p.media_url,
    p.media_type,
    p.media_urls,
    p.created_at,
    CASE WHEN p.is_shadow IS TRUE AND p.author_id IS DISTINCT FROM auth.uid() THEN NULL ELSE p.author_id END,
    p.audience,
    p.likes_count,
    p.reposts_count,
    p.comments_count,
    p.views_count,
    p.is_shadow,
    p.shadow_village,
    CASE WHEN p.is_shadow IS TRUE THEN NULL ELSE
      (SELECT jsonb_build_object(
        'display_name', pr.display_name,
        'handle', pr.handle,
        'flag', pr.flag,
        'avatar_url', pr.avatar_url
      ) FROM public.profiles AS pr WHERE pr.id = p.author_id)
    END
  FROM public.posts AS p
  WHERE public.can_view_post(p.author_id, p.audience)
    AND NOT COALESCE(public.is_blocked(auth.uid(), p.author_id), false)
    AND (p_author_id IS NULL OR p.author_id = p_author_id)
    AND (p_author_id IS NULL OR p.is_shadow IS NOT TRUE OR p.author_id = auth.uid())
    AND (p_post_id IS NULL OR p.id = p_post_id)
    AND (
      p_cursor_created_at IS NULL
      OR p.created_at < p_cursor_created_at
      OR (p.created_at = p_cursor_created_at AND p_cursor_id IS NOT NULL AND p.id < p_cursor_id)
    )
  ORDER BY p.created_at DESC, p.id DESC
  LIMIT LEAST(GREATEST(COALESCE(p_page_size, 30), 1), 100);
$$;

ALTER FUNCTION public.get_visible_feed_posts(timestamptz, uuid, integer, uuid, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_visible_feed_posts(timestamptz, uuid, integer, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_visible_feed_posts(timestamptz, uuid, integer, uuid, uuid) TO anon, authenticated, service_role;

-- L’ancien RPC invoker renvoie author_id brut pour les posts Ombre : le nouveau
-- client n’en dépend plus, et aucune version cliente ne doit pouvoir l’appeler.
REVOKE EXECUTE ON FUNCTION public.get_feed_posts(uuid, text, uuid[], timestamp without time zone, integer)
  FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
