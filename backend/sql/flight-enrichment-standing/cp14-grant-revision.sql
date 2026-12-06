-- Apply with candidate.sql in the same protected transaction.
-- Keep the current Universal zero-revision branch and the bounded admin context byte-identical.
SET LOCAL search_path = public;

DO $grant$
DECLARE
  target regprocedure := 'public.cp14_context(jsonb,jsonb,text,text[],text)'::regprocedure;
  installed record;
  patched text;
  anchor constant text := $old$
          = ((command->>'account_id')||'/'||(command#>>'{row,trip_id}')),
      false)
  ) or (e.value::text)::numeric>9007199254740991))
$old$;
  flight constant text := $new$
          = ((command->>'account_id')||'/'||(command#>>'{row,trip_id}')),
      false)
    AND NOT coalesce(
      e.key='grant_revision' AND e.value::text='0'
      AND kind='flight_enrichment_reserve_step'
      AND session_user='otr_external_integration_call_gateway'
      AND context->>'principal_kind'='TRUSTED_WORKLOAD'
      AND context->>'auth_source'='SUPABASE_DEV_USER'
      AND command->>'environment'='DEV'
      AND command->>'integration_id'='otr-flight-enrichment-v1'
      AND current_setting('otr.ai_cost_guard',true)='on',
      false)
  ) or (e.value::text)::numeric>9007199254740991))
$new$;
BEGIN
  SELECT prosrc, proowner, proacl, proconfig, pg_get_functiondef(oid) AS definition
    INTO STRICT installed FROM pg_proc WHERE oid=target;
  IF encode(sha256(convert_to(installed.definition,'UTF8')),'hex')
     IS DISTINCT FROM '15dccfe46fdcd816fb67c035bb6f26ffd7d91f270bcdd722377ccecf66193825' THEN
    RAISE EXCEPTION 'ENRICHMENT_STANDING_CONTEXT_PREIMAGE_DRIFT';
  END IF;
  IF length(installed.prosrc) - length(replace(installed.prosrc,trim(both chr(10) from anchor),''))
     <> length(trim(both chr(10) from anchor)) THEN
    RAISE EXCEPTION 'ENRICHMENT_STANDING_CONTEXT_ANCHOR_DRIFT';
  END IF;
  patched := replace(installed.prosrc,trim(both chr(10) from anchor),trim(both chr(10) from flight));
  EXECUTE replace(installed.definition,installed.prosrc,patched);
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc WHERE oid=target AND prosrc=patched AND proowner=installed.proowner
      AND proacl IS NOT DISTINCT FROM installed.proacl AND proconfig IS NOT DISTINCT FROM installed.proconfig
  ) THEN
    RAISE EXCEPTION 'ENRICHMENT_STANDING_CONTEXT_METADATA_DRIFT';
  END IF;
END
$grant$;
