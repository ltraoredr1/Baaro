-- BAARO Revenus — retraits idempotents, revenus pub fiabilisés, annulation pub, tableau de bord enrichi (rejouable)
begin;

-- 1. Retraits : clé d'idempotence par utilisateur (un double clic / une relance réseau ne crée pas deux retraits)
alter table public.economy_payouts add column if not exists idempotency_key text;
create unique index if not exists economy_payouts_user_idem_uidx
  on public.economy_payouts (user_id, idempotency_key) where idempotency_key is not null;
create index if not exists economy_payouts_user_created_idx on public.economy_payouts (user_id, created_at desc);

drop function if exists public.request_economy_payout(bigint, text, text);
create or replace function public.request_economy_payout(
  p_amount_minor bigint, p_method text, p_destination_token text default null, p_idempotency_key text default null)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare
  uid uuid := auth.uid();
  a public.economy_accounts%rowtype;
  k public.creator_payout_profiles%rowtype;
  p uuid;
  min_cash bigint;
  destination jsonb;
  v_key text := nullif(left(trim(coalesce(p_idempotency_key, '')), 80), '');
  v_open int;
begin
  if uid is null then raise exception 'AUTH_REQUIRED'; end if;

  if v_key is not null then
    -- Relance : l'API renvoie l'état existant ; ici on refuse pour ne jamais retransférer.
    perform 1 from economy_payouts where user_id = uid and idempotency_key = v_key;
    if found then raise exception 'PAYOUT_DUPLICATE'; end if;
  end if;

  if p_amount_minor is null or p_amount_minor <= 0 then raise exception 'INVALID_AMOUNT'; end if;
  if p_method is distinct from 'mobile_money' then raise exception 'PAYOUT_METHOD_NOT_AVAILABLE'; end if;

  begin
    destination := p_destination_token::jsonb;
  exception when others then
    raise exception 'PAYOUT_DESTINATION_INVALID';
  end;
  if destination is null
     or coalesce(destination->>'prefix', '') !~ '^[0-9]{1,4}$'
     or coalesce(destination->>'phone', '') !~ '^[0-9]{6,15}$' then
    raise exception 'PAYOUT_DESTINATION_INVALID';
  end if;

  select * into k from creator_payout_profiles where user_id = uid for update;
  if not found or k.kyc_status <> 'verified' or not k.payout_verified then raise exception 'PAYOUT_KYC_REQUIRED'; end if;
  if k.risk_level <> 'normal' then raise exception 'PAYOUT_BLOCKED_FOR_RISK'; end if;

  select * into a from economy_accounts where user_id = uid for update;
  if not found then raise exception 'NO_EARNINGS_ACCOUNT'; end if;
  if upper(a.currency::text) <> 'XOF' then raise exception 'PAYOUT_CURRENCY_NOT_SUPPORTED'; end if;
  if p_amount_minor % 500 <> 0 then raise exception 'PAYOUT_AMOUNT_INVALID'; end if;

  select round(min_cashout * 100)::bigint into min_cash from creator_monetization where creator_id = uid;
  if p_amount_minor < coalesce(min_cash, 100000) then raise exception 'PAYOUT_BELOW_MINIMUM'; end if;
  if p_amount_minor > a.available_minor then raise exception 'INSUFFICIENT_AVAILABLE'; end if;

  -- Pas plus de 2 retraits en vol : limite l'exposition en cas d'incident fournisseur
  select count(*) into v_open from economy_payouts
   where user_id = uid and status in ('requested', 'processing', 'unknown');
  if v_open >= 2 then raise exception 'PAYOUT_TOO_MANY_OPEN'; end if;

  insert into economy_payouts (user_id, amount_minor, currency, method, destination_token, status, idempotency_key)
  values (uid, p_amount_minor, a.currency::text, 'mobile_money', p_destination_token, 'requested', v_key)
  returning id into p;

  update economy_accounts
     set available_minor = available_minor - p_amount_minor,
         payout_hold_minor = payout_hold_minor + p_amount_minor,
         updated_at = now()
   where user_id = uid;

  insert into economy_ledger (user_id, entry_type, bucket, direction, source, amount_minor, currency,
    reference_id, idempotency_key, metadata)
  values (uid, 'payout_hold', 'payout_hold', 'credit', 'payout', p_amount_minor, a.currency::text,
    p, 'payout_hold:' || p::text, jsonb_build_object('status', 'reserved'));

  return p;
