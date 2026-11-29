-- ============================================================================
-- BAARO — Durcissement sécurité (audit du 2026-11-24)
-- Fichier suggéré : supabase/migrations/20261124000000_security_hardening.sql
--
-- ⚠️  NON TESTÉ sur une base réelle (rédigé à partir de la baseline
--     20261113000000_baseline.sql). À appliquer d'abord sur une branche
--     Supabase / un environnement de staging, puis à valider avec les
--     requêtes de vérification en bas de fichier.
--
-- Contenu (aucun changement côté application nécessaire) :
--   1. videos   : la RLS respecte enfin la colonne `visibility`
--   2. groups   : les groupes privés ne sont plus listés à tout le monde
--   3. profiles : le rôle `anon` ne peut plus lire phone / first_name /
--                 last_name / birth_date  (voir phase B pour `authenticated`)
--   4. RPC SECURITY DEFINER exposées : retrait des droits inutiles
--   5. get_feed_posts : SECURITY INVOKER + search_path fixé
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. VIDÉOS — respecter `visibility` (public | unlisted | followers | private)
--    Fonction SECURITY DEFINER : ne dépend pas des politiques de `follows`,
--    qu'il faudra peut-être resserrer plus tard.
--    Limite connue : « unlisted » reste lisible par id (la RLS ne peut pas
--    savoir si l'appelant possède le lien).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_view_video(p_visibility text, p_author uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN coalesce(p_visibility, 'public') IN ('public', 'unlisted') THEN true
    WHEN auth.uid() IS NULL THEN false
    WHEN p_author = auth.uid() THEN true
    WHEN p_visibility = 'followers' THEN EXISTS (
      SELECT 1
      FROM public.follows f
      WHERE f.follower_id = auth.uid()
        AND f.followed_id = p_author
        AND f.status = 'accepted'
    )
    ELSE false
  END;
$$;

REVOKE ALL ON FUNCTION public.can_view_video(text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_view_video(text, uuid)
  TO anon, authenticated, service_role;

DROP POLICY IF EXISTS "videos_read" ON public.videos;
CREATE POLICY "videos_read" ON public.videos
  FOR SELECT
  USING (public.can_view_video(visibility, author_id));

-- ----------------------------------------------------------------------------
-- 2. GROUPES — public, ou propriétaire / membre.
--    can_see_group() existe déjà (public OR group_role() IS NOT NULL) mais
--    n'était pas exécutable par `anon`, ce que la nouvelle politique exige.
--    (le trigger groups_guard garde is_private = NOT is_public)
-- ----------------------------------------------------------------------------
GRANT EXECUTE ON FUNCTION public.can_see_group(uuid) TO anon;

DROP POLICY IF EXISTS "groups_read" ON public.groups;
CREATE POLICY "groups_read" ON public.groups
  FOR SELECT
  USING (public.can_see_group(id));

-- ----------------------------------------------------------------------------
-- 3. PROFILES — phase A : rôle `anon` uniquement.
--    Le GRANT ALL au niveau table annulait la liste de colonnes prévue.
--    `anon` n'écrit jamais dans profiles et n'a pas besoin des colonnes
--    privées (la connexion téléphone passe par la RPC phone_account_exists).
--
--    is_admin est conservé en lecture pour `anon` TANT QUE des politiques RLS
--    d'autres tables contiennent « EXISTS (SELECT … FROM profiles WHERE
--    is_admin) » : sans ce droit elles échoueraient en « permission denied
--    for column ». TODO : les remplacer par une fonction SECURITY DEFINER
--    public.is_admin(), puis retirer is_admin de cette liste.
-- ----------------------------------------------------------------------------
REVOKE ALL ON TABLE public.profiles FROM anon;

GRANT SELECT (
  id, display_name, handle, flag, bio, avatar_url, cover_url,
  created_at, updated_at, last_seen_at,
  location, country, registered_country,
  country_changed_at, country_change_available_at,
  restricted, is_premium, is_verified, is_private,
  public_key, language,
  is_admin
) ON public.profiles TO anon;

-- ----------------------------------------------------------------------------
-- 4. RPC SECURITY DEFINER exposées sans garde interne.
--    Vérifié : aucune n'est appelée par le client (src/, api/, worker/,
--    scripts/) ; les appelants SQL sont des triggers SECURITY DEFINER, qui
--    n'ont pas besoin de l'EXECUTE de `authenticated`.
-- ----------------------------------------------------------------------------

-- 4a. File de transcodage : réservée au worker (service_role).
REVOKE EXECUTE ON FUNCTION public.claim_video_transcode_jobs(integer, text)
  FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_video_transcode_jobs(integer, text)
  TO service_role;

-- 4b. Notifications : n'importe quel utilisateur pouvait notifier n'importe qui
--     avec l'acteur et le message de son choix.
REVOKE EXECUTE ON FUNCTION public.create_notification(uuid, uuid, text, text, uuid)
  FROM anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.notify_user(uuid, uuid, text, uuid, text, text)
  FROM anon, authenticated;

-- 4c. Énumération de numéros : phone_exists n'a aucun appelant.
--     phone_account_exists EST utilisée avant connexion (PhoneAuth.jsx:69) :
--     elle reste ouverte ici. Recommandé : la déplacer derrière une route API
--     avec Turnstile + limitation de débit, puis la révoquer à anon.
REVOKE EXECUTE ON FUNCTION public.phone_exists(text) FROM anon, authenticated;

-- ----------------------------------------------------------------------------
-- 5. get_feed_posts : seule fonction definer sans search_path, et elle
--    contournait la liste de blocage. En INVOKER, la RLS de `posts`
--    (dont block_hide_posts) s'applique ; posts_read_all reste identique.
-- ----------------------------------------------------------------------------
ALTER FUNCTION public.get_feed_posts(uuid, text, uuid[], timestamp without time zone, integer)
  SECURITY INVOKER
  SET search_path = public;

