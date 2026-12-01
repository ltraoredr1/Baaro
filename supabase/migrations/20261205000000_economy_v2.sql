-- BAARO Economy v2 — devises, échéances, remboursements, abonnements boutiques/entreprises
begin;

-- 1. Abonnements créateurs : 30 jours par paiement
alter table public.creator_subscriptions add column if not exists current_period_end timestamptz;
update public.creator_subscriptions set current_period_end = now() + interval '30 days'
 where current_period_end is null and status = 'active';

create or replace function public.is_creator_subscriber(p_creator_id uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from creator_subscriptions where creator_id = p_creator_id
    and subscriber_id = auth.uid() and status = 'active' and current_period_end > now());
$$;

-- 2. Le solde est en FCFA : EUR converti à parité fixe, autres devises mises de côté
create or replace function public.record_economy_event(p_idempotency_key text, p_user_id uuid, p_source text,
  p_gross_minor bigint, p_provider_fee_minor bigint default 0, p_currency text default 'XOF',
  p_reference_id uuid default null, p_metadata jsonb default '{}'::jsonb)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare v_id uuid; v_bps int; v_net bigint; v_cur text := upper(coalesce(p_currency, 'XOF')); v_rate numeric;
begin
  if p_user_id is null or coalesce(p_gross_minor, 0) <= 0 or p_idempotency_key is null then
    raise exception 'INVALID_ECONOMY_EVENT';
  end if;
  v_bps := case p_source when 'subscriptions' then 1500 when 'tips' then 500 when 'marketplace' then 1000
    when 'campaigns' then 1000 when 'ads' then 4500 else 1000 end;
  v_net := greatest(p_gross_minor - (p_gross_minor * v_bps) / 10000 - coalesce(p_provider_fee_minor, 0), 0);
  v_rate := case v_cur when 'XOF' then 1 when 'XAF' then 1 when 'EUR' then 655.957 end;

  insert into economy_accounts (user_id, currency) values (p_user_id, 'XOF') on conflict (user_id) do nothing;
  insert into economy_ledger (user_id, entry_type, bucket, direction, source, amount_minor, currency,
    reference_id, idempotency_key, metadata)
  values (p_user_id, case when v_rate is null then 'earning_held' else 'earning' end,
    case when v_rate is null then 'held' else 'available' end, 'credit', p_source,
    case when v_rate is null then v_net else round(v_net * v_rate)::bigint end,
    case when v_rate is null then v_cur else 'XOF' end, p_reference_id, p_idempotency_key,
    coalesce(p_metadata, '{}'::jsonb) || jsonb_build_object('original_currency', v_cur, 'original_net_minor', v_net))
  on conflict (idempotency_key) do nothing
  returning id into v_id;

  if v_id is null then
    select id into v_id from economy_ledger where idempotency_key = p_idempotency_key;
    return v_id;
  end if;
  if v_rate is not null then
    update economy_accounts set available_minor = available_minor + round(v_net * v_rate)::bigint,
      lifetime_minor = lifetime_minor + round(v_net * v_rate)::bigint, updated_at = now()
     where user_id = p_user_id;
  end if;
  return v_id;
end $$;

-- 3. Remboursements / litiges. p_ratio = part cumulée remboursée (rejouable)
create or replace function public.reverse_payment(p_payment_ref text, p_ratio numeric default 1, p_reason text default 'refund')
returns bigint language plpgsql security definer set search_path to 'public' as $$
declare v_ratio numeric := least(greatest(coalesce(p_ratio, 1), 0), 1);
  v_id uuid; i monetization_checkout_intents%rowtype; l economy_ledger%rowtype; v_done bigint; v_delta bigint;
  v_total bigint := 0; v_keys text[];
