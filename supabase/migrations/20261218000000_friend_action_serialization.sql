-- BAARO : sérialisation des actions d'amitié concurrentes.
BEGIN;

CREATE OR REPLACE FUNCTION public.accept_friend_request(p_follow_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_follower uuid;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED'; END IF;

  SELECT follower_id INTO v_follower
  FROM public.follows
  WHERE id = p_follow_id
    AND followed_id = v_user
    AND is_friend
    AND status = 'pending';

  IF v_follower IS NULL THEN
    RAISE EXCEPTION 'FRIEND_REQUEST_NOT_FOUND';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtext(least(v_user, v_follower)::text || greatest(v_user, v_follower)::text)
  );

  IF public.is_blocked(v_user, v_follower) THEN
    RAISE EXCEPTION 'USER_BLOCKED';
  END IF;

  PERFORM 1
  FROM public.follows
  WHERE id = p_follow_id
    AND follower_id = v_follower
    AND followed_id = v_user
    AND is_friend
    AND status = 'pending'
  FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'FRIEND_REQUEST_NOT_FOUND'; END IF;

  UPDATE public.follows
  SET status = 'accepted', was_following = false
  WHERE id = p_follow_id;

  INSERT INTO public.follows (follower_id, followed_id, status, is_friend)
  VALUES (v_user, v_follower, 'accepted', true)
  ON CONFLICT (follower_id, followed_id)
  DO UPDATE SET status = 'accepted', is_friend = true, was_following = false;

  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.reject_friend_request(p_follow_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_follower uuid;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED'; END IF;

  SELECT follower_id INTO v_follower
  FROM public.follows
  WHERE id = p_follow_id
    AND followed_id = v_user
    AND is_friend
    AND status = 'pending';

  IF v_follower IS NULL THEN RAISE EXCEPTION 'FRIEND_REQUEST_NOT_FOUND'; END IF;

  PERFORM pg_advisory_xact_lock(
    hashtext(least(v_user, v_follower)::text || greatest(v_user, v_follower)::text)
  );

  PERFORM 1
  FROM public.follows
  WHERE id = p_follow_id
    AND follower_id = v_follower
    AND followed_id = v_user
    AND is_friend
    AND status = 'pending'
  FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'FRIEND_REQUEST_NOT_FOUND'; END IF;

  UPDATE public.follows
  SET status = 'accepted', is_friend = false, was_following = false
  WHERE id = p_follow_id AND was_following;

  IF NOT FOUND THEN
    DELETE FROM public.follows
    WHERE id = p_follow_id
      AND follower_id = v_follower
      AND followed_id = v_user
      AND is_friend
      AND status = 'pending';
    IF NOT FOUND THEN RAISE EXCEPTION 'FRIEND_REQUEST_NOT_FOUND'; END IF;
  END IF;

  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_friend_request(p_target uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_user uuid := auth.uid();
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED'; END IF;
  IF p_target IS NULL OR p_target = v_user THEN RAISE EXCEPTION 'INVALID_TARGET'; END IF;

  PERFORM pg_advisory_xact_lock(
    hashtext(least(v_user, p_target)::text || greatest(v_user, p_target)::text)
  );

  UPDATE public.follows
  SET status = 'accepted', is_friend = false, was_following = false
  WHERE follower_id = v_user
    AND followed_id = p_target
    AND is_friend
    AND status = 'pending'
    AND was_following;

  IF FOUND THEN RETURN true; END IF;

  DELETE FROM public.follows
  WHERE follower_id = v_user
    AND followed_id = p_target
    AND is_friend
    AND status = 'pending';

  IF NOT FOUND THEN RAISE EXCEPTION 'FRIEND_REQUEST_NOT_FOUND'; END IF;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.accept_friend_request(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_friend_request(uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.reject_friend_request(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reject_friend_request(uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.cancel_friend_request(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_friend_request(uuid) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
