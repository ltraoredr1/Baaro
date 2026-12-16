BEGIN;

-- Liste des blocages : uniquement les données du compte connecté.
CREATE OR REPLACE FUNCTION public.list_my_blocked_users()
RETURNS TABLE (
  blocked_id uuid,
  created_at timestamptz,
  display_name text,
  handle text,
  avatar_url text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
SET row_security = off
AS $$
  SELECT b.blocked_id, b.created_at,
         p.display_name::text, p.handle::text, p.avatar_url::text
  FROM public.user_blocks b
  LEFT JOIN public.profiles p ON p.id = b.blocked_id
  WHERE b.blocker_id = auth.uid()
  ORDER BY b.created_at DESC
  LIMIT 200;
$$;

REVOKE ALL ON FUNCTION public.list_my_blocked_users()
FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_my_blocked_users()
TO authenticated;

-- Nettoyage récursif des secrets dans les objets et tableaux JSON.
CREATE OR REPLACE FUNCTION public.strip_export_secrets(p_value jsonb)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
PARALLEL SAFE
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_result jsonb;
BEGIN
  IF p_value IS NULL THEN
    RETURN NULL;
  ELSIF jsonb_typeof(p_value) = 'object' THEN
    SELECT COALESCE(
      jsonb_object_agg(e.key, public.strip_export_secrets(e.value)),
      '{}'::jsonb
    )
    INTO v_result
    FROM jsonb_each(p_value) e
    WHERE lower(e.key) NOT IN (
      'destination_token', 'token_hash', 'upload_token_hash',
      'fingerprint', 'public_key', 'private_key', 'access_token',
      'refresh_token', 'secret', 'password', 'authorization',
      'credentials', 'api_key', 'apikey', 'client_secret',
      'service_role_key', 'anon_key'
    );
    RETURN v_result;
  ELSIF jsonb_typeof(p_value) = 'array' THEN
    SELECT COALESCE(
      jsonb_agg(
        public.strip_export_secrets(a.value) ORDER BY a.ordinality
      ),
      '[]'::jsonb
    )
    INTO v_result
    FROM jsonb_array_elements(p_value)
      WITH ORDINALITY AS a(value, ordinality);
    RETURN v_result;
  END IF;

  RETURN p_value;
END;
$$;

REVOKE ALL ON FUNCTION public.strip_export_secrets(jsonb)
FROM PUBLIC, anon, authenticated;

-- Export sécurisé : les secrets sont filtrés côté serveur.
CREATE OR REPLACE FUNCTION public.export_my_data_safe()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_data jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Non authentifié' USING errcode = '28000';
  END IF;

  v_data := public.export_my_data();
  RETURN public.strip_export_secrets(v_data);
END;
$$;

REVOKE ALL ON FUNCTION public.export_my_data_safe()
FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.export_my_data_safe()
TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