begin
  if auth.role() = 'authenticated' or auth.role() = 'anon' then raise exception 'SERVICE_ROLE_REQUIRED'; end if;
  if v_ratio = 0 then return 0; end if;

  if p_payment_ref like 'checkout\_%' then
    v_id := substr(p_payment_ref, 10)::uuid;
    select * into i from monetization_checkout_intents where id = v_id for update;
    if not found or i.status not in ('paid', 'refunded') then return 0; end if;
    v_keys := array['tip:', 'creator-subscription:', 'gift:', 'live-ticket:', 'training:'];
    select array_agg(k || v_id) into v_keys from unnest(v_keys) k;
  elsif p_payment_ref like 'order\_%' then
    v_id := substr(p_payment_ref, 7, 36)::uuid;
    perform 1 from orders where id = v_id for update;
    v_keys := array['marketplace-order:' || v_id, 'shop-commission:' || v_id];
  elsif p_payment_ref like 'shop\_%' then
    if v_ratio >= 0.999 then
      update shops set is_active = false, subscription_status = 'expired'
       where id in (select shop_id from shop_subscriptions where payment_ref = p_payment_ref and status = 'confirmed');
      update shop_subscriptions set status = 'cancelled' where payment_ref = p_payment_ref;
    end if;
    return 0;
  elsif p_payment_ref like 'company\_%' then
    if v_ratio >= 0.999 then
      update companies set is_active = false, subscription_status = 'expired'
       where id in (select company_id from company_subscriptions where payment_ref = p_payment_ref and status = 'confirmed');
      update company_subscriptions set status = 'cancelled' where payment_ref = p_payment_ref;
    end if;
    return 0;
  else
    raise exception 'INVALID_PAYMENT_REF';
  end if;

  for l in select * from economy_ledger where idempotency_key = any(v_keys) for update loop
    if l.entry_type = 'earning_held' then
      if v_ratio >= 0.999 then update economy_ledger set entry_type = 'earning_cancelled' where id = l.id; end if;
      continue;
    end if;
    select coalesce(-sum(amount_minor), 0) into v_done from economy_ledger
     where idempotency_key like 'reversal:' || l.idempotency_key || ':%';
    v_delta := round(l.amount_minor * v_ratio)::bigint - v_done;
    if v_delta <= 0 then continue; end if;
    insert into economy_ledger (user_id, entry_type, bucket, direction, source, amount_minor, currency,
      reference_id, idempotency_key, metadata)
    values (l.user_id, 'earning', 'available', 'debit', l.source, -v_delta, l.currency, l.reference_id,
      'reversal:' || l.idempotency_key || ':' || (v_done + v_delta), jsonb_build_object('reason', p_reason, 'reversed_ledger_id', l.id));
    -- le solde peut devenir négatif : il sera compensé par les prochains revenus
    update economy_accounts set available_minor = available_minor - v_delta,
      lifetime_minor = lifetime_minor - v_delta, updated_at = now() where user_id = l.user_id;
    v_total := v_total + v_delta;
  end loop;

  if v_ratio >= 0.999 then
    if p_payment_ref like 'order\_%' then
      update orders set payment_status = 'refunded', updated_at = now() where id = v_id and payment_status = 'paid';
    elsif i.status = 'paid' then
      update monetization_checkout_intents set status = 'refunded', updated_at = now() where id = i.id;
      if i.product_code = 'premium_monthly' then
        update premium_subscriptions set current_period_end = current_period_end - interval '30 days' where user_id = i.user_id;
      elsif i.product_code = 'pro_merchant_monthly' then
        update merchant_pro_subscriptions set current_period_end = current_period_end - interval '30 days' where merchant_id = i.user_id;
      elsif i.product_code = 'creator_subscription' then
        update creator_subscriptions set current_period_end = current_period_end - interval '30 days'
         where subscriber_id = i.user_id and creator_id = (i.metadata->>'creator_id')::uuid;
      elsif i.product_code like 'tip\_%' then
        update tips set status = 'refunded' where idempotency_key = 'tip:' || i.id;
      elsif i.product_code = 'video_gift' then
        delete from video_gift_events where checkout_intent_id = i.id;
      elsif i.product_code = 'credits_120' then
        update baaro_credits_accounts set balance = greatest(balance - 120, 0), updated_at = now() where user_id = i.user_id;
      elsif i.product_code in ('training_ticket', 'training_replay') then
        delete from training_purchases where buyer_id = i.user_id and provider_reference = i.provider_reference;
      end if;
    end if;
  end if;
  return v_total;
end $$;

-- 4. Abonnements boutiques / entreprises : prix imposé, plus de modification directe
alter table public.company_subscriptions add column if not exists was_premium_rate boolean not null default false;
revoke update, delete on public.shop_subscriptions, public.company_subscriptions from anon, authenticated;