COMMIT;

-- ============================================================================
-- PHASE B — rôle `authenticated` sur profiles  (À NE PAS APPLIQUER TEL QUEL)
--
-- Aujourd'hui tout utilisateur connecté peut lire phone / first_name /
-- last_name / birth_date de TOUS les profils. Le correctif casse le client
-- tant que ces usages directs de `profiles` ne passent pas par `profile_private`
-- (RPC update_my_private_profile / get_my_private_profile) :
--   - src/hooks/useContacts.js:86        update({ phone })
--   - src/lib/smsFallback.js:94          select("phone")
--   - src/features/auth/PhoneAuth.jsx:177,182   update / insert avec phone
--   - upserts de profilePayload : features/settings/index.tsx:509,523,
--     features/auth/AuthScreen.jsx:121,251, contexts/AppContext.jsx:453,460,
--     lib/queries.js:53  (vérifier qu'ils n'envoient pas phone/first_name/
--     last_name/birth_date)
--
-- Étapes :
--   1. Sauvegarder, puis recopier les données héritées :
--        INSERT INTO public.profile_private (user_id, phone, first_name, last_name, birth_date)
--        SELECT id, phone, first_name, last_name, birth_date
--        FROM public.profiles
--        WHERE phone IS NOT NULL OR first_name IS NOT NULL
--           OR last_name IS NOT NULL OR birth_date IS NOT NULL
--        ON CONFLICT (user_id) DO NOTHING;
--   2. Corriger les appels client ci-dessus, déployer.
--   3. Appliquer (exemple à adapter à la liste réelle de colonnes écrites) :
--
-- BEGIN;
-- REVOKE ALL ON TABLE public.profiles FROM authenticated;
-- GRANT SELECT (
--   id, display_name, handle, flag, bio, avatar_url, cover_url,
--   created_at, updated_at, last_seen_at, location, country, registered_country,
--   country_changed_at, country_change_available_at,
--   restricted, is_premium, is_verified, is_private, public_key, language, is_admin
-- ) ON public.profiles TO authenticated;
-- GRANT INSERT (
--   id, display_name, handle, flag, bio, avatar_url, cover_url, location,
--   country, registered_country, public_key, language, is_private
-- ) ON public.profiles TO authenticated;
-- GRANT UPDATE (
--   display_name, handle, flag, bio, avatar_url, cover_url, location,
--   country, country_changed_at, country_change_available_at,
--   public_key, language, is_private, last_seen_at, updated_at
-- ) ON public.profiles TO authenticated;
-- COMMIT;
--   4. Quand tout est stable : UPDATE public.profiles SET phone = NULL,
--      first_name = NULL, last_name = NULL, birth_date = NULL; puis supprimer
--      ces colonnes.
-- ============================================================================

-- ============================================================================
-- VÉRIFICATION (à exécuter après la migration)
--
-- Droits de colonnes : tout doit valoir false pour anon.
--   SELECT c, has_column_privilege('anon', 'public.profiles', c, 'SELECT') AS anon_peut_lire
--   FROM unnest(ARRAY['phone','first_name','last_name','birth_date']) AS c;
--
-- Fonctions : aucune ligne attendue pour anon / authenticated.
--   SELECT p.proname, r.rolname
--   FROM pg_proc p
--   JOIN pg_namespace n ON n.oid = p.pronamespace AND n.nspname = 'public'
--   CROSS JOIN (SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated')) r
--   WHERE p.proname IN ('claim_video_transcode_jobs','create_notification',
--                       'notify_user','phone_exists')
--     AND has_function_privilege(r.rolname, p.oid, 'EXECUTE');
--
-- Comportement (dans une transaction, puis ROLLBACK) :
--   BEGIN;
--   SET LOCAL ROLE anon;
--   SELECT count(*) FROM public.videos WHERE visibility IN ('private','followers'); -- 0
--   SELECT count(*) FROM public.groups WHERE is_private;                            -- 0
--   SELECT phone FROM public.profiles LIMIT 1;  -- ERREUR : permission denied
--   ROLLBACK;
--
-- Test applicatif : un invité voit le fil public ; un abonné voit les vidéos
-- « followers » de l'auteur suivi ; l'auteur voit les siennes ; la création de
-- groupe, un commentaire (notification) et une réaction de story fonctionnent.
-- ============================================================================

-- ============================================================================
-- ROLLBACK (en cas de problème)
--
-- BEGIN;
-- DROP POLICY IF EXISTS "videos_read" ON public.videos;
-- CREATE POLICY "videos_read" ON public.videos FOR SELECT USING (true);
-- DROP POLICY IF EXISTS "groups_read" ON public.groups;
-- CREATE POLICY "groups_read" ON public.groups FOR SELECT USING (true);
-- GRANT ALL ON TABLE public.profiles TO anon;
-- GRANT EXECUTE ON FUNCTION public.claim_video_transcode_jobs(integer, text) TO anon, authenticated;
-- GRANT EXECUTE ON FUNCTION public.create_notification(uuid, uuid, text, text, uuid) TO anon, authenticated;
-- GRANT EXECUTE ON FUNCTION public.notify_user(uuid, uuid, text, uuid, text, text) TO anon, authenticated;
-- GRANT EXECUTE ON FUNCTION public.phone_exists(text) TO anon, authenticated;
-- ALTER FUNCTION public.get_feed_posts(uuid, text, uuid[], timestamp without time zone, integer)
--   SECURITY DEFINER RESET search_path;
-- COMMIT;
-- ============================================================================
