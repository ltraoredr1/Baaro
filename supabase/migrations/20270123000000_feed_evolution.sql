-- BAARO fil : masquage, affinité « Pour toi », statistiques auteur (rejouable)
begin;

alter table public.feed_events add column if not exists duration_seconds integer not null default 0;
create index if not exists feed_events_user_created_idx on public.feed_events (user_id, created_at desc);
create index if not exists feed_events_post_type_idx on public.feed_events (post_id, event_type);

-- Requis par l'upsert idempotent (ON CONFLICT) sous RLS
drop policy if exists feed_events_select_own on public.feed_events;
create policy feed_events_select_own on public.feed_events for select to authenticated
  using (user_id = auth.uid());

create table if not exists public.post_hidden (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  post_id uuid not null references public.posts(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, post_id)
);
create table if not exists public.feed_muted_authors (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  author_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, author_id)
);
alter table public.post_hidden enable row level security;
alter table public.feed_muted_authors enable row level security;
drop policy if exists post_hidden_owner on public.post_hidden;
create policy post_hidden_owner on public.post_hidden for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists feed_muted_authors_owner on public.feed_muted_authors;
create policy feed_muted_authors_owner on public.feed_muted_authors for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke all on public.post_hidden, public.feed_muted_authors from anon;
grant select, insert, update, delete on public.post_hidden, public.feed_muted_authors to authenticated;

-- Affinité par auteur sur 30 jours. Les publications Ombre sont exclues
-- pour ne jamais révéler leur auteur.
create or replace function public.get_feed_affinity()
returns table(author_id uuid, weight numeric)
language sql stable security definer set search_path to 'pg_catalog', 'public' as $$
  with signals as (
    select l.post_id, 3::numeric as w from public.post_likes l
      where l.user_id = auth.uid() and l.created_at > now() - interval '30 days'
    union all
    select c.post_id, 4 from public.comments c
      where c.author_id = auth.uid() and c.created_at > now() - interval '30 days'
    union all
    select r.post_id, 5 from public.post_reposts r
      where r.user_id = auth.uid() and r.created_at > now() - interval '30 days'
    union all
    select e.post_id, max(case e.event_type
        when 'open' then 1
        when 'watch' then least(e.duration_seconds, 60) / 20.0
        else 0 end)
      from public.feed_events e
      where e.user_id = auth.uid() and e.created_at > now() - interval '30 days'
        and e.event_type in ('open', 'watch')
      group by e.post_id, e.event_type
    union all
    select h.post_id, -8 from public.post_hidden h
      where h.user_id = auth.uid() and h.created_at > now() - interval '30 days'
  )
  select p.author_id, round(sum(s.w), 2)
    from signals s join public.posts p on p.id = s.post_id
   where auth.uid() is not null and p.author_id <> auth.uid() and p.is_shadow is not true
   group by p.author_id
   order by abs(sum(s.w)) desc
   limit 200;
$$;

-- Statistiques agrégées, réservées à l'auteur de la publication
create or replace function public.get_post_insights(p_post_id uuid)
returns jsonb
language plpgsql stable security definer set search_path to 'pg_catalog', 'public' as $$
begin
  if not exists (select 1 from public.posts where id = p_post_id and author_id = auth.uid()) then
    raise exception 'ACCESS_DENIED' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'reach', (select count(distinct viewer_id) from public.post_views where post_id = p_post_id),
    'opens', (select count(distinct user_id) from public.feed_events
               where post_id = p_post_id and event_type = 'open' and user_id <> auth.uid()),
    'read_seconds', (select coalesce(round(avg(duration_seconds)), 0) from public.feed_events
               where post_id = p_post_id and event_type = 'watch' and user_id <> auth.uid()),
    'saves', (select count(*) from public.post_bookmarks where post_id = p_post_id),
    'shares', (select count(*) from public.post_shares where post_id = p_post_id)
  );
end;
$$;

revoke all on function public.get_feed_affinity() from public, anon;
revoke all on function public.get_post_insights(uuid) from public, anon;
grant execute on function public.get_feed_affinity() to authenticated, service_role;
grant execute on function public.get_post_insights(uuid) to authenticated, service_role;

notify pgrst, 'reload schema';
commit;
