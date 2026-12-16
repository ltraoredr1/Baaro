BEGIN;

-- Les publications respectent aussi les blocages, y compris via les RPC
-- de recherche qui utilisent can_view_post().
CREATE OR REPLACE FUNCTION public.can_view_post(
  p_author uuid,
  p_audience text
) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT
    (
      auth.uid() IS NULL
      OR NOT COALESCE(public.is_blocked(auth.uid(), p_author), false)
    )
    AND (
      p_audience = 'public'
      OR p_author = auth.uid()
      OR EXISTS (
        SELECT 1
        FROM public.creator_subscriptions
        WHERE creator_id = p_author
          AND subscriber_id = auth.uid()
          AND status = 'active'
          AND current_period_end > now()
      )
    );
$$;

-- Protection supplémentaire des stories contre les blocages réciproques.
DROP POLICY IF EXISTS stories_blocked_users_select ON public.stories;
CREATE POLICY stories_blocked_users_select
ON public.stories
AS RESTRICTIVE
FOR SELECT TO anon, authenticated
USING (
  auth.uid() IS NULL
  OR author_id = auth.uid()
  OR NOT COALESCE(public.is_blocked(auth.uid(), author_id), false)
);

-- Empêche les nouveaux messages privés entre comptes qui se bloquent.
CREATE OR REPLACE FUNCTION public.reject_blocked_private_message()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  uid uuid := auth.uid();
BEGIN
  IF uid IS NOT NULL
     AND NEW.sender_id = uid
     AND COALESCE(public.is_blocked(uid, NEW.recipient_id), false) THEN
    RAISE EXCEPTION 'USER_BLOCKED';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS messages_reject_blocked_users ON public.messages;
CREATE TRIGGER messages_reject_blocked_users
BEFORE INSERT ON public.messages
FOR EACH ROW
EXECUTE FUNCTION public.reject_blocked_private_message();

REVOKE ALL ON FUNCTION public.reject_blocked_private_message()
FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
