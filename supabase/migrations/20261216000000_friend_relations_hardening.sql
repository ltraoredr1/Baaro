BEGIN;

-- Un utilisateur peut supprimer directement ses follows simples, mais les
-- demandes et amitiés doivent passer par les RPC qui restaurent les deux côtés.
DROP POLICY IF EXISTS "follows_owner_delete" ON public.follows;
CREATE POLICY "follows_owner_delete" ON public.follows
  FOR DELETE TO authenticated
  USING (
    follower_id = auth.uid()
    AND is_friend = false
    AND status = 'accepted'
  );

-- Bloquer quelqu'un rompt les relations existantes dans les deux sens.
CREATE OR REPLACE FUNCTION public.cleanup_relations_after_block()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  DELETE FROM public.follows
  WHERE (follower_id = NEW.blocker_id AND followed_id = NEW.blocked_id)
     OR (follower_id = NEW.blocked_id AND followed_id = NEW.blocker_id);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS user_blocks_cleanup_relations ON public.user_blocks;
CREATE TRIGGER user_blocks_cleanup_relations
  AFTER INSERT ON public.user_blocks
  FOR EACH ROW EXECUTE FUNCTION public.cleanup_relations_after_block();

-- Nettoie aussi les relations historiques créées avant la règle de blocage.
DELETE FROM public.follows f
USING public.user_blocks b
WHERE (f.follower_id = b.blocker_id AND f.followed_id = b.blocked_id)
   OR (f.follower_id = b.blocked_id AND f.followed_id = b.blocker_id);

-- Historique privé pour éviter de contourner la cadence en annulant les demandes.
CREATE TABLE IF NOT EXISTS public.friend_request_send_limits (
  sender_id uuid NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS friend_request_send_limits_sender_time_idx
  ON public.friend_request_send_limits (sender_id, sent_at DESC);
ALTER TABLE public.friend_request_send_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.friend_request_send_limits FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.friend_request_send_limits TO service_role;

CREATE OR REPLACE FUNCTION public.send_friend_request(p_target uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO public
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_recent_count integer;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED'; END IF;
  IF p_target IS NULL THEN RAISE EXCEPTION 'INVALID_TARGET'; END IF;
  IF v_user = p_target THEN RAISE EXCEPTION 'CANNOT_FRIEND_SELF'; END IF;
  IF public.is_blocked(v_user, p_target) THEN RAISE EXCEPTION 'USER_BLOCKED'; END IF;

  PERFORM pg_advisory_xact_lock(hashtext(least(v_user, p_target)::text || greatest(v_user, p_target)::text));
  PERFORM pg_advisory_xact_lock(hashtext('friend-request:' || v_user::text));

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

  DELETE FROM public.friend_request_send_limits
  WHERE sender_id = v_user AND sent_at < now() - interval '30 days';

  SELECT count(*) INTO v_recent_count
  FROM public.friend_request_send_limits
  WHERE sender_id = v_user AND sent_at > now() - interval '1 hour';

  IF v_recent_count >= 30 THEN
    RAISE EXCEPTION 'TOO_MANY_FRIEND_REQUESTS';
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

  INSERT INTO public.friend_request_send_limits (sender_id, sent_at)
  VALUES (v_user, now());

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.send_friend_request(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_friend_request(uuid) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
