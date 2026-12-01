BEGIN;

-- Une ligne incohérente (conversation ne correspondant pas à ses deux membres)
-- ne doit jamais être visible à un utilisateur simplement cité comme expéditeur
-- ou destinataire.
DROP POLICY IF EXISTS "messages_participants_select" ON public.messages;
CREATE POLICY "messages_participants_select" ON public.messages
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1
    FROM public.conversations c
    WHERE c.id = messages.conversation_id
      AND auth.uid() IN (c.user1_id, c.user2_id)
      AND (
        (messages.sender_id = c.user1_id AND messages.recipient_id = c.user2_id)
        OR (messages.sender_id = c.user2_id AND messages.recipient_id = c.user1_id)
      )
  ));

-- L'UPDATE propriétaire ne suffit pas : il faut aussi vérifier la destination
-- de la réaction avant et après une modification.
DROP POLICY IF EXISTS "reactions_participant_update" ON public.message_reactions;
CREATE POLICY "reactions_participant_update" ON public.message_reactions
  AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (
    user_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.messages m
      WHERE m.id = message_reactions.message_id
        AND m.conversation_id = message_reactions.conversation_id
        AND auth.uid() IN (m.sender_id, m.recipient_id)
    )
  )
  WITH CHECK (
    user_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.messages m
      WHERE m.id = message_reactions.message_id
        AND m.conversation_id = message_reactions.conversation_id
        AND auth.uid() IN (m.sender_id, m.recipient_id)
    )
  );

-- Même contrôle pour déplacer une épingle vers un message hors conversation.
DROP POLICY IF EXISTS "pins_participant_update" ON public.message_pins;
CREATE POLICY "pins_participant_update" ON public.message_pins
  AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (
    pinned_by = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.messages m
      WHERE m.id = message_pins.message_id
        AND auth.uid() IN (m.sender_id, m.recipient_id)
    )
  )
  WITH CHECK (
    pinned_by = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.messages m
      WHERE m.id = message_pins.message_id
        AND auth.uid() IN (m.sender_id, m.recipient_id)
    )
  );

-- Journal de quota indépendant de la table messages : supprimer un message
-- n'efface pas le compteur. Il n'est accessible qu'à la fonction ci-dessous.
CREATE TABLE IF NOT EXISTS public.private_message_send_limits (
  sender_id uuid NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS private_message_send_limits_sender_time_idx
  ON public.private_message_send_limits (sender_id, sent_at DESC);
ALTER TABLE public.private_message_send_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.private_message_send_limits FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.private_message_send_limits TO service_role;

CREATE OR REPLACE FUNCTION public.enforce_private_message_rate_limit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  uid uuid := auth.uid();
  sent_count integer;
BEGIN
  -- Les jobs et écritures serveur authentifiés par service_role ne sont pas limités ici.
  IF uid IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.sender_id IS DISTINCT FROM uid THEN
    RAISE EXCEPTION 'MESSAGE_SENDER_MISMATCH' USING ERRCODE = '42501';
  END IF;

  -- Sérialise les insertions simultanées du même compte.
  PERFORM pg_advisory_xact_lock(hashtextextended(uid::text, 0));

  DELETE FROM public.private_message_send_limits
  WHERE sender_id = uid AND sent_at < now() - interval '1 day';

  SELECT count(*) INTO sent_count
  FROM public.private_message_send_limits
  WHERE sender_id = uid AND sent_at > now() - interval '10 seconds';

  IF sent_count >= 30 THEN
    RAISE EXCEPTION 'MESSAGE_RATE_LIMIT' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.private_message_send_limits (sender_id, sent_at)
  VALUES (uid, now());
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_private_message_rate_limit() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS private_messages_rate_limit ON public.messages;
CREATE TRIGGER private_messages_rate_limit
  BEFORE INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.enforce_private_message_rate_limit();

NOTIFY pgrst, 'reload schema';
COMMIT;
