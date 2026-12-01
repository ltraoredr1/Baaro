-- Boost de publication (24 h) et billets de live
begin;

create table if not exists public.post_boosts (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  buyer_id uuid not null references auth.users(id) on delete cascade,
  budget_minor bigint not null,
  duration_hours integer not null default 24,
  status text not null default 'active',
  starts_at timestamptz not null default now(),
  ends_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists post_boosts_active_idx on public.post_boosts (ends_at) where status = 'active';

alter table public.community_events add column if not exists ticket_price_minor bigint;
alter table public.community_events drop constraint if exists community_events_ticket_price_check;
alter table public.community_events add constraint community_events_ticket_price_check
  check (ticket_price_minor is null or ticket_price_minor between 50000 and 5000000);

-- Le lien est séparé de l'événement pour n'être lu que par les ayants droit
create table if not exists public.community_event_access (
  event_id uuid primary key references public.community_events(id) on delete cascade,
  url text not null check (url ~* '^https://' and char_length(url) <= 500)
);

create table if not exists public.live_tickets (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.community_events(id) on delete cascade,
  buyer_id uuid not null references auth.users(id) on delete cascade,
  organizer_id uuid not null,
  amount_minor bigint not null,
  currency text not null default 'XOF',
  status text not null default 'paid',
  provider text,
  provider_reference text,
  ticket_code text not null unique,
  created_at timestamptz not null default now()
);
create index if not exists live_tickets_event_buyer_idx on public.live_tickets (event_id, buyer_id);

alter table public.post_boosts enable row level security;
alter table public.live_tickets enable row level security;
alter table public.community_event_access enable row level security;
revoke all on public.post_boosts, public.live_tickets, public.community_event_access from anon, authenticated;
grant select on public.post_boosts, public.live_tickets to authenticated;
grant select, insert, update, delete on public.community_event_access to authenticated;
grant all on public.post_boosts, public.live_tickets, public.community_event_access to service_role;

drop policy if exists post_boosts_own on public.post_boosts;
create policy post_boosts_own on public.post_boosts for select to authenticated using (buyer_id = auth.uid());
drop policy if exists live_tickets_own on public.live_tickets;
create policy live_tickets_own on public.live_tickets for select to authenticated
  using (buyer_id = auth.uid() or organizer_id = auth.uid());
drop policy if exists event_access_organizer on public.community_event_access;
create policy event_access_organizer on public.community_event_access for all to authenticated
  using (exists (select 1 from public.community_events e where e.id = event_id and e.organizer_id = auth.uid()))
  with check (exists (select 1 from public.community_events e where e.id = event_id and e.organizer_id = auth.uid()));

create or replace function public.get_boosted_post_ids() returns setof uuid
language sql volatile security definer set search_path to 'public' as $$
  select post_id from (
    select distinct b.post_id from post_boosts b join posts p on p.id = b.post_id
     where b.status = 'active' and b.ends_at > now() and p.audience = 'public' and p.is_shadow is not true
  ) x order by random() limit 2;
$$;

create or replace function public.start_post_boost_checkout(p_post_id uuid) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare uid uuid := auth.uid(); p monetization_products%rowtype; i monetization_checkout_intents%rowtype;
begin
  if uid is null then raise exception 'AUTH_REQUIRED'; end if;
  if not exists (select 1 from posts where id = p_post_id and author_id = uid
                  and audience = 'public' and is_shadow is not true) then
    raise exception 'POST_NOT_BOOSTABLE';
  end if;
  if exists (select 1 from post_boosts where post_id = p_post_id and status = 'active' and ends_at > now()) then
    raise exception 'ALREADY_BOOSTED';
  end if;
  select * into p from monetization_products where code = 'boost_post_24h' and active;
  if not found or coalesce(p.price_minor, 0) <= 0 then raise exception 'PRODUCT_NOT_FOUND'; end if;
  insert into monetization_checkout_intents (user_id, product_code, amount_minor, currency, metadata)
  values (uid, p.code, p.price_minor, p.currency, jsonb_build_object('post_id', p_post_id))
  returning * into i;
  return jsonb_build_object('id', i.id, 'amount_minor', i.amount_minor, 'currency', i.currency);
end $$;

create or replace function public.start_live_ticket_checkout(p_event_id uuid) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare uid uuid := auth.uid(); e community_events%rowtype; i monetization_checkout_intents%rowtype;
begin
  if uid is null then raise exception 'AUTH_REQUIRED'; end if;
  select * into e from community_events where id = p_event_id and status = 'published';
  if not found or e.ticket_price_minor is null or e.organizer_id is null
     or coalesce(e.ends_at, e.starts_at + interval '1 day') < now() then
    raise exception 'EVENT_NOT_ON_SALE';
  end if;
  if e.organizer_id = uid then raise exception 'OWN_EVENT'; end if;
  if e.group_id is not null and public.group_role(e.group_id) is null then raise exception 'NOT_A_MEMBER'; end if;
  if public.is_blocked(uid, e.organizer_id) then raise exception 'USER_BLOCKED'; end if;
  if exists (select 1 from live_tickets where event_id = e.id and buyer_id = uid and status = 'paid') then
    raise exception 'ALREADY_PURCHASED';
  end if;
  insert into monetization_checkout_intents (user_id, product_code, amount_minor, currency, metadata)
  values (uid, 'live_ticket', e.ticket_price_minor, 'XOF', jsonb_build_object('event_id', e.id))
  returning * into i;
  return jsonb_build_object('id', i.id, 'amount_minor', i.amount_minor, 'currency', i.currency);
end $$;

create or replace function public.get_event_access(p_event_id uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare uid uuid := auth.uid(); e community_events%rowtype; v_code text; v_ok boolean;
begin
  if uid is null then raise exception 'AUTH_REQUIRED'; end if;
  select * into e from community_events where id = p_event_id;
  if not found then return jsonb_build_object('allowed', false); end if;
  select ticket_code into v_code from live_tickets
   where event_id = e.id and buyer_id = uid and status = 'paid' limit 1;
  v_ok := e.organizer_id = uid or v_code is not null
    or (e.ticket_price_minor is null and (e.group_id is null or public.group_role(e.group_id) is not null));
  return jsonb_build_object('allowed', coalesce(v_ok, false), 'ticket_code', v_code,
    'url', case when v_ok then (select url from community_event_access where event_id = e.id) end);
end $$;

-- Un remboursement annule le billet ou le boost
create or replace function public.cancel_refunded_perks() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if new.product_code = 'live_ticket' then
    update live_tickets set status = 'refunded'
     where buyer_id = new.user_id and provider_reference = new.provider_reference;
  elsif new.product_code = 'boost_post_24h' then
    update post_boosts set status = 'cancelled'
     where buyer_id = new.user_id and post_id = (new.metadata->>'post_id')::uuid;
  end if;
  return new;
end $$;
drop trigger if exists cancel_refunded_perks on public.monetization_checkout_intents;
create trigger cancel_refunded_perks after update of status on public.monetization_checkout_intents
  for each row when (new.status = 'refunded' and old.status is distinct from 'refunded')
  execute function public.cancel_refunded_perks();

-- Ces deux produits ne passent que par leurs fonctions dédiées
do $$
declare d text := pg_get_functiondef('public.start_monetization_checkout'::regproc);
  a text := '(''creator_subscription'', ''video_gift'')';
begin
  if position('''creator_subscription'', ''video_gift'', ''live_ticket''' in d) = 0 then
    if position(a in d) = 0 then raise exception 'CHECKOUT_GUARD_NOT_APPLIED'; end if;
    execute replace(d, a, '(''creator_subscription'', ''video_gift'', ''live_ticket'', ''boost_post_24h'')');
  end if;
end $$;

-- Prix : conservé s'il existe déjà (boost : 1 000 FCFA sinon)
insert into public.monetization_products (code, name, category, price_minor, currency, active, description)
values ('boost_post_24h', 'Boost publication', 'boost', 100000, 'XOF', true, 'Publication mise en avant 24 h'),
       ('live_ticket', 'Billet Live', 'live', 100000, 'XOF', true, 'Prix fixé par l''organisateur')
on conflict (code) do update set active = true,
  price_minor = case when coalesce(monetization_products.price_minor, 0) > 0
                     then monetization_products.price_minor else excluded.price_minor end;

revoke all on function public.start_post_boost_checkout(uuid), public.start_live_ticket_checkout(uuid),
  public.get_event_access(uuid), public.cancel_refunded_perks() from public, anon;
grant execute on function public.start_post_boost_checkout(uuid), public.start_live_ticket_checkout(uuid),
  public.get_event_access(uuid) to authenticated, service_role;
grant execute on function public.get_boosted_post_ids() to anon, authenticated, service_role;

notify pgrst, 'reload schema';
commit;
