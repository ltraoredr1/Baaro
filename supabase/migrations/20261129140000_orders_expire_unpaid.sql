-- BAARO — Commandes non payées : le stock réservé est libéré après 30 min,
-- et un compte ne peut pas avoir plus de 5 commandes en attente.
-- ⚠️ NON TESTÉ. À essayer sur une branche / staging.
--
-- Problème : create_order_secure réserve le stock dès la commande « pending » ;
-- sans expiration ni limite, un compte pouvait vider le stock d'une boutique.
BEGIN;

-- 1. Annule les commandes en attente de paiement depuis trop longtemps
--    et restitue leur stock (une seule fois : la commande passe à « cancelled »).
CREATE OR REPLACE FUNCTION public.expire_stale_orders(p_minutes integer DEFAULT 30)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
BEGIN
  WITH stale AS (
    SELECT id FROM public.orders
    WHERE status = 'pending'
      AND payment_status IN ('pending', 'failed')
      AND created_at < now() - make_interval(mins => GREATEST(p_minutes, 5))
    FOR UPDATE SKIP LOCKED
  ), upd AS (
    UPDATE public.orders o
    SET status = 'cancelled', updated_at = now()
    FROM stale WHERE o.id = stale.id
    RETURNING o.id
  )
  UPDATE public.shop_products sp
  SET stock = sp.stock + oi.qty
  FROM (
    SELECT i.product_id, sum(i.quantity)::int AS qty
    FROM public.order_items i JOIN upd ON upd.id = i.order_id
    GROUP BY i.product_id
  ) oi
  WHERE oi.product_id = sp.id AND sp.type = 'produit' AND sp.stock IS NOT NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.expire_stale_orders(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.expire_stale_orders(integer) TO service_role;

-- 2. create_order_secure : expiration paresseuse + limite de commandes en attente.
--    (reprise à l'identique de 20261128150000, avec les deux ajouts marqués « AJOUT »)
CREATE OR REPLACE FUNCTION public.create_order_secure(
  p_shop_id uuid, p_buyer_id uuid, p_method text,
  p_notes text, p_dropoff_address text, p_items jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
declare
  v_uid uuid := auth.uid();
  v_order uuid;
  v_code text := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
  v_total numeric := 0;
  v_currency text;
  v_owner uuid;
  v_shop_name text;
  r record;
  prod public.shop_products;
begin
  if v_uid is null then raise exception 'NOT_AUTHENTICATED'; end if;
  if p_method not in ('pickup', 'delivery') then raise exception 'INVALID_METHOD'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'EMPTY_ORDER';
  end if;

  -- AJOUT : libère le stock des commandes abandonnées, puis limite les commandes ouvertes.
  perform public.expire_stale_orders(30);
  if (select count(*) from orders
      where buyer_id = v_uid and status = 'pending'
        and payment_status in ('pending', 'failed')) >= 5 then
    raise exception 'TOO_MANY_PENDING_ORDERS';
  end if;

  select s.owner_id, s.name into v_owner, v_shop_name from shops s
  where s.id = p_shop_id
    and public.shop_is_live(s.is_active, s.subscription_status, s.trial_ends_at, s.subscription_expires_at);
  if not found then raise exception 'SHOP_UNAVAILABLE'; end if;

  insert into orders (shop_id, buyer_id, method, status, total_amount, currency, notes, dropoff_address, pickup_code)
  values (p_shop_id, v_uid, p_method, 'pending', 0, 'XOF', p_notes, p_dropoff_address, v_code)
  returning id into v_order;

  for r in
    select (x->>'product_id')::uuid as product_id,
           least(100, sum(greatest(1, coalesce((x->>'quantity')::int, 1))))::int as qty
    from jsonb_array_elements(p_items) as x
    group by 1 order by 1
  loop
    select * into prod from shop_products
    where id = r.product_id and shop_id = p_shop_id
    for update;

    if not found or not prod.is_available then raise exception 'PRODUCT_UNAVAILABLE'; end if;
    if v_currency is not null and v_currency <> prod.currency then raise exception 'MIXED_CURRENCY'; end if;

    if prod.type = 'produit' and prod.stock is not null then
      if prod.stock < r.qty then raise exception 'OUT_OF_STOCK'; end if;
      update shop_products set stock = stock - r.qty where id = prod.id;
    end if;

    insert into order_items (order_id, product_id, name, quantity, unit_price, currency)
    values (v_order, prod.id, prod.name, r.qty, prod.price, prod.currency);

    v_total := v_total + prod.price * r.qty;
    v_currency := prod.currency;
  end loop;

  update orders set total_amount = v_total, currency = v_currency where id = v_order;

  if v_owner <> v_uid then
    insert into notifications (user_id, actor_id, type, message, source_id, idempotency_key)
    values (v_owner, v_uid, 'shop_order',
            'Nouvelle commande ' || v_total::text || ' ' || v_currency || ' — ' || v_shop_name,
            v_order, 'shop_order:' || v_order::text)
    on conflict (idempotency_key) do nothing;
  end if;

  return jsonb_build_object('order_id', v_order, 'pickup_code', v_code, 'total', v_total);
end;
$$;

-- 3. Nettoyage régulier si pg_cron est activé (sinon l'expiration se fait à chaque nouvelle commande).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('expire-stale-orders', '*/10 * * * *', 'select public.expire_stale_orders(30)');
  END IF;
END $$;

COMMIT;

-- RETOUR ARRIÈRE : ré-exécuter la définition de create_order_secure de
-- 20261128150000_shop_orders_stock_notifications.sql, puis
--   DROP FUNCTION public.expire_stale_orders(integer);
--   SELECT cron.unschedule('expire-stale-orders');   -- si pg_cron
