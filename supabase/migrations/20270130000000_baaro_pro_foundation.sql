BEGIN;

-- 1. Enrichissement des offres d'emploi existantes
ALTER TABLE public.job_listings
  ADD COLUMN IF NOT EXISTS employment_type text NOT NULL DEFAULT 'full_time',
  ADD COLUMN IF NOT EXISTS workplace_type text NOT NULL DEFAULT 'onsite',
  ADD COLUMN IF NOT EXISTS seniority text NOT NULL DEFAULT 'any',
  ADD COLUMN IF NOT EXISTS salary_min numeric(14,2),
  ADD COLUMN IF NOT EXISTS salary_max numeric(14,2),
  ADD COLUMN IF NOT EXISTS salary_currency text NOT NULL DEFAULT 'XOF',
  ADD COLUMN IF NOT EXISTS application_deadline timestamptz,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.job_listings
  DROP CONSTRAINT IF EXISTS job_listings_employment_type_check,
  ADD CONSTRAINT job_listings_employment_type_check
    CHECK (employment_type IN ('full_time','part_time','contract','temporary','internship','freelance')),
  DROP CONSTRAINT IF EXISTS job_listings_workplace_type_check,
  ADD CONSTRAINT job_listings_workplace_type_check
    CHECK (workplace_type IN ('onsite','remote','hybrid')),
  DROP CONSTRAINT IF EXISTS job_listings_seniority_check,
  ADD CONSTRAINT job_listings_seniority_check
    CHECK (seniority IN ('any','entry','junior','mid','senior','lead','executive')),
  DROP CONSTRAINT IF EXISTS job_listings_salary_check,
  ADD CONSTRAINT job_listings_salary_check
    CHECK (salary_min IS NULL OR salary_min >= 0),
  DROP CONSTRAINT IF EXISTS job_listings_salary_max_check,
  ADD CONSTRAINT job_listings_salary_max_check
    CHECK (salary_max IS NULL OR salary_max >= 0),
  DROP CONSTRAINT IF EXISTS job_listings_salary_range_check,
  ADD CONSTRAINT job_listings_salary_range_check
    CHECK (salary_min IS NULL OR salary_max IS NULL OR salary_max >= salary_min),
  DROP CONSTRAINT IF EXISTS job_listings_currency_check,
  ADD CONSTRAINT job_listings_currency_check
    CHECK (salary_currency ~ '^[A-Z]{3}$');

CREATE INDEX IF NOT EXISTS job_listings_discovery_idx
  ON public.job_listings (status, created_at DESC);

CREATE INDEX IF NOT EXISTS job_listings_deadline_idx
  ON public.job_listings (application_deadline)
  WHERE status = 'open';

-- 2. Profil professionnel distinct du profil social
CREATE TABLE IF NOT EXISTS public.professional_profiles (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  headline text NOT NULL DEFAULT '',
  summary text NOT NULL DEFAULT '',
  location text,
  skills text[] NOT NULL DEFAULT '{}',
  experience jsonb NOT NULL DEFAULT '[]'::jsonb,
  education jsonb NOT NULL DEFAULT '[]'::jsonb,
  certifications jsonb NOT NULL DEFAULT '[]'::jsonb,
  portfolio_url text,
  open_to_work boolean NOT NULL DEFAULT false,
  visibility text NOT NULL DEFAULT 'connections',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT professional_headline_length
    CHECK (char_length(headline) <= 160),
  CONSTRAINT professional_summary_length
    CHECK (char_length(summary) <= 5000),
  CONSTRAINT professional_skills_limit
    CHECK (cardinality(skills) <= 50),
  CONSTRAINT professional_experience_json
    CHECK (jsonb_typeof(experience) = 'array' AND pg_column_size(experience) <= 65536),
  CONSTRAINT professional_education_json
    CHECK (jsonb_typeof(education) = 'array' AND pg_column_size(education) <= 65536),
  CONSTRAINT professional_certifications_json
    CHECK (jsonb_typeof(certifications) = 'array' AND pg_column_size(certifications) <= 65536),
  CONSTRAINT professional_visibility_check
    CHECK (visibility IN ('public','connections','private'))
);

ALTER TABLE public.professional_profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS professional_profiles_read ON public.professional_profiles;
CREATE POLICY professional_profiles_read
ON public.professional_profiles
FOR SELECT TO anon, authenticated
USING (
  user_id = (SELECT auth.uid())
  OR (
    public.can_view_profile(user_id)
    AND (
      visibility = 'public'
      OR (
        visibility = 'connections'
        AND EXISTS (
          SELECT 1 FROM public.follows f
          WHERE f.follower_id = (SELECT auth.uid())
            AND f.followed_id = professional_profiles.user_id
            AND f.status = 'accepted'
        )
      )
    )
  )
);

