-- Notifications des tâches d'espace : attribution et échéance à moins de 24 h.

CREATE OR REPLACE FUNCTION public.notify_space_task_assigned()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor uuid := auth.uid();
BEGIN
  IF NEW.assigned_to IS NULL OR NEW.assigned_to IS NOT DISTINCT FROM v_actor THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.assigned_to IS NOT DISTINCT FROM OLD.assigned_to THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.notifications (user_id, actor_id, type, message, source_id, idempotency_key)
  VALUES (
    NEW.assigned_to,
    v_actor,
    'space_task_assigned',
    'Nouvelle tâche pour toi : « ' || left(NEW.title, 120) || ' »',
    NEW.id,
    'space-task-assigned:' || NEW.id::text || ':' || NEW.assigned_to::text || ':' ||
      floor(extract(epoch FROM clock_timestamp()))::bigint::text
  )
  ON CONFLICT (idempotency_key) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS notify_space_task_assigned ON public.community_space_tasks;
CREATE TRIGGER notify_space_task_assigned
  AFTER INSERT OR UPDATE OF assigned_to ON public.community_space_tasks
  FOR EACH ROW EXECUTE FUNCTION public.notify_space_task_assigned();

CREATE OR REPLACE FUNCTION public.process_space_task_due_reminders(p_limit integer DEFAULT 200)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row record;
  v_count integer := 0;
  v_inserted integer;
BEGIN
  FOR v_row IN
    SELECT t.id, t.title, t.assigned_to, t.due_at
    FROM public.community_space_tasks t
    WHERE t.status <> 'done'
      AND t.assigned_to IS NOT NULL
      AND t.due_at > now()
      AND t.due_at <= now() + interval '24 hours'
    ORDER BY t.due_at
    LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 200), 500))
  LOOP
    INSERT INTO public.notifications (user_id, actor_id, type, message, source_id, idempotency_key)
    VALUES (
      v_row.assigned_to,
      NULL,
      'space_task_due',
      'Échéance dans moins de 24 h : « ' || left(v_row.title, 120) || ' »',
      v_row.id,
      'space-task-due:' || v_row.id::text || ':' || v_row.assigned_to::text || ':' ||
        extract(epoch FROM v_row.due_at)::bigint::text
    )
    ON CONFLICT (idempotency_key) DO NOTHING;
    GET DIAGNOSTICS v_inserted = ROW_COUNT;
    v_count := v_count + v_inserted;
  END LOOP;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.process_space_task_due_reminders(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_space_task_due_reminders(integer) TO service_role;
