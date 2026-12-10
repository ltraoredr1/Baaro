-- Restore and harden the database support required by BAARO Spaces.
-- Apply through the normal Supabase migration process before releasing the client UI.

ALTER TABLE public.community_events
  ADD COLUMN IF NOT EXISTS group_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.community_events'::regclass
      AND conname = 'community_events_group_id_fkey'
  ) THEN
    ALTER TABLE public.community_events
      ADD CONSTRAINT community_events_group_id_fkey
      FOREIGN KEY (group_id) REFERENCES public.groups(id) ON DELETE CASCADE;
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS community_events_group_starts_idx
  ON public.community_events (group_id, starts_at);

-- Replace baseline policies that would otherwise expose group events publicly.
DROP POLICY IF EXISTS "innovation_events_owner" ON public.community_events;
DROP POLICY IF EXISTS "innovation_events_public" ON public.community_events;
DROP POLICY IF EXISTS "space_events_manage" ON public.community_events;
DROP POLICY IF EXISTS "space_events_read" ON public.community_events;

CREATE POLICY "space_events_manage"
  ON public.community_events
  FOR ALL
  TO authenticated
  USING (
    (group_id IS NULL AND organizer_id = auth.uid())
    OR (
      group_id IS NOT NULL
      AND public.group_role(group_id) IN ('owner', 'admin', 'moderator')
    )
  )
  WITH CHECK (
    (group_id IS NULL AND organizer_id = auth.uid())
    OR (
      group_id IS NOT NULL
      AND public.group_role(group_id) IN ('owner', 'admin', 'moderator')
      AND organizer_id = auth.uid()
    )
  );

CREATE POLICY "space_events_read"
  ON public.community_events
  FOR SELECT
  USING (
    (
      group_id IS NULL
      AND (status IN ('published', 'finished') OR organizer_id = auth.uid())
    )
    OR (
      group_id IS NOT NULL
      AND (
        (status IN ('published', 'finished') AND public.group_role(group_id) IS NOT NULL)
        OR organizer_id = auth.uid()
      )
    )
  );

CREATE TABLE IF NOT EXISTS public.community_space_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
  description text CHECK (description IS NULL OR char_length(description) <= 1000),
  status text NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'in_progress', 'done')),
  due_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS community_space_tasks_group_created_idx
  ON public.community_space_tasks (group_id, created_at DESC);

ALTER TABLE public.community_space_tasks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "space_tasks_read_members" ON public.community_space_tasks;
DROP POLICY IF EXISTS "space_tasks_create_members" ON public.community_space_tasks;
DROP POLICY IF EXISTS "space_tasks_update_members" ON public.community_space_tasks;
DROP POLICY IF EXISTS "space_tasks_delete_author_or_admin" ON public.community_space_tasks;

CREATE POLICY "space_tasks_read_members"
  ON public.community_space_tasks
  FOR SELECT
  TO authenticated
  USING (public.group_role(group_id) IS NOT NULL);

CREATE POLICY "space_tasks_create_members"
  ON public.community_space_tasks
  FOR INSERT
  TO authenticated
  WITH CHECK (
    created_by = auth.uid()
    AND public.group_role(group_id) IS NOT NULL
  );

CREATE POLICY "space_tasks_update_members"
  ON public.community_space_tasks
  FOR UPDATE
  TO authenticated
  USING (public.group_role(group_id) IS NOT NULL)
  WITH CHECK (public.group_role(group_id) IS NOT NULL);

CREATE POLICY "space_tasks_delete_author_or_admin"
  ON public.community_space_tasks
  FOR DELETE
  TO authenticated
  USING (
    public.group_role(group_id) IS NOT NULL
    AND (
      created_by = auth.uid()
      OR public.group_role(group_id) IN ('owner', 'admin', 'moderator')
    )
  );

CREATE OR REPLACE FUNCTION public.guard_community_space_task_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.group_id IS DISTINCT FROM OLD.group_id
     OR NEW.created_by IS DISTINCT FROM OLD.created_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Identité de la tâche non modifiable';
  END IF;

  -- All current members may advance a task's status; only its author or a
  -- space manager may rewrite its title, description, or due date.
  IF auth.uid() IS NOT NULL
     AND OLD.created_by IS DISTINCT FROM auth.uid()
     AND public.group_role(OLD.group_id) NOT IN ('owner', 'admin', 'moderator')
     AND (
       NEW.title IS DISTINCT FROM OLD.title
       OR NEW.description IS DISTINCT FROM OLD.description
       OR NEW.due_at IS DISTINCT FROM OLD.due_at
     ) THEN
    RAISE EXCEPTION 'Modification de la tâche réservée à son auteur ou à un responsable';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_community_space_task_identity
  ON public.community_space_tasks;
DROP TRIGGER IF EXISTS guard_community_space_task_update
  ON public.community_space_tasks;
CREATE TRIGGER guard_community_space_task_update
  BEFORE UPDATE ON public.community_space_tasks
  FOR EACH ROW EXECUTE FUNCTION public.guard_community_space_task_update();

REVOKE ALL ON public.community_space_tasks FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE
  ON public.community_space_tasks TO authenticated;
