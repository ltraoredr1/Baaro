-- BAARO : bibliothèque éditoriale dynamique
-- Baseline vérifié : profiles.id et profiles.is_admin existent.
-- Les contenus publiés sont lisibles publiquement ; leur gestion est réservée aux admins.

BEGIN;

CREATE OR REPLACE FUNCTION public.is_baaro_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE((
    SELECT p.is_admin
    FROM public.profiles AS p
    WHERE p.id = (SELECT auth.uid())
    LIMIT 1
  ), false);
$$;

REVOKE ALL ON FUNCTION public.is_baaro_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_baaro_admin() TO authenticated;

-- Empêche un compte standard de s'attribuer lui-même les droits admin
-- via la politique profiles_owner_update du baseline.
CREATE OR REPLACE FUNCTION public.guard_profile_admin_flag()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.is_admin IS DISTINCT FROM OLD.is_admin
     AND auth.role() IN ('authenticated', 'anon') THEN
    RAISE EXCEPTION 'ADMIN_FLAG_CHANGE_FORBIDDEN';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_profile_admin_flag ON public.profiles;
CREATE TRIGGER trg_guard_profile_admin_flag
BEFORE UPDATE OF is_admin ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION public.guard_profile_admin_flag();

CREATE TABLE IF NOT EXISTS public.discover_editorial_contents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  category text NOT NULL,
  title text NOT NULL,
  excerpt text NOT NULL,
  content text NOT NULL,
  cover_url text,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'published', 'archived')),
  author_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT discover_editorial_slug_length CHECK (char_length(slug) BETWEEN 3 AND 120),
  CONSTRAINT discover_editorial_category_length CHECK (char_length(category) BETWEEN 2 AND 40),
  CONSTRAINT discover_editorial_title_length CHECK (char_length(title) BETWEEN 3 AND 180),
  CONSTRAINT discover_editorial_excerpt_length CHECK (char_length(excerpt) BETWEEN 10 AND 500),
  CONSTRAINT discover_editorial_content_length CHECK (char_length(content) BETWEEN 20 AND 20000),
  CONSTRAINT discover_editorial_cover_url_length CHECK (cover_url IS NULL OR char_length(cover_url) <= 2048)
);

CREATE INDEX IF NOT EXISTS idx_discover_editorial_published
  ON public.discover_editorial_contents (published_at DESC, created_at DESC)
  WHERE status = 'published';

CREATE INDEX IF NOT EXISTS idx_discover_editorial_category
  ON public.discover_editorial_contents (category, published_at DESC)
  WHERE status = 'published';

CREATE OR REPLACE FUNCTION public.set_discover_editorial_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := now();

  IF NEW.status = 'published' AND OLD.status IS DISTINCT FROM 'published' THEN
    NEW.published_at := COALESCE(NEW.published_at, now());
  ELSIF NEW.status <> 'published' THEN
    NEW.published_at := NULL;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_discover_editorial_updated_at
  ON public.discover_editorial_contents;

CREATE TRIGGER trg_discover_editorial_updated_at
BEFORE UPDATE ON public.discover_editorial_contents
FOR EACH ROW
EXECUTE FUNCTION public.set_discover_editorial_updated_at();

ALTER TABLE public.discover_editorial_contents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS discover_editorial_public_read
  ON public.discover_editorial_contents;
CREATE POLICY discover_editorial_public_read
  ON public.discover_editorial_contents
  FOR SELECT
  TO anon, authenticated
  USING (status = 'published');

DROP POLICY IF EXISTS discover_editorial_admin_read
  ON public.discover_editorial_contents;
CREATE POLICY discover_editorial_admin_read
  ON public.discover_editorial_contents
  FOR SELECT
  TO authenticated
  USING (public.is_baaro_admin());

DROP POLICY IF EXISTS discover_editorial_admin_insert
  ON public.discover_editorial_contents;
CREATE POLICY discover_editorial_admin_insert
  ON public.discover_editorial_contents
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_baaro_admin()
    AND (author_id IS NULL OR author_id = auth.uid())
  );

DROP POLICY IF EXISTS discover_editorial_admin_update
  ON public.discover_editorial_contents;
CREATE POLICY discover_editorial_admin_update
  ON public.discover_editorial_contents
  FOR UPDATE
  TO authenticated
  USING (public.is_baaro_admin())
  WITH CHECK (public.is_baaro_admin());

DROP POLICY IF EXISTS discover_editorial_admin_delete
  ON public.discover_editorial_contents;
CREATE POLICY discover_editorial_admin_delete
  ON public.discover_editorial_contents
  FOR DELETE
  TO authenticated
  USING (public.is_baaro_admin());

GRANT SELECT ON public.discover_editorial_contents TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.discover_editorial_contents TO authenticated;

COMMIT;
