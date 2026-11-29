-- Recherche globale BAARO (v2) — remplace global_discovery_search du baseline.
--
-- Conserve tout ce que la version actuelle garantit :
--   * comptes restreints exclus ; blocages filtrés dans les deux sens ;
--   * profils privés (is_private) visibles seulement par eux-mêmes et leurs
--     abonnés acceptés — cela vaut aussi pour leurs posts, vidéos et hashtags ;
--   * SECURITY DEFINER avec search_path figé ; requête bornée à 100 caractères.
-- Ajoute :
--   * sections `videos` et `shops` ;
--   * « @pseudo » et « #tag » acceptés tels quels ;
--   * ranking des personnes : exact > préfixe > contient (+ vérifié en départage) ;
--   * posts « shadow » (anonymes) jamais exposés ; auteur du post renvoyé ;
--   * hashtags comptés uniquement sur les vidéos publiques ;
--   * index trigram (idempotents) pour que les recherches « contient » restent rapides.
--
-- Idempotent : peut être rejoué sans risque (CREATE OR REPLACE / IF NOT EXISTS).

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;

CREATE INDEX IF NOT EXISTS profiles_display_name_trgm_idx
  ON public.profiles USING gin (display_name public.gin_trgm_ops);
CREATE INDEX IF NOT EXISTS profiles_handle_trgm_idx
  ON public.profiles USING gin (handle public.gin_trgm_ops);
CREATE INDEX IF NOT EXISTS posts_text_trgm_idx
  ON public.posts USING gin (text public.gin_trgm_ops);
CREATE INDEX IF NOT EXISTS videos_title_trgm_idx
  ON public.videos USING gin (title public.gin_trgm_ops);
CREATE INDEX IF NOT EXISTS shops_name_trgm_idx
  ON public.shops USING gin (name public.gin_trgm_ops);
CREATE INDEX IF NOT EXISTS debate_rooms_title_trgm_idx
  ON public.debate_rooms USING gin (title public.gin_trgm_ops);

