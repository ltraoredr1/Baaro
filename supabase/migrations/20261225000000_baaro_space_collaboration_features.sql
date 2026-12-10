-- BAARO Spaces : tâches assignées, RSVP/rappels, épingles, recherche et fichiers privés.
-- Appliquer cette migration avant de déployer les composants clients.

-- 1) Tâches attribuables, priorisées et modifiables.
ALTER TABLE public.community_space_tasks
  ADD COLUMN IF NOT EXISTS assigned_to uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS priority text NOT NULL DEFAULT 'normal';

ALTER TABLE public.community_space_tasks
  DROP CONSTRAINT IF EXISTS community_space_tasks_priority_check;
ALTER TABLE public.community_space_tasks
  ADD CONSTRAINT community_space_tasks_priority_check
  CHECK (priority IN ('low', 'normal', 'high', 'urgent'));

CREATE INDEX IF NOT EXISTS community_space_tasks_assigned_idx
  ON public.community_space_tasks (assigned_to, group_id, status);

CREATE OR REPLACE FUNCTION public.guard_community_space_task_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_manager boolean;
  v_author boolean;
  v_assignee boolean;
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.group_id IS DISTINCT FROM OLD.group_id
     OR NEW.created_by IS DISTINCT FROM OLD.created_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Identité de la tâche non modifiable';
  END IF;

  v_manager := COALESCE(public.group_role(OLD.group_id) IN ('owner', 'admin', 'moderator'), false);
  v_author := OLD.created_by = v_uid;
  v_assignee := OLD.assigned_to = v_uid;

  IF v_uid IS NOT NULL AND NOT (v_manager OR v_author OR v_assignee)
     AND (
       NEW.title IS DISTINCT FROM OLD.title
       OR NEW.description IS DISTINCT FROM OLD.description
       OR NEW.due_at IS DISTINCT FROM OLD.due_at
       OR NEW.priority IS DISTINCT FROM OLD.priority
     ) THEN
    RAISE EXCEPTION 'Modification réservée à l’auteur, à la personne assignée ou à un responsable';
  END IF;

  IF v_uid IS NOT NULL AND NEW.assigned_to IS DISTINCT FROM OLD.assigned_to
     AND NOT (v_manager OR v_author) THEN
    RAISE EXCEPTION 'Seul l’auteur ou un responsable peut réattribuer la tâche';
  END IF;

  IF NEW.assigned_to IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.group_members gm
    WHERE gm.group_id = NEW.group_id AND gm.user_id = NEW.assigned_to
  ) AND NOT EXISTS (
    SELECT 1 FROM public.groups g
    WHERE g.id = NEW.group_id AND g.owner_id = NEW.assigned_to
  ) THEN
    RAISE EXCEPTION 'La personne assignée doit être membre de cet espace';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_community_space_task_update ON public.community_space_tasks;
CREATE TRIGGER guard_community_space_task_update
  BEFORE UPDATE ON public.community_space_tasks
  FOR EACH ROW EXECUTE FUNCTION public.guard_community_space_task_update();

DROP POLICY IF EXISTS "space_tasks_create_members" ON public.community_space_tasks;
CREATE POLICY "space_tasks_create_members"
  ON public.community_space_tasks FOR INSERT TO authenticated
  WITH CHECK (
    created_by = auth.uid()
    AND public.group_role(community_space_tasks.group_id) IS NOT NULL
    AND (
      community_space_tasks.assigned_to IS NULL
      OR EXISTS (SELECT 1 FROM public.group_members gm WHERE gm.group_id = community_space_tasks.group_id AND gm.user_id = community_space_tasks.assigned_to)
      OR EXISTS (SELECT 1 FROM public.groups g WHERE g.id = community_space_tasks.group_id AND g.owner_id = community_space_tasks.assigned_to)
    )
  );

-- 2) RSVP unifié et rappels persistés, envoyés par le worker push déjà présent.
DELETE FROM public.event_attendees a
USING public.event_attendees b
WHERE a.event_id = b.event_id
  AND a.user_id = b.user_id
  AND a.ctid < b.ctid;

CREATE UNIQUE INDEX IF NOT EXISTS event_attendees_event_user_uidx
  ON public.event_attendees (event_id, user_id);

CREATE TABLE IF NOT EXISTS public.community_event_reminders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.community_events(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  reminder_minutes integer NOT NULL CHECK (reminder_minutes IN (60, 1440)),
  event_starts_at timestamptz NOT NULL,
  deliver_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  UNIQUE (event_id, user_id, reminder_minutes, event_starts_at)
);

