-- Apply within the shared DEV meter-owner transaction. Keep the original function ACL and identity.
DO $scope_patch$
DECLARE
  target regprocedure := 'public.flight_enrichment_reserve_step(jsonb,jsonb)'::regprocedure;
  original pg_proc%ROWTYPE;
  definition text;
  revised text;
  old_fragment text;
  new_fragment text;
BEGIN
  IF session_user <> 'postgres' OR current_user <> 'postgres' THEN
    RAISE EXCEPTION 'FLIGHT_EXTRACTION_PROTOCOL_ISSUER';
  END IF;
  SELECT * INTO STRICT original FROM pg_proc WHERE oid = target;
  IF pg_get_userbyid(original.proowner) <> 'otr_external_integration_meter_writer'
     OR encode(sha256(convert_to(original.prosrc, 'UTF8')), 'hex') <> '62999dd77fa97a2347ff7fe2d2e9fd5704a0d3625f6767f2a2568da1f96ec85f'
  THEN
    RAISE EXCEPTION 'FLIGHT_EXTRACTION_PROTOCOL_PREIMAGE';
  END IF;
  definition := pg_get_functiondef(target);
  revised := original.prosrc;
  old_fragment := $old$public.cp14_keys(body,array['model','max_tokens','response_format','messages'],array[]::text[])$old$;
  new_fragment := $new$public.cp14_keys(body,array['model','max_tokens','response_format','messages'],array['thinking'])
  and (not body ? 'thinking' or body->'thinking'='{"type":"disabled"}'::jsonb)$new$;
  IF length(revised) - length(replace(revised, old_fragment, '')) <> length(old_fragment) THEN
    RAISE EXCEPTION 'FLIGHT_EXTRACTION_PROTOCOL_ANCHOR';
  END IF;
  revised := replace(revised, old_fragment, new_fragment);

  IF encode(sha256(convert_to(revised, 'UTF8')), 'hex') <> 'd6749fd557aea93ce62888c9aede0cea1e2898903a94f155ad5dbf46570d4aa0' THEN
    RAISE EXCEPTION 'FLIGHT_EXTRACTION_PROTOCOL_POSTIMAGE';
  END IF;
  EXECUTE replace(definition, original.prosrc, revised);
  IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = target AND p.prosrc = revised
       AND to_jsonb(p) - 'prosrc' = to_jsonb(original) - 'prosrc') THEN
    RAISE EXCEPTION 'FLIGHT_EXTRACTION_PROTOCOL_METADATA';
  END IF;
END
$scope_patch$;