CREATE OR REPLACE FUNCTION public.global_discovery_search(
  p_query text,
  p_limit integer DEFAULT 8
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  -- « @pseudo » / « #tag » : on retire le préfixe, on réduit les espaces, on borne à 100.
  q text := left(
    regexp_replace(
      regexp_replace(lower(btrim(coalesce(p_query, ''))), '^[@#]+', ''),
      '\s+', ' ', 'g'
    ),
    100
  );
  lim integer := least(greatest(coalesce(p_limit, 8), 1), 20);
  current_uid uuid := auth.uid();
  pat text;  -- motif LIKE « contient »  (jokers de l'utilisateur échappés)
  pre text;  -- motif LIKE « commence par »
BEGIN
  IF char_length(q) < 2 THEN
    RETURN jsonb_build_object(
      'users', '[]'::jsonb,
      'groups', '[]'::jsonb,
      'debates', '[]'::jsonb,
      'posts', '[]'::jsonb,
      'videos', '[]'::jsonb,
      'shops', '[]'::jsonb,
      'hashtags', '[]'::jsonb
    );
  END IF;

  pre := replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  pat := '%' || pre;

  RETURN jsonb_build_object(
    'users', coalesce((
      SELECT jsonb_agg(to_jsonb(x) ORDER BY x.score DESC, x.display_name)
      FROM (
        SELECT p.id, p.display_name, p.handle, p.avatar_url, p.flag, p.is_verified,
          CASE
            WHEN lower(coalesce(p.display_name, '')) = q
              OR ltrim(lower(coalesce(p.handle, '')), '@') = q THEN 30
            WHEN lower(coalesce(p.display_name, '')) LIKE pre
              OR ltrim(lower(coalesce(p.handle, '')), '@') LIKE pre THEN 20
            ELSE 10
          END + CASE WHEN p.is_verified THEN 1 ELSE 0 END AS score
        FROM public.profiles AS p
        WHERE p.restricted IS FALSE
          AND (p.display_name ILIKE pat OR p.handle ILIKE pat)
          AND (
            p.is_private IS NOT TRUE
            OR p.id = current_uid
            OR EXISTS (
              SELECT 1 FROM public.follows AS f
              WHERE f.follower_id = current_uid
                AND f.followed_id = p.id
                AND f.status = 'accepted'
            )
          )
          AND NOT EXISTS (
            SELECT 1 FROM public.user_blocks AS b
            WHERE current_uid IS NOT NULL
              AND (
                (b.blocker_id = current_uid AND b.blocked_id = p.id)
                OR (b.blocker_id = p.id AND b.blocked_id = current_uid)
              )
          )
        ORDER BY score DESC, p.display_name
        LIMIT lim
      ) AS x
    ), '[]'::jsonb),

    'groups', coalesce((
      SELECT jsonb_agg(to_jsonb(x) ORDER BY x.starts DESC, x.created_at DESC)
      FROM (
        SELECT g.id, g.name, g.description, g.avatar_url, g.category, g.created_at,
               (lower(g.name) LIKE pre) AS starts
        FROM public.groups AS g
        WHERE g.is_public IS TRUE
          AND (g.name ILIKE pat OR g.description ILIKE pat)
        ORDER BY (lower(g.name) LIKE pre) DESC, g.created_at DESC
        LIMIT lim
      ) AS x
    ), '[]'::jsonb),

    'debates', coalesce((
      SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC)
      FROM (
        SELECT d.id, d.title, d.topic, d.status, d.created_at
        FROM public.debate_rooms AS d
        WHERE d.status = 'active'
          AND (d.title ILIKE pat OR d.topic ILIKE pat)
        ORDER BY d.created_at DESC
        LIMIT lim
      ) AS x
    ), '[]'::jsonb),

    'posts', coalesce((
      SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC)
      FROM (
        SELECT po.id, po.author_id, left(po.text, 280) AS text, po.media_url, po.created_at,
               author.display_name AS author_name, author.handle AS author_handle
        FROM public.posts AS po
        INNER JOIN public.profiles AS author ON author.id = po.author_id
        WHERE po.is_shadow IS FALSE            -- ne jamais exposer l'auteur d'un post anonyme
          AND po.text ILIKE pat
          AND author.restricted IS FALSE
          AND (
            author.is_private IS NOT TRUE
            OR author.id = current_uid
            OR EXISTS (
              SELECT 1 FROM public.follows AS f
              WHERE f.follower_id = current_uid
                AND f.followed_id = author.id
                AND f.status = 'accepted'
            )
          )
          AND NOT EXISTS (
            SELECT 1 FROM public.user_blocks AS b
            WHERE current_uid IS NOT NULL
              AND (
                (b.blocker_id = current_uid AND b.blocked_id = author.id)
                OR (b.blocker_id = author.id AND b.blocked_id = current_uid)
              )
          )
        ORDER BY po.created_at DESC
        LIMIT lim
      ) AS x
    ), '[]'::jsonb),

    'videos', coalesce((
      SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC)
      FROM (
        SELECT v.id, v.title, v.thumbnail_url, v.author_id, v.views, v.created_at,
               author.display_name AS author_name, author.handle AS author_handle
        FROM public.videos AS v
        INNER JOIN public.profiles AS author ON author.id = v.author_id
        WHERE v.visibility = 'public'
          AND (v.title ILIKE pat OR v.description ILIKE pat)
          AND author.restricted IS FALSE
          AND (
            author.is_private IS NOT TRUE
            OR author.id = current_uid
            OR EXISTS (
              SELECT 1 FROM public.follows AS f
              WHERE f.follower_id = current_uid
                AND f.followed_id = author.id
                AND f.status = 'accepted'
            )
          )
          AND NOT EXISTS (
            SELECT 1 FROM public.user_blocks AS b
            WHERE current_uid IS NOT NULL
              AND (
                (b.blocker_id = current_uid AND b.blocked_id = author.id)
                OR (b.blocker_id = author.id AND b.blocked_id = current_uid)
              )
          )
        ORDER BY v.created_at DESC
        LIMIT lim
      ) AS x
    ), '[]'::jsonb),

    'shops', coalesce((
      SELECT jsonb_agg(to_jsonb(x) ORDER BY x.starts DESC, x.created_at DESC)
      FROM (
        SELECT s.id, s.name, s.description, s.category, s.city, s.country,
               s.logo_url, s.created_at, (lower(s.name) LIKE pre) AS starts
        FROM public.shops AS s
        WHERE s.is_active IS TRUE
          AND (s.name ILIKE pat OR s.city ILIKE pat OR s.category ILIKE pat OR s.description ILIKE pat)
        ORDER BY (lower(s.name) LIKE pre) DESC, s.created_at DESC
        LIMIT lim
      ) AS x
    ), '[]'::jsonb),

    'hashtags', coalesce((
      SELECT jsonb_agg(to_jsonb(x) ORDER BY x.count DESC, x.tag)
      FROM (
        SELECT vh.tag, count(*)::integer AS count
        FROM public.video_hashtags AS vh
        INNER JOIN public.videos AS v ON v.id = vh.video_id
        INNER JOIN public.profiles AS author ON author.id = v.author_id
        WHERE lower(vh.tag) LIKE pre
          AND v.visibility = 'public'
          AND author.restricted IS FALSE
          AND (
            author.is_private IS NOT TRUE
            OR author.id = current_uid
            OR EXISTS (
              SELECT 1 FROM public.follows AS f
              WHERE f.follower_id = current_uid
                AND f.followed_id = author.id
                AND f.status = 'accepted'
            )
          )
          AND NOT EXISTS (
            SELECT 1 FROM public.user_blocks AS b
            WHERE current_uid IS NOT NULL
              AND (
                (b.blocker_id = current_uid AND b.blocked_id = author.id)
                OR (b.blocker_id = author.id AND b.blocked_id = current_uid)
              )
          )
        GROUP BY vh.tag
        ORDER BY count DESC, vh.tag
        LIMIT 6
      ) AS x
    ), '[]'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.global_discovery_search(text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.global_discovery_search(text, integer)
  TO anon, authenticated, service_role;