CREATE INDEX IF NOT EXISTS community_event_reminders_due_idx
  ON public.community_event_reminders (deliver_at, id)
  WHERE status = 'pending';
ALTER TABLE public.community_event_reminders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.community_event_reminders FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.community_event_reminders TO service_role;

CREATE OR REPLACE FUNCTION public.get_community_event_rsvp(p_event_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
DECLARE
  v_event public.community_events;
  v_uid uuid := auth.uid();
  v_result jsonb;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Non authentifié'; END IF;
  SELECT * INTO v_event FROM public.community_events WHERE id = p_event_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Événement introuvable'; END IF;
  IF v_event.group_id IS NOT NULL AND public.group_role(v_event.group_id) IS NULL THEN
    RAISE EXCEPTION 'Accès réservé aux membres de l’espace';
  END IF;
  IF v_event.group_id IS NULL AND v_event.status NOT IN ('published', 'finished')
     AND v_event.organizer_id <> v_uid THEN
    RAISE EXCEPTION 'Événement indisponible';
  END IF;

  SELECT jsonb_build_object(
    'going_count', count(*) FILTER (WHERE a.status = 'going'),
    'interested_count', count(*) FILTER (WHERE a.status = 'interested'),
    'my_status', (SELECT mine.status FROM public.event_attendees mine
                  WHERE mine.event_id = p_event_id AND mine.user_id = v_uid),
    'attendees', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'user_id', attendee.user_id,
        'status', attendee.status,
        'display_name', COALESCE(profile.display_name, 'Membre'),
        'handle', profile.handle
      ) ORDER BY attendee.created_at ASC)
      FROM public.event_attendees attendee
      LEFT JOIN public.profiles profile ON profile.id = attendee.user_id
      WHERE attendee.event_id = p_event_id AND attendee.status IN ('going', 'interested')
    ), '[]'::jsonb)
  ) INTO v_result
  FROM public.event_attendees a
  WHERE a.event_id = p_event_id;

  RETURN COALESCE(v_result, jsonb_build_object(
    'going_count', 0, 'interested_count', 0, 'my_status', NULL, 'attendees', '[]'::jsonb
  ));
END;
$$;

