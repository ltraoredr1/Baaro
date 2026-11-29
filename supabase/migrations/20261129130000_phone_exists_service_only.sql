-- BAARO — phone_account_exists réservée au serveur.
-- Elle révélait à n'importe quel visiteur si un numéro a un compte (énumération,
-- sans limite de débit). Elle passe maintenant par /api/social (action
-- « phone_account_exists », limitée par IP) qui l'appelle avec service_role.
-- ⚠️ Appliquer APRÈS le déploiement du client et de l'API correspondants.
-- ⚠️ NON TESTÉ.
BEGIN;
REVOKE EXECUTE ON FUNCTION public.phone_account_exists(text) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.phone_account_exists(text) TO service_role;
COMMIT;
-- RETOUR ARRIÈRE :
--   GRANT EXECUTE ON FUNCTION public.phone_account_exists(text) TO anon, authenticated;
