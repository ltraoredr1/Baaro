-- FUTURE NEXUS: utiliser user_settings comme stockage unique.

CREATE OR REPLACE FUNCTION public.handle_new_user_nexus()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  INSERT INTO public.nexus_preferences (
    user_id,
    ai_enabled,
    memory_enabled,
    personalization_enabled,
    discovery_mode
  )
  VALUES (NEW.id, true, true, true, 'balanced')
  ON CONFLICT (user_id) DO NOTHING;

  INSERT INTO public.security_settings (
    user_id,
    ai_sensitive_action_confirmation,
    require_mfa,
    login_alerts
  )
  VALUES (NEW.id, true, false, true)
  ON CONFLICT (user_id) DO NOTHING;

  INSERT INTO public.user_settings (user_id, enabled_modules)
  VALUES (
    NEW.id,
    jsonb_build_object(
      'ai_agent', true,
      'trust', true,
      'anti_scam', true,
      'translator', true,
      'offline', true,
      'commerce', true,
      'creator', true,
      'observability', true
    )
  )
  ON CONFLICT (user_id) DO NOTHING;

  RETURN NEW;
END;
$$;

ALTER FUNCTION public.handle_new_user_nexus() OWNER TO postgres;


-- Export: lire les préférences depuis leur table réelle.
-- L'export est retourné directement au client.
-- Aucun statut "completed" invalide n'est inséré dans data_export_jobs.

CREATE OR REPLACE FUNCTION public.future_export_user_data()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  uid uuid := auth.uid();
  result jsonb;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;

  SELECT jsonb_build_object(
    'user_id', uid,
    'exported_at', now(),
    'nexus_preferences', (
      SELECT to_jsonb(p)
      FROM public.nexus_preferences p
      WHERE p.user_id = uid
    ),
    'future_preferences', COALESCE(
      (
        SELECT s.enabled_modules
        FROM public.user_settings s
        WHERE s.user_id = uid
      ),
      '{}'::jsonb
    ),
    'goals', (
      SELECT COALESCE(jsonb_agg(g), '[]'::jsonb)
      FROM public.nexus_goals g
      WHERE g.user_id = uid
    ),
    'memory_items_count', (
      SELECT COUNT(*)
      FROM public.nexus_memory_items
      WHERE user_id = uid
    ),
    'note', 'Aucun secret, mot de passe, clé E2E ou token inclus'
  )
  INTO result;

  RETURN result;
END;
$$;

ALTER FUNCTION public.future_export_user_data() OWNER TO postgres;

REVOKE ALL ON FUNCTION public.future_export_user_data() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.future_export_user_data() FROM anon;
GRANT EXECUTE ON FUNCTION public.future_export_user_data() TO authenticated;
GRANT EXECUTE ON FUNCTION public.future_export_user_data() TO service_role;

NOTIFY pgrst, 'reload schema';
