-- BAARO Economy — paiements livrés, droits verrouillés, tableau des revenus (rejouable)
begin;

-- Les checkouts du catalogue naissaient sans échéance (donc « expirés »)
alter table public.monetization_checkout_intents alter column expires_at set default (now() + interval '30 minutes');
update public.monetization_checkout_intents set expires_at = created_at + interval '30 minutes' where expires_at is null;

-- Colonnes attendues par la livraison mais absentes
alter table public.tips
  add column if not exists recipient_id uuid, add column if not exists amount_minor bigint,
  add column if not exists live_id uuid, add column if not exists currency text default 'XOF',
  add column if not exists status text, add column if not exists provider text,
  add column if not exists provider_reference text, add column if not exists idempotency_key text;
create unique index if not exists tips_idempotency_uidx on public.tips (idempotency_key);
alter table public.merchant_pro_subscriptions add column if not exists price_minor bigint, add column if not exists currency text default 'XOF';
alter table public.user_cosmetics add column if not exists source text;
alter table public.job_profile_boosts add column if not exists job_listing_id uuid, add column if not exists starts_at timestamptz;
alter table public.baaro_credits_ledger
  add column if not exists direction text, add column if not exists source text,
  add column if not exists reference_id uuid, add column if not exists idempotency_key text,
  add column if not exists metadata jsonb not null default '{}'::jsonb;
create unique index if not exists baaro_credits_ledger_idem_uidx on public.baaro_credits_ledger (idempotency_key);

-- On ne vend pas ce qui ne peut pas être livré (tables absentes)
update public.monetization_products set active = false
 where (code = 'vip_group_monthly' and to_regclass('public.vip_group_subscriptions') is null)
    or (code = 'boost_post_24h' and to_regclass('public.post_boosts') is null)
    or (code = 'sponsored_poll_1000' and to_regclass('public.sponsored_polls') is null)
    or (code = 'local_ad_2000' and to_regclass('public.local_ad_campaigns') is null)
    or (code = 'live_ticket' and to_regclass('public.live_tickets') is null);

-- Droits : plus d'écriture directe depuis le navigateur
revoke insert, update, delete on public.creator_monetization, public.creator_subscriptions,
  public.monetization_products, public.video_gift_events, public.video_gifts_catalog,
  public.creator_revenue_events from anon, authenticated;
revoke all on function public.confirm_payment_webhook(uuid, text, text) from public, anon, authenticated;
revoke all on function public.credits_transfer(uuid, uuid, integer, text, text) from public, anon, authenticated;
update public.creator_monetization set min_cashout = 1000 where min_cashout < 1000;
drop policy if exists "checkout_intents_own_read" on public.monetization_checkout_intents;
create policy "checkout_intents_own_read" on public.monetization_checkout_intents
  for select to authenticated using (user_id = auth.uid());

create or replace function public.set_creator_monetization_enabled(p_enabled boolean)
returns public.creator_monetization language plpgsql security definer set search_path to 'public' as $$
declare r public.creator_monetization;
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED'; end if;
  insert into creator_monetization (creator_id, enabled) values (auth.uid(), coalesce(p_enabled, false))
  on conflict (creator_id) do update set enabled = excluded.enabled, updated_at = now()
  returning * into r;
  return r;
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
        INSERT INTO public.creator_subscriptions(creator_id, subscriber_id, status, tier) 
        VALUES (v_creator_id, i.user_id, 'active', 'paid') 
        ON CONFLICT(creator_id, subscriber_id) DO UPDATE SET 
            status = 'active', 
            tier = 'paid'; 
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
            current_period_end = excluded.current_period_end, 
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

