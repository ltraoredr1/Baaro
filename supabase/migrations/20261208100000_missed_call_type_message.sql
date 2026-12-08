-- Message d'appel manqué selon le type (vocal / vidéo).
-- Réexécutable.

create or replace function public.create_missed_call_notification() returns trigger
language plpgsql security definer set search_path to 'public' as \[ declare
  msg text;
begin
  msg := case
    when lower(coalesce(new.type, '')) = 'video' then 'Appel vidéo manqué'
    else 'Appel vocal manqué'
  end;

  insert into public.notifications (user_id, actor_id, type, message, source_id, idempotency_key)
  values (
    new.callee_id,
    new.caller_id,
    'missed_call',
    msg,
    new.conversation_id,
    'missed_call:' || new.id
  )
  on conflict (idempotency_key) do nothing;

  return new;
end \];
