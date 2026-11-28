CREATE OR REPLACE FUNCTION public.phone_account_exists(p_phone text)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM auth.users u
    WHERE regexp_replace(coalesce(u.phone, ''), '[^0-9]', '', 'g')
        = regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g')
      AND regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g') <> ''
      AND coalesce(u.encrypted_password, '') <> ''
  );
$$;

REVOKE ALL ON FUNCTION public.phone_account_exists(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.phone_account_exists(text) TO anon;
GRANT EXECUTE ON FUNCTION public.phone_account_exists(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.phone_account_exists(text) TO service_role;
