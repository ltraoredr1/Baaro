CREATE OR REPLACE FUNCTION public.can_view_profile(p_profile_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_viewer uuid := auth.uid();
    v_private boolean;
    v_restricted boolean;
BEGIN
    IF p_profile_id IS NULL THEN
        RETURN false;
    END IF;

    IF v_viewer IS NOT NULL AND v_viewer = p_profile_id THEN
        RETURN true;
    END IF;

    SELECT p.is_private, p.restricted
      INTO v_private, v_restricted
      FROM public.profiles p
     WHERE p.id = p_profile_id;

    IF NOT FOUND OR COALESCE(v_restricted, true) THEN
        RETURN false;
    END IF;

    IF v_viewer IS NOT NULL AND EXISTS (
        SELECT 1
          FROM public.user_blocks b
         WHERE (b.blocker_id = v_viewer AND b.blocked_id = p_profile_id)
            OR (b.blocker_id = p_profile_id AND b.blocked_id = v_viewer)
    ) THEN
        RETURN false;
    END IF;

    IF NOT COALESCE(v_private, false) THEN
        RETURN true;
    END IF;

    IF v_viewer IS NULL THEN
        RETURN false;
    END IF;

    RETURN EXISTS (
        SELECT 1
          FROM public.follows f
         WHERE f.follower_id = v_viewer
           AND f.followed_id = p_profile_id
           AND f.status = 'accepted'
    );
END;
$$;

REVOKE ALL ON FUNCTION public.can_view_profile(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_view_profile(uuid)
    TO anon, authenticated;

DROP POLICY IF EXISTS profiles_read_all ON public.profiles;
DROP POLICY IF EXISTS profiles_read_visible ON public.profiles;

CREATE POLICY profiles_read_visible
ON public.profiles
FOR SELECT
TO anon, authenticated
USING (public.can_view_profile(id));
