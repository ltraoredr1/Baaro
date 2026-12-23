-- BAARO fil : recherche, tendances, brouillons/programmation, alertes auteur (rejouable)
begin;

create extension if not exists pg_trgm with schema public;
create index if not exists posts_text_trgm_idx on public.posts using gin (text public.gin_trgm_ops);

-- ---------- Recherche et tendances ----------
create or replace function public.search_feed_posts(
  p_query text,
  p_before timestamptz default null,
  p_before_id uuid default null,
  p_limit integer default 20
)
returns table(id uuid, text text, created_at timestamptz, author_id uuid, display_name text, handle text, avatar_url text)
language sql stable security definer set search_path to 'pg_catalog', 'public' as $$
  select p.id, p.text, p.created_at, p.author_id, pr.display_name, pr.handle, pr.avatar_url
    from public.posts p
    left join public.profiles pr on pr.id = p.author_id
   where length(btrim(coalesce(p_query, ''))) between 2 and 80
     and p.is_shadow is not true
     and p.text ilike '%' || replace(replace(replace(btrim(p_query), '\', '\\'), '%', '\%'), '_', '\_') || '%'
     and public.can_view_post(p.author_id, p.audience)
     and not coalesce(public.is_blocked(auth.uid(), p.author_id), false)
     and (p_before is null or (p.created_at, p.id) < (p_before, p_before_id))
   order by p.created_at desc, p.id desc
   limit least(greatest(coalesce(p_limit, 20), 1), 50);
$$;

create or replace function public.get_trending_hashtags(p_limit integer default 8)
returns table(tag text, posts bigint)
language sql stable security definer set search_path to 'pg_catalog', 'public' as $$
  with tags as (
    select distinct p.id, p.author_id, m[1] as tag
      from public.posts p,
           lateral regexp_matches(lower(p.text), '#([[:alpha:]_][[:alnum:]_]*)', 'g') as m
     where p.created_at > now() - interval '7 days'
       and p.is_shadow is not true and p.audience = 'public'
  )
  -- Classé par nombre d'auteurs distincts : un seul compte ne fait pas une tendance.
  select t.tag, count(*) from tags t
   group by t.tag
   order by count(distinct t.author_id) desc, count(*) desc, t.tag
   limit least(greatest(coalesce(p_limit, 8), 1), 20);
$$;

-- ---------- Alertes de publication ----------
create table if not exists public.author_post_alerts (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  author_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, author_id)
);
create index if not exists author_post_alerts_author_idx on public.author_post_alerts (author_id);
alter table public.author_post_alerts enable row level security;
drop policy if exists author_post_alerts_owner on public.author_post_alerts;
create policy author_post_alerts_owner on public.author_post_alerts for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid() and author_id <> auth.uid());
revoke all on public.author_post_alerts from anon;
grant select, insert, update, delete on public.author_post_alerts to authenticated;

create or replace function public.notify_post_alerts()
returns trigger language plpgsql security definer set search_path to 'pg_catalog', 'public' as $$
begin
  if new.is_shadow is true then return new; end if;
  -- Anti-spam : au-delà de 5 publications par heure, plus d'alerte.
  if (select count(*) from public.posts
       where author_id = new.author_id and created_at > now() - interval '1 hour') > 5 then
    return new;
  end if;
  begin
    insert into public.notifications (user_id, actor_id, type, message, source_id, preview, idempotency_key)
    select a.user_id, new.author_id, 'new_post', 'Nouvelle publication', new.id,
           left(new.text, 120), 'new_post:' || new.id || ':' || a.user_id
      from public.author_post_alerts a
     where a.author_id = new.author_id
       and not exists (select 1 from public.user_blocks b
             where (b.blocker_id = a.user_id and b.blocked_id = new.author_id)
                or (b.blocker_id = new.author_id and b.blocked_id = a.user_id))
       and (new.audience = 'public' or exists (select 1 from public.creator_subscriptions s
             where s.creator_id = new.author_id and s.subscriber_id = a.user_id
               and s.status = 'active' and s.current_period_end > now()))
     limit 5000
    on conflict do nothing;
  exception when others then
    raise warning 'notify_post_alerts: %', sqlerrm; -- une alerte ne bloque jamais la publication
  end;
  return new;
end;
$$;
drop trigger if exists posts_notify_alerts on public.posts;
create trigger posts_notify_alerts after insert on public.posts
  for each row execute function public.notify_post_alerts();

-- ---------- Brouillons et publications programmées ----------
create table if not exists public.post_queue (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  text text not null default '' check (length(text) <= 20000),
  media_urls jsonb not null default '[]'::jsonb check (jsonb_typeof(media_urls) = 'array'),
  audience text not null default 'public' check (audience in ('public', 'subscribers')),
  publish_at timestamptz,            -- null : simple brouillon
  last_error text,
  created_at timestamptz not null default now()
);
create index if not exists post_queue_due_idx on public.post_queue (publish_at) where publish_at is not null;
create index if not exists post_queue_user_idx on public.post_queue (user_id, created_at desc);
alter table public.post_queue enable row level security;
drop policy if exists post_queue_owner on public.post_queue;
create policy post_queue_owner on public.post_queue for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke all on public.post_queue from anon;
grant select, insert, update, delete on public.post_queue to authenticated;

create or replace function public.publish_due_posts(p_user uuid default null)
returns integer language plpgsql security definer set search_path to 'pg_catalog', 'public' as $$
declare
  item public.post_queue%rowtype;
  done integer := 0;
begin
  for item in
    select * from public.post_queue q
     where q.publish_at <= now() and (p_user is null or q.user_id = p_user)
     order by q.publish_at
     limit 100
     for update skip locked
  loop
    begin
      insert into public.posts (author_id, text, media_url, media_type, media_urls, audience, client_request_id)
      values (item.user_id, item.text, item.media_urls -> 0 ->> 'url', item.media_urls -> 0 ->> 'type',
              item.media_urls, item.audience, item.id);
      delete from public.post_queue where id = item.id;
      done := done + 1;
    exception when others then
      update public.post_queue set publish_at = null, last_error = left(sqlerrm, 200) where id = item.id;
    end;
  end loop;
  return done;
end;
$$;

create or replace function public.publish_my_due_posts()
returns integer language sql security definer set search_path to 'pg_catalog', 'public' as $$
  select case when auth.uid() is null then 0 else public.publish_due_posts(auth.uid()) end;
$$;

revoke all on function public.search_feed_posts(text, timestamptz, uuid, integer) from public;
revoke all on function public.get_trending_hashtags(integer) from public;
revoke all on function public.publish_due_posts(uuid) from public, anon, authenticated;
revoke all on function public.publish_my_due_posts() from public, anon;
revoke all on function public.notify_post_alerts() from public, anon, authenticated;
grant execute on function public.search_feed_posts(text, timestamptz, uuid, integer) to anon, authenticated, service_role;
grant execute on function public.get_trending_hashtags(integer) to anon, authenticated, service_role;
grant execute on function public.publish_due_posts(uuid) to service_role;
grant execute on function public.publish_my_due_posts() to authenticated, service_role;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('baaro-publish-posts', '* * * * *', 'select public.publish_due_posts()');
  end if;
end $$;

notify pgrst, 'reload schema';
commit;