create or replace function public.guard_subscription_insert() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_premium boolean; v_trial boolean;
begin
  if coalesce(auth.role(), '') <> 'authenticated' then return new; end if;
  new.period_start := null; new.period_end := null;
  if new.status = 'trial' then
    if tg_table_name = 'shop_subscriptions' then
      select subscription_status = 'trial' into v_trial from shops where id = new.shop_id;
    else
      select subscription_status = 'trial' into v_trial from companies where id = new.company_id;
    end if;
    if not coalesce(v_trial, false) or coalesce(new.amount, 0) <> 0 then raise exception 'INVALID_TRIAL'; end if;
    return new;
  end if;
  new.status := 'pending';
  select coalesce(is_premium, false) into v_premium from profiles where id = auth.uid();
  if not exists (select 1 from shop_pricing p where p.currency = new.currency
       and (new.amount = p.amount_normal or (coalesce(v_premium, false) and new.amount = p.amount_premium))) then
    raise exception 'INVALID_SUBSCRIPTION_PRICE';
  end if;
  return new;
end $$;
drop trigger if exists guard_subscription_insert on public.shop_subscriptions;
create trigger guard_subscription_insert before insert on public.shop_subscriptions
  for each row execute function public.guard_subscription_insert();
drop trigger if exists guard_subscription_insert on public.company_subscriptions;
create trigger guard_subscription_insert before insert on public.company_subscriptions
  for each row execute function public.guard_subscription_insert();

-- Une entreprise ne peut pas s'activer elle-même (comme les boutiques)
create or replace function public.companies_guard_billing() returns trigger
language plpgsql set search_path to 'public' as $$
begin
  if auth.role() is distinct from 'authenticated' then return new; end if;
  if tg_op = 'UPDATE' then
    new.is_active := old.is_active; new.subscription_status := old.subscription_status;
    new.trial_ends_at := old.trial_ends_at; new.subscription_ends_at := old.subscription_ends_at;
  elsif exists (select 1 from public.companies where owner_id = new.owner_id) then
    new.is_active := false; new.subscription_status := 'none';
    new.trial_ends_at := null; new.subscription_ends_at := null;
  else
    new.is_active := true; new.subscription_status := 'trial';
    new.trial_ends_at := now() + interval '30 days'; new.subscription_ends_at := null;
  end if;
  return new;
end $$;
drop trigger if exists companies_guard_billing on public.companies;
create trigger companies_guard_billing before insert or update on public.companies
  for each row execute function public.companies_guard_billing();

-- Appelée par le webhook mais inexistante : les entreprises payantes n'étaient jamais activées
create or replace function public.activate_company_subscription(p_company_id uuid, p_payment_ref text,
  p_amount numeric, p_currency text, p_provider text, p_was_premium boolean)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  update company_subscriptions set status = 'confirmed', period_start = now(), period_end = now() + interval '1 year'
   where payment_ref = p_payment_ref and company_id = p_company_id and status = 'pending';
  if not found then return; end if;
  update companies set is_active = true, subscription_status = 'active',
    subscription_ends_at = now() + interval '1 year', updated_at = now() where id = p_company_id;
end $$;

CREATE OR REPLACE FUNCTION "public"."fulfill_monetization_checkout"("p_intent_id" "uuid", "p_provider" "text", "p_provider_reference" "text") RETURNS boolean
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$ 
DECLARE 
    i public.monetization_checkout_intents; 
    v_target_id uuid; 
    v_group_id uuid; 
    v_event_id uuid; 
    v_poll_id uuid; 
    v_campaign_id uuid; 
    v_job_id uuid; 
    v_organizer_id uuid; 
    v_creator_id uuid; 
    v_tip_id uuid; 
    now_end timestamptz; 
    v_ledger_id uuid; 
