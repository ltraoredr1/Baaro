-- Une notification "appel manqué" uniquement si l'appel
-- passe réellement de ringing à missed.
-- Une annulation ou un raccrochage ne constitue pas un appel manqué.

DROP TRIGGER IF EXISTS trg_missed_call_notify ON public.calls;

CREATE TRIGGER trg_missed_call_notify
  AFTER UPDATE OF status ON public.calls
  FOR EACH ROW
  WHEN (
    OLD.status = 'ringing'
    AND NEW.status = 'missed'
  )
  EXECUTE FUNCTION public.create_missed_call_notification();
