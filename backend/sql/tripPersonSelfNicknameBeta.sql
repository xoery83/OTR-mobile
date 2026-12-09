-- Protected follow-up to tripPersonSelfNickname.sql. Preserve the existing finite arm.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='3s';

CREATE OR REPLACE FUNCTION public.trip_person_nickname_write_scope(actor uuid, trip uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE gate public.trip_core_activation_gate;
BEGIN
  IF current_user<>'postgres' OR session_user<>'otr_trip_core_v2_gateway' THEN RETURN false; END IF;
  IF current_setting('otr.core.self_nickname_mode', true)='BETA' THEN
    RETURN actor IS NOT NULL AND trip IS NOT NULL
      AND current_setting('otr.core.actor', true) IS NOT DISTINCT FROM actor::text
      AND current_setting('otr.core.trip', true) IS NOT DISTINCT FROM trip::text
      AND public.trip_sustained_core_read_scope_allowed(actor,trip) IS TRUE;
  END IF;
  SELECT * INTO gate FROM public.trip_core_activation_gate WHERE singleton FOR SHARE;
  RETURN coalesce(gate.self_nickname_enabled AND gate.scope_actor_account_id=actor AND gate.scope_trip_id=trip
    AND isfinite(gate.scope_started_at) AND isfinite(gate.scope_expires_at)
    AND clock_timestamp()>=gate.scope_started_at AND clock_timestamp()<gate.scope_expires_at,false);
END $$;

-- The existing owner operation still enforces the locked, exact current self Person.
GRANT EXECUTE ON FUNCTION public.trip_person_self_nickname(uuid,uuid,uuid,text,jsonb)
  TO otr_trip_core_v2_gateway;
COMMIT;
