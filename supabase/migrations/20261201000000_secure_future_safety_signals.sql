-- FUTURE NEXUS: insertion sécurisée des signaux de sécurité.
-- L'identité vient exclusivement de auth.uid().
-- Les appels clients ne peuvent jamais imposer une décision de modération.

CREATE OR REPLACE FUNCTION public.record_safety_signal(
  p_target_type text,
  p_target_id text,
  p_risk_level text,
  p_reasons jsonb DEFAULT '[]'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  uid uuid := auth.uid();
  signal_id uuid;
  reason_item jsonb;
  clean_reasons jsonb := COALESCE(p_reasons, '[]'::jsonb);
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;

  IF p_target_type NOT IN (
    'account', 'message', 'link', 'post', 'transaction', 'seller'
  ) THEN
    RAISE EXCEPTION 'invalid_target_type';
  END IF;

  IF p_target_id IS NULL
     OR char_length(btrim(p_target_id)) = 0
     OR char_length(p_target_id) > 500 THEN
    RAISE EXCEPTION 'invalid_target_id';
  END IF;

  IF p_risk_level NOT IN ('low', 'medium', 'high', 'critical') THEN
    RAISE EXCEPTION 'invalid_risk_level';
  END IF;

  IF jsonb_typeof(clean_reasons) <> 'array'
     OR jsonb_array_length(clean_reasons) > 20 THEN
    RAISE EXCEPTION 'invalid_reasons';
  END IF;

  FOR reason_item IN SELECT value FROM jsonb_array_elements(clean_reasons)
  LOOP
    IF jsonb_typeof(reason_item) <> 'string'
       OR char_length(btrim(reason_item #>> '{}')) = 0
       OR char_length(reason_item #>> '{}') > 300 THEN
      RAISE EXCEPTION 'invalid_reason_item';
    END IF;
  END LOOP;

  INSERT INTO public.safety_signals (
    user_id,
    target_type,
    target_id,
    risk_level,
    reasons,
    action
  )
  VALUES (
    uid,
    p_target_type,
    btrim(p_target_id),
    p_risk_level,
    clean_reasons,
    'review'
  )
  RETURNING id INTO signal_id;

  RETURN signal_id;
END;
$$;

ALTER FUNCTION public.record_safety_signal(text, text, text, jsonb)
  OWNER TO postgres;

-- Interdire les insertions directes depuis les clients.
REVOKE INSERT ON TABLE public.safety_signals FROM anon, authenticated;

-- Seule la RPC contrôlée est accessible aux utilisateurs connectés.
REVOKE ALL ON FUNCTION
  public.record_safety_signal(text, text, text, jsonb)
  FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION
  public.record_safety_signal(text, text, text, jsonb)
  TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