-- Les produits qui exigent une cible (pourboire, billet…) passent par leur propre parcours
create or replace function public.start_monetization_checkout(p_product_code text, p_metadata jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare uid uuid := auth.uid(); p public.monetization_products; i public.monetization_checkout_intents;
  m jsonb := coalesce(p_metadata, '{}'::jsonb);
begin
  if uid is null then raise exception 'AUTH_REQUIRED'; end if;
  if p_product_code like 'tip\_%' or p_product_code in ('creator_subscription', 'video_gift') then
    raise exception 'CONTEXT_REQUIRED';
  end if;
  if (p_product_code in ('training_ticket', 'training_replay') and coalesce(m->>'training_id', '') = '')
     or (p_product_code = 'live_ticket' and coalesce(m->>'event_id', '') = '')
     or (p_product_code = 'vip_group_monthly' and coalesce(m->>'group_id', '') = '')
     or (p_product_code = 'boost_post_24h' and coalesce(m->>'post_id', '') = '')
     or (p_product_code = 'sponsored_poll_1000' and coalesce(m->>'poll_id', '') = '')
     or (p_product_code = 'local_ad_2000' and coalesce(m->>'campaign_id', '') = '') then
    raise exception 'CONTEXT_REQUIRED';
  end if;
  select * into p from monetization_products where code = p_product_code and active;
  if not found or coalesce(p.price_minor, 0) <= 0 then raise exception 'PRODUCT_NOT_FOUND'; end if;
  insert into monetization_checkout_intents (user_id, product_code, amount_minor, currency, metadata)
  values (uid, p.code, p.price_minor, p.currency, m) returning * into i;
  return jsonb_build_object('id', i.id, 'product_code', i.product_code, 'amount_minor', i.amount_minor,
    'currency', i.currency, 'status', i.status, 'expires_at', i.expires_at);
end $$;

create or replace function public.start_video_gift_checkout(p_video_id uuid, p_gift_code text)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare uid uuid := auth.uid(); v_creator uuid; v_price integer; i public.monetization_checkout_intents;
begin
  if uid is null then raise exception 'AUTH_REQUIRED'; end if;
  select author_id into v_creator from videos where id = p_video_id;
  if v_creator is null then raise exception 'VIDEO_NOT_FOUND'; end if;
  if v_creator = uid then raise exception 'INVALID_RECIPIENT'; end if;
  if public.is_blocked(uid, v_creator) then raise exception 'USER_BLOCKED'; end if;
  select price_minor into v_price from video_gifts_catalog where code = p_gift_code and active;
  if v_price is null or v_price <= 0 then raise exception 'GIFT_NOT_FOUND'; end if;
  insert into monetization_checkout_intents (user_id, product_code, amount_minor, currency, metadata)
  values (uid, 'video_gift', v_price, 'XOF', jsonb_build_object('video_id', p_video_id, 'gift_code', p_gift_code, 'creator_id', v_creator))
  returning * into i;
  return jsonb_build_object('id', i.id, 'amount_minor', i.amount_minor, 'currency', i.currency);
end $$;

-- Catalogue : lisible (l'ancienne version, soumise à RLS, revenait vide)
create or replace function public.get_monetization_dashboard() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'AUTH_REQUIRED'; end if;
  return jsonb_build_object(
    'premium', (select to_jsonb(p) from premium_subscriptions p where p.user_id = uid),
    'pro', (select to_jsonb(p) from merchant_pro_subscriptions p where p.merchant_id = uid),
    'credits', (select to_jsonb(c) from baaro_credits_accounts c where c.user_id = uid),
    'ai_today', (select to_jsonb(a) from ai_usage_daily a where a.user_id = uid and a.usage_date = current_date),
    'products', (select coalesce(jsonb_agg(to_jsonb(p) order by p.category, p.price_minor), '[]'::jsonb)
                   from monetization_products p
                  where p.active and p.price_minor > 0 and p.code not like 'tip\_%'
                    and p.code not in ('creator_subscription', 'video_gift', 'training_ticket', 'training_replay',
                      'live_ticket', 'vip_group_monthly', 'boost_post_24h', 'sponsored_poll_1000', 'local_ad_2000'))
  );
end $$;

-- Tableau des revenus (fonction appelée par l'application mais inexistante)
create or replace function public.get_economy_dashboard() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare uid uuid := auth.uid(); a economy_accounts%rowtype; m creator_monetization%rowtype;
begin
  if uid is null then raise exception 'AUTH_REQUIRED'; end if;
  select * into a from economy_accounts where user_id = uid;
  select * into m from creator_monetization where creator_id = uid;
  return jsonb_build_object(
    'currency', coalesce(a.currency, 'XOF'),
    'available_minor', coalesce(a.available_minor, 0),
    'pending_minor', coalesce(a.pending_minor, 0),
    'payout_hold_minor', coalesce(a.payout_hold_minor, 0),
    'paid_out_minor', (select coalesce(sum(amount_minor), 0) from economy_payouts where user_id = uid and status = 'paid'),
    'min_cashout_minor', round(coalesce(m.min_cashout, 1000) * 100),
    'monetization', jsonb_build_object('enabled', coalesce(m.enabled, false)),
    'kyc_verified', exists (select 1 from creator_payout_profiles k where k.user_id = uid
                              and k.kyc_status = 'verified' and k.payout_verified),
    'by_source', (select coalesce(jsonb_agg(to_jsonb(s) order by s.net_minor desc), '[]'::jsonb) from (
        select source, sum(amount_minor) as net_minor from economy_ledger
         where user_id = uid and entry_type = 'earning' group by source) s),
    'recent', (select coalesce(jsonb_agg(to_jsonb(r) order by r.created_at desc), '[]'::jsonb) from (
        select id, source, amount_minor as net_minor, created_at from economy_ledger
         where user_id = uid and entry_type = 'earning' order by created_at desc limit 20) r),
    'payouts', (select coalesce(jsonb_agg(to_jsonb(p) order by p.created_at desc), '[]'::jsonb) from (
        select id, amount_minor, status, created_at from economy_payouts
         where user_id = uid order by created_at desc limit 10) p)
  );
end $$;

-- Pas de pourboire entre personnes bloquées
create or replace function public.guard_tip_checkout() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if new.product_code like 'tip\_%' and public.is_blocked(new.user_id, nullif(new.metadata->>'recipient_id', '')::uuid) then
    raise exception 'USER_BLOCKED';
  end if;
  return new;
end $$;
drop trigger if exists guard_tip_checkout on public.monetization_checkout_intents;
create trigger guard_tip_checkout before insert on public.monetization_checkout_intents
  for each row execute function public.guard_tip_checkout();

revoke all on function public.fulfill_monetization_checkout(uuid, text, text) from public, anon, authenticated;
grant execute on function public.fulfill_monetization_checkout(uuid, text, text) to service_role;
revoke all on function public.set_creator_monetization_enabled(boolean), public.start_monetization_checkout(text, jsonb),
  public.start_video_gift_checkout(uuid, text), public.get_monetization_dashboard(), public.get_economy_dashboard() from public, anon;
grant execute on function public.set_creator_monetization_enabled(boolean), public.start_monetization_checkout(text, jsonb),
  public.start_video_gift_checkout(uuid, text), public.get_monetization_dashboard(), public.get_economy_dashboard() to authenticated, service_role;

notify pgrst, 'reload schema';
commit;
