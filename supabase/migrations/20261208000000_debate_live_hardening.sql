-- Débat/live : le lobby actif est visible aux utilisateurs connectés.
-- Les messages et profils restent protégés par leurs politiques propres.
DROP POLICY IF EXISTS debate_rooms_active_lobby_read ON public.debate_rooms;
CREATE POLICY debate_rooms_active_lobby_read
  ON public.debate_rooms
  FOR SELECT
  TO authenticated
  USING (status = 'active');

-- L’inscription des invités passe uniquement par la fonction contrôlée ci-dessous.
-- Le client peut créer/réactiver la ligne de l’hôte, et seulement quitter sa salle.
DROP POLICY IF EXISTS debate_participants_insert ON public.debate_participants;
CREATE POLICY debate_participants_insert
  ON public.debate_participants
  FOR INSERT
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.debate_rooms dr
      WHERE dr.id = debate_participants.room_id AND dr.host_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS debate_participants_update_own ON public.debate_participants;
CREATE POLICY debate_participants_update_own
  ON public.debate_participants
  FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (
    auth.uid() = user_id
    AND (
      left_at IS NOT NULL
      OR EXISTS (
        SELECT 1 FROM public.debate_rooms dr
        WHERE dr.id = debate_participants.room_id AND dr.host_id = auth.uid()
      )
    )
  );

-- Sérialise les admissions dans une salle pour que deux inscriptions
-- simultanées ne dépassent pas max_participants.
CREATE OR REPLACE FUNCTION public.join_debate_by_code(p_code text)
RETURNS public.debate_rooms
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_room public.debate_rooms;
  v_count integer;
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED';
  END IF;

  SELECT * INTO v_room
  FROM public.debate_rooms
  WHERE lower(trim(invite_code)) = lower(trim(p_code))
    AND status = 'active'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Aucun live actif avec ce code.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.debate_participants
    WHERE room_id = v_room.id AND user_id = v_user_id AND left_at IS NULL
  ) THEN
    SELECT count(*) INTO v_count
    FROM public.debate_participants
    WHERE room_id = v_room.id AND left_at IS NULL;

    IF v_count >= coalesce(v_room.max_participants, 12) THEN
      RAISE EXCEPTION 'Ce live est complet.';
    END IF;
  END IF;

  INSERT INTO public.debate_participants (room_id, user_id, joined_at, left_at)
  VALUES (v_room.id, v_user_id, now(), NULL)
  ON CONFLICT (room_id, user_id)
  DO UPDATE SET left_at = NULL, joined_at = now();

  RETURN v_room;
END;
$$;

-- Le salon se rafraîchit aussi quand une salle change d’état.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (
       SELECT 1 FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime'
         AND schemaname = 'public'
         AND tablename = 'debate_rooms'
     ) THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public.debate_rooms';
  END IF;
END;
$$;

-- On conserve l’historique consultable, mais aucune nouvelle contribution
-- ne peut être ajoutée après la fermeture de la salle. Les messages IA/système
-- passent par le serveur privilégié, pas par une écriture cliente falsifiable.
DROP POLICY IF EXISTS debate_messages_insert ON public.debate_messages;
CREATE POLICY debate_messages_insert
  ON public.debate_messages
  FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.debate_participants dp
      JOIN public.debate_rooms dr ON dr.id = dp.room_id
      WHERE dp.room_id = debate_messages.room_id
        AND dp.user_id = auth.uid()
        AND dr.status = 'active'
    )
    AND sender_type = 'user'
    AND sender_id = auth.uid()
  );
