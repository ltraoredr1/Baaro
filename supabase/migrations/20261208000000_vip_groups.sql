-- Groupes VIP payants (abonnement de 30 jours)
begin;

alter table public.groups add column if not exists vip_price_minor bigint;
alter table public.groups drop constraint if exists groups_vip_price_check;
alter table public.groups add constraint groups_vip_price_check
  check (vip_price_minor is null or vip_price_minor between 50000 and 5000000);

create table if not exists public.vip_group_subscriptions (
  group_id uuid not null references public.groups(id) on delete cascade,
  subscriber_id uuid not null references auth.users(id) on delete cascade,
  price_minor bigint not null,
  currency text not null default 'XOF',
  status text not null default 'active',
  period_end timestamptz not null,
  primary key (group_id, subscriber_id)
);
alter table public.vip_group_subscriptions enable row level security;
revoke all on public.vip_group_subscriptions from anon, authenticated;
grant select on public.vip_group_subscriptions to authenticated;
grant all on public.vip_group_subscriptions to service_role;
drop policy if exists vip_subs_read on public.vip_group_subscriptions;
create policy vip_subs_read on public.vip_group_subscriptions for select to authenticated
  using (subscriber_id = auth.uid() or public.group_role(group_id) = 'owner');

-- On n'entre pas dans un groupe payant sans abonnement (même avec une invitation)
create or replace function public.guard_vip_join() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if exists (select 1 from groups where id = new.group_id and vip_price_minor is not null and owner_id <> new.user_id)
     and not exists (select 1 from vip_group_subscriptions where group_id = new.group_id
                      and subscriber_id = new.user_id and status = 'active' and period_end > now())
     and not exists (select 1 from group_members where group_id = new.group_id and user_id = new.user_id) then
    raise exception 'VIP_PAYMENT_REQUIRED';
  end if;
  return new;
end $$;
drop trigger if exists guard_vip_join on public.group_members;
create trigger guard_vip_join before insert on public.group_members
  for each row execute function public.guard_vip_join();

create or replace function public.grant_vip_membership() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if new.status = 'active' and new.period_end > now() and not public.is_banned(new.group_id, new.subscriber_id) then
    insert into group_members (group_id, user_id, role) values (new.group_id, new.subscriber_id, 'member')
    on conflict do nothing;
  end if;
  return new;
end $$;
drop trigger if exists grant_vip_membership on public.vip_group_subscriptions;
create trigger grant_vip_membership after insert or update on public.vip_group_subscriptions
  for each row execute function public.grant_vip_membership();

