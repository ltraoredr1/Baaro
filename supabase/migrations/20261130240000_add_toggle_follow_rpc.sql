CREATE OR REPLACE FUNCTION public.toggle_follow(p_target uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_user uuid := auth.uid();
    v_relation public.follows%ROWTYPE;
BEGIN
    IF v_user IS NULL THEN
        RAISE EXCEPTION 'NOT_AUTHENTICATED';
    END IF;

    IF p_target IS NULL OR p_target = v_user THEN
        RAISE EXCEPTION 'INVALID_TARGET';
    END IF;

    SELECT *
    INTO v_relation
    FROM public.follows
    WHERE follower_id = v_user
      AND followed_id = p_target
    FOR UPDATE;

    IF FOUND THEN
        IF v_relation.is_friend OR v_relation.status = 'pending' THEN
            RAISE EXCEPTION 'FRIEND_RELATION_EXISTS';
        END IF;

        IF v_relation.status = 'accepted' THEN
            DELETE FROM public.follows
            WHERE id = v_relation.id
              AND follower_id = v_user
              AND is_friend = false;

            RETURN false;
        END IF;

        UPDATE public.follows
        SET status = 'accepted',
            is_friend = false
        WHERE id = v_relation.id
          AND follower_id = v_user;

        RETURN true;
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
        'accepted',
        false
    )
    ON CONFLICT (follower_id, followed_id) DO NOTHING;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'RELATION_ALREADY_EXISTS';
    END IF;

    RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.toggle_follow(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.toggle_follow(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
