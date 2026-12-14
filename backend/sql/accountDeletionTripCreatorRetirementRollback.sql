-- Restore the catalog only before a committed creator detachment. After use,
-- remove the existing per-account rehearsal admission and keep receipt protection.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '10s';
DO $preimage$
DECLARE installed record;
BEGIN
  IF session_user<>'postgres' OR current_user<>'postgres'
    OR current_setting('otr.auth.approved_project_ref',true) IS DISTINCT FROM 'tuqigdxrvrerfewsxqgm'
    OR current_setting('otr.account_deletion.creator_install',true) IS DISTINCT FROM 'OTR_CREATOR_RETIREMENT_EXACT_ROLLBACK'
  THEN RAISE EXCEPTION 'ACCOUNT_DELETION_CREATOR_ROLLBACK_SCOPE' USING ERRCODE='42501'; END IF;
  LOCK TABLE public.trips, public.trip_create_receipts, public.otr_account_deletion_creator_install_state
    IN SHARE ROW EXCLUSIVE MODE;
  SELECT * INTO STRICT installed FROM public.otr_account_deletion_creator_install_state WHERE singleton;
  IF EXISTS(SELECT FROM public.trip_create_receipts WHERE retirement_request_id IS NOT NULL OR actor_account_id IS NULL)
    OR NOT EXISTS (
      SELECT FROM pg_proc p WHERE p.oid='public.otr_account_deletion_creator_retirement_fingerprint()'::regprocedure
        AND p.proowner='postgres'::regrole AND p.proacl=ARRAY['postgres=X/postgres'::aclitem]
        AND encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')=installed.fingerprint_sha256
    )
  THEN RAISE EXCEPTION 'ACCOUNT_DELETION_CREATOR_ROLLBACK_PREIMAGE' USING ERRCODE='55000'; END IF;
  IF public.otr_account_deletion_creator_retirement_fingerprint() IS DISTINCT FROM installed.bundle_sha256 THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_CREATOR_ROLLBACK_PREIMAGE' USING ERRCODE='55000';
  END IF;
END;
$preimage$;

DROP TRIGGER account_deletion_prevent_creator_reattachment ON public.trips;
DROP FUNCTION public.otr_account_deletion_prevent_creator_reattachment();
DROP TRIGGER account_deletion_verify_creator_pair ON public.trip_create_receipts;
DROP TRIGGER account_deletion_guard_creator_receipt ON public.trip_create_receipts;
DROP TRIGGER account_deletion_guard_creator_receipt_truncate ON public.trip_create_receipts;
DROP FUNCTION public.otr_account_deletion_verify_creator_pair();
DROP FUNCTION public.otr_account_deletion_guard_creator_receipt();
DROP FUNCTION public.otr_account_deletion_detach_trip_creator(uuid,uuid,uuid);
DROP FUNCTION public.otr_account_deletion_creator_retirement_proven(uuid,uuid,uuid);
DROP FUNCTION public.otr_account_deletion_creator_retirement_fingerprint();
DROP TABLE public.otr_account_deletion_creator_install_state;
ALTER TABLE public.trip_create_receipts
  ALTER COLUMN actor_account_id SET NOT NULL,
  DROP CONSTRAINT trip_create_receipts_retirement_pair,
  DROP CONSTRAINT trip_create_receipts_retirement_request_fkey,
  DROP COLUMN retirement_request_id;

DO $change$
DECLARE
  target record;
  definition text;
BEGIN
  LOCK TABLE public.trip_create_receipts IN SHARE MODE;
  IF NOT EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = 'public.trip_create_receipts'::regclass
      AND attname = 'actor_account_id' AND NOT attisdropped AND attnotnull
  ) THEN
    RAISE EXCEPTION 'TRIP_CREATE_RECEIPT_ACTOR_DETACHED' USING ERRCODE = '55000';
  END IF;
  FOR target IN SELECT * FROM (VALUES
    ('public.trip_create_result(uuid,uuid)', 'fdaaec8e169e4ee684ae2249de3f663426b3fbd68cd431a170bc3c3fa020af67',
     'fd37ac512c1c5af5f2b56118709d9208db5bef6ba6339ae68cd6ce4a8917894f',
     'r.actor_account_id IS DISTINCT FROM p_actor', 'r.actor_account_id<>p_actor', ARRAY['postgres=X/postgres'::aclitem,'otr_trip_create_gateway=X/postgres'::aclitem,'otr_trip_core_v2_gateway=X/postgres'::aclitem]),
    ('public.trip_create_command(uuid,uuid,uuid,jsonb)', '5dbfd055dd609994d2af350a46e40522298fb378cafd7313249c41a51d216c47',
     '8e95bd93a1acea195bf6c21c0b5774bb7450c5ada71757c79a4042c19ae0fe7c',
     'r.actor_account_id IS DISTINCT FROM p_actor', 'r.actor_account_id<>p_actor', ARRAY['postgres=X/postgres'::aclitem,'otr_trip_create_gateway=X/postgres'::aclitem,'otr_trip_core_v2_gateway=X/postgres'::aclitem]),
    ('public.trip_create_command(uuid,uuid,uuid,text,text,date,date)', '7199faf7229d442901950eba781190c3575249966f934b840dde865271d7ff1b',
     '15ea2f41652ac8db1a35cf52f01c80609b2af663085c2650e1d56a3fb576c62c',
     'r.actor_account_id IS DISTINCT FROM p_actor', 'r.actor_account_id<>p_actor', ARRAY['postgres=X/postgres'::aclitem,'otr_trip_create_gateway=X/postgres'::aclitem]),
    ('public.trip_sustained_dev_scope_allowed(uuid,uuid,uuid,text)', 'f2bef6b3bf80e8b1adb2870b81d8b12f5179f92561a037fb7baf2cd3b7307dc4',
     '5551aeb0b41da9b89739f2c12e8f810704259642b219c738a66f6ca536141c83',
     'r.actor_account_id IS DISTINCT FROM actor', 'r.actor_account_id<>actor', ARRAY['postgres=X/postgres'::aclitem,'otr_trip_core_v2_writer=X/postgres'::aclitem])
  ) AS pinned(signature, before_sha, after_sha, anchor, replacement, acl)
  LOOP
    SELECT pg_get_functiondef(p.oid) INTO definition
      FROM pg_proc p
      WHERE p.oid = to_regprocedure(target.signature)
        AND p.prosecdef AND p.proowner = 'postgres'::regrole
        AND p.proconfig = ARRAY['search_path=pg_catalog']
        AND p.proacl @> target.acl AND p.proacl <@ target.acl
        AND encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') = target.before_sha;
    IF definition IS NULL OR
       length(definition) - length(replace(definition, target.anchor, '')) <> length(target.anchor) THEN
      RAISE EXCEPTION 'TRIP_CREATE_RECEIPT_GUARD_PREIMAGE: %', target.signature USING ERRCODE = '55000';
    END IF;
    EXECUTE replace(definition, target.anchor, target.replacement);
    IF NOT EXISTS (
      SELECT 1 FROM pg_proc p WHERE p.oid = to_regprocedure(target.signature)
        AND p.proacl @> target.acl AND p.proacl <@ target.acl
        AND encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') = target.after_sha
    ) THEN
      RAISE EXCEPTION 'TRIP_CREATE_RECEIPT_GUARD_POSTIMAGE: %', target.signature USING ERRCODE = '55000';
    END IF;
  END LOOP;
END
$change$;
COMMIT;
