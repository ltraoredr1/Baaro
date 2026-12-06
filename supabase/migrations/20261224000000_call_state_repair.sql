-- Répare les transitions d'appels et évite de signaler une annulation comme un appel manqué.
BEGIN;

CREATE OR REPLACE FUNCTION public.calls_guard_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  -- Les opérations de service côté serveur restent libres.
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.conversation_id IS DISTINCT FROM OLD.conversation_id
     OR NEW.caller_id IS DISTINCT FROM OLD.caller_id
     OR NEW.callee_id IS DISTINCT FROM OLD.callee_id
     OR NEW.type IS DISTINCT FROM OLD.type
     OR NEW.daily_room_name IS DISTINCT FROM OLD.daily_room_name
     OR NEW.daily_room_url IS DISTINCT FROM OLD.daily_room_url
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'calls: colonnes non modifiables' USING ERRCODE = '42501';
  END IF;

  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  IF OLD.status IN ('ended', 'rejected', 'missed', 'cancelled') THEN
    RAISE EXCEPTION 'calls: appel déjà terminé' USING ERRCODE = '42501';
  END IF;

  IF OLD.status = 'ringing' THEN
    IF NEW.status NOT IN ('ongoing', 'ended', 'rejected', 'missed', 'cancelled') THEN
      RAISE EXCEPTION 'calls: transition de statut invalide' USING ERRCODE = '42501';
    END IF;

    IF NEW.status = 'ongoing' AND auth.uid() IS DISTINCT FROM OLD.callee_id THEN
      RAISE EXCEPTION 'calls: seul le destinataire peut accepter' USING ERRCODE = '42501';
    END IF;

    IF NEW.status = 'rejected' AND auth.uid() IS DISTINCT FROM OLD.callee_id THEN
      RAISE EXCEPTION 'calls: seul le destinataire peut refuser' USING ERRCODE = '42501';
    END IF;

    IF NEW.status = 'cancelled' AND auth.uid() IS DISTINCT FROM OLD.caller_id THEN
      RAISE EXCEPTION 'calls: seul l'appelant peut annuler la sonnerie' USING ERRCODE = '42501';
    END IF;

    RETURN NEW;
  END IF;

  IF OLD.status = 'ongoing' AND NEW.status = 'ended' THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'calls: transition de statut invalide' USING ERRCODE = '42501';
END;
$$;

ALTER FUNCTION public.calls_guard_update() OWNER TO postgres;

-- Ne créer un avis d'appel manqué que si la sonnerie a réellement expiré.
DROP TRIGGER IF EXISTS trg_missed_call_notify ON public.calls;
CREATE TRIGGER trg_missed_call_notify
  AFTER UPDATE OF status ON public.calls
  FOR EACH ROW
  WHEN (OLD.status = 'ringing' AND NEW.status = 'missed')
  EXECUTE FUNCTION public.create_missed_call_notification();

COMMIT;
