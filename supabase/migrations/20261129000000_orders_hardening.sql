-- BAARO — Verrouillage des commandes (ré-audit du 2026-11-29)
-- ⚠️ NON TESTÉ. À essayer d'abord sur une branche / un environnement de staging.
--
-- Problème : `orders_owner` (FOR ALL, sans WITH CHECK) + GRANT ALL permettent à
-- l'acheteur de modifier directement SA commande (total_amount, payment_status,
-- status…) et d'insérer ses propres order_items. Le montant encaissé
-- (api/payments.js:213) et vérifié par le webhook vient de orders.total_amount.
--
-- Vérifié dans src/ : le client ne fait que des SELECT sur orders / order_items ;
-- les écritures passent par les RPC SECURITY DEFINER (create_order_secure,
-- cancel_order_secure, update_order_status_secure) et par l'API (service_role).
BEGIN;

DROP POLICY IF EXISTS "orders_owner" ON public.orders;
DROP POLICY IF EXISTS "order_items_insert_buyer" ON public.order_items;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.orders FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.order_items FROM anon, authenticated;

COMMIT;

-- Lecture conservée : orders_admin_read (acheteur, vendeur, admin),
-- order_items_buyer / order_items_select_parties.
--
-- Vérification (dans une transaction, puis ROLLBACK) :
--   SET LOCAL ROLE authenticated;
--   SET LOCAL request.jwt.claim.sub = '<uuid d''un acheteur>';
--   UPDATE public.orders SET total_amount = 1 WHERE buyer_id = '<uuid>';  -- ERREUR : permission denied
--
-- Retour arrière :
--   CREATE POLICY "orders_owner" ON public.orders USING (auth.uid() = buyer_id);
--   CREATE POLICY "order_items_insert_buyer" ON public.order_items FOR INSERT
--     WITH CHECK (EXISTS (SELECT 1 FROM public.orders o WHERE o.id = order_items.order_id AND o.buyer_id = auth.uid()));
--   GRANT INSERT, UPDATE, DELETE ON public.orders, public.order_items TO authenticated;