end $$;

-- 2. Revenus publicitaires : créateur réel et monétisation activée obligatoires
create or replace function public.record_ad_creator_revenue(p_idempotency_key text, p_creator_id uuid,
  p_gross_minor bigint, p_provider_fee_minor bigint default 0, p_reference_id uuid default null,
  p_metadata jsonb default '{}'::jsonb)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare v_id uuid;
begin
  if auth.role() <> 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED'; end if;
  if nullif(trim(coalesce(p_idempotency_key, '')), '') is null then raise exception 'INVALID_ECONOMY_EVENT'; end if;

  -- Rejeu : renvoyer l'écriture existante sans revérifier l'éligibilité
  v_id := (public.find_ad_ledger(p_idempotency_key)).id;
  if v_id is not null then return v_id; end if;

  if not exists (select 1 from auth.users where id = p_creator_id) then raise exception 'CREATOR_NOT_FOUND'; end if;
  if not exists (select 1 from creator_monetization where creator_id = p_creator_id and enabled) then
    raise exception 'MONETIZATION_DISABLED';
  end if;
  if coalesce(p_provider_fee_minor, 0) < 0 or coalesce(p_provider_fee_minor, 0) > p_gross_minor then
    raise exception 'INVALID_ECONOMY_EVENT';
  end if;
  return public.record_economy_event('ads:' || p_idempotency_key, p_creator_id, 'ads', p_gross_minor,
    coalesce(p_provider_fee_minor, 0), 'XOF', p_reference_id, coalesce(p_metadata, '{}'::jsonb));
end $$;

-- Compatibilité : les écritures pub antérieures utilisaient la clé brute
create or replace function public.find_ad_ledger(p_idempotency_key text)
returns public.economy_ledger language sql stable security definer set search_path to 'public' as $$
  select * from economy_ledger
   where source = 'ads' and entry_type in ('earning', 'earning_held')
     and idempotency_key in ('ads:' || p_idempotency_key, p_idempotency_key)
   order by created_at limit 1;
$$;

-- 3. Annulation (fraude au clic, ajustement régie). p_ratio = part cumulée annulée, rejouable.
create or replace function public.reverse_ad_creator_revenue(p_idempotency_key text, p_ratio numeric default 1,
  p_reason text default 'ad_adjustment')
returns bigint language plpgsql security definer set search_path to 'public' as $$
declare
  l economy_ledger%rowtype;
  v_ratio numeric := least(greatest(coalesce(p_ratio, 1), 0), 1);
  v_done bigint;
  v_delta bigint;
begin
  if auth.role() <> 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED'; end if;
  l := public.find_ad_ledger(p_idempotency_key);
  if l.id is null then raise exception 'AD_REVENUE_NOT_FOUND'; end if;
  perform 1 from economy_ledger where id = l.id for update;
  perform 1 from economy_accounts where user_id = l.user_id for update;

  if l.entry_type = 'earning_held' then
    if v_ratio >= 0.999 then update economy_ledger set entry_type = 'earning_cancelled' where id = l.id; end if;
    return 0;
  end if;

  select coalesce(-sum(amount_minor), 0) into v_done from economy_ledger
   where idempotency_key like 'reversal:' || l.idempotency_key || ':%';
  v_delta := round(l.amount_minor * v_ratio)::bigint - v_done;
  if v_delta <= 0 then return 0; end if;

  insert into economy_ledger (user_id, entry_type, bucket, direction, source, amount_minor, currency,
    reference_id, idempotency_key, metadata)
  values (l.user_id, 'earning', 'available', 'debit', 'ads', -v_delta, l.currency, l.reference_id,
    'reversal:' || l.idempotency_key || ':' || (v_done + v_delta),
    jsonb_build_object('reason', left(coalesce(p_reason, ''), 200), 'reversed_ledger_id', l.id));
  update economy_accounts set available_minor = available_minor - v_delta,
    lifetime_minor = lifetime_minor - v_delta, updated_at = now() where user_id = l.user_id;
  return v_delta;
end $$;

-- 4. Retraits bloqués « requested » sans transfert fournisseur : libération par la réconciliation
create or replace function public.list_payouts_to_reconcile(p_limit int default 25)
returns setof public.economy_payouts language sql stable security definer set search_path to 'public' as $$
  select * from economy_payouts
   where status in ('requested', 'processing', 'unknown')
     and created_at < now() - interval '10 minutes'
   order by created_at
   limit least(greatest(coalesce(p_limit, 25), 1), 100);
