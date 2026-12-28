-- BAARO : suppression du compte Auth par son propriétaire uniquement.
-- Les relations configurées ON DELETE CASCADE / SET NULL suivent leur règle FK.
BEGIN;

CREATE OR REPLACE FUNCTION public.delete_own_account()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'AUTHENTICATION_REQUIRED'
      USING ERRCODE = '28000';
  END IF;

  DELETE FROM auth.users
  WHERE id = v_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ACCOUNT_NOT_FOUND'
      USING ERRCODE = 'P0002';
  END IF;
END;
$$;

ALTER FUNCTION public.delete_own_account() OWNER TO postgres;

REVOKE ALL ON FUNCTION public.delete_own_account() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_own_account() TO authenticated;

COMMENT ON FUNCTION public.delete_own_account()
IS 'Supprime uniquement le compte Auth de la session appelante.';

COMMIT;
