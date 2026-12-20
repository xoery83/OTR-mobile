-- Source-only post-v2 overlay. Supply exact installed v2 function definitions
-- via otr.maintenance.v3_rental_evidence_preimages in a protected transaction.
DO $patch$
DECLARE
  expected jsonb := current_setting('otr.maintenance.v3_rental_evidence_preimages',true)::jsonb;
  v2 constant text := $previous${"version":1,"consumer_id":"import","consumer_version":3,"boundary_version":"otr.import.local-first/2","capability":"EXTRACT","modalities":"TEXT,IMAGE","execution_scope":"UNIVERSAL_IMPORT_LOCAL_FIRST_V3","prompt_sha256":"4306eca9247870ede976cb1fb093c6ea4fa5424511739fe29dd5938872e304e6","output_schema_sha256":"91de8c67e7d9aca639245be1568d7f256dba972d103a290842dd7abe88d600e5","max_images":5,"max_text_bytes":32768,"max_output_tokens":4096}$previous$;
  v3 constant text := $profile${"version":1,"consumer_id":"import","consumer_version":3,"boundary_version":"otr.import.local-first/3","capability":"EXTRACT","modalities":"TEXT,IMAGE","execution_scope":"UNIVERSAL_IMPORT_LOCAL_FIRST_V3","prompt_sha256":"d603831e0ac8aaee99268519c25de2c5b1ab3dea4d48ba4b9de53eb70924f022","output_schema_sha256":"efc74222fb3bef148dd09f2690a5d9c200081bcb762cec958da695b404efbcc8","max_images":5,"max_text_bytes":32768,"max_output_tokens":4096}$profile$;
  profile_v1 constant text := 'public.universal_import_v3_profile()';
  profile_v2 text := quote_literal(v2)||'::jsonb';
  profile_v3 text := quote_literal(v3)||'::jsonb';
  previous_profiles text := '('||profile_v1||','||profile_v2||')';
  allowed text := '('||profile_v1||','||profile_v2||','||profile_v3||')';
  entry text[];
  target regprocedure;
  f record;
  body text;
  previous text;
  replacement text;
  required_count integer;
BEGIN
  IF jsonb_typeof(expected) IS DISTINCT FROM 'object'
  THEN RAISE EXCEPTION 'V3_RENTAL_EVIDENCE_PREIMAGES_REQUIRED'; END IF;
  FOR entry IN
    SELECT splice FROM (VALUES
      (ARRAY['universal_import_continuous_scope(public.external_integration_calls,jsonb,text,boolean)',
       'b->''profile'' IN '||previous_profiles, 'b->''profile'' IN '||allowed, '1']),
      (ARRAY['universal_import_validate_binding(jsonb,public.external_integration_calls,boolean)',
       'b->''profile'' IN '||previous_profiles, 'b->''profile'' IN '||allowed, '2',
       'CASE WHEN b->''profile''='||profile_v2||' THEN 2 ELSE 1 END',
       'CASE WHEN b->''profile''='||profile_v3||' THEN 3 WHEN b->''profile''='||profile_v2||' THEN 2 ELSE 1 END','1']),
      (ARRAY['cp_llm_validate_binding(jsonb,public.external_integration_calls,jsonb,boolean)',
       'b->''profile'' IN '||previous_profiles, 'b->''profile'' IN '||allowed, '1']),
      (ARRAY['cp_llm_guard_model_task_admissions()',
       'new.profile_snapshot IN '||previous_profiles, 'new.profile_snapshot IN '||allowed, '1']),
      (ARRAY['universal_import_read_admitted_price(uuid,uuid,uuid,uuid)',
       '(a.profile_snapshot IS DISTINCT FROM '||profile_v1||' AND a.profile_snapshot IS DISTINCT FROM '||profile_v2||')',
       '(a.profile_snapshot IS DISTINCT FROM '||profile_v1||' AND a.profile_snapshot IS DISTINCT FROM '||profile_v2||
         ' AND a.profile_snapshot IS DISTINCT FROM '||profile_v3||')', '1',
       'a.profile_snapshot IN '||previous_profiles, 'a.profile_snapshot IN '||allowed, '1']),
      (ARRAY['flight_activation_reserve_call(jsonb,jsonb)',
       'b->''profile'' IN '||previous_profiles, 'b->''profile'' IN '||allowed, '1']),
      (ARRAY['model_task_read_universal_v3_receipt(uuid,uuid,uuid,uuid)',
       $anchor$ if not found or c.environment is distinct from 'DEV'$anchor$,
       ' IF FOUND AND c.schema_sha256 = ('||profile_v3||')->>''output_schema_sha256'' THEN profile := '||profile_v3||'; END IF;'||E'
'||
       $anchor$ if not found or c.environment is distinct from 'DEV'$anchor$, '1',
       'CASE WHEN profile='||profile_v2||' THEN 2 ELSE 1 END',
       'CASE WHEN profile='||profile_v3||' THEN 3 WHEN profile='||profile_v2||' THEN 2 ELSE 1 END', '1'])
    ) entries(splice)
  LOOP
    target := to_regprocedure('public.'||entry[1]);
    IF target IS NULL THEN RAISE EXCEPTION 'V3_RENTAL_EVIDENCE_TARGET_MISSING: %',entry[1]; END IF;
    SELECT prosrc, proowner, proacl, proconfig, pg_get_functiondef(oid) AS definition
      INTO STRICT f FROM pg_proc WHERE oid=target;
    IF encode(sha256(convert_to(f.definition,'UTF8')),'hex') IS DISTINCT FROM expected->>entry[1]
    THEN RAISE EXCEPTION 'V3_RENTAL_EVIDENCE_PREIMAGE_DRIFT: %',entry[1]; END IF;
    body := f.prosrc;
    FOR i IN 2..array_length(entry,1) BY 3 LOOP
      previous := entry[i];
      replacement := entry[i+1];
      required_count := entry[i+2]::integer;
      IF length(body)-length(replace(body,previous,'')) <> required_count*length(previous)
      THEN RAISE EXCEPTION 'V3_RENTAL_EVIDENCE_ANCHOR_DRIFT: %',entry[1]; END IF;
      body := replace(body,previous,replacement);
    END LOOP;
    EXECUTE replace(f.definition,f.prosrc,body);
    IF NOT EXISTS (SELECT FROM pg_proc WHERE oid=target AND prosrc=body
       AND proowner=f.proowner AND proacl IS NOT DISTINCT FROM f.proacl
       AND proconfig IS NOT DISTINCT FROM f.proconfig)
    THEN RAISE EXCEPTION 'V3_RENTAL_EVIDENCE_METADATA_DRIFT: %',entry[1]; END IF;
  END LOOP;
END $patch$;
