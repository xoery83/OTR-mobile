-- Fresh Consumer QA only. Uses the existing Core gateway and MemberAccess wire contract.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15s';

DO $install$
DECLARE
  issuer text := current_setting('otr.mcp_candidate.approved_issuer', true);
BEGIN
  IF current_user <> 'postgres'
     OR current_setting('otr.mcp_candidate.install_scope', true) IS DISTINCT FROM 'ISOLATED_CONSUMER_QA'
     OR issuer IS NULL OR to_regnamespace('mcp_oauth_state') IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM pg_class c JOIN pg_policy p ON p.polrelid = c.oid
       WHERE c.oid = to_regclass('public.otr_mcp_managed_consents')
         AND c.relowner = 'postgres'::regrole AND c.relrowsecurity
         AND p.polname = 'isolated_mcp_consent'
         AND p.polroles = ARRAY[to_regrole('otr_candidate_consent_gateway')::oid]
         AND pg_get_expr(p.polqual, p.polrelid) = format('((oauth_session ->> %L::text) = %L::text)', 'issuer', issuer)
         AND pg_get_expr(p.polwithcheck, p.polrelid) = pg_get_expr(p.polqual, p.polrelid)
         AND NOT EXISTS (SELECT 1 FROM pg_policy other WHERE other.polrelid = c.oid AND other.oid <> p.oid)
     )
     OR NOT EXISTS (
       SELECT 1 FROM pg_roles WHERE rolname = 'otr_trip_core_v2_gateway'
         AND NOT rolcanlogin AND NOT rolsuper AND NOT rolbypassrls
         AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication AND NOT rolinherit
     )
     OR (SELECT count(*) FROM public.trip_core_activation_gate) <> 1
     OR EXISTS (SELECT 1 FROM public.trip_core_activation_gate WHERE runtime_enabled IS DISTINCT FROM false)
     OR EXISTS (SELECT 1 FROM auth.users)
     OR EXISTS (SELECT 1 FROM public.trips)
  THEN
    RAISE EXCEPTION 'MCP_ISOLATED_MEMBER_READER_PRECONDITION';
  END IF;
END
$install$;

-- Keep the receipt and access-loss checks from tripCoreMemberAccess.sql and the
-- existing R03 receipt union. This installation carries no member-write authority.
CREATE FUNCTION public.trip_core_member_access(actor uuid, trip uuid, method text, payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog SET TimeZone = 'UTC' SET DateStyle = 'ISO, YMD'
AS $reader$
DECLARE
  current_state public.trip_core_read_state;
  prior public.trip_core_command_receipts;
  member_person uuid;
  member_count bigint;
BEGIN
  IF current_user <> 'postgres' OR session_user <> 'otr_trip_core_v2_gateway'
     OR actor IS NULL OR trip IS NULL OR method IS NULL
     OR method NOT IN ('RECEIPT','ACCESS_LOSS','COMMAND_INPUT')
     OR jsonb_typeof(payload) IS DISTINCT FROM 'object'
  THEN
    RAISE EXCEPTION 'NOT_VISIBLE' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.trips WHERE id = trip FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_VISIBLE' USING ERRCODE = '42501'; END IF;
  PERFORM 1 FROM auth.users WHERE id = actor AND is_anonymous IS FALSE AND deleted_at IS NULL
    AND (banned_until IS NULL OR banned_until <= clock_timestamp()) FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_VISIBLE' USING ERRCODE = '42501'; END IF;

  IF method = 'RECEIPT' THEN
    IF public.trip_event_keys(payload, ARRAY['operationId']) IS NOT TRUE THEN RAISE EXCEPTION 'INVALID_PAYLOAD'; END IF;
    SELECT * INTO prior FROM public.trip_core_command_receipts
    WHERE actor_account_id = actor AND operation_id = (payload->>'operationId')::uuid AND trip_id = trip
      AND body->>'command' IN ('REVOKE_LINKED_MEMBER_ACCESS','SET_TRIP_ORGANIZER');
    IF NOT FOUND THEN RETURN NULL; END IF;
  END IF;

  SELECT min(id::text)::uuid, count(*) INTO member_person, member_count
  FROM public.journey_members WHERE trip_id = trip AND user_id = actor AND status = 'linked';
  IF member_count <> 1 THEN RAISE EXCEPTION 'NOT_VISIBLE' USING ERRCODE = '42501'; END IF;
  IF method = 'ACCESS_LOSS' THEN
    IF payload <> '{}'::jsonb THEN RAISE EXCEPTION 'INVALID_PAYLOAD'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.journey_removed_users WHERE trip_id = trip AND user_id = actor)
    THEN RETURN NULL; END IF;
    SELECT * INTO STRICT current_state FROM public.trip_core_read_state WHERE trip_id = trip FOR SHARE;
    RETURN jsonb_build_object('schemaId','otr.trip.core-access-loss/1','accountId',actor,'tripId',trip,
      'personId',member_person,'state','ACCESS_REVOKED','coreReference',jsonb_build_object(
        'epoch',current_state.epoch,'revision',current_state.revision,'accessRevision',current_state.access_revision));
  END IF;
  IF EXISTS (SELECT 1 FROM public.journey_removed_users WHERE trip_id = trip AND user_id = actor)
  THEN RAISE EXCEPTION 'NOT_VISIBLE' USING ERRCODE = '42501'; END IF;
  IF method = 'RECEIPT' THEN
    RETURN jsonb_build_object('projection','FULL','domainReceiptId',prior.id,'receipt',prior.body);
  END IF;
  IF public.trip_event_keys(payload, ARRAY['personId']) IS NOT TRUE THEN RAISE EXCEPTION 'INVALID_PAYLOAD'; END IF;
  RETURN NULL;
END
$reader$;

REVOKE ALL ON FUNCTION public.trip_core_member_access(uuid,uuid,text,jsonb)
FROM PUBLIC, anon, authenticated, service_role, otr_trip_core_v2_writer;
GRANT EXECUTE ON FUNCTION public.trip_core_member_access(uuid,uuid,text,jsonb) TO otr_trip_core_v2_gateway;

COMMIT;
