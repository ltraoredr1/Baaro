-- Messages éphémères (réglage conversation_settings.disappearing_seconds). Réexécutable.
begin;

-- L'expiration est fixée par le serveur, quel que soit le téléphone qui envoie.
create or replace function public.set_message_expiry() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare
  secs integer;
  limite timestamptz;
begin
  select disappearing_seconds into secs
    from conversation_settings where conversation_id = new.conversation_id;
  if coalesce(secs, 0) > 0 then
    limite := coalesce(new.scheduled_for, now()) + make_interval(secs => secs);
    new.expires_at := least(coalesce(new.expires_at, limite), limite);
  end if;
  return new;
end $$;
revoke all on function public.set_message_expiry() from public, anon, authenticated;

drop trigger if exists messages_set_expiry on public.messages;
create trigger messages_set_expiry
  before insert on public.messages
  for each row execute function public.set_message_expiry();

-- Un message expiré n'est plus lisible, même avant sa suppression.
drop policy if exists messages_hide_expired on public.messages;
create policy messages_hide_expired on public.messages
  as restrictive for select to authenticated
  using (expires_at is null or expires_at > now());

-- Suppression définitive toutes les 10 minutes.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule(
      'baaro-purge-expired-messages', '*/10 * * * *',
      'delete from public.messages where expires_at < now()'
    );
  end if;
end $$;

notify pgrst, 'reload schema';
commit;
