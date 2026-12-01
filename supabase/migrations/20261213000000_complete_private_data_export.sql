-- Inclut les données privées déplacées hors de profiles dans l’export propriétaire.
-- Les valeurs sensibles (clés, jetons et secrets) sont retirées récursivement.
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
