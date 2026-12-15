-- Commentaires : « j'aime » et signalements (rejouable).
begin;

alter table public.comments add column if not exists likes_count integer not null default 0;
alter table public.video_comments add column if not exists likes_count integer not null default 0;

create table if not exists public.comment_likes (
  comment_id uuid not null references public.comments(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (comment_id, user_id)
);

create table if not exists public.video_comment_likes (
  comment_id uuid not null references public.video_comments(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (comment_id, user_id)
);

create table if not exists public.comment_reports (
  id uuid primary key default gen_random_uuid(),
  comment_id uuid references public.comments(id) on delete cascade,
  video_comment_id uuid references public.video_comments(id) on delete cascade,
  reporter_id uuid not null references auth.users(id) on delete cascade,
  reason text not null check (char_length(reason) between 1 and 200),
  created_at timestamptz not null default now(),
  check (num_nonnulls(comment_id, video_comment_id) = 1),
  unique (reporter_id, comment_id),
  unique (reporter_id, video_comment_id)
);

create index if not exists comment_likes_user_idx on public.comment_likes (user_id);
create index if not exists video_comment_likes_user_idx on public.video_comment_likes (user_id);

-- Chacun ne voit et ne gère que ses propres « j'aime » ; seul le total est public.
alter table public.comment_likes enable row level security;
alter table public.video_comment_likes enable row level security;
alter table public.comment_reports enable row level security;

drop policy if exists "comment_likes_read_own" on public.comment_likes;
create policy "comment_likes_read_own" on public.comment_likes for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists "comment_likes_insert_own" on public.comment_likes;
create policy "comment_likes_insert_own" on public.comment_likes for insert to authenticated
  with check (user_id = (select auth.uid())
    and exists (select 1 from public.comments c where c.id = comment_likes.comment_id));
drop policy if exists "comment_likes_delete_own" on public.comment_likes;
create policy "comment_likes_delete_own" on public.comment_likes for delete to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "video_comment_likes_read_own" on public.video_comment_likes;
create policy "video_comment_likes_read_own" on public.video_comment_likes for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists "video_comment_likes_insert_own" on public.video_comment_likes;
create policy "video_comment_likes_insert_own" on public.video_comment_likes for insert to authenticated
  with check (user_id = (select auth.uid())
    and exists (select 1 from public.video_comments c where c.id = video_comment_likes.comment_id));
drop policy if exists "video_comment_likes_delete_own" on public.video_comment_likes;
create policy "video_comment_likes_delete_own" on public.video_comment_likes for delete to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "comment_reports_read_own" on public.comment_reports;
create policy "comment_reports_read_own" on public.comment_reports for select to authenticated
  using (reporter_id = (select auth.uid()));
drop policy if exists "comment_reports_insert_own" on public.comment_reports;
create policy "comment_reports_insert_own" on public.comment_reports for insert to authenticated
  with check (reporter_id = (select auth.uid()) and (
    exists (select 1 from public.comments c where c.id = comment_reports.comment_id)
    or exists (select 1 from public.video_comments v where v.id = comment_reports.video_comment_id)
  ));

revoke all on public.comment_likes, public.video_comment_likes, public.comment_reports from public, anon, authenticated;
grant select, insert, delete on public.comment_likes, public.video_comment_likes to authenticated;
grant select, insert on public.comment_reports to authenticated;
grant all on public.comment_likes, public.video_comment_likes, public.comment_reports to service_role;

create or replace function public.sync_comment_likes_count()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  target uuid := case when tg_op = 'DELETE' then old.comment_id else new.comment_id end;
  step integer := case when tg_op = 'DELETE' then -1 else 1 end;
begin
  if tg_table_name = 'comment_likes' then
    update public.comments set likes_count = greatest(likes_count + step, 0) where id = target;
  else
    update public.video_comments set likes_count = greatest(likes_count + step, 0) where id = target;
  end if;
  return null;
end;
$$;

revoke all on function public.sync_comment_likes_count() from public, anon, authenticated;

drop trigger if exists comment_likes_count on public.comment_likes;
create trigger comment_likes_count after insert or delete on public.comment_likes
  for each row execute function public.sync_comment_likes_count();
drop trigger if exists video_comment_likes_count on public.video_comment_likes;
create trigger video_comment_likes_count after insert or delete on public.video_comment_likes
  for each row execute function public.sync_comment_likes_count();

commit;

-- Export des données personnelles : ajout des « j'aime » et signalements de commentaires.
BEGIN;
CREATE OR REPLACE FUNCTION "public"."export_my_data"() RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'pg_catalog, public'
    AS $_$
declare
  uid uuid := auth.uid();
  result jsonb;
  spec record;
  where_sql text;
  rows_json jsonb;
  secret_keys text[] := array[
    'destination_token', 'token_hash', 'upload_token_hash',
    'fingerprint', 'public_key', 'private_key', 'access_token',
    'refresh_token', 'secret', 'password', 'authorization', 'credentials'
  ];
begin
  if uid is null then
    raise exception 'Non authentifié' using errcode = '28000';
  end if;

  result := jsonb_build_object(
    'app', 'BAARO',
    'exported_at', now(),
    'user_id', uid,
    'email', (select email from auth.users where id = uid)
  );

  for spec in
    select * from (values
      -- Profil, réglages, confidentialité
      ('profiles',                 array['id']),
      ('profile_private',          array['user_id']),
      ('user_settings',            array['user_id']),
      ('user_preferences',         array['user_id']),
      ('profile_contacts',         array['user_id']),
      ('profile_links',            array['user_id']),
      ('profile_social_links',     array['user_id']),
      ('profile_view_premium',     array['user_id']),
      ('notification_preferences', array['user_id']),
      ('module_preferences',       array['user_id']),
      ('nexus_preferences',        array['user_id']),
      ('security_settings',        array['user_id']),
      ('security_devices',         array['user_id']),
      ('legal_consents',           array['user_id']),
      ('user_blocks',              array['blocker_id']),
      ('search_history',           array['user_id']),
      ('saved_searches',           array['user_id']),
      -- Publications et interactions
      ('posts',                    array['author_id']),
      ('comments',                 array['author_id']),
      ('comment_likes',            array['user_id']),
      ('video_comment_likes',      array['user_id']),
      ('comment_reports',          array['reporter_id']),
      ('post_likes',               array['user_id']),
      ('post_bookmarks',           array['user_id']),
      ('post_reposts',             array['user_id']),
      ('post_poll_votes',          array['user_id']),
      ('poll_votes',               array['user_id']),
      ('post_reports',             array['reporter_id']),
      ('content_bookmarks',        array['user_id']),
      ('follows',                  array['follower_id', 'followed_id']),
      ('tips',                     array['sender_id', 'receiver_id']),
      -- Stories
      ('stories',                  array['author_id']),
      ('story_reactions',          array['user_id']),
      ('story_replies',            array['sender_id']),
      ('story_sticker_responses',  array['user_id']),
      ('story_highlights',         array['owner_id']),
      ('story_close_friends',      array['owner_id']),
      -- Vidéos
      ('videos',                   array['author_id']),
      ('video_comments',           array['author_id']),
      ('video_likes',              array['user_id']),
      ('video_bookmarks',          array['user_id']),
      ('video_collections',        array['owner_id']),
      ('video_poll_votes',         array['user_id']),
      ('video_questions',          array['author_id']),
      ('video_challenges',         array['creator_id']),
      ('video_remixes',            array['creator_id']),
      ('video_collaborations',     array['owner_id', 'collaborator_id']),
      ('sounds',                   array['creator_id']),
      -- Messagerie
      ('conversations',            array['user1_id', 'user2_id']),
      ('messages',                 array['sender_id']),
      ('message_reactions',        array['user_id']),
      ('message_stars',            array['user_id']),
      ('message_reports',          array['reporter_id']),
      ('calls',                    array['caller_id', 'callee_id']),
      -- Groupes, débats, événements
      ('groups',                   array['owner_id']),
      ('group_members',            array['user_id']),
      ('channel_messages',         array['sender_id']),
      ('voice_channel_members',    array['user_id']),
      ('debate_rooms',             array['host_id']),
      ('debate_participants',      array['user_id']),
      ('debate_messages',          array['sender_id']),
      ('community_events',         array['organizer_id']),
      ('event_attendees',          array['user_id']),
      -- Créateur, apprentissage, emploi, services
      ('creator_profiles',         array['user_id']),
      ('creator_subscriptions',    array['subscriber_id', 'creator_id']),
      ('learning_courses',         array['creator_id']),
      ('learning_progress',        array['user_id']),
      ('live_trainings',           array['host_id']),
      ('training_purchases',       array['buyer_id']),
      ('job_listings',             array['owner_id']),
      ('service_listings',         array['owner_id']),
      -- Boutiques, entreprises, commandes
      ('shops',                    array['owner_id']),
      ('shop_reviews',             array['buyer_id']),
      ('companies',                array['owner_id']),
      ('company_reviews',          array['user_id']),
      ('cart',                     array['user_id']),
      ('orders',                   array['buyer_id']),
      ('delivery_orders',          array['buyer_id']),
      ('user_cosmetics',           array['user_id']),
      -- Économie
      ('economy_accounts',         array['user_id']),
      ('economy_ledger',           array['user_id']),
      ('economy_payouts',          array['user_id']),
      ('creator_earnings',         array['creator_id']),
      ('creator_reward_accounts',  array['user_id']),
      ('creator_reward_events',    array['user_id']),
      ('baaro_credits_accounts',   array['user_id']),
      ('baaro_credits_ledger',     array['user_id']),
      ('premium_subscriptions',    array['user_id']),
      ('monetization_checkout_intents', array['user_id']),
      ('reputation_events',        array['user_id']),
      -- IA et automatisations
      ('ai_action_log',            array['user_id']),
      ('ai_agent_tasks',           array['user_id']),
      ('ai_usage_daily',           array['user_id']),
      ('automation_rules',         array['user_id']),
      ('nexus_actions',            array['user_id']),
      ('nexus_goals',              array['user_id']),
      ('nexus_memory_items',       array['user_id']),
      -- Médias, notifications, sécurité
      ('media_assets',             array['owner_id']),
      ('notifications',            array['user_id']),
      ('data_export_jobs',         array['user_id']),
      ('safety_reports',           array['reporter_id'])
    ) as t (tbl, cols)
  loop
    -- Toutes les colonnes propriétaire doivent exister dans la table.
    if (
      select count(*)
      from information_schema.columns
      where table_schema = 'public'
        and table_name = spec.tbl
        and column_name = any (spec.cols)
    ) = array_length(spec.cols, 1) then

      select string_agg(format('%I::text = $1::text', c), ' or ')
      into where_sql
      from unnest(spec.cols) as c;

      execute format(
        'select coalesce(jsonb_agg(to_jsonb(t) - $2), ''[]''::jsonb) '
        'from (select * from public.%I where %s) t',
        spec.tbl, where_sql
      )
      into rows_json
      using uid, secret_keys;

      result := result || jsonb_build_object(spec.tbl, rows_json);
    end if;
  end loop;

  return result;
end;
$_$;


ALTER FUNCTION "public"."export_my_data"() OWNER TO "postgres";
REVOKE ALL ON FUNCTION public.export_my_data() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.export_my_data() TO authenticated, service_role;
COMMIT;
