-- BAARO Economy v3 — expiration/renouvellement, publications abonnés, vérification d'identité
begin;

-- 1. Expiration des boutiques et entreprises -------------------------------
create or replace function public.shops_protect_billing() returns trigger
language plpgsql set search_path to 'public' as $$
begin
  if auth.role() = 'authenticated' and current_setting('baaro.billing', true) is distinct from 'on' then
    new.is_active := old.is_active;
    new.subscription_status := old.subscription_status;
    new.trial_ends_at := old.trial_ends_at;
    new.subscription_expires_at := old.subscription_expires_at;
  end if;
  return new;
end $$;

create or replace function public.companies_guard_billing() returns trigger
language plpgsql set search_path to 'public' as $$
begin
  if auth.role() is distinct from 'authenticated' or current_setting('baaro.billing', true) = 'on' then return new; end if;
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

create or replace function public.expire_billing() returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  perform set_config('baaro.billing', 'on', true);
  update shops set is_active = false, subscription_status = 'expired'
   where (subscription_status = 'trial' and trial_ends_at < now())
      or (subscription_status = 'active' and subscription_expires_at < now());
  update companies set is_active = false, subscription_status = 'expired', updated_at = now()
   where (subscription_status = 'trial' and trial_ends_at < now())
      or (subscription_status = 'active' and subscription_ends_at < now());
  perform set_config('baaro.billing', 'off', true);
end $$;

-- Le renouvellement s'ajoute au temps restant
create or replace function public.activate_shop_subscription(p_shop_id uuid, p_payment_ref text,
  p_amount numeric, p_currency text, p_provider text, p_was_premium boolean)
returns void language plpgsql security definer set search_path to 'public' as $$
declare v_from timestamptz;
begin
  select greatest(now(), coalesce(case subscription_status when 'active' then subscription_expires_at
           when 'trial' then trial_ends_at end, now())) into v_from from shops where id = p_shop_id for update;
  update shop_subscriptions set status = 'confirmed', period_start = v_from, period_end = v_from + interval '1 year'
   where payment_ref = p_payment_ref and shop_id = p_shop_id and status = 'pending';
  if not found then return; end if;
  update shops set is_active = true, subscription_status = 'active',
    subscription_expires_at = v_from + interval '1 year' where id = p_shop_id;
end $$;

create or replace function public.activate_company_subscription(p_company_id uuid, p_payment_ref text,
  p_amount numeric, p_currency text, p_provider text, p_was_premium boolean)
returns void language plpgsql security definer set search_path to 'public' as $$
declare v_from timestamptz;
begin
  select greatest(now(), coalesce(case subscription_status when 'active' then subscription_ends_at
           when 'trial' then trial_ends_at end, now())) into v_from from companies where id = p_company_id for update;
  update company_subscriptions set status = 'confirmed', period_start = v_from, period_end = v_from + interval '1 year'
   where payment_ref = p_payment_ref and company_id = p_company_id and status = 'pending';
  if not found then return; end if;
  update companies set is_active = true, subscription_status = 'active',
    subscription_ends_at = v_from + interval '1 year', updated_at = now() where id = p_company_id;
end $$;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('baaro-expire-billing', '17 * * * *', 'select public.expire_billing()');
  end if;
end $$;

-- 2. Publications réservées aux abonnés ------------------------------------
alter table public.posts add column if not exists audience text not null default 'public';
alter table public.posts drop constraint if exists posts_audience_check;
alter table public.posts add constraint posts_audience_check
  check (audience in ('public', 'subscribers') and (audience = 'public' or is_shadow is not true));

create or replace function public.can_view_post(p_author uuid, p_audience text) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select p_audience = 'public' or p_author = auth.uid() or exists (
    select 1 from creator_subscriptions where creator_id = p_author and subscriber_id = auth.uid()
      and status = 'active' and current_period_end > now());
$$;

drop policy if exists "posts_subscribers_only" on public.posts;
create policy "posts_subscribers_only" on public.posts as restrictive for select
  to anon, authenticated using (public.can_view_post(author_id, audience));

-- La recherche contourne les règles d'accès : on y applique le même filtre
do $$
declare d text := pg_get_functiondef('public.global_discovery_search'::regproc);
begin
  if position('can_view_post' in d) = 0 then
    if position('po.is_shadow IS FALSE' in d) = 0 then raise exception 'SEARCH_FILTER_NOT_APPLIED'; end if;
    execute replace(d, 'po.is_shadow IS FALSE', 'public.can_view_post(po.author_id, po.audience) AND po.is_shadow IS FALSE');
  end if;
end $$;

create or replace function public.get_creator_offer(p_creator_id uuid) returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object(
    'enabled', coalesce((select enabled from creator_monetization where creator_id = p_creator_id), false),
    'until', (select current_period_end from creator_subscriptions where creator_id = p_creator_id
               and subscriber_id = auth.uid() and status = 'active' and current_period_end > now()),
    'price_minor', 50000);
$$;

