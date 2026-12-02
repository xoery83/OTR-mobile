-- Source-only. Supply exact installed post-Account-budget definition hashes
-- as otr.maintenance.v3_structured_preimages in one protected transaction.
-- SQL accepts both exact profiles before a pinned mount can choose schema v2.
DO $patch$
DECLARE
  expected jsonb := current_setting('otr.maintenance.v3_structured_preimages',true)::jsonb;
  v2 constant text := $profile${"version":1,"consumer_id":"import","consumer_version":3,"boundary_version":"otr.import.local-first/2","capability":"EXTRACT","modalities":"TEXT,IMAGE","execution_scope":"UNIVERSAL_IMPORT_LOCAL_FIRST_V3","prompt_sha256":"4306eca9247870ede976cb1fb093c6ea4fa5424511739fe29dd5938872e304e6","output_schema_sha256":"91de8c67e7d9aca639245be1568d7f256dba972d103a290842dd7abe88d600e5","max_images":5,"max_text_bytes":32768,"max_output_tokens":4096}$profile$;
  old_v3 constant text := 'public.universal_import_v3_profile()';
  new_v3 text := quote_literal(v2)||'::jsonb';
  allowed text := '('||old_v3||','||new_v3||')';
  entry text[];
  target regprocedure;
  f record;
  body text;
  previous text;
  replacement text;
  required_count integer;
BEGIN
  IF jsonb_typeof(expected) IS DISTINCT FROM 'object'
  THEN RAISE EXCEPTION 'V3_STRUCTURED_PREIMAGES_REQUIRED'; END IF;
  FOR entry IN
    SELECT splice FROM (VALUES
      (ARRAY['universal_import_continuous_scope(public.external_integration_calls,jsonb,text,boolean)',
       'b->''profile''=public.universal_import_v3_profile()', 'b->''profile'' IN '||allowed, '1',
       'then public.universal_import_v3_profile()->>''output_schema_sha256''',
       'then b->''profile''->>''output_schema_sha256''', '1']),
      (ARRAY['universal_import_validate_binding(jsonb,public.external_integration_calls,boolean)',
       'b->''profile''=public.universal_import_v3_profile()', 'b->''profile'' IN '||allowed, '2',
       '''id'',b->''profile''->>''execution_scope'',''version'',1,''dialect'',''OTR_TYPED_V1''',
       '''id'',b->''profile''->>''execution_scope'',''version'',CASE WHEN b->''profile''='||new_v3||' THEN 2 ELSE 1 END,''dialect'',''OTR_TYPED_V1''', '1']),
      (ARRAY['cp_llm_validate_binding(jsonb,public.external_integration_calls,jsonb,boolean)',
       'b->''profile''=public.universal_import_v3_profile()', 'b->''profile'' IN '||allowed, '1']),
      (ARRAY['cp_llm_guard_model_task_admissions()',
       'new.profile_snapshot=public.universal_import_v3_profile()', 'new.profile_snapshot IN '||allowed, '1']),
      (ARRAY['universal_import_read_admitted_price(uuid,uuid,uuid,uuid)',
       'a.profile_snapshot IS DISTINCT FROM public.universal_import_v3_profile()',
       '(a.profile_snapshot IS DISTINCT FROM '||old_v3||' AND a.profile_snapshot IS DISTINCT FROM '||new_v3||')', '1',
       'a.profile_snapshot=public.universal_import_v3_profile()', 'a.profile_snapshot IN '||allowed, '1']),
      (ARRAY['flight_activation_reserve_call(jsonb,jsonb)',
       'b->''profile''=public.universal_import_v3_profile()', 'b->''profile'' IN '||allowed, '1']),
      (ARRAY['model_task_read_universal_v3_receipt(uuid,uuid,uuid,uuid)',
       'profile constant jsonb := public.universal_import_v3_profile();', 'profile jsonb := '||old_v3||';', '1',
       $old$ if not found or c.environment is distinct from 'DEV'$old$,
       ' IF FOUND AND c.schema_sha256 = ('||new_v3||')->>''output_schema_sha256'' THEN profile := '||new_v3||'; END IF;'||E'\n'||
       $old$ if not found or c.environment is distinct from 'DEV'$old$, '1',
       '''version'',1,''dialect'',''OTR_TYPED_V1''',
       '''version'',CASE WHEN profile='||new_v3||' THEN 2 ELSE 1 END,''dialect'',''OTR_TYPED_V1''', '1'])
    ) entries(splice)
  LOOP
    target := to_regprocedure('public.'||entry[1]);
    IF target IS NULL THEN RAISE EXCEPTION 'V3_STRUCTURED_TARGET_MISSING: %',entry[1]; END IF;
    SELECT prosrc, proowner, proacl, proconfig, pg_get_functiondef(oid) AS definition
      INTO STRICT f FROM pg_proc WHERE oid=target;
    IF encode(sha256(convert_to(f.definition,'UTF8')),'hex') IS DISTINCT FROM expected->>entry[1]
    THEN RAISE EXCEPTION 'V3_STRUCTURED_PREIMAGE_DRIFT: %',entry[1]; END IF;
    body := f.prosrc;
    FOR i IN 2..array_length(entry,1) BY 3 LOOP
      previous := entry[i];
      replacement := entry[i+1];
      required_count := entry[i+2]::integer;
      IF length(body)-length(replace(body,previous,'')) <> required_count*length(previous)
      THEN RAISE EXCEPTION 'V3_STRUCTURED_ANCHOR_DRIFT: %',entry[1]; END IF;
      body := replace(body,previous,replacement);
    END LOOP;
    EXECUTE replace(f.definition,f.prosrc,body);
    IF NOT EXISTS (SELECT FROM pg_proc WHERE oid=target AND prosrc=body
       AND proowner=f.proowner AND proacl IS NOT DISTINCT FROM f.proacl
       AND proconfig IS NOT DISTINCT FROM f.proconfig)
    THEN RAISE EXCEPTION 'V3_STRUCTURED_METADATA_DRIFT: %',entry[1]; END IF;
  END LOOP;
END $patch$;
