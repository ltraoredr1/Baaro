-- BAARO Spaces : robustesse (tâches orphelines, quota fichiers, index).

-- 1) Quota/lecture des fichiers par utilisateur.
CREATE INDEX IF NOT EXISTS community_space_files_uploader_created_idx
  ON public.community_space_files (uploaded_by, created_at DESC);

-- 2) Le garde de mise à jour accepte les nettoyages internes (départ d'un membre).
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

  IF current_setting('baaro.space_internal_cleanup', true) = '1' THEN
    RETURN NEW;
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

-- 3) Un membre qui quitte (ou est retiré) n'a plus de tâches attribuées.
CREATE OR REPLACE FUNCTION public.unassign_space_tasks_on_member_removal()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM set_config('baaro.space_internal_cleanup', '1', true);
  UPDATE public.community_space_tasks
  SET assigned_to = NULL
  WHERE group_id = OLD.group_id AND assigned_to = OLD.user_id;
  PERFORM set_config('baaro.space_internal_cleanup', '', true);
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS unassign_space_tasks_on_member_removal ON public.group_members;
CREATE TRIGGER unassign_space_tasks_on_member_removal
  AFTER DELETE ON public.group_members
  FOR EACH ROW EXECUTE FUNCTION public.unassign_space_tasks_on_member_removal();

-- 4) Fichiers enregistrés mais jamais joints à un message (pour un nettoyage planifié côté serveur).
CREATE OR REPLACE FUNCTION public.list_orphan_space_files(p_older_than interval DEFAULT interval '1 day', p_limit integer DEFAULT 200)
RETURNS TABLE (id uuid, object_key text)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT f.id, f.object_key
  FROM public.community_space_files f
  WHERE f.created_at < now() - p_older_than
    AND NOT EXISTS (SELECT 1 FROM public.channel_messages m WHERE m.file_id = f.id)
  ORDER BY f.created_at
  LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 200), 1000));
$$;
REVOKE ALL ON FUNCTION public.list_orphan_space_files(interval, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_orphan_space_files(interval, integer) TO service_role;
