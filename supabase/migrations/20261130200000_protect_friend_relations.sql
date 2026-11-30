CREATE OR REPLACE FUNCTION public.send_friend_request(p_target uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_user uuid := auth.uid();
BEGIN
    IF v_user IS NULL THEN
        RAISE EXCEPTION 'NOT_AUTHENTICATED';
    END IF;

    IF p_target IS NULL OR p_target = v_user THEN
        RAISE EXCEPTION 'INVALID_TARGET';
    END IF;

    INSERT INTO public.follows (
        follower_id,
        followed_id,
        status,
        is_friend
    )
    VALUES (
        v_user,
        p_target,
        'pending',
        true
    )
    ON CONFLICT (follower_id, followed_id) DO NOTHING;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'RELATION_ALREADY_EXISTS';
    END IF;

    RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.send_friend_request(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.send_friend_request(uuid) TO authenticated;
