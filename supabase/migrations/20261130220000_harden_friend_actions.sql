CREATE OR REPLACE FUNCTION public.accept_friend_request(p_follow_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_user uuid := auth.uid();
    v_follower uuid;
BEGIN
    IF v_user IS NULL THEN
        RAISE EXCEPTION 'NOT_AUTHENTICATED';
    END IF;

    IF p_follow_id IS NULL THEN
        RAISE EXCEPTION 'INVALID_REQUEST';
    END IF;

    SELECT follower_id
    INTO v_follower
    FROM public.follows
    WHERE id = p_follow_id
      AND followed_id = v_user
      AND status = 'pending'
      AND is_friend = true
    FOR UPDATE;

    IF v_follower IS NULL OR v_follower = v_user THEN
        RAISE EXCEPTION 'FRIEND_REQUEST_NOT_FOUND';
    END IF;

    UPDATE public.follows
    SET status = 'accepted', is_friend = true
    WHERE id = p_follow_id;

    INSERT INTO public.follows (
        follower_id, followed_id, status, is_friend
    )
    VALUES (v_user, v_follower, 'accepted', true)
    ON CONFLICT (follower_id, followed_id)
    DO UPDATE SET status = 'accepted', is_friend = true;

    RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.reject_friend_request(p_follow_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'NOT_AUTHENTICATED';
    END IF;

    IF p_follow_id IS NULL THEN
        RAISE EXCEPTION 'INVALID_REQUEST';
    END IF;

    UPDATE public.follows
    SET status = 'rejected', is_friend = false
    WHERE id = p_follow_id
      AND followed_id = auth.uid()
      AND status = 'pending'
      AND is_friend = true;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'FRIEND_REQUEST_NOT_FOUND';
    END IF;

    RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.remove_friend(p_user uuid)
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

    IF p_user IS NULL OR p_user = v_user THEN
        RAISE EXCEPTION 'INVALID_TARGET';
    END IF;

    DELETE FROM public.follows
    WHERE is_friend = true
      AND (
        (follower_id = v_user AND followed_id = p_user)
        OR
        (follower_id = p_user AND followed_id = v_user)
      );

    RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.accept_friend_request(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.reject_friend_request(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.remove_friend(uuid) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.accept_friend_request(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reject_friend_request(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.remove_friend(uuid) TO authenticated;
