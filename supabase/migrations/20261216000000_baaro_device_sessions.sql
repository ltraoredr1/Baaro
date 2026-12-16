CREATE TABLE IF NOT EXISTS public.baaro_device_sessions (
  session_id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  device_id text NOT NULL CHECK (length(device_id) BETWEEN 1 AND 200),
  device_label text NOT NULL DEFAULT 'Appareil',
  platform text NOT NULL DEFAULT 'Autre',
  user_agent text NOT NULL DEFAULT '',
  first_seen timestamptz NOT NULL DEFAULT now(),
  last_seen timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS baaro_device_sessions_user_activity_idx
  ON public.baaro_device_sessions(user_id, last_seen DESC);

CREATE INDEX IF NOT EXISTS baaro_device_sessions_device_idx
  ON public.baaro_device_sessions(device_id);

ALTER TABLE public.baaro_device_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.baaro_device_sessions FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.baaro_device_sessions TO service_role;

-- Bloque aussi les requêtes directes vers Supabase après révocation.
CREATE OR REPLACE FUNCTION public.enforce_active_baaro_session()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_claims jsonb;
  v_user_id uuid;
  v_session_id uuid;
  v_role text;
BEGIN
  BEGIN
    v_claims := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
  EXCEPTION WHEN OTHERS THEN
    RETURN;
  END;

  v_role := v_claims ->> 'role';
  IF v_role IS DISTINCT FROM 'authenticated' THEN
    RETURN;
  END IF;

  BEGIN
    v_user_id := (v_claims ->> 'sub')::uuid;
    v_session_id := (v_claims ->> 'session_id')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RETURN;
  END;

  IF v_user_id IS NULL OR v_session_id IS NULL THEN
    RETURN;
  END IF;

  -- Une session révoquée ne peut plus lire ni modifier les données via REST.
  IF EXISTS (
    SELECT 1
    FROM public.baaro_device_sessions
    WHERE session_id = v_session_id
      AND user_id = v_user_id
      AND revoked_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'SESSION_REVOKED'
      USING ERRCODE = '42501';
  END IF;

  -- La MFA TOTP vérifiée est également exigée côté base de données.
  IF (v_claims ->> 'aal') IS DISTINCT FROM 'aal2'
     AND EXISTS (
       SELECT 1
       FROM auth.mfa_factors
       WHERE user_id = v_user_id
         AND factor_type = 'totp'
         AND status = 'verified'
     ) THEN
    RAISE EXCEPTION 'MFA_REQUIRED'
      USING ERRCODE = '42501';
  END IF;
END;
$$;

ALTER FUNCTION public.enforce_active_baaro_session() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.enforce_active_baaro_session() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.enforce_active_baaro_session()
  TO anon, authenticated, service_role;

ALTER ROLE authenticator
  SET pgrst.db_pre_request = 'public.enforce_active_baaro_session';

NOTIFY pgrst, 'reload config';
