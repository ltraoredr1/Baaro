-- Notifications v2 : langue, heures calmes, appels manqués, anti-spam abonnement.
-- Réexécutable sans risque.

alter table public.notification_preferences
  add column if not exists lang text,
  add column if not exists timezone text,
  add column if not exists quiet_enabled boolean not null default false,
  add column if not exists quiet_start smallint not null default 1320, -- 22:00
  add column if not exists quiet_end smallint not null default 420;    -- 07:00

-- Se désabonner puis se réabonner ne notifie plus à nouveau.
create or replace function public.create_follow_notification() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if new.is_friend = false and new.status = 'accepted' then
    insert into public.notifications (user_id, actor_id, type, message, source_id, idempotency_key)
    values (new.followed_id, new.follower_id, 'follow', 'a commencé à vous suivre', new.follower_id,
            'follow:' || new.followed_id || ':' || new.follower_id)
    on conflict (idempotency_key) do nothing;
  end if;
  return new;
end $$;

-- Appel jamais décroché (un appel accepté passe d'abord par 'ongoing').
create or replace function public.create_missed_call_notification() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  insert into public.notifications (user_id, actor_id, type, message, source_id, idempotency_key)
  values (new.callee_id, new.caller_id, 'missed_call', 'Appel manqué', new.conversation_id,
          'missed_call:' || new.id)
  on conflict (idempotency_key) do nothing;
  return new;
end $$;

drop trigger if exists trg_missed_call_notify on public.calls;
create trigger trg_missed_call_notify
  after update of status on public.calls
  for each row
  when (old.status = 'ringing' and new.status in ('missed', 'cancelled', 'ended'))
  execute function public.create_missed_call_notification();

-- Appels restés en sonnerie (application de l'appelant fermée).
create extension if not exists pg_cron;
select cron.schedule('baaro-stale-calls', '* * * * *', $$
  update public.calls set status = 'missed', ended_at = now()
  where status = 'ringing'
    and created_at < now() - interval '2 minutes'
    and created_at > now() - interval '1 day';
$$);
