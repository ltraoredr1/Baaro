-- Seul l'auteur d'un abonnement peut supprimer sa propre ligne.
-- Les demandes d'amis et suppressions d'amitié passent par leurs RPC sécurisées.

DROP POLICY IF EXISTS "follows_delete" ON public.follows;
DROP POLICY IF EXISTS "follows_owner_delete" ON public.follows;

CREATE POLICY "follows_owner_delete"
ON public.follows
FOR DELETE
TO authenticated
USING (follower_id = (SELECT auth.uid()));
