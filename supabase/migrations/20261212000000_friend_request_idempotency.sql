-- Les appels répétés ne doivent pas déclencher de nouvelles notifications.
-- Retourne true seulement lorsqu'une demande est créée ou qu'une demande réciproque est acceptée.
BEGIN;

CREATE OR REPLACE FUNCTION public.send_friend_request(p_target uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_user uuid := auth.uid();
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED'; END IF;
  IF p_target IS NULL THEN RAISE EXCEPTION 'INVALID_TARGET'; END IF;
  IF v_user = p_target THEN RAISE EXCEPTION 'CANNOT_FRIEND_SELF'; END IF;
  IF public.is_blocked(v_user, p_target) THEN RAISE EXCEPTION 'USER_BLOCKED'; END IF;

  PERFORM pg_advisory_xact_lock(hashtext(least(v_user, p_target)::text || greatest(v_user, p_target)::text));

  IF EXISTS (
    SELECT 1 FROM public.follows
    WHERE follower_id = v_user AND followed_id = p_target
      AND is_friend AND status IN ('accepted', 'pending')
  ) THEN
    RETURN false;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.follows
    WHERE follower_id = p_target AND followed_id = v_user
      AND is_friend AND status = 'pending'
  ) THEN
    UPDATE public.follows
    SET status = 'accepted', was_following = false
    WHERE follower_id = p_target AND followed_id = v_user;

    INSERT INTO public.follows (follower_id, followed_id, status, is_friend)
    VALUES (v_user, p_target, 'accepted', true)
    ON CONFLICT (follower_id, followed_id)
    DO UPDATE SET status = 'accepted', is_friend = true, was_following = false;
    RETURN true;
  END IF;

  IF (
    SELECT count(*) FROM public.follows
    WHERE follower_id = v_user AND is_friend AND status = 'pending'
  ) >= 100 THEN
    RAISE EXCEPTION 'TOO_MANY_PENDING_REQUESTS';
  END IF;

  INSERT INTO public.follows AS f (follower_id, followed_id, status, is_friend)
  VALUES (v_user, p_target, 'pending', true)
  ON CONFLICT (follower_id, followed_id) DO UPDATE
  SET was_following = (f.status = 'accepted'), status = 'pending', is_friend = true;

  RETURN true;
END;
$$;

COMMIT;