$$;

-- 5. Tableau de bord : tendance 30 j, cumul, revenus en attente de conversion, motif d'échec des retraits
create or replace function public.get_economy_dashboard() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare uid uuid := auth.uid(); a economy_accounts%rowtype; m creator_monetization%rowtype;
  k creator_payout_profiles%rowtype;
begin
  if uid is null then raise exception 'AUTH_REQUIRED'; end if;
  select * into a from economy_accounts where user_id = uid;
  select * into m from creator_monetization where creator_id = uid;
  select * into k from creator_payout_profiles where user_id = uid;
  return jsonb_build_object(
    'currency', coalesce(a.currency, 'XOF'),
    'available_minor', coalesce(a.available_minor, 0),
    'pending_minor', coalesce(a.pending_minor, 0),
    'payout_hold_minor', coalesce(a.payout_hold_minor, 0),
    'lifetime_minor', coalesce(a.lifetime_minor, 0),
    'paid_out_minor', (select coalesce(sum(amount_minor), 0) from economy_payouts where user_id = uid and status = 'paid'),
    'min_cashout_minor', round(coalesce(m.min_cashout, 1000) * 100),
    'monetization', jsonb_build_object('enabled', coalesce(m.enabled, false)),
    'kyc_status', coalesce(k.kyc_status, 'pending'),
    'kyc_verified', coalesce(k.kyc_status = 'verified' and k.payout_verified, false),
    'payout_blocked', coalesce(k.risk_level <> 'normal', false),
    'open_payouts', (select count(*) from economy_payouts where user_id = uid and status in ('requested', 'processing', 'unknown')),
    'last_30d_minor', (select coalesce(sum(amount_minor), 0) from economy_ledger
                        where user_id = uid and entry_type = 'earning' and created_at >= now() - interval '30 days'),
    'prev_30d_minor', (select coalesce(sum(amount_minor), 0) from economy_ledger
                        where user_id = uid and entry_type = 'earning'
                          and created_at >= now() - interval '60 days' and created_at < now() - interval '30 days'),
    'held', (select coalesce(jsonb_agg(jsonb_build_object('currency', currency, 'amount_minor', total)), '[]'::jsonb) from (
        select currency, sum(amount_minor) as total from economy_ledger
         where user_id = uid and entry_type = 'earning_held' group by currency) h),
    'by_source', (select coalesce(jsonb_agg(to_jsonb(s) order by s.net_minor desc), '[]'::jsonb) from (
        select source, sum(amount_minor) as net_minor from economy_ledger
         where user_id = uid and entry_type = 'earning' group by source having sum(amount_minor) <> 0) s),
    'recent', (select coalesce(jsonb_agg(to_jsonb(r) order by r.created_at desc), '[]'::jsonb) from (
        select id, source, amount_minor as net_minor, created_at,
               (idempotency_key like 'reversal:%') as reversal
          from economy_ledger
         where user_id = uid and entry_type = 'earning' order by created_at desc limit 20) r),
    'payouts', (select coalesce(jsonb_agg(to_jsonb(p) order by p.created_at desc), '[]'::jsonb) from (
        select id, amount_minor, status, created_at, processed_at,
               case when status = 'cancelled' then failure_reason end as failure_reason
          from economy_payouts where user_id = uid order by created_at desc limit 10) p)
  );
end $$;

revoke all on function public.request_economy_payout(bigint, text, text, text) from public, anon;
grant execute on function public.request_economy_payout(bigint, text, text, text) to authenticated, service_role;
revoke all on function public.record_ad_creator_revenue(text, uuid, bigint, bigint, uuid, jsonb),
  public.find_ad_ledger(text), public.reverse_ad_creator_revenue(text, numeric, text),
  public.list_payouts_to_reconcile(int) from public, anon, authenticated;
grant execute on function public.record_ad_creator_revenue(text, uuid, bigint, bigint, uuid, jsonb),
  public.find_ad_ledger(text), public.reverse_ad_creator_revenue(text, numeric, text),
  public.list_payouts_to_reconcile(int) to service_role;
revoke all on function public.get_economy_dashboard() from public, anon;
grant execute on function public.get_economy_dashboard() to authenticated, service_role;

notify pgrst, 'reload schema';
commit;