BEGIN 
    IF auth.role() <> 'service_role' THEN 
        RAISE EXCEPTION 'SERVICE_ROLE_REQUIRED'; 
    END IF; 

    SELECT * INTO i FROM public.monetization_checkout_intents WHERE id = p_intent_id FOR UPDATE; 
    IF NOT FOUND THEN 
        RAISE EXCEPTION 'CHECKOUT_NOT_FOUND'; 
    END IF; 

    IF i.status = 'paid' THEN 
        RETURN true; 
    END IF; 

    IF i.status NOT IN ('pending', 'processing', 'expired', 'failed') THEN 
        RAISE EXCEPTION 'CHECKOUT_NOT_PAYABLE'; 
    END IF; 

    IF i.product_code NOT IN ('tip_100','tip_500','tip_1000','creator_subscription','video_gift')
       AND NOT EXISTS (SELECT 1 FROM public.monetization_products WHERE code = i.product_code) THEN
        RAISE EXCEPTION 'PRODUCT_NOT_FOUND';
    END IF; 

    UPDATE public.monetization_checkout_intents 
    SET status = 'paid', provider = p_provider, provider_reference = p_provider_reference, updated_at = now() 
    WHERE id = i.id; 

    IF i.product_code = 'premium_monthly' THEN 
        INSERT INTO public.premium_subscriptions(user_id, status, provider, provider_reference, current_period_start, current_period_end) 
        VALUES (i.user_id, 'active', p_provider, p_provider_reference, now(), now() + interval '30 days') 
        ON CONFLICT(user_id) DO UPDATE SET 
            status = 'active', 
            provider = excluded.provider, 
            provider_reference = excluded.provider_reference, 
            current_period_start = now(), 
            current_period_end = greatest(coalesce(public.premium_subscriptions.current_period_end, now()), now()) + interval '30 days', 
            updated_at = now(); 
            
    ELSIF i.product_code = 'creator_subscription' THEN 
        v_creator_id := nullif(i.metadata->>'creator_id', '')::uuid; 
        IF v_creator_id is null OR v_creator_id = i.user_id THEN 
            RAISE EXCEPTION 'INVALID_CREATOR'; 
        END IF; 
        INSERT INTO public.creator_subscriptions AS cs (creator_id, subscriber_id, status, tier, current_period_end) 
        VALUES (v_creator_id, i.user_id, 'active', 'paid', now() + interval '30 days') 
        ON CONFLICT(creator_id, subscriber_id) DO UPDATE SET 
            status = 'active', 
            tier = 'paid',
            current_period_end = greatest(coalesce(cs.current_period_end, now()), now()) + interval '30 days'; 
        v_ledger_id := public.record_economy_event('creator-subscription:' || i.id, v_creator_id, 'subscriptions', i.amount_minor, 0, i.currency, i.id, jsonb_build_object('subscriber_id', i.user_id, 'provider', p_provider)); 
        
    ELSIF i.product_code IN ('tip_100', 'tip_500', 'tip_1000') THEN 
        v_creator_id := nullif(i.metadata->>'recipient_id', '')::uuid; 
        IF v_creator_id is null OR v_creator_id = i.user_id THEN 
            RAISE EXCEPTION 'INVALID_RECIPIENT'; 
        END IF; 
        INSERT INTO public.tips(sender_id, recipient_id, receiver_id, amount, post_id, live_id, amount_minor, currency, status, provider, provider_reference, idempotency_key) 
        VALUES (i.user_id, v_creator_id, v_creator_id, i.amount_minor / 100.0, (SELECT id FROM public.posts WHERE id = nullif(i.metadata->>'post_id', '')::uuid), nullif(i.metadata->>'live_id', '')::uuid, i.amount_minor, i.currency, 'paid', p_provider, p_provider_reference, 'tip:' || i.id) 
        ON CONFLICT(idempotency_key) DO NOTHING 
        RETURNING id INTO v_tip_id; 
        
        IF v_tip_id is not null THEN 
            v_ledger_id := public.record_economy_event('tip:' || i.id, v_creator_id, 'tips', i.amount_minor, 0, i.currency, v_tip_id, jsonb_build_object('sender_id', i.user_id, 'provider', p_provider, 'checkout_intent_id', i.id)); 
        END IF; 
        
    ELSIF i.product_code = 'vip_group_monthly' THEN 
        v_group_id := nullif(i.metadata->>'group_id', '')::uuid; 
        IF v_group_id is null OR NOT EXISTS(SELECT 1 FROM public.groups WHERE id = v_group_id) THEN 
            RAISE EXCEPTION 'GROUP_NOT_FOUND'; 
        END IF; 
        INSERT INTO public.vip_group_subscriptions(group_id, subscriber_id, price_minor, currency, status, period_end) 
        VALUES (v_group_id, i.user_id, i.amount_minor, i.currency, 'active', now() + interval '30 days') 
        ON CONFLICT(group_id, subscriber_id) DO UPDATE SET 
            price_minor = excluded.price_minor, 
            currency = excluded.currency, 
            status = 'active', 
            period_end = excluded.period_end; 
            
    ELSIF i.product_code = 'pro_merchant_monthly' THEN 
        INSERT INTO public.merchant_pro_subscriptions(merchant_id, status, price_minor, currency, current_period_end) 
        VALUES (i.user_id, 'active', i.amount_minor, i.currency, now() + interval '30 days') 
        ON CONFLICT(merchant_id) DO UPDATE SET 
            status = 'active', 
            price_minor = excluded.price_minor, 
            currency = excluded.currency, 
            current_period_end = greatest(coalesce(public.merchant_pro_subscriptions.current_period_end, now()), now()) + interval '30 days', 
            updated_at = now(); 
            
    ELSIF i.product_code = 'cosmetics_pack_6' THEN 
        INSERT INTO public.user_cosmetics(user_id, cosmetic_code, quantity, source) 
        VALUES (i.user_id, 'animated_pack', 6, 'purchase') 
        ON CONFLICT(user_id, cosmetic_code) DO UPDATE SET 
            quantity = public.user_cosmetics.quantity + 6; 
            
    ELSIF i.product_code = 'ai_pack_10' THEN 
        INSERT INTO public.ai_usage_daily(user_id, usage_date, paid_generations, units_used) 
        VALUES (i.user_id, current_date, 10, 0) 
        ON CONFLICT(user_id, usage_date) DO UPDATE SET 
            paid_generations = public.ai_usage_daily.paid_generations + 10; 
            
    ELSIF i.product_code = 'job_boost_7d' THEN 
        v_job_id := nullif(i.metadata->>'job_listing_id', '')::uuid; 
        IF v_job_id is not null AND NOT EXISTS(SELECT 1 FROM public.job_listings WHERE id = v_job_id AND owner_id = i.user_id) THEN 
            RAISE EXCEPTION 'JOB_NOT_OWNED'; 
        END IF; 
        INSERT INTO public.job_profile_boosts(user_id, job_listing_id, starts_at, ends_at, status) 
        VALUES (i.user_id, v_job_id, now(), now() + interval '7 days', 'active'); 
        
    ELSIF i.product_code = 'api_starter_monthly' THEN 
        INSERT INTO public.api_subscriptions(owner_id, plan_code, status, current_period_end) 
        VALUES (i.user_id, 'starter', 'active', now() + interval '30 days'); 
        
    ELSIF i.product_code = 'boost_post_24h' THEN 
        v_target_id := nullif(i.metadata->>'post_id', '')::uuid; 
        IF v_target_id is null OR NOT EXISTS(SELECT 1 FROM public.posts WHERE id = v_target_id AND author_id = i.user_id) THEN 
            RAISE EXCEPTION 'POST_NOT_OWNED'; 
        END IF; 
        INSERT INTO public.post_boosts(post_id, buyer_id, budget_minor, duration_hours, status, starts_at, ends_at) 
        VALUES (v_target_id, i.user_id, i.amount_minor, 24, 'active', now(), now() + interval '24 hours'); 
        
    ELSIF i.product_code = 'sponsored_poll_1000' THEN 
        v_poll_id := nullif(i.metadata->>'poll_id', '')::uuid; 
        IF v_poll_id is null OR NOT EXISTS(SELECT 1 FROM public.polls p JOIN public.posts po ON po.id = p.post_id WHERE p.id = v_poll_id AND po.author_id = i.user_id) THEN 
            RAISE EXCEPTION 'POLL_NOT_OWNED'; 
        END IF; 
        INSERT INTO public.sponsored_polls(poll_id, advertiser_id, budget_minor, target, objective, status, starts_at, ends_at) 
        VALUES (v_poll_id, i.user_id, i.amount_minor, coalesce(i.metadata->'target', '{}'::jsonb), coalesce(i.metadata->>'objective', 'responses'), 'active', now(), now() + interval '24 hours'); 
        
    ELSIF i.product_code = 'local_ad_2000' THEN 
        v_campaign_id := nullif(i.metadata->>'campaign_id', '')::uuid; 
        IF v_campaign_id is null THEN 
            RAISE EXCEPTION 'CAMPAIGN_ID_REQUIRED'; 
        END IF; 
        UPDATE public.local_ad_campaigns 
        SET status = 'active', starts_at = coalesce(starts_at, now()), ends_at = coalesce(ends_at, now() + interval '24 hours') 
        WHERE id = v_campaign_id AND advertiser_id = i.user_id AND status IN ('draft', 'pending'); 
        IF NOT FOUND THEN 
            RAISE EXCEPTION 'LOCAL_AD_NOT_FOUND_OR_NOT_OWNED'; 
        END IF; 
        
    ELSIF i.product_code = 'credits_120' THEN 
        INSERT INTO public.baaro_credits_accounts(user_id, balance) 
        VALUES (i.user_id, 120) 
        ON CONFLICT(user_id) DO UPDATE SET 
            balance = public.baaro_credits_accounts.balance + 120, 
            updated_at = now(); 
        INSERT INTO public.baaro_credits_ledger(user_id, direction, amount, source, reference_id, idempotency_key, metadata) 
        VALUES (i.user_id, 'credit', 120, 'purchase', i.id, 'checkout:' || i.id, jsonb_build_object('cashout_allowed', false, 'transfer_allowed', false)) 
        ON CONFLICT(idempotency_key) DO NOTHING; 
        
    ELSIF i.product_code = 'live_ticket' THEN 
        v_event_id := nullif(i.metadata->>'event_id', '')::uuid; 
        IF v_event_id is null THEN 
            RAISE EXCEPTION 'EVENT_ID_REQUIRED'; 
        END IF; 
        SELECT e.organizer_id INTO v_organizer_id FROM public.community_events e WHERE e.id = v_event_id AND status = 'published'; 
        IF v_organizer_id is null THEN 
            RAISE EXCEPTION 'EVENT_NOT_FOUND'; 
        END IF; 
        INSERT INTO public.live_tickets(event_id, buyer_id, organizer_id, amount_minor, currency, status, provider, provider_reference, ticket_code) 
        VALUES (v_event_id, i.user_id, v_organizer_id, i.amount_minor, i.currency, 'paid', p_provider, p_provider_reference, encode(extensions.gen_random_bytes(9), 'hex')); 
        v_ledger_id := public.record_economy_event('live-ticket:' || i.id, v_organizer_id, 'campaigns', i.amount_minor, 0, i.currency, i.id, jsonb_build_object('buyer_id', i.user_id, 'provider', p_provider)); 
        
    ELSIF i.product_code IN ('training_ticket', 'training_replay') THEN 
        v_target_id := nullif(i.metadata->>'training_id', '')::uuid; 
        IF v_target_id is null OR NOT EXISTS(SELECT 1 FROM public.live_trainings WHERE id = v_target_id AND status IN ('published', 'live', 'finished')) THEN 
            RAISE EXCEPTION 'TRAINING_NOT_FOUND'; 
        END IF; 
        INSERT INTO public.training_purchases(training_id, buyer_id, kind, amount_minor, currency, provider, provider_reference) 
        VALUES (v_target_id, i.user_id, case when i.product_code = 'training_ticket' then 'live' else 'replay' end, i.amount_minor, i.currency, p_provider, p_provider_reference) 
        ON CONFLICT(training_id, buyer_id, kind) DO UPDATE SET 
            provider = excluded.provider, 
            provider_reference = excluded.provider_reference, 
            amount_minor = excluded.amount_minor; 
        SELECT host_id INTO v_creator_id FROM public.live_trainings WHERE id = v_target_id; 
        IF v_creator_id is not null THEN 
            v_ledger_id := public.record_economy_event('training:' || i.id, v_creator_id, 'campaigns', i.amount_minor, 0, i.currency, i.id, jsonb_build_object('buyer_id', i.user_id, 'provider', p_provider)); 
        END IF; 
    ELSIF i.product_code = 'video_gift' THEN
        v_target_id := nullif(i.metadata->>'video_id', '')::uuid;
        SELECT author_id INTO v_creator_id FROM public.videos WHERE id = v_target_id;
        IF v_creator_id IS NULL OR v_creator_id = i.user_id THEN
            RAISE EXCEPTION 'INVALID_RECIPIENT';
        END IF;
        INSERT INTO public.video_gift_events(video_id, creator_id, sender_id, gift_code, amount_minor, checkout_intent_id)
        VALUES (v_target_id, v_creator_id, i.user_id, i.metadata->>'gift_code', i.amount_minor, i.id);
        v_ledger_id := public.record_economy_event('gift:' || i.id, v_creator_id, 'tips', i.amount_minor, 0, i.currency, i.id, jsonb_build_object('sender_id', i.user_id, 'provider', p_provider));
    END IF; 

    RETURN true; 
END $$;

revoke all on function public.reverse_payment(text, numeric, text), public.fulfill_monetization_checkout(uuid, text, text),
  public.record_economy_event(text, uuid, text, bigint, bigint, text, uuid, jsonb),
  public.activate_company_subscription(uuid, text, numeric, text, text, boolean) from public, anon, authenticated;
grant execute on function public.reverse_payment(text, numeric, text), public.fulfill_monetization_checkout(uuid, text, text),
  public.record_economy_event(text, uuid, text, bigint, bigint, text, uuid, jsonb),
  public.activate_company_subscription(uuid, text, numeric, text, text, boolean) to service_role;
revoke all on function public.is_creator_subscriber(uuid) from public, anon;
grant execute on function public.is_creator_subscriber(uuid) to authenticated, service_role;

notify pgrst, 'reload schema';
commit;
