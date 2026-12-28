-- BAARO : migration définitive des données civiles vers profile_private.
-- Les valeurs privées déjà enregistrées sont prioritaires.
BEGIN;

CREATE TABLE IF NOT EXISTS public.profile_private (
    user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    phone text,
    first_name text,
    last_name text,
    birth_date date,
    updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.profile_private
    (user_id, phone, first_name, last_name, birth_date, updated_at)
SELECT
    p.id,
    NULLIF(trim(p.phone), ''),
    NULLIF(trim(p.first_name), ''),
    NULLIF(trim(p.last_name), ''),
    p.birth_date,
    now()
FROM public.profiles p
WHERE NULLIF(trim(p.phone), '') IS NOT NULL
   OR NULLIF(trim(p.first_name), '') IS NOT NULL
   OR NULLIF(trim(p.last_name), '') IS NOT NULL
   OR p.birth_date IS NOT NULL
ON CONFLICT (user_id) DO UPDATE SET
    phone = COALESCE(public.profile_private.phone, EXCLUDED.phone),
    first_name = COALESCE(public.profile_private.first_name, EXCLUDED.first_name),
    last_name = COALESCE(public.profile_private.last_name, EXCLUDED.last_name),
    birth_date = COALESCE(public.profile_private.birth_date, EXCLUDED.birth_date),
    updated_at = now();

ALTER TABLE public.profile_private ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS profile_private_owner ON public.profile_private;
CREATE POLICY profile_private_owner
ON public.profile_private
FOR ALL
TO authenticated
USING (user_id = auth.uid())
WITH CHECK (user_id = auth.uid());

REVOKE ALL ON TABLE public.profile_private FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.profile_private TO authenticated;
GRANT ALL ON TABLE public.profile_private TO service_role;

CREATE OR REPLACE FUNCTION public.get_my_private_profile()
RETURNS TABLE (
    phone text,
    first_name text,
    last_name text,
    birth_date date
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
    SELECT p.phone, p.first_name, p.last_name, p.birth_date
    FROM public.profile_private p
    WHERE p.user_id = auth.uid()
      AND auth.uid() IS NOT NULL;
$$;

ALTER FUNCTION public.get_my_private_profile() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_my_private_profile() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_private_profile() TO authenticated, service_role;

-- Les champs sensibles ne doivent plus exister dans la table publique.
ALTER TABLE public.profiles
    DROP COLUMN IF EXISTS phone,
    DROP COLUMN IF EXISTS first_name,
    DROP COLUMN IF EXISTS last_name,
    DROP COLUMN IF EXISTS birth_date;

COMMIT;
