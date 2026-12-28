-- Boutique : robustesse commandes, paiements et modération.
begin;

-- Seules les commandes en ligne impayées expirent (pas le paiement à la remise).
alter table public.orders add column if not exists payment_method text not null default 'cash';
alter table public.orders drop constraint if exists orders_payment_method_check;
alter table public.orders add constraint orders_payment_method_check check (payment_method in ('cash', 'online'));

-- Prix et stock valides (les lignes existantes ne sont pas revérifiées ici).
alter table public.shop_products drop constraint if exists shop_products_price_check;
alter table public.shop_products add constraint shop_products_price_check check (price > 0) not valid;
alter table public.shop_products drop constraint if exists shop_products_stock_check;
alter table public.shop_products add constraint shop_products_stock_check check (stock is null or stock >= 0) not valid;

CREATE OR REPLACE FUNCTION "public"."expire_stale_orders"("p_minutes" integer DEFAULT 30) RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  WITH stale AS (
    SELECT id FROM public.orders
    WHERE status = 'pending'
      AND payment_method = 'online'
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

CREATE OR REPLACE FUNCTION "public"."mark_order_paid"("p_order_id" "uuid", "p_payment_ref" "text", "p_provider" "text" DEFAULT NULL::"text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$ 
DECLARE 
    o public.orders; 
    ledger_id uuid; 
    merchant_id uuid; 
BEGIN 
    IF auth.role() <> 'service_role' THEN 
        RAISE EXCEPTION 'SERVICE_ROLE_REQUIRED'; 
    END IF; 
    SELECT * INTO o FROM public.orders WHERE id = p_order_id FOR UPDATE; 
    IF NOT FOUND THEN 
        RAISE EXCEPTION 'ORDER_NOT_FOUND'; 
    END IF; 
    IF o.payment_status = 'paid' THEN 
        RETURN; 
    END IF; 

    -- Paiement arrivé après annulation/expiration : remboursement, aucun crédit vendeur.
    IF o.status = 'cancelled' THEN
        IF o.payment_status <> 'refunded' THEN
            UPDATE public.orders
            SET payment_status = 'refunded', paid_at = coalesce(paid_at, now()), payment_reference = p_payment_ref, updated_at = now()
            WHERE id = o.id;
            INSERT INTO public.shop_refunds (order_id, amount, currency, status, reason)
            VALUES (o.id, o.total_amount, o.currency, 'pending', 'Paiement reçu après annulation');
        END IF;
        RETURN;
    END IF;

    UPDATE public.orders 
    SET payment_status = 'paid', paid_at = coalesce(paid_at, now()), status = case when status = 'pending' then 'confirmed' else status end, payment_reference = p_payment_ref, updated_at = now() 
    WHERE id = o.id; 

    IF o.shop_id is not null THEN 
        SELECT owner_id INTO merchant_id FROM public.shops WHERE id = o.shop_id; 
        IF merchant_id is not null THEN 
            ledger_id := public.record_economy_event('marketplace-order:' || o.id, merchant_id, 'marketplace', round(o.total_amount * 100)::bigint, 0, o.currency, o.id, jsonb_build_object('provider', p_provider, 'payment_ref', p_payment_ref)); 
        END IF; 
    END IF; 
END $$;


ALTER FUNCTION "public"."mark_order_paid"("p_order_id" "uuid", "p_payment_ref" "text", "p_provider" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."messages_guard_update"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
DECLARE
  uid uuid := auth.uid();
  sender_cols text[] := ARRAY[
    'text', 'edited_at', 'deleted_at', 'expires_at', 'metadata', 'media_url',
    'media_mime', 'media_size', 'media_duration', 'file_name', 'scheduled_for'
  ];
  recipient_cols text[] := ARRAY['read_at', 'delivered_at'];
  old_j jsonb := to_jsonb(OLD);
  new_j jsonb := to_jsonb(NEW);
  allowed text[];
BEGIN
  -- service_role / jobs serveur : aucune restriction.
  IF uid IS NULL THEN
    RETURN NEW;
  END IF;

  -- Les colonnes immuables ne changent jamais.
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.conversation_id IS DISTINCT FROM OLD.conversation_id
     OR NEW.sender_id IS DISTINCT FROM OLD.sender_id
     OR NEW.recipient_id IS DISTINCT FROM OLD.recipient_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.client_message_id IS DISTINCT FROM OLD.client_message_id THEN
    RAISE EXCEPTION 'messages: colonnes immuables non modifiables'
      USING ERRCODE = '42501';
  END IF;

  IF uid = OLD.sender_id THEN
    allowed := sender_cols || recipient_cols;
  ELSIF uid = OLD.recipient_id THEN
    allowed := recipient_cols;
  ELSE
    RAISE EXCEPTION 'messages: modification non autorisée' USING ERRCODE = '42501';
  END IF;

  -- Toute autre colonne modifiée est refusée.
  IF (old_j - allowed) IS DISTINCT FROM (new_j - allowed) THEN
    RAISE EXCEPTION 'messages: colonne non modifiable pour ce rôle'
      USING ERRCODE = '42501';
  END IF;

  -- Un message supprimé ne revient pas.
  IF OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
    RAISE EXCEPTION 'messages: message déjà supprimé' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION "public"."admin_moderate_shop"("p_shop_id" "uuid", "p_action" "text", "p_reason" "text" DEFAULT NULL::"text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_user_id uuid;
  v_is_admin boolean;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHENTICATED';
  END IF;

  SELECT is_admin INTO v_is_admin FROM public.profiles WHERE id = v_user_id;
  IF NOT v_is_admin THEN
    RAISE EXCEPTION 'NOT_ADMIN';
  END IF;

  IF p_action NOT IN ('approve', 'reject', 'verify', 'unverify') THEN
    RAISE EXCEPTION 'INVALID_ACTION';
  END IF;

  -- Sans cela, trg_shops_protect_billing annule le changement de is_active.
  PERFORM set_config('baaro.billing', 'on', true);

  IF p_action = 'approve' THEN
    UPDATE public.shops
    SET is_active = true,
        moderation_status = 'approved',
        moderation_reason = p_reason,
        moderated_at = now()
    WHERE id = p_shop_id;
  ELSIF p_action = 'reject' THEN
    UPDATE public.shops
    SET is_active = false,
        moderation_status = 'rejected',
        moderation_reason = p_reason,
        moderated_at = now()
    WHERE id = p_shop_id;
  ELSIF p_action = 'verify' THEN
    UPDATE public.shops
    SET is_verified = true, verified_at = now()
    WHERE id = p_shop_id;
  ELSIF p_action = 'unverify' THEN
    UPDATE public.shops
    SET is_verified = false, verified_at = NULL
    WHERE id = p_shop_id;
  END IF;

  PERFORM set_config('baaro.billing', 'off', true);

  RETURN jsonb_build_object('success', true, 'shop_id', p_shop_id, 'action', p_action);
END;
$$;

CREATE OR REPLACE FUNCTION "public"."admin_handle_product_report"("p_report_id" "uuid", "p_action" "text", "p_notes" "text" DEFAULT NULL::"text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_user_id uuid;
  v_is_admin boolean;
  v_product_id uuid;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHENTICATED';
  END IF;

  SELECT is_admin INTO v_is_admin FROM public.profiles WHERE id = v_user_id;
  IF NOT v_is_admin THEN
    RAISE EXCEPTION 'NOT_ADMIN';
  END IF;

  IF p_action NOT IN ('disable', 'dismiss') THEN
    RAISE EXCEPTION 'INVALID_ACTION';
  END IF;

  SELECT product_id INTO v_product_id
  FROM public.shop_product_reports WHERE id = p_report_id;

  UPDATE public.shop_product_reports
  SET status = CASE p_action WHEN 'disable' THEN 'disabled' ELSE 'dismissed' END,
      admin_notes = p_notes,
      handled_at = now()
  WHERE id = p_report_id;

  IF p_action = 'disable' AND v_product_id IS NOT NULL THEN
    UPDATE public.shop_products
    SET is_available = false
    WHERE id = v_product_id;
  END IF;

  RETURN jsonb_build_object('success', true, 'report_id', p_report_id, 'action', p_action);
END;
$$;

commit;
