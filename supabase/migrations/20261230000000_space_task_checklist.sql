-- Sous-tâches (checklist) et date de fin des tâches d'espace.

ALTER TABLE public.community_space_tasks
  ADD COLUMN IF NOT EXISTS checklist jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS completed_at timestamptz;

ALTER TABLE public.community_space_tasks
  DROP CONSTRAINT IF EXISTS community_space_tasks_checklist_check;
ALTER TABLE public.community_space_tasks
  ADD CONSTRAINT community_space_tasks_checklist_check
  CHECK (jsonb_typeof(checklist) = 'array' AND jsonb_array_length(checklist) <= 20);

CREATE OR REPLACE FUNCTION public.guard_community_space_task_checklist()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item jsonb;
  v_uid uuid := auth.uid();
BEGIN
  FOR v_item IN SELECT * FROM jsonb_array_elements(NEW.checklist) LOOP
    IF jsonb_typeof(v_item) <> 'object'
       OR jsonb_typeof(v_item -> 'text') IS DISTINCT FROM 'string'
       OR char_length(btrim(v_item ->> 'text')) NOT BETWEEN 1 AND 120
       OR jsonb_typeof(v_item -> 'done') IS DISTINCT FROM 'boolean' THEN
      RAISE EXCEPTION 'Sous-tâche invalide';
    END IF;
  END LOOP;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.checklist IS DISTINCT FROM OLD.checklist
       AND v_uid IS NOT NULL
       AND current_setting('baaro.space_internal_cleanup', true) IS DISTINCT FROM '1'
       AND NOT (
         OLD.created_by = v_uid
         OR OLD.assigned_to = v_uid
         OR COALESCE(public.group_role(OLD.group_id) IN ('owner', 'admin', 'moderator'), false)
       ) THEN
      RAISE EXCEPTION 'Modification réservée à l’auteur, à la personne assignée ou à un responsable';
    END IF;

    IF NEW.status IS DISTINCT FROM OLD.status THEN
      NEW.completed_at := CASE WHEN NEW.status = 'done' THEN now() ELSE NULL END;
    END IF;
  ELSE
    NEW.completed_at := CASE WHEN NEW.status = 'done' THEN now() ELSE NULL END;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_community_space_task_checklist ON public.community_space_tasks;
CREATE TRIGGER guard_community_space_task_checklist
  BEFORE INSERT OR UPDATE ON public.community_space_tasks
  FOR EACH ROW EXECUTE FUNCTION public.guard_community_space_task_checklist();