DROP POLICY IF EXISTS professional_profiles_insert ON public.professional_profiles;
CREATE POLICY professional_profiles_insert
ON public.professional_profiles
FOR INSERT TO authenticated
WITH CHECK (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS professional_profiles_update ON public.professional_profiles;
CREATE POLICY professional_profiles_update
ON public.professional_profiles
FOR UPDATE TO authenticated
USING (user_id = (SELECT auth.uid()))
WITH CHECK (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS professional_profiles_delete ON public.professional_profiles;
CREATE POLICY professional_profiles_delete
ON public.professional_profiles
FOR DELETE TO authenticated
USING (user_id = (SELECT auth.uid()));

GRANT SELECT ON public.professional_profiles TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.professional_profiles TO authenticated;

-- 3. Candidatures : lecture réservée au candidat et au recruteur
CREATE TABLE IF NOT EXISTS public.job_applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_listing_id uuid NOT NULL REFERENCES public.job_listings(id) ON DELETE CASCADE,
  applicant_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  cover_letter text NOT NULL DEFAULT '',
  resume_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT job_application_letter_length
    CHECK (char_length(cover_letter) <= 5000),
  CONSTRAINT job_application_resume_object
    CHECK (jsonb_typeof(resume_snapshot) = 'object'
      AND pg_column_size(resume_snapshot) <= 65536),
  CONSTRAINT job_application_status_check
    CHECK (status IN ('pending','reviewing','shortlisted','rejected','hired','withdrawn'))
);

CREATE UNIQUE INDEX IF NOT EXISTS job_applications_active_unique
  ON public.job_applications(job_listing_id, applicant_id)
  WHERE status <> 'withdrawn';

CREATE INDEX IF NOT EXISTS job_applications_candidate_idx
  ON public.job_applications(applicant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS job_applications_listing_idx
  ON public.job_applications(job_listing_id, status, created_at DESC);

ALTER TABLE public.job_applications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS job_applications_read_parties ON public.job_applications;
CREATE POLICY job_applications_read_parties
ON public.job_applications
FOR SELECT TO authenticated
USING (
  applicant_id = (SELECT auth.uid())
  OR EXISTS (
    SELECT 1 FROM public.job_listings j
    WHERE j.id = job_applications.job_listing_id
      AND j.owner_id = (SELECT auth.uid())
  )
);

DROP POLICY IF EXISTS job_applications_insert_candidate ON public.job_applications;
CREATE POLICY job_applications_insert_candidate
ON public.job_applications
FOR INSERT TO authenticated
WITH CHECK (
  applicant_id = (SELECT auth.uid())
  AND EXISTS (
    SELECT 1 FROM public.job_listings j
    WHERE j.id = job_applications.job_listing_id
      AND j.status = 'open'
      AND j.owner_id <> (SELECT auth.uid())
      AND (j.application_deadline IS NULL OR j.application_deadline > now())
  )
);

GRANT SELECT, INSERT ON public.job_applications TO authenticated;

-- 4. Le candidat ne peut retirer que sa propre candidature
CREATE OR REPLACE FUNCTION public.withdraw_job_application(p_application_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'AUTHENTICATION_REQUIRED';
  END IF;

  UPDATE public.job_applications
  SET status = 'withdrawn', updated_at = now()
  WHERE id = p_application_id
    AND applicant_id = auth.uid()
    AND status IN ('pending','reviewing');

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APPLICATION_NOT_WITHDRAWABLE';
  END IF;
END;
$$;

ALTER FUNCTION public.withdraw_job_application(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.withdraw_job_application(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.withdraw_job_application(uuid) TO authenticated;

-- 5. Seul le propriétaire de l'offre peut modifier le statut de recrutement
CREATE OR REPLACE FUNCTION public.set_job_application_status(
  p_application_id uuid,
  p_status text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'AUTHENTICATION_REQUIRED';
  END IF;

  IF p_status IS NULL OR p_status NOT IN ('reviewing','shortlisted','rejected','hired') THEN
    RAISE EXCEPTION 'INVALID_APPLICATION_STATUS';
  END IF;

  UPDATE public.job_applications a
  SET status = p_status, updated_at = now()
  FROM public.job_listings j
  WHERE a.id = p_application_id
    AND j.id = a.job_listing_id
    AND j.owner_id = auth.uid()
    AND a.status <> 'withdrawn';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APPLICATION_NOT_MANAGEABLE';
  END IF;
END;
$$;

ALTER FUNCTION public.set_job_application_status(uuid,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.set_job_application_status(uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_job_application_status(uuid,text) TO authenticated;

COMMIT;
