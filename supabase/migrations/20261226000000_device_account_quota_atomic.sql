-- Le verrou par appareil rend le contrôle du quota et l'insertion atomiques.
CREATE OR REPLACE FUNCTION public.register_device_account_limited(
  p_user_id uuid,
  p_device_id text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_count integer;
BEGIN
  IF p_user_id IS NULL OR p_device_id IS NULL
     OR length(btrim(p_device_id)) < 1 OR length(btrim(p_device_id)) > 200 THEN
    RAISE EXCEPTION 'DEVICE_ID_INVALID';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(btrim(p_device_id), 0));

  SELECT count(*)::integer INTO v_count
  FROM public.device_accounts
  WHERE device_id = btrim(p_device_id);

  IF EXISTS (
    SELECT 1 FROM public.device_accounts
    WHERE device_id = btrim(p_device_id) AND id = p_user_id
  ) THEN
    RETURN jsonb_build_object('allowed', true, 'account_count', v_count, 'max_accounts', 3);
  END IF;

  IF v_count >= 3 THEN
    RETURN jsonb_build_object('allowed', false, 'account_count', v_count, 'max_accounts', 3);
  END IF;

  INSERT INTO public.device_accounts (device_id, id)
  VALUES (btrim(p_device_id), p_user_id)
  ON CONFLICT (device_id, id) DO NOTHING;

  SELECT count(*)::integer INTO v_count
  FROM public.device_accounts
  WHERE device_id = btrim(p_device_id);

  RETURN jsonb_build_object('allowed', true, 'account_count', v_count, 'max_accounts', 3);
END;
$$;

ALTER FUNCTION public.register_device_account_limited(uuid, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.register_device_account_limited(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_device_account_limited(uuid, text) TO service_role;
