-- Commentaires sur les tâches d'espace.

CREATE TABLE IF NOT EXISTS public.community_space_task_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL REFERENCES public.community_space_tasks(id) ON DELETE CASCADE,
  group_id uuid NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS community_space_task_comments_task_idx
  ON public.community_space_task_comments (task_id, created_at);

ALTER TABLE public.community_space_task_comments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "space_task_comments_read" ON public.community_space_task_comments;
CREATE POLICY "space_task_comments_read"
  ON public.community_space_task_comments FOR SELECT TO authenticated
  USING (public.group_role(group_id) IS NOT NULL);

DROP POLICY IF EXISTS "space_task_comments_insert" ON public.community_space_task_comments;
CREATE POLICY "space_task_comments_insert"
  ON public.community_space_task_comments FOR INSERT TO authenticated
  WITH CHECK (
    author_id = auth.uid()
    AND public.group_role(group_id) IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.community_space_tasks t
      WHERE t.id = task_id AND t.group_id = community_space_task_comments.group_id
    )
  );

DROP POLICY IF EXISTS "space_task_comments_delete" ON public.community_space_task_comments;
CREATE POLICY "space_task_comments_delete"
  ON public.community_space_task_comments FOR DELETE TO authenticated
  USING (
    public.group_role(group_id) IS NOT NULL
    AND (
      author_id = auth.uid()
      OR public.group_role(group_id) IN ('owner', 'admin', 'moderator')
    )
  );

REVOKE ALL ON public.community_space_task_comments FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.community_space_task_comments TO authenticated;
