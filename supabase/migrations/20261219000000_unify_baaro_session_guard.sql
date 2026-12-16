-- Unifie le contrôle MFA et la révocation des sessions.
-- Une session authentifiée doit être enregistrée avant tout accès REST.
BEGIN;

CREATE OR REPLACE FUNCTION public.enforce_active_baaro_session()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_claims jsonb;
  v_user_id uuid;
  v_session_id uuid;
BEGIN
  v_claims := nullif(current_setting('request.jwt.claims', true), '')::jsonb;

  IF coalesce(v_claims ->> 'role', '') <> 'authenticated' THEN
    RETURN;
  END IF;

  v_user_id := (v_claims ->> 'sub')::uuid;
  v_session_id := (v_claims ->> 'session_id')::uuid;

  IF v_user_id IS NULL OR v_session_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_AUTH_SESSION'
      USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.baaro_device_sessions
    WHERE session_id = v_session_id
      AND user_id = v_user_id
  ) THEN
    RAISE EXCEPTION 'SESSION_NOT_REGISTERED'
      USING ERRCODE = '42501';
  END IF;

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

  IF coalesce(v_claims ->> 'aal', 'aal1') <> 'aal2'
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

COMMIT;

NOTIFY pgrst, 'reload config';
