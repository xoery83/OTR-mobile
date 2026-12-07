-- Protected Shared DEV forward candidate. Captured full bodies are excluded.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL standard_conforming_strings = on;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '15s';

DO $business_sqlstate$
DECLARE
  item record;
  clause record;
  target oid;
  before_def text;
  candidate text;
  actual_hash text;
  actual_owner text;
  actual_acl text;
  actual_config text;
  actual_definer boolean;
  before_meta jsonb;
  after_meta jsonb;
BEGIN
  IF current_setting('otr.auth.approved_project_ref', true)
       IS DISTINCT FROM 'tuqigdxrvrerfewsxqgm'
     OR current_setting('otr.release.business_sqlstate_runtime_gate', true)
       IS DISTINCT FROM 'BUSINESS_SQLSTATE_RUNTIME_20261208' THEN
    RAISE EXCEPTION 'BUSINESS_SQLSTATE_EXACT_DEV_GATE_REQUIRED';
  END IF;

  FOR item IN SELECT * FROM (VALUES
    ('public.trip_metadata_update_command(uuid,uuid,uuid,jsonb)', 'c8d7e13831b104e5dbc02ddcf79bc6f32b156fab8fd47459772e6e89ef746b6c', 'fd7a62240db7af5c992a85a8c27653f0ed3d0700d4fd61ff7d6b0849552fabc6', 'postgres', '{postgres=X/postgres,otr_trip_metadata_gateway=X/postgres,otr_trip_core_v2_gateway=X/postgres}', '{search_path=pg_catalog}', true),
    ('public.mcp_managed_l3_trip_delete_approval(text,uuid,uuid,jsonb,boolean,uuid)', '416ebe3fa4c8205158a20d2bfe54e623e7cca5dbc32517607ede67f98fbbbf07', '0cb4424296fce119cba6b9887012870b8e4278ae68b339429102a458f312e039', 'postgres', '{postgres=X/postgres,otr_mcp_operation_approval_gateway=X/postgres}', '{search_path=pg_catalog}', true),
    ('public.trip_person_cloud_create_command(uuid,uuid,uuid,jsonb)', '541938a776b9415b869e02158722ffe3880ce31699b52a197383673d27288616', 'e2f348a55ad085887aca14d1f21137002cd8fe6376f1e3cd69ac9ede724c6112', 'postgres', '{postgres=X/postgres,otr_trip_person_command_gateway=X/postgres,otr_trip_core_v2_gateway=X/postgres}', '{search_path=pg_catalog}', true)
  ) AS expected(signature, before_hash, after_hash, owner_name, acl_text, config_text, security_definer)
  LOOP
    target := to_regprocedure(item.signature);
    IF target IS NULL THEN
      RAISE EXCEPTION 'BUSINESS_SQLSTATE_PREIMAGE_MISSING: %', item.signature;
    END IF;

    SELECT pg_get_functiondef(p.oid), to_jsonb(p) - 'prosrc',
           pg_get_userbyid(p.proowner)::text, p.proacl::text, p.proconfig::text, p.prosecdef
      INTO STRICT before_def, before_meta, actual_owner, actual_acl, actual_config, actual_definer
      FROM pg_proc p WHERE p.oid = target;

    IF actual_owner IS DISTINCT FROM item.owner_name
       OR actual_acl IS DISTINCT FROM item.acl_text
       OR actual_config IS DISTINCT FROM item.config_text
       OR actual_definer IS DISTINCT FROM item.security_definer THEN
      RAISE EXCEPTION 'BUSINESS_SQLSTATE_AUTHORITY_MISMATCH: %', item.signature;
    END IF;

    actual_hash := encode(sha256(convert_to(before_def, 'UTF8')), 'hex');
    IF actual_hash = item.after_hash THEN
      CONTINUE;
    END IF;
    IF actual_hash IS DISTINCT FROM item.before_hash THEN
      RAISE EXCEPTION 'BUSINESS_SQLSTATE_PREIMAGE_MISMATCH: %', item.signature;
    END IF;

    candidate := before_def;
    FOR clause IN SELECT * FROM (VALUES
      ('public.trip_metadata_update_command(uuid,uuid,uuid,jsonb)', 'RAISE EXCEPTION ''METADATA_STALE_REVISION_OR_TUPLE'' USING ERRCODE=''40001''', 'RAISE EXCEPTION ''METADATA_STALE_REVISION_OR_TUPLE'' USING ERRCODE=''PT409'''),
    ('public.mcp_managed_l3_trip_delete_approval(text,uuid,uuid,jsonb,boolean,uuid)', 'RAISE EXCEPTION ''OPERATION_APPROVAL_STALE_REVISION'' USING ERRCODE=''40001''', 'RAISE EXCEPTION ''OPERATION_APPROVAL_STALE_REVISION'' USING ERRCODE=''PT409'''),
    ('public.trip_person_cloud_create_command(uuid,uuid,uuid,jsonb)', 'RAISE EXCEPTION ''PERSON_CREATE_STALE'' USING ERRCODE=''40001''', 'RAISE EXCEPTION ''PERSON_CREATE_STALE'' USING ERRCODE=''PT409'''),
    ('public.trip_person_cloud_create_command(uuid,uuid,uuid,jsonb)', 'RAISE EXCEPTION ''PERSON_CREATE_OPERATION_BUSY'' USING ERRCODE=''40001''', 'RAISE EXCEPTION ''PERSON_CREATE_OPERATION_BUSY'' USING ERRCODE=''PT503''')
    ) AS changes(signature, old_clause, new_clause) WHERE signature = item.signature
    LOOP
      candidate := replace(candidate, clause.old_clause, clause.new_clause);
    END LOOP;
    IF encode(sha256(convert_to(candidate, 'UTF8')), 'hex') IS DISTINCT FROM item.after_hash THEN
      RAISE EXCEPTION 'BUSINESS_SQLSTATE_CANDIDATE_MISMATCH: %', item.signature;
    END IF;

    EXECUTE candidate;
    SELECT encode(sha256(convert_to(pg_get_functiondef(p.oid), 'UTF8')), 'hex'), to_jsonb(p) - 'prosrc'
      INTO STRICT actual_hash, after_meta FROM pg_proc p WHERE p.oid = target;
    IF actual_hash IS DISTINCT FROM item.after_hash OR after_meta IS DISTINCT FROM before_meta THEN
      RAISE EXCEPTION 'BUSINESS_SQLSTATE_POSTIMAGE_MISMATCH: %', item.signature;
    END IF;
  END LOOP;
END
$business_sqlstate$;

COMMIT;