-- Les messages d'un groupe payant sont réservés à ses membres
create or replace function public.can_read_group_content(p_group uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select not exists (select 1 from groups where id = p_group and vip_price_minor is not null)
    or public.group_role(p_group) is not null;
$$;
drop policy if exists vip_members_only on public.channel_messages;
create policy vip_members_only on public.channel_messages as restrictive for select to anon, authenticated
  using (public.can_read_group_content(public.channel_group(channel_id)));

create or replace function public.start_vip_group_checkout(p_group_id uuid) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare uid uuid := auth.uid(); g groups%rowtype; i monetization_checkout_intents%rowtype;
begin
  if uid is null then raise exception 'AUTH_REQUIRED'; end if;
  select * into g from groups where id = p_group_id;
  if not found or g.vip_price_minor is null or coalesce(g.is_public, true) is not true then
    raise exception 'GROUP_NOT_ON_SALE';
  end if;
  if g.owner_id = uid then raise exception 'OWN_GROUP'; end if;
  if public.is_banned(g.id, uid) or public.is_blocked(uid, g.owner_id) then raise exception 'USER_BLOCKED'; end if;
  if exists (select 1 from group_members where group_id = g.id and user_id = uid)
     and not exists (select 1 from vip_group_subscriptions where group_id = g.id and subscriber_id = uid and status = 'active') then
    raise exception 'ALREADY_MEMBER';
  end if;
  insert into monetization_checkout_intents (user_id, product_code, amount_minor, currency, metadata)
  values (uid, 'vip_group_monthly', g.vip_price_minor, 'XOF', jsonb_build_object('group_id', g.id))
  returning * into i;
  return jsonb_build_object('id', i.id, 'amount_minor', i.amount_minor, 'currency', i.currency);
end $$;

-- Paiement : le renouvellement s'ajoute au temps restant, le propriétaire est crédité
do $$
declare d text := pg_get_functiondef('public.fulfill_monetization_checkout'::regproc);
  a text := 'period_end = excluded.period_end;';
begin
  if position('vip-group:' in d) = 0 then
    if position(a in d) = 0 then raise exception 'VIP_FULFILL_NOT_APPLIED'; end if;
    execute replace(d, a,
      'period_end = greatest(coalesce(public.vip_group_subscriptions.period_end, now()), now()) + interval ''30 days'';
        v_ledger_id := public.record_economy_event(''vip-group:'' || i.id, (SELECT owner_id FROM public.groups WHERE id = v_group_id),
          ''subscriptions'', i.amount_minor, 0, i.currency, i.id, jsonb_build_object(''buyer_id'', i.user_id, ''provider'', p_provider));');
  end if;

  d := pg_get_functiondef('public.reverse_payment'::regproc);
  if position('vip-group:' in d) = 0 then
    if position('''training:'']' in d) = 0 then raise exception 'VIP_REFUND_NOT_APPLIED'; end if;
    execute replace(d, '''training:'']', '''training:'', ''vip-group:'']');
  end if;

  d := pg_get_functiondef('public.start_monetization_checkout'::regproc);
  if position('''vip_group_monthly'', ''boost_post_24h'')' in d) = 0 then
    a := '''live_ticket'', ''boost_post_24h'')';
    if position(a in d) = 0 then raise exception 'CHECKOUT_GUARD_NOT_APPLIED'; end if;
    execute replace(d, a, '''live_ticket'', ''vip_group_monthly'', ''boost_post_24h'')');
  end if;
end $$;

create or replace function public.cancel_refunded_perks() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_group uuid; v_end timestamptz;
begin
  if new.product_code = 'live_ticket' then
    update live_tickets set status = 'refunded'
     where buyer_id = new.user_id and provider_reference = new.provider_reference;
  elsif new.product_code = 'boost_post_24h' then
    update post_boosts set status = 'cancelled'
     where buyer_id = new.user_id and post_id = (new.metadata->>'post_id')::uuid;
  elsif new.product_code = 'vip_group_monthly' then
    v_group := (new.metadata->>'group_id')::uuid;
    update vip_group_subscriptions set period_end = period_end - interval '30 days',
      status = case when period_end - interval '30 days' > now() then status else 'cancelled' end
     where group_id = v_group and subscriber_id = new.user_id returning period_end into v_end;
    if v_end <= now() then
      delete from group_members where group_id = v_group and user_id = new.user_id and role = 'member';
    end if;
  end if;
  return new;
end $$;

-- L'expiration retire aussi l'accès aux groupes payants
do $$
declare d text := pg_get_functiondef('public.expire_billing'::regproc);
  a text := 'perform set_config(''baaro.billing'', ''off'', true);';
begin
  if position('vip_group_subscriptions' in d) = 0 then
    if position(a in d) = 0 then raise exception 'VIP_EXPIRY_NOT_APPLIED'; end if;
    execute replace(d, a, 'delete from group_members m using vip_group_subscriptions s, groups g
   where s.group_id = m.group_id and s.subscriber_id = m.user_id and g.id = m.group_id
     and g.vip_price_minor is not null and m.role = ''member'' and s.status = ''active'' and s.period_end < now();
  update vip_group_subscriptions set status = ''expired'' where status = ''active'' and period_end < now();
  ' || a);
  end if;
end $$;

insert into public.monetization_products (code, name, category, price_minor, currency, active, description)
values ('vip_group_monthly', 'Groupe VIP', 'subscription', 100000, 'XOF', true, 'Prix fixé par le propriétaire du groupe')
on conflict (code) do update set active = true;

revoke all on function public.start_vip_group_checkout(uuid), public.guard_vip_join(),
  public.grant_vip_membership() from public, anon;
grant execute on function public.start_vip_group_checkout(uuid) to authenticated, service_role;
grant execute on function public.can_read_group_content(uuid) to anon, authenticated, service_role;

notify pgrst, 'reload schema';
commit;
