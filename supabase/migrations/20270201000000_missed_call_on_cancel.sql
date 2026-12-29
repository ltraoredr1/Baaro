-- Appel manqué aussi quand l'appelant raccroche avant la réponse.
-- Réexécutable.

drop trigger if exists trg_missed_call_notify on public.calls;

create trigger trg_missed_call_notify
  after update of status on public.calls
  for each row
  when (old.status = 'ringing' and new.status in ('missed', 'cancelled'))
  execute function public.create_missed_call_notification();
