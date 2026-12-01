-- BAARO — sérialise les actions sociales concurrentes et ferme la course avec les blocages.
BEGIN;

CREATE OR REPLACE FUNCTION public.send_friend_request(p_target uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_recent_count integer;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED'; END IF;
  IF p_target IS NULL THEN RAISE EXCEPTION 'INVALID_TARGET'; END IF;
  IF v_user = p_target THEN RAISE EXCEPTION 'CANNOT_FRIEND_SELF'; END IF;

  -- Même verrou que toggle_follow et le déclencheur de blocage.
  PERFORM pg_advisory_xact_lock(
    hashtext(least(v_user, p_target)::text || greatest(v_user, p_target)::text)
  );
  PERFORM pg_advisory_xact_lock(hashtext('friend-request:' || v_user::text));
  IF public.is_blocked(v_user, p_target) THEN RAISE EXCEPTION 'USER_BLOCKED'; END IF;

  IF EXISTS (
    SELECT 1 FROM public.follows
    WHERE follower_id = v_user AND followed_id = p_target
      AND is_friend AND status IN ('accepted', 'pending')
  ) THEN
    RETURN false;
  END IF;

  -- Une demande réciproque devient une amitié sans créer une seconde demande.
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

  DELETE FROM public.friend_request_send_limits
  WHERE sender_id = v_user AND sent_at < now() - interval '30 days';
  SELECT count(*) INTO v_recent_count
  FROM public.friend_request_send_limits
  WHERE sender_id = v_user AND sent_at > now() - interval '1 hour';
  IF v_recent_count >= 30 THEN RAISE EXCEPTION 'TOO_MANY_FRIEND_REQUESTS'; END IF;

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
  INSERT INTO public.friend_request_send_limits (sender_id, sent_at)
  VALUES (v_user, now());
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.toggle_follow(p_target uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_row public.follows%ROWTYPE;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED'; END IF;
  IF p_target IS NULL OR p_target = v_user THEN RAISE EXCEPTION 'INVALID_TARGET'; END IF;

  -- Verrouiller aussi les relations encore inexistantes évite les courses à l'insertion.
  PERFORM pg_advisory_xact_lock(
    hashtext(least(v_user, p_target)::text || greatest(v_user, p_target)::text)
  );
  IF public.is_blocked(v_user, p_target) THEN RAISE EXCEPTION 'USER_BLOCKED'; END IF;

  SELECT * INTO v_row
  FROM public.follows
  WHERE follower_id = v_user AND followed_id = p_target
  FOR UPDATE;
  IF FOUND THEN
    IF v_row.is_friend OR v_row.status = 'pending' THEN
      RAISE EXCEPTION 'FRIEND_RELATION_EXISTS';
    END IF;
    IF v_row.status = 'rejected' THEN
      UPDATE public.follows
      SET status = 'accepted', is_friend = false, was_following = false
      WHERE follower_id = v_user AND followed_id = p_target;
      RETURN true;
    END IF;
    DELETE FROM public.follows
    WHERE follower_id = v_user AND followed_id = p_target;
    RETURN false;
  END IF;

  INSERT INTO public.follows (follower_id, followed_id, status, is_friend)
  VALUES (v_user, p_target, 'accepted', false)
  ON CONFLICT (follower_id, followed_id) DO NOTHING;
  RETURN true;
END;
$$;

-- Le verrou partagé garantit qu'un blocage concurrent supprime toute relation
-- créée juste avant lui; une action arrivée après le blocage est refusée.
CREATE OR REPLACE FUNCTION public.cleanup_relations_after_block()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(
    hashtext(least(NEW.blocker_id, NEW.blocked_id)::text || greatest(NEW.blocker_id, NEW.blocked_id)::text)
  );
  DELETE FROM public.follows
  WHERE (follower_id = NEW.blocker_id AND followed_id = NEW.blocked_id)
     OR (follower_id = NEW.blocked_id AND followed_id = NEW.blocker_id);
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.send_friend_request(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_friend_request(uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.toggle_follow(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.toggle_follow(uuid) TO authenticated, service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
