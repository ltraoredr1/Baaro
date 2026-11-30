-- find_users_by_contact_hashes : plus d'accès anon (énumération de hachages).
REVOKE ALL ON FUNCTION public.find_users_by_contact_hashes(text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.find_users_by_contact_hashes(text[]) TO authenticated, service_role;
