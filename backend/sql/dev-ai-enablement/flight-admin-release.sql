-- Apply after the standing Flight call gateway patch, in the same transaction.
-- This scope is for sealed admin commands. Applying it does not issue a grant.
DO $release$
DECLARE
  target regprocedure := 'public.cp14_context(jsonb,jsonb,text,text[],text)'::regprocedure;
  installed record;
  patched text;
  anchor constant text := $old$
     or command->>'integration_id' is distinct from bounded->>'integration_id' or jsonb_typeof(row_data) is distinct from 'object'
    then raise exception 'CP14_DEV_ADMIN_SCOPE' using errcode='42501';end if;
    perform public.cp14_scope_lock('DEV',bounded->>'integration_id');
    IF bounded->>'purpose' = 'UNIVERSAL_DEV_STANDING_SCOPE_RELEASE' THEN
$old$;
  replacement constant text := $new$
     or (command->>'integration_id' is distinct from bounded->>'integration_id' and not coalesce(
       bounded->>'purpose' = 'FLIGHT_DEV_STANDING_RELEASE' and kind = 'flight_activation_runtime'
       and command->>'integration_id' is null, false))
     or (jsonb_typeof(row_data) is distinct from 'object' and not coalesce(
       bounded->>'purpose' = 'FLIGHT_DEV_STANDING_RELEASE'
       and kind in ('external_integration_set_kill','flight_activation_runtime'), false))
    then raise exception 'CP14_DEV_ADMIN_SCOPE' using errcode='42501';end if;
    perform public.cp14_scope_lock('DEV',bounded->>'integration_id');
    IF bounded->>'purpose' = 'FLIGHT_DEV_STANDING_RELEASE' THEN
      IF NOT coalesce(
        bounded->>'integration_id' = 'otr-flight-enrichment-v1'
        AND context->>'verified_environment' = 'DEV'
        AND jsonb_typeof(bounded->'commands'->kind) = 'array'
        AND (bounded->'commands'->kind) ? (command->>'request_sha256')
        AND CASE permission
          WHEN 'CONFIG_ADMIN' THEN kind = 'external_integration_price_append'
            AND row_data->>'integration_id' = 'otr-flight-enrichment-v1'
          WHEN 'SECURITY_ADMIN' THEN CASE kind
            WHEN 'flight_enrichment_scope_select' THEN
              row_data->>'integration_id' = 'otr-flight-enrichment-v1'
              AND row_data->>'scope_id' = bounded->>'scope_id'
              AND row_data->>'environment' = 'DEV'
              AND row_data->>'workload' = 'FLIGHT_ENRICHMENT_V1'
              AND row_data->>'expires_at' = 'infinity'
              AND CASE row_data->'active'
                WHEN 'true'::jsonb THEN row_data->'monetary_approved' = 'true'::jsonb
                  AND row_data->'shadow' = 'false'::jsonb
                WHEN 'false'::jsonb THEN true
                ELSE false
              END
            WHEN 'external_integration_set_kill' THEN jsonb_typeof(command->'kill_switch') = 'boolean'
            WHEN 'flight_activation_runtime' THEN command->>'integration_id' is null
              AND jsonb_typeof(command->'runtime_enabled') = 'boolean'
            ELSE false
          END
          ELSE false
        END, false)
      THEN RAISE EXCEPTION 'CP14_FLIGHT_STANDING_RELEASE_FORBIDDEN' USING ERRCODE = '42501';
      END IF;
    ELSIF bounded->>'purpose' = 'UNIVERSAL_DEV_STANDING_SCOPE_RELEASE' THEN
$new$;
BEGIN
  SELECT prosrc, proowner, proacl, proconfig, pg_get_functiondef(oid) AS definition
    INTO STRICT installed FROM pg_proc WHERE oid=target;
  IF encode(sha256(convert_to(installed.definition,'UTF8')),'hex')
     IS DISTINCT FROM '53098a2995f86508427939cace703a397b06865bd49eee448bbc05f6444944ce' THEN
    RAISE EXCEPTION 'FLIGHT_STANDING_RELEASE_PREIMAGE_DRIFT';
  END IF;
  IF length(installed.prosrc) - length(replace(installed.prosrc,trim(both chr(10) from anchor),''))
     <> length(trim(both chr(10) from anchor)) THEN
    RAISE EXCEPTION 'FLIGHT_STANDING_RELEASE_ANCHOR_DRIFT';
  END IF;
  patched := replace(installed.prosrc,trim(both chr(10) from anchor),trim(both chr(10) from replacement));
  EXECUTE replace(installed.definition,installed.prosrc,patched);
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc WHERE oid=target AND prosrc=patched AND proowner=installed.proowner
      AND proacl IS NOT DISTINCT FROM installed.proacl AND proconfig IS NOT DISTINCT FROM installed.proconfig
  ) THEN
    RAISE EXCEPTION 'FLIGHT_STANDING_RELEASE_METADATA_DRIFT';
  END IF;
END
$release$;
