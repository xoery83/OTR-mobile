-- Ledger Review domain conflicts. Isolated candidate from Main ba81e7c8471e751a0fbf253e2dae7bd658c7357b.
-- Exact definition fingerprints come from the latest tracked function sources.
-- The existing protected Shared DEV flow must independently verify its target and preimages.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '15s';
DO $ledger_review_conflict$
DECLARE
  item record;
  target oid;
  before_def text;
  after_def text;
  before_meta jsonb;
  after_meta jsonb;
BEGIN
  IF current_setting('otr.auth.approved_project_ref', true)
       IS DISTINCT FROM 'tuqigdxrvrerfewsxqgm'
     OR current_setting('otr.release.ledger_review_conflict_gate', true)
       IS DISTINCT FROM 'LEDGER_REVIEW_PT409_20261208' THEN
    RAISE EXCEPTION 'LEDGER_REVIEW_CONFLICT_EXACT_DEV_GATE_REQUIRED';
  END IF;

  FOR item IN SELECT * FROM (VALUES
    ('public.act_on_ledger_review_finding(uuid,uuid,uuid,text,bigint,text,text)', '652b0e81c6589b4aa818443c1bf272f59e480aed159a2ba3e1e0d2a2ccd4cda7', 'cc26671175258510cd2429eb729ad4c3d8da1e2101c6e728f4c7f5000f083cb0'),
    ('public.act_on_ledger_review_finding_v2(uuid,uuid,uuid,text,bigint,bigint,text,text)', '3df64883d1a735246fec212e8388a1a4db3ce5b55b9ac558bb9f060b7e211dad', 'a90e536ca227322a838319277a429af8ada6a67fd5f60ad36d71ecc8fe7ed21d'),
    ('public.reconcile_ledger_review_v2(uuid,jsonb,jsonb)', 'edb67ae4ea6d540802da25a548685fdd1d3478f4902f049861aff056455e0ec2', '4311803cc57b328147dc11517eeb01236dd88f1331411d661189b6abfeba7c54'),
    ('public.ledger_raise_human_review_finding_3a(uuid,uuid,uuid,text,uuid,uuid,uuid,uuid,bigint,text,uuid)', '1fac52d317833b5989c9613bd47f31531685c7f102e6a3f91dfcac976c51ebea', '03de840ae187b97f506d3340224b5aa7f24659ab4b8e54b6486953a2baf93cd4')
  ) AS expected(signature, before_sha256, after_sha256)
  LOOP
    target := to_regprocedure(item.signature);
    IF target IS NULL THEN
      RAISE EXCEPTION 'LEDGER_REVIEW_CONFLICT_PREIMAGE_MISSING: %', item.signature;
    END IF;
    SELECT pg_get_functiondef(p.oid), to_jsonb(p) - 'prosrc'
      INTO before_def, before_meta FROM pg_proc p WHERE p.oid = target;
    IF encode(sha256(convert_to(before_def, 'UTF8')), 'hex') = item.after_sha256 THEN
      CONTINUE;
    END IF;
    IF encode(sha256(convert_to(before_def, 'UTF8')), 'hex') IS DISTINCT FROM item.before_sha256 THEN
      RAISE EXCEPTION 'LEDGER_REVIEW_CONFLICT_PREIMAGE_MISMATCH: %', item.signature;
    END IF;
    after_def := replace(before_def, 'using errcode = ''40001''', 'using errcode = ''PT409''');
    IF encode(sha256(convert_to(after_def, 'UTF8')), 'hex') IS DISTINCT FROM item.after_sha256 THEN
      RAISE EXCEPTION 'LEDGER_REVIEW_CONFLICT_CANDIDATE_MISMATCH: %', item.signature;
    END IF;

    EXECUTE after_def;

    SELECT pg_get_functiondef(p.oid), to_jsonb(p) - 'prosrc'
      INTO after_def, after_meta FROM pg_proc p WHERE p.oid = target;
    IF after_meta IS DISTINCT FROM before_meta
       OR encode(sha256(convert_to(after_def, 'UTF8')), 'hex') IS DISTINCT FROM item.after_sha256 THEN
      RAISE EXCEPTION 'LEDGER_REVIEW_CONFLICT_POSTIMAGE_MISMATCH: %', item.signature;
    END IF;
  END LOOP;
END
$ledger_review_conflict$;
COMMIT;
