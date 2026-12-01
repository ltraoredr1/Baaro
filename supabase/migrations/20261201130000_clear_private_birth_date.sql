-- Autorise l'utilisateur à effacer explicitement sa date de naissance privée.
-- update_my_private_profile utilise NULL pour « ne pas modifier » les champs omis.
CREATE OR REPLACE FUNCTION public.clear_my_birth_date()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED';
  END IF;

  UPDATE public.profile_private
  SET birth_date = NULL, updated_at = now()
  WHERE user_id = auth.uid();
END;
$$;

REVOKE ALL ON FUNCTION public.clear_my_birth_date() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clear_my_birth_date() TO authenticated, service_role;
