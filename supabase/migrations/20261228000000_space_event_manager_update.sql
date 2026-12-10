-- Les responsables d'un espace peuvent modifier/annuler les événements de l'espace,
-- même s'ils n'en sont pas l'organisateur (l'ancienne politique l'empêchait).

DROP POLICY IF EXISTS "space_events_update_managers" ON public.community_events;
CREATE POLICY "space_events_update_managers"
  ON public.community_events
  FOR UPDATE
  TO authenticated
  USING (
    group_id IS NOT NULL
    AND public.group_role(group_id) IN ('owner', 'admin', 'moderator')
  )
  WITH CHECK (
    group_id IS NOT NULL
    AND public.group_role(group_id) IN ('owner', 'admin', 'moderator')
  );

CREATE OR REPLACE FUNCTION public.guard_community_event_identity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.group_id IS DISTINCT FROM OLD.group_id
     OR NEW.organizer_id IS DISTINCT FROM OLD.organizer_id
     OR NEW.ticket_price_minor IS DISTINCT FROM OLD.ticket_price_minor THEN
    RAISE EXCEPTION 'Espace, organisateur et prix du billet non modifiables';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_community_event_identity ON public.community_events;
CREATE TRIGGER guard_community_event_identity
  BEFORE UPDATE ON public.community_events
  FOR EACH ROW EXECUTE FUNCTION public.guard_community_event_identity();
