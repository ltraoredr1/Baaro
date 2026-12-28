BEGIN;

CREATE OR REPLACE FUNCTION public.list_my_block_relations()
RETURNS TABLE (other_user_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
SET row_security = off
AS $$
  SELECT DISTINCT
    CASE
      WHEN b.blocker_id = auth.uid() THEN b.blocked_id
      ELSE b.blocker_id
    END
  FROM public.user_blocks b
  WHERE auth.uid() IS NOT NULL
    AND (
      b.blocker_id = auth.uid()
      OR b.blocked_id = auth.uid()
    );
$$;

REVOKE ALL ON FUNCTION public.list_my_block_relations()
FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.list_my_block_relations()
TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