CREATE OR REPLACE FUNCTION public.set_community_event_rsvp(p_event_id uuid, p_status text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_event public.community_events;
  v_going integer;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Non authentifié'; END IF;
  IF p_status NOT IN ('going', 'interested', 'cancelled') THEN
    RAISE EXCEPTION 'Statut de participation invalide';
  END IF;
  SELECT * INTO v_event FROM public.community_events WHERE id = p_event_id FOR UPDATE;
  IF NOT FOUND OR v_event.status <> 'published' OR v_event.starts_at <= now() THEN
    RAISE EXCEPTION 'Les inscriptions à cet événement sont closes';
  END IF;
  IF v_event.group_id IS NOT NULL AND public.group_role(v_event.group_id) IS NULL THEN
    RAISE EXCEPTION 'Accès réservé aux membres de l’espace';
  END IF;
  IF p_status = 'going' AND COALESCE(v_event.ticket_price_minor, 0) > 0
     AND v_event.organizer_id <> v_uid
     AND NOT EXISTS (
       SELECT 1 FROM public.live_tickets t
       WHERE t.event_id = p_event_id AND t.buyer_id = v_uid AND t.status = 'paid'
     ) THEN
    RAISE EXCEPTION 'TICKET_REQUIRED';
  END IF;

  IF p_status = 'going' AND v_event.capacity IS NOT NULL THEN
    SELECT count(*)::integer INTO v_going FROM public.event_attendees
    WHERE event_id = p_event_id AND status = 'going' AND user_id <> v_uid;
    IF v_going >= v_event.capacity THEN RAISE EXCEPTION 'Événement complet'; END IF;
  END IF;

  INSERT INTO public.event_attendees (event_id, user_id, status)
  VALUES (p_event_id, v_uid, p_status)
  ON CONFLICT (event_id, user_id)
  DO UPDATE SET status = EXCLUDED.status, created_at = now();

  UPDATE public.community_event_reminders
  SET status = 'cancelled'
  WHERE event_id = p_event_id AND user_id = v_uid AND status = 'pending';

  IF p_status = 'going' THEN
    INSERT INTO public.community_event_reminders
      (event_id, user_id, reminder_minutes, event_starts_at, deliver_at)
    SELECT p_event_id, v_uid, reminder_minutes, v_event.starts_at,
           v_event.starts_at - make_interval(mins => reminder_minutes)
    FROM (VALUES (1440), (60)) AS reminders(reminder_minutes)
    WHERE v_event.starts_at - make_interval(mins => reminder_minutes) > now()
    ON CONFLICT (event_id, user_id, reminder_minutes, event_starts_at)
    DO UPDATE SET status = 'pending', deliver_at = EXCLUDED.deliver_at, sent_at = NULL;
  END IF;

  RETURN public.get_community_event_rsvp(p_event_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.sync_community_event_reminders()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.starts_at IS DISTINCT FROM OLD.starts_at OR NEW.status IS DISTINCT FROM OLD.status THEN
    UPDATE public.community_event_reminders
    SET status = 'cancelled'
    WHERE event_id = NEW.id AND status = 'pending';

    IF NEW.status = 'published' AND NEW.starts_at > now() THEN
      INSERT INTO public.community_event_reminders
        (event_id, user_id, reminder_minutes, event_starts_at, deliver_at)
      SELECT NEW.id, attendee.user_id, reminders.reminder_minutes, NEW.starts_at,
             NEW.starts_at - make_interval(mins => reminders.reminder_minutes)
      FROM public.event_attendees attendee
      CROSS JOIN (VALUES (1440), (60)) AS reminders(reminder_minutes)
      WHERE attendee.event_id = NEW.id AND attendee.status = 'going'
        AND NEW.starts_at - make_interval(mins => reminders.reminder_minutes) > now()
      ON CONFLICT (event_id, user_id, reminder_minutes, event_starts_at)
      DO UPDATE SET status = 'pending', deliver_at = EXCLUDED.deliver_at, sent_at = NULL;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS sync_community_event_reminders ON public.community_events;
CREATE TRIGGER sync_community_event_reminders
  AFTER UPDATE OF starts_at, status ON public.community_events
  FOR EACH ROW EXECUTE FUNCTION public.sync_community_event_reminders();

CREATE OR REPLACE FUNCTION public.process_community_event_reminders(p_limit integer DEFAULT 100)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row record;
  v_count integer := 0;
BEGIN
  FOR v_row IN
    SELECT r.id, r.event_id, r.user_id, r.reminder_minutes, r.event_starts_at,
           e.title, e.group_id, e.organizer_id
    FROM public.community_event_reminders r
    JOIN public.community_events e ON e.id = r.event_id
    JOIN public.event_attendees a ON a.event_id = r.event_id AND a.user_id = r.user_id AND a.status = 'going'
    WHERE r.status = 'pending'
      AND r.deliver_at <= now()
      AND e.status = 'published'
      AND e.starts_at = r.event_starts_at
      AND (
        e.group_id IS NULL
        OR e.organizer_id = r.user_id
        OR EXISTS (SELECT 1 FROM public.groups g WHERE g.id = e.group_id AND g.owner_id = r.user_id)
        OR EXISTS (SELECT 1 FROM public.group_members gm WHERE gm.group_id = e.group_id AND gm.user_id = r.user_id)
      )
    ORDER BY r.deliver_at, r.id
    FOR UPDATE OF r SKIP LOCKED
    LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 100), 500))
  LOOP
    INSERT INTO public.notifications
      (user_id, actor_id, type, message, source_id, idempotency_key)
    VALUES (
      v_row.user_id,
      NULL,
      'event_reminder',
      'Rappel : « ' || left(v_row.title, 120) || ' » commence dans ' ||
        CASE WHEN v_row.reminder_minutes = 60 THEN '1 heure.' ELSE '24 heures.' END,
      v_row.event_id,
      'community-event-reminder:' || v_row.event_id::text || ':' || v_row.user_id::text || ':' ||
        v_row.reminder_minutes::text || ':' || extract(epoch FROM v_row.event_starts_at)::bigint::text
    )
    ON CONFLICT (idempotency_key) DO NOTHING;

    UPDATE public.community_event_reminders
    SET status = 'sent', sent_at = now()
    WHERE id = v_row.id;
    v_count := v_count + 1;
  END LOOP;

  UPDATE public.community_event_reminders r
  SET status = 'cancelled'
  WHERE r.status = 'pending'
    AND r.deliver_at <= now()
    AND NOT EXISTS (
      SELECT 1 FROM public.community_events e
      JOIN public.event_attendees a ON a.event_id = e.id AND a.user_id = r.user_id AND a.status = 'going'
      WHERE e.id = r.event_id AND e.status = 'published' AND e.starts_at = r.event_starts_at
        AND (e.group_id IS NULL OR e.organizer_id = r.user_id
          OR EXISTS (SELECT 1 FROM public.groups g WHERE g.id = e.group_id AND g.owner_id = r.user_id)
          OR EXISTS (SELECT 1 FROM public.group_members gm WHERE gm.group_id = e.group_id AND gm.user_id = r.user_id))
    );

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.get_community_event_rsvp(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_community_event_rsvp(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.process_community_event_reminders(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_community_event_rsvp(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_community_event_rsvp(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.process_community_event_reminders(integer) TO service_role;

-- 3) Épingles d’annonces réservées aux responsables et aux membres de l’espace.
CREATE TABLE IF NOT EXISTS public.community_message_pins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  channel_id uuid NOT NULL REFERENCES public.channels(id) ON DELETE CASCADE,
  message_id uuid NOT NULL UNIQUE REFERENCES public.channel_messages(id) ON DELETE CASCADE,
  pinned_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  pinned_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS community_message_pins_channel_idx
  ON public.community_message_pins (channel_id, pinned_at DESC);
ALTER TABLE public.community_message_pins ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "space_pins_read_members" ON public.community_message_pins;
CREATE POLICY "space_pins_read_members"
  ON public.community_message_pins FOR SELECT TO authenticated
  USING (public.group_role(group_id) IS NOT NULL);
REVOKE ALL ON public.community_message_pins FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.community_message_pins TO authenticated;

CREATE OR REPLACE FUNCTION public.set_community_message_pin(p_message_id uuid, p_pinned boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_group_id uuid;
  v_channel_id uuid;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Non authentifié'; END IF;
  SELECT c.group_id, c.id INTO v_group_id, v_channel_id
  FROM public.channel_messages m
  JOIN public.channels c ON c.id = m.channel_id
  WHERE m.id = p_message_id;
  IF v_group_id IS NULL THEN RAISE EXCEPTION 'Message introuvable'; END IF;
  IF NOT COALESCE(public.group_role(v_group_id) IN ('owner', 'admin', 'moderator'), false) THEN
    RAISE EXCEPTION 'Épingler une annonce est réservé aux responsables';
  END IF;

  IF p_pinned THEN
    IF NOT EXISTS (SELECT 1 FROM public.community_message_pins WHERE message_id = p_message_id)
       AND (SELECT count(*) FROM public.community_message_pins WHERE group_id = v_group_id) >= 20 THEN
      RAISE EXCEPTION 'Maximum de 20 annonces épinglées par espace';
    END IF;
    INSERT INTO public.community_message_pins (group_id, channel_id, message_id, pinned_by)
    VALUES (v_group_id, v_channel_id, p_message_id, v_uid)
    ON CONFLICT (message_id) DO UPDATE SET pinned_by = EXCLUDED.pinned_by, pinned_at = now();
  ELSE
    DELETE FROM public.community_message_pins
    WHERE message_id = p_message_id AND group_id = v_group_id;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.set_community_message_pin(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_community_message_pin(uuid, boolean) TO authenticated;

-- 4) Fichiers sans URL publique : les fichiers sont dans un bucket R2 privé.
CREATE TABLE IF NOT EXISTS public.community_space_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  channel_id uuid NOT NULL REFERENCES public.channels(id) ON DELETE CASCADE,
  uploaded_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  object_key text NOT NULL UNIQUE,
  file_name text NOT NULL CHECK (char_length(file_name) BETWEEN 1 AND 255),
  mime_type text NOT NULL CHECK (char_length(mime_type) <= 120),
  byte_size bigint NOT NULL CHECK (byte_size BETWEEN 1 AND 26214400),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS community_space_files_group_created_idx
  ON public.community_space_files (group_id, created_at DESC);
ALTER TABLE public.community_space_files ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "space_files_read_members" ON public.community_space_files;
  CREATE POLICY "space_files_read_members"
  ON public.community_space_files FOR SELECT TO authenticated
  USING (
    public.group_role(community_space_files.group_id) IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.channels c
      WHERE c.id = community_space_files.channel_id
        AND c.group_id = community_space_files.group_id
    )
  );
REVOKE ALL ON public.community_space_files FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.community_space_files TO authenticated;

ALTER TABLE public.channel_messages
  ADD COLUMN IF NOT EXISTS client_message_id uuid,
  ADD COLUMN IF NOT EXISTS message_type text NOT NULL DEFAULT 'text',
  ADD COLUMN IF NOT EXISTS file_id uuid;

ALTER TABLE public.channel_messages
  DROP CONSTRAINT IF EXISTS channel_messages_message_type_check;
ALTER TABLE public.channel_messages
  ADD CONSTRAINT channel_messages_message_type_check
  CHECK (message_type IN ('text', 'file'));

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.channel_messages'::regclass
      AND conname = 'channel_messages_file_id_fkey'
  ) THEN
    ALTER TABLE public.channel_messages
      ADD CONSTRAINT channel_messages_file_id_fkey
      FOREIGN KEY (file_id) REFERENCES public.community_space_files(id) ON DELETE SET NULL;
  END IF;
END;
$$;
CREATE UNIQUE INDEX IF NOT EXISTS channel_messages_client_id_uidx
  ON public.channel_messages (channel_id, sender_id, client_message_id);
CREATE INDEX IF NOT EXISTS channel_messages_file_id_idx
  ON public.channel_messages (file_id) WHERE file_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.validate_community_space_file_message()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.file_id IS NULL THEN
    IF NEW.message_type = 'file' THEN RAISE EXCEPTION 'Fichier de message manquant'; END IF;
    RETURN NEW;
  END IF;
  IF NEW.message_type <> 'file' OR NOT EXISTS (
    SELECT 1
    FROM public.community_space_files f
    JOIN public.channels c ON c.id = NEW.channel_id
    WHERE f.id = NEW.file_id AND f.channel_id = NEW.channel_id
      AND f.group_id = c.group_id AND f.uploaded_by = NEW.sender_id
  ) THEN
    RAISE EXCEPTION 'Fichier invalide ou hors de cet espace';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS validate_community_space_file_message ON public.channel_messages;
CREATE TRIGGER validate_community_space_file_message
  BEFORE INSERT OR UPDATE OF channel_id, sender_id, message_type, file_id
  ON public.channel_messages
  FOR EACH ROW EXECUTE FUNCTION public.validate_community_space_file_message();

-- 5) Recherche serveur limitée aux contenus visibles du membre courant.
CREATE OR REPLACE FUNCTION public.search_community_space(p_group_id uuid, p_query text)
RETURNS TABLE (
  kind text,
  entity_id uuid,
  title text,
  snippet text,
  channel_id uuid,
  created_at timestamptz,
  handle text
)
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
DECLARE
  v_query text := lower(trim(coalesce(p_query, '')));
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Non authentifié'; END IF;
  IF public.group_role(p_group_id) IS NULL THEN RAISE EXCEPTION 'Accès réservé aux membres'; END IF;
  IF char_length(v_query) < 2 OR char_length(v_query) > 80 THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT matches.kind, matches.entity_id, matches.title, matches.snippet,
         matches.channel_id, matches.created_at, matches.handle
  FROM (
    SELECT 'message'::text AS kind, m.id AS entity_id,
           COALESCE(NULLIF(p.display_name, ''), 'Membre')::text AS title,
           left(m.text, 260)::text AS snippet, m.channel_id,
           m.created_at, NULL::text AS handle
    FROM public.channel_messages m
    JOIN public.channels c ON c.id = m.channel_id AND c.group_id = p_group_id
    LEFT JOIN public.profiles p ON p.id = m.sender_id
    WHERE position(v_query IN lower(m.text)) > 0
      AND m.text NOT LIKE '[baaro-ephemeral-voice:v1]%'

    UNION ALL

    SELECT 'task'::text, t.id, t.title::text,
           left(coalesce(t.description, ''), 260)::text, NULL::uuid,
           t.created_at, NULL::text
    FROM public.community_space_tasks t
    WHERE t.group_id = p_group_id
      AND (position(v_query IN lower(t.title)) > 0 OR position(v_query IN lower(coalesce(t.description, ''))) > 0)

    UNION ALL

    SELECT 'event'::text, e.id, e.title::text,
           left(coalesce(e.description, e.location, ''), 260)::text, NULL::uuid,
           e.created_at, NULL::text
    FROM public.community_events e
    WHERE e.group_id = p_group_id AND e.status IN ('published', 'finished')
      AND (position(v_query IN lower(e.title)) > 0
        OR position(v_query IN lower(coalesce(e.description, ''))) > 0
        OR position(v_query IN lower(coalesce(e.location, ''))) > 0)

    UNION ALL

    SELECT 'member'::text, p.id, COALESCE(NULLIF(p.display_name, ''), p.handle)::text,
           ('@' || p.handle)::text, NULL::uuid, NULL::timestamptz, p.handle::text
    FROM public.group_members gm
    JOIN public.profiles p ON p.id = gm.user_id
    WHERE gm.group_id = p_group_id
      AND (position(v_query IN lower(p.handle)) > 0 OR position(v_query IN lower(p.display_name)) > 0)
  ) AS matches
  ORDER BY matches.created_at DESC NULLS LAST
  LIMIT 80;
END;
$$;
REVOKE ALL ON FUNCTION public.search_community_space(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.search_community_space(uuid, text) TO authenticated;