-- N'avait pas le droit d'écrire le paiement : l'abonnement ne pouvait pas démarrer
create or replace function public.start_creator_subscription_checkout(p_creator_id uuid, p_amount_minor bigint default 50000)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare uid uuid := auth.uid(); i monetization_checkout_intents%rowtype;
begin
  if uid is null then raise exception 'AUTH_REQUIRED'; end if;
  if p_creator_id is null or p_creator_id = uid then raise exception 'INVALID_CREATOR'; end if;
  if public.is_blocked(uid, p_creator_id) then raise exception 'USER_BLOCKED'; end if;
  if not exists (select 1 from creator_monetization where creator_id = p_creator_id and enabled) then
    raise exception 'CREATOR_NOT_OPEN';
  end if;
  insert into monetization_checkout_intents (user_id, product_code, amount_minor, currency, metadata)
  values (uid, 'creator_subscription', 50000, 'XOF', jsonb_build_object('creator_id', p_creator_id))
  returning * into i;
  return jsonb_build_object('id', i.id, 'amount_minor', i.amount_minor, 'currency', i.currency);
end $$;

-- 3. Vérification d'identité ------------------------------------------------
create or replace function public.submit_payout_kyc(p_legal_name text, p_country text, p_paths text[])
returns text language plpgsql security definer set search_path to 'public' as $$
declare uid uuid := auth.uid(); v_status text;
begin
  if uid is null then raise exception 'AUTH_REQUIRED'; end if;
  if char_length(btrim(coalesce(p_legal_name, ''))) not between 3 and 120
     or upper(coalesce(p_country, '')) !~ '^[A-Z]{2}$'
     or coalesce(array_length(p_paths, 1), 0) not between 1 and 3
     or exists (select 1 from unnest(p_paths) x where x not like uid::text || '/%') then
    raise exception 'INVALID_KYC';
  end if;
  select kyc_status into v_status from creator_payout_profiles where user_id = uid;
  if v_status in ('verified', 'suspended') then raise exception 'KYC_LOCKED'; end if;
  insert into creator_payout_profiles (user_id, kyc_status, legal_name, country_code, metadata, updated_at)
  values (uid, 'submitted', btrim(p_legal_name), upper(p_country), jsonb_build_object('documents', p_paths), now())
  on conflict (user_id) do update set kyc_status = 'submitted', legal_name = excluded.legal_name,
    country_code = excluded.country_code, metadata = excluded.metadata, payout_verified = false, updated_at = now();
  return 'submitted';
end $$;

create or replace function public.admin_review_payout_kyc(p_user_id uuid, p_approve boolean, p_note text default null)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if auth.uid() is not null and not exists (select 1 from profiles where id = auth.uid() and is_admin) then
    raise exception 'ADMIN_REQUIRED';
  end if;
  update creator_payout_profiles set
    kyc_status = case when p_approve then 'verified' else 'rejected' end,
    payout_verified = p_approve, verified_at = case when p_approve then now() end,
    metadata = metadata || jsonb_build_object('note', p_note), updated_at = now()
   where user_id = p_user_id and kyc_status = 'submitted';
  if not found then raise exception 'NO_PENDING_KYC'; end if;
end $$;

do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('kyc-documents', 'kyc-documents', false, 5242880, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
    on conflict (id) do update set public = false;
    execute 'drop policy if exists kyc_insert_own on storage.objects';
    execute $p$create policy kyc_insert_own on storage.objects for insert to authenticated
      with check (bucket_id = 'kyc-documents' and (storage.foldername(name))[1] = auth.uid()::text)$p$;
    execute 'drop policy if exists kyc_read on storage.objects';
    execute $p$create policy kyc_read on storage.objects for select to authenticated
      using (bucket_id = 'kyc-documents' and ((storage.foldername(name))[1] = auth.uid()::text
        or exists (select 1 from public.profiles where id = auth.uid() and is_admin)))$p$;
  end if;
end $$;

revoke all on function public.activate_shop_subscription(uuid, text, numeric, text, text, boolean),
  public.activate_company_subscription(uuid, text, numeric, text, text, boolean) from public, anon, authenticated;
grant execute on function public.activate_shop_subscription(uuid, text, numeric, text, text, boolean),
  public.activate_company_subscription(uuid, text, numeric, text, text, boolean) to service_role;
revoke all on function public.expire_billing(), public.get_creator_offer(uuid),
  public.start_creator_subscription_checkout(uuid, bigint), public.submit_payout_kyc(text, text, text[]),
  public.admin_review_payout_kyc(uuid, boolean, text) from public, anon;
grant execute on function public.expire_billing(), public.get_creator_offer(uuid),
  public.start_creator_subscription_checkout(uuid, bigint), public.submit_payout_kyc(text, text, text[]),
  public.admin_review_payout_kyc(uuid, boolean, text) to authenticated, service_role;
grant execute on function public.can_view_post(uuid, text) to anon, authenticated, service_role;

notify pgrst, 'reload schema';
commit;
