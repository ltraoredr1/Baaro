-- Notifie l'auteur et la personne assignée d'une tâche lorsqu'un commentaire est ajouté.

CREATE OR REPLACE FUNCTION public.notify_space_task_comment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_task public.community_space_tasks;
  v_user uuid;
BEGIN
  SELECT * INTO v_task FROM public.community_space_tasks WHERE id = NEW.task_id;
  IF NOT FOUND THEN RETURN NEW; END IF;

  FOR v_user IN
    SELECT DISTINCT u FROM unnest(ARRAY[v_task.assigned_to, v_task.created_by]) AS u
    WHERE u IS NOT NULL AND u <> NEW.author_id
  LOOP
    INSERT INTO public.notifications (user_id, actor_id, type, message, source_id, idempotency_key)
    VALUES (
      v_user,
      NEW.author_id,
      'space_task_comment',
      'Nouveau commentaire sur « ' || left(v_task.title, 100) || ' » : ' || left(NEW.body, 120),
      v_task.id,
      'space-task-comment:' || NEW.id::text || ':' || v_user::text
    )
    ON CONFLICT (idempotency_key) DO NOTHING;
  END LOOP;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS notify_space_task_comment ON public.community_space_task_comments;
CREATE TRIGGER notify_space_task_comment
  AFTER INSERT ON public.community_space_task_comments
  FOR EACH ROW EXECUTE FUNCTION public.notify_space_task_comment();
