-- Boutique : réservation de stock, code retrait, annulation, notification vendeur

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

  select s.owner_id, s.name into v_owner, v_shop_name from shops s
  where s.id = p_shop_id
    and public.shop_is_live(s.is_active, s.subscription_status, s.trial_ends_at, s.subscription_expires_at);
  if not found then raise exception 'SHOP_UNAVAILABLE'; end if;

  insert into orders (shop_id, buyer_id, method, status, total_amount, currency, notes, dropoff_address, pickup_code)
  values (p_shop_id, v_uid, p_method, 'pending', 0, 'XOF', p_notes, p_dropoff_address, v_code)
  returning id into v_order;

  -- Lignes regroupées par produit et verrouillées dans un ordre fixe (évite les interblocages)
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

    -- Réservation du stock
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

-- Annulation : l'acheteur seulement avant expédition ; le stock est restitué une seule fois
CREATE OR REPLACE FUNCTION public.cancel_order_secure(p_order_id uuid, p_reason text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
declare
  v_order public.orders;
  v_uid uuid := auth.uid();
  v_owner uuid;
  v_is_admin boolean;
begin
  if v_uid is null then raise exception 'NOT_AUTHENTICATED'; end if;
  select * into v_order from orders where id = p_order_id for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;

  select owner_id into v_owner from shops where id = v_order.shop_id;
  v_is_admin := exists (select 1 from profiles where id = v_uid and is_admin = true);

  if v_order.buyer_id <> v_uid and v_owner is distinct from v_uid and not v_is_admin then
    raise exception 'NOT_AUTHORIZED';
  end if;
  if v_order.status = 'delivered' then raise exception 'CANNOT_CANCEL_DELIVERED'; end if;
  if v_order.status = 'cancelled' then raise exception 'ALREADY_CANCELLED'; end if;
  if v_order.status = 'shipped' and v_owner is distinct from v_uid and not v_is_admin then
    raise exception 'CANNOT_CANCEL_SHIPPED';
  end if;

  update orders set status = 'cancelled',
    payment_status = case when payment_status = 'paid' then 'refunded' else payment_status end,
    updated_at = now()
  where id = p_order_id;

  update shop_products sp set stock = sp.stock + oi.qty
  from (select product_id, sum(quantity)::int as qty from order_items
        where order_id = p_order_id group by product_id) oi
  where oi.product_id = sp.id and sp.type = 'produit' and sp.stock is not null;

  if v_order.payment_status = 'paid' then
    insert into shop_refunds (order_id, amount, currency, status, reason)
    values (p_order_id, v_order.total_amount, v_order.currency, 'pending', p_reason);
  end if;

  if v_order.buyer_id = v_uid and v_owner is not null and v_owner <> v_uid then
    insert into notifications (user_id, actor_id, type, message, source_id, idempotency_key)
    values (v_owner, v_uid, 'shop_order_cancelled', 'Une commande a été annulée par l''acheteur',
            p_order_id, 'shop_order_cancelled:' || p_order_id::text)
    on conflict (idempotency_key) do nothing;
  end if;

  return jsonb_build_object('success', true, 'order_id', p_order_id, 'status', 'cancelled',
                            'refund_initiated', v_order.payment_status = 'paid');
end;
$$;

-- Annulation vendeur depuis "confirmée" : restituer aussi le stock
CREATE OR REPLACE FUNCTION public.update_order_status_secure(p_order_id uuid, p_status text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
declare
  v_order public.orders;
  v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'NOT_AUTHENTICATED'; end if;
  if p_status not in ('pending', 'confirmed', 'shipped', 'delivered', 'cancelled') then
    raise exception 'INVALID_STATUS';
  end if;
  select * into v_order from orders where id = p_order_id for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;

  if not exists (select 1 from shops where id = v_order.shop_id and owner_id = v_uid)
     and not exists (select 1 from profiles where id = v_uid and is_admin = true) then
    raise exception 'NOT_AUTHORIZED';
  end if;

  if v_order.status = 'delivered' then raise exception 'ORDER_ALREADY_DELIVERED_USE_DISPUTE'; end if;
  if v_order.status = 'cancelled' then raise exception 'ORDER_ALREADY_CANCELLED'; end if;
  if v_order.payment_status = 'paid' and p_status = 'cancelled' then
    raise exception 'CANNOT_CANCEL_PAID_ORDER_USE_REFUND';
  end if;
  if v_order.status = 'pending' and p_status not in ('confirmed', 'cancelled') then
    raise exception 'INVALID_TRANSITION_FROM_PENDING';
  end if;
  if v_order.status = 'confirmed' and p_status not in ('shipped', 'delivered', 'cancelled') then
    raise exception 'INVALID_TRANSITION_FROM_CONFIRMED';
  end if;
  if v_order.status = 'shipped' and p_status <> 'delivered' then
    raise exception 'INVALID_TRANSITION_FROM_SHIPPED';
  end if;

  if p_status = 'cancelled' then
    update shop_products sp set stock = sp.stock + oi.qty
    from (select product_id, sum(quantity)::int as qty from order_items
          where order_id = p_order_id group by product_id) oi
    where oi.product_id = sp.id and sp.type = 'produit' and sp.stock is not null;
  end if;

  update orders set status = p_status, updated_at = now() where id = p_order_id;
  return jsonb_build_object('success', true, 'order_id', p_order_id, 'status', p_status);
end;
$$;

-- Codes retrait manquants sur les commandes en cours
UPDATE public.orders
SET pickup_code = upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6))
WHERE pickup_code IS NULL AND status IN ('pending', 'confirmed', 'shipped');
