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
     OR current_setting('otr.release.business_sqlstate_auth_qa_close_gate', true)
       IS DISTINCT FROM 'BUSINESS_SQLSTATE_AUTH_QA_CLOSE_20261208' THEN
    RAISE EXCEPTION 'BUSINESS_SQLSTATE_EXACT_DEV_GATE_REQUIRED';
  END IF;

  FOR item IN SELECT * FROM (VALUES
    ('otr_auth_guest_composite.close_qa_policy(boolean)', '8e5a14177dd5aa4d4a4c41b775e2de1b4d9eddd9b007955768bc9d2f582cb272', '3efc7c5db9563e832edcb5de13de383ea5eb18e50bdf64b47294d834ab42fe16', 'postgres', '{postgres=X/postgres,otr_trip_core_v2_gateway=X/postgres}', '{search_path=pg_catalog}', true)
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
      ('otr_auth_guest_composite.close_qa_policy(boolean)', 'RAISE EXCEPTION ''AUTH_QA_CLOSE_CAS_FAILED'' USING ERRCODE=''40001''', 'RAISE EXCEPTION ''AUTH_QA_CLOSE_CAS_FAILED'' USING ERRCODE=''PT409''')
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
