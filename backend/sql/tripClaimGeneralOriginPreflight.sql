-- Compare the existing Origin catalog to the source in tripClaimGeneralOrigin.sql.
DO $preflight$
DECLARE expected record; actual text; original_path text:=current_setting('search_path');
BEGIN
 PERFORM set_config('search_path','pg_catalog',true);
 FOR expected IN SELECT * FROM (VALUES
   ('public.trip_claim_general_invite_purposes','ed1f7db15a6e5fb5bec6203916f2f6b4f7b2aee0a0be691521b1805978b06e35'),
   ('public.trip_claim_origin_bindings','73b4d486ace0437777a3e846377c3c5b282ce1fa5074774f2b98265c99d4b11a')
 ) AS tables(name,proof)
 LOOP
  SELECT encode(sha256(convert_to(jsonb_build_object(
   'columns', (SELECT jsonb_agg(jsonb_build_array(a.attname,format_type(a.atttypid,a.atttypmod),
       a.attnotnull,pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum)
     FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
     WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped),
   -- PostgreSQL versions differ in whether they also list NOT NULL in pg_constraint.
   -- The column projection above already checks attnotnull.
   'constraints', (SELECT jsonb_agg(pg_get_constraintdef(k.oid) ORDER BY pg_get_constraintdef(k.oid))
     FROM pg_constraint k WHERE k.conrelid=c.oid AND k.contype<>'n')
  )::text,'UTF8')),'hex')
  INTO actual FROM pg_class c WHERE c.oid=to_regclass(expected.name)
    AND c.relkind='r' AND c.relpersistence='p' AND c.relowner='postgres'::regrole
    AND c.relrowsecurity AND NOT c.relforcerowsecurity
    AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid=c.oid AND NOT k.convalidated)
    AND NOT EXISTS (SELECT 1 FROM pg_policy q WHERE q.polrelid=c.oid)
    AND NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal)
    AND NOT EXISTS (
      SELECT 1 FROM pg_attribute a
      CROSS JOIN LATERAL aclexplode(a.attacl) acl
      WHERE a.attrelid=c.oid AND acl.grantee<>c.relowner)
    AND NOT EXISTS (
      SELECT 1 FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) acl
      WHERE acl.grantee<>c.relowner);
  IF actual IS DISTINCT FROM expected.proof THEN
   RAISE EXCEPTION 'CLAIM_GENERAL_ORIGIN_TABLE_PREIMAGE: %', expected.name;
  END IF;
 END LOOP;

 FOR expected IN SELECT * FROM (VALUES
   ('public.trip_claim_general_invite_issue(uuid,uuid,uuid,timestamptz,integer)','bf9797849c54d67c0dbef80295916526d0e6bedd4787b264a32a68af6d51fd63',true),
   ('public.trip_claim_general_invite_recover(uuid,uuid,uuid)','a07999ba287246cfd822b83bddd9194c877234291b3e85fbcf2afae7d7c9acf1',true),
   ('public.trip_claim_general_invite_delivery(uuid,uuid,uuid)','d6fbe96e72dc0ff676e1502b5c14caacb03e27b8b3940967461372b4b8bc9850',true),
   ('public.trip_claim_general_origin_fact(uuid,uuid,uuid)','2cb5a536546ee84f0406a24e530e33986b7523ec04de0f4ff2aa2bdb4bfb1d66',false),
   ('public.trip_claim_origin_verify(uuid,uuid,uuid,uuid,text)','d48abcf2607854e3ac67f61d8444fa4014dcfaeeb54873454e43571d26fada65',true),
   ('public.trip_claim_general_bound_origin(uuid,uuid,uuid,uuid,uuid)','9eb897e3973967e2c9f1104c5b6e21d61d5fcde6ae8fa2693bfabf0c4aed9e7e',false)
 ) AS routines(signature,proof,gateway_entry)
 LOOP
  SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')
  INTO actual FROM pg_proc p WHERE p.oid=to_regprocedure(expected.signature)
    AND p.proowner='postgres'::regrole AND p.prosecdef AND p.provolatile='v'
    AND p.prolang=(SELECT oid FROM pg_language WHERE lanname='plpgsql')
    AND p.prokind='f' AND NOT p.proisstrict
    AND p.prorettype='jsonb'::regtype AND NOT p.proretset
    AND p.proconfig=ARRAY['search_path=pg_catalog']
    AND NOT EXISTS (
      SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
      WHERE acl.grantee<>p.proowner AND
        (NOT expected.gateway_entry OR acl.grantee<>'otr_trip_core_v2_gateway'::regrole OR acl.is_grantable));
  IF actual IS DISTINCT FROM expected.proof THEN
   RAISE EXCEPTION 'CLAIM_GENERAL_ORIGIN_ROUTINE_PREIMAGE: %', expected.signature;
  END IF;
 END LOOP;
 PERFORM set_config('search_path',original_path,true);
END $preflight$;
