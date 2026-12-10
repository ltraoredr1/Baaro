-- Pièce jointe (fichier privé) sur les tâches d'espace.

ALTER TABLE public.community_space_tasks
  ADD COLUMN IF NOT EXISTS file_id uuid REFERENCES public.community_space_files(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS community_space_tasks_file_idx
  ON public.community_space_tasks (file_id) WHERE file_id IS NOT NULL;

-- Le fichier doit appartenir au même espace et avoir été envoyé par l'auteur de l'action.
CREATE OR REPLACE FUNCTION public.validate_community_space_task_file()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.file_id IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.file_id IS NOT DISTINCT FROM OLD.file_id THEN RETURN NEW; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.community_space_files f
    WHERE f.id = NEW.file_id
      AND f.group_id = NEW.group_id
      AND (auth.uid() IS NULL OR f.uploaded_by = auth.uid())
  ) THEN
    RAISE EXCEPTION 'Fichier invalide ou hors de cet espace';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS validate_community_space_task_file ON public.community_space_tasks;
CREATE TRIGGER validate_community_space_task_file
  BEFORE INSERT OR UPDATE OF file_id ON public.community_space_tasks
  FOR EACH ROW EXECUTE FUNCTION public.validate_community_space_task_file();

-- Garde de mise à jour : le fichier suit les mêmes droits que le titre ou la description.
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
       OR NEW.file_id IS DISTINCT FROM OLD.file_id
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

-- Les fichiers joints à une tâche ne sont plus considérés comme orphelins.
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
    AND NOT EXISTS (SELECT 1 FROM public.community_space_tasks t WHERE t.file_id = f.id)
  ORDER BY f.created_at
  LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 200), 1000));
$$;
REVOKE ALL ON FUNCTION public.list_orphan_space_files(interval, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_orphan_space_files(interval, integer) TO service_role;
