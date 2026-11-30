-- FUTURE NEXUS : mise à jour atomique des préférences.

CREATE OR REPLACE FUNCTION public.set_future_preference(
  p_module_key text,
  p_enabled boolean
)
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

  IF p_module_key IS NULL OR p_module_key NOT IN (
    'ai_agent',
    'trust',
    'anti_scam',
    'translator',
    'offline',
    'commerce',
    'creator',
    'observability'
  ) THEN
    RAISE EXCEPTION 'unknown_module';
  END IF;

  IF p_enabled IS NULL THEN
    RAISE EXCEPTION 'invalid_preference';
  END IF;

  INSERT INTO public.user_settings (
    user_id,
    enabled_modules,
    updated_at
  )
  VALUES (
    uid,
    jsonb_build_object(p_module_key, p_enabled),
    now()
  )
  ON CONFLICT (user_id)
  DO UPDATE SET
    enabled_modules =
      COALESCE(public.user_settings.enabled_modules, '{}'::jsonb)
      || EXCLUDED.enabled_modules,
    updated_at = now()
  RETURNING enabled_modules INTO result;

  RETURN result;
END;
$$;

ALTER FUNCTION public.set_future_preference(text, boolean)
  OWNER TO postgres;

REVOKE ALL ON FUNCTION
  public.set_future_preference(text, boolean)
  FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION
  public.set_future_preference(text, boolean)
  TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
