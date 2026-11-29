-- BAARO — Phase B : phone / first_name / last_name / birth_date hors de `profiles`
-- (suite de 20261124000000_security_hardening.sql, qui n'a traité que `anon`)
--
-- ⚠️ NON TESTÉ sur une base réelle. À essayer sur une branche / staging.
-- Déployer le client correspondant (commit « profiles privés ») AVANT ou en même
-- temps : l'ancien client écrit `phone` dans profiles (useContacts) et échouerait.
BEGIN;

-- 1. Recopier les données héritées dans profile_private (sans écraser l'existant).
INSERT INTO public.profile_private (user_id, phone, first_name, last_name, birth_date)
SELECT id, phone, first_name, last_name, birth_date
FROM public.profiles
WHERE phone IS NOT NULL OR first_name IS NOT NULL
   OR last_name IS NOT NULL OR birth_date IS NOT NULL
ON CONFLICT (user_id) DO UPDATE SET
  phone      = COALESCE(public.profile_private.phone,      EXCLUDED.phone),
  first_name = COALESCE(public.profile_private.first_name, EXCLUDED.first_name),
  last_name  = COALESCE(public.profile_private.last_name,  EXCLUDED.last_name),
  birth_date = COALESCE(public.profile_private.birth_date, EXCLUDED.birth_date);

-- 2. update_my_private_profile : un paramètre NULL = « ne pas toucher ».
--    Avant, chaque appel écrasait les autres champs : enregistrer le prénom dans
--    Réglages effaçait le téléphone. Une chaîne vide efface le champ.
CREATE OR REPLACE FUNCTION public.update_my_private_profile(
  p_phone text DEFAULT NULL, p_first_name text DEFAULT NULL,
  p_last_name text DEFAULT NULL, p_birth_date date DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  INSERT INTO public.profile_private (user_id, phone, first_name, last_name, birth_date, updated_at)
  VALUES (auth.uid(), NULLIF(trim(p_phone), ''), NULLIF(trim(p_first_name), ''),
          NULLIF(trim(p_last_name), ''), p_birth_date, now())
  ON CONFLICT (user_id) DO UPDATE SET
    phone      = CASE WHEN p_phone      IS NULL THEN public.profile_private.phone      ELSE NULLIF(trim(p_phone), '')      END,
    first_name = CASE WHEN p_first_name IS NULL THEN public.profile_private.first_name ELSE NULLIF(trim(p_first_name), '') END,
    last_name  = CASE WHEN p_last_name  IS NULL THEN public.profile_private.last_name  ELSE NULLIF(trim(p_last_name), '')  END,
    birth_date = COALESCE(p_birth_date, public.profile_private.birth_date),
    updated_at = now();
END;
$$;
REVOKE ALL ON FUNCTION public.update_my_private_profile(text, text, text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_my_private_profile(text, text, text, date) TO authenticated, service_role;

-- 3. Droits de `authenticated` : plus de lecture ni d'écriture des 4 colonnes privées.
--    (un REVOKE de table retire aussi les droits de colonne ; on redonne la liste exacte.)
--    Colonnes écrites par le client (relevé du code) : display_name, handle, flag, bio,
--    avatar_url, cover_url, location, country, registered_country, country_changed_at,
--    country_change_available_at, is_private, public_key, created_at, updated_at.
--    Jamais écrites par le client : restricted, is_premium, is_verified, is_admin.
REVOKE ALL ON TABLE public.profiles FROM authenticated;

GRANT SELECT (
  id, display_name, handle, flag, bio, avatar_url, cover_url,
  created_at, updated_at, last_seen_at, location, country, registered_country,
  country_changed_at, country_change_available_at,
  restricted, is_premium, is_verified, is_private, public_key, language, is_admin
) ON public.profiles TO authenticated;

GRANT INSERT (
  id, display_name, handle, flag, bio, avatar_url, cover_url, location, country,
  registered_country, country_changed_at, country_change_available_at,
  is_private, public_key, language, created_at, updated_at
) ON public.profiles TO authenticated;

GRANT UPDATE (
  id, display_name, handle, flag, bio, avatar_url, cover_url, location, country,
  registered_country, country_changed_at, country_change_available_at,
  is_private, public_key, language, last_seen_at, created_at, updated_at
) ON public.profiles TO authenticated;

COMMIT;

-- ============================================================================
-- ÉTAPE FINALE (plus tard, quand tout est stable ; IRRÉVERSIBLE sans sauvegarde) :
--   UPDATE public.profiles SET phone = NULL, first_name = NULL, last_name = NULL, birth_date = NULL;
--   puis supprimer ces 4 colonnes.
--
-- VÉRIFICATION :
--   SELECT c, has_column_privilege('authenticated','public.profiles',c,'SELECT') AS peut_lire
--   FROM unnest(ARRAY['phone','first_name','last_name','birth_date']) c;   -- tout false
--
-- RETOUR ARRIÈRE :
--   GRANT ALL ON TABLE public.profiles TO authenticated;
-- ============================================================================
