-- Dormant dependency of private item erasure. Keeps original receipt identity and payload.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '10s';

DO $preimage$
DECLARE pin record;
BEGIN
  IF session_user<>'postgres' OR current_user<>'postgres'
    OR current_setting('otr.auth.approved_project_ref',true) IS DISTINCT FROM 'tuqigdxrvrerfewsxqgm'
    OR current_setting('otr.account_deletion.creator_install',true) IS DISTINCT FROM 'OTR_CREATOR_RETIREMENT_DORMANT_INSTALL'
  THEN RAISE EXCEPTION 'ACCOUNT_DELETION_CREATOR_INSTALL_SCOPE' USING ERRCODE='42501'; END IF;

  LOCK TABLE public.trips, public.trip_create_receipts IN SHARE ROW EXCLUSIVE MODE;
  IF NOT EXISTS (
    SELECT FROM pg_class c WHERE c.oid='public.trip_create_receipts'::regclass
      AND c.relowner='postgres'::regrole AND c.relrowsecurity
      AND c.relacl=ARRAY['postgres=arwdDxtm/postgres'::aclitem]
  ) OR NOT EXISTS (
    SELECT FROM pg_attribute a WHERE a.attrelid='public.trip_create_receipts'::regclass
      AND a.attname='actor_account_id' AND a.atttypid='uuid'::regtype AND a.attnotnull AND NOT a.attisdropped
  ) OR EXISTS (
    SELECT FROM pg_trigger t WHERE t.tgrelid='public.trip_create_receipts'::regclass AND NOT t.tgisinternal
  ) OR (SELECT count(*) FROM pg_constraint c WHERE
     c.conrelid='public.trip_create_receipts'::regclass OR c.confrelid='public.trip_create_receipts'::regclass)<>5
  THEN RAISE EXCEPTION 'ACCOUNT_DELETION_CREATOR_RECEIPT_PREIMAGE' USING ERRCODE='55000'; END IF;

  FOR pin IN SELECT * FROM (VALUES
    ('trip_create_receipts_actor_account_id_fkey', 'FOREIGN KEY (actor_account_id) REFERENCES auth.users(id)'),
    ('trip_create_receipts_pkey', 'PRIMARY KEY (operation_id)'),
    ('trip_create_receipts_request_payload_check', 'CHECK (((jsonb_typeof(request_payload) = ''object''::text) AND (octet_length((request_payload)::text) <= 2048)))'),
    ('trip_create_receipts_trip_id_fkey', 'FOREIGN KEY (trip_id) REFERENCES public.trips(id) DEFERRABLE INITIALLY DEFERRED'),
    ('trip_create_receipts_trip_id_key', 'UNIQUE (trip_id)')
  ) AS expected(constraint_name,definition)
  LOOP
    IF NOT EXISTS (
      SELECT FROM pg_constraint c WHERE c.conrelid='public.trip_create_receipts'::regclass
        AND c.conname=pin.constraint_name AND c.convalidated AND pg_get_constraintdef(c.oid)=pin.definition
    ) THEN RAISE EXCEPTION 'ACCOUNT_DELETION_CREATOR_RECEIPT_PREIMAGE' USING ERRCODE='55000'; END IF;
  END LOOP;

  IF NOT EXISTS (
    SELECT FROM pg_proc p JOIN pg_trigger t ON t.tgfoid=p.oid
    WHERE p.oid='public.trip_metadata_revision_guard()'::regprocedure
      AND p.proowner='postgres'::regrole AND NOT p.prosecdef
      AND p.proacl=ARRAY['postgres=X/postgres'::aclitem] AND p.proconfig=ARRAY['search_path=pg_catalog']
      AND encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')='8c3f01b096c5241eb15a984f11e5b1395bab71dfd57fba0258c58f4173586fe0'
      AND t.tgrelid='public.trips'::regclass AND t.tgname='trip_metadata_revision_guard'
      AND t.tgenabled='O' AND NOT t.tgisinternal
      AND encode(sha256(convert_to(pg_get_triggerdef(t.oid),'UTF8')),'hex')='c64c1643659990cdcdf4e329ec278f75570f05133f65aee5a557dc345331afc4'
  ) THEN RAISE EXCEPTION 'ACCOUNT_DELETION_CREATOR_METADATA_PREIMAGE' USING ERRCODE='55000'; END IF;
END;
$preimage$;

DO $change$
DECLARE
  target record;
  definition text;
BEGIN
  FOR target IN SELECT * FROM (VALUES
    ('public.trip_create_result(uuid,uuid)', 'fd37ac512c1c5af5f2b56118709d9208db5bef6ba6339ae68cd6ce4a8917894f',
     'fdaaec8e169e4ee684ae2249de3f663426b3fbd68cd431a170bc3c3fa020af67',
     'r.actor_account_id<>p_actor', 'r.actor_account_id IS DISTINCT FROM p_actor', ARRAY['postgres=X/postgres'::aclitem,'otr_trip_create_gateway=X/postgres'::aclitem,'otr_trip_core_v2_gateway=X/postgres'::aclitem]),
    ('public.trip_create_command(uuid,uuid,uuid,jsonb)', '8e95bd93a1acea195bf6c21c0b5774bb7450c5ada71757c79a4042c19ae0fe7c',
     '5dbfd055dd609994d2af350a46e40522298fb378cafd7313249c41a51d216c47',
     'r.actor_account_id<>p_actor', 'r.actor_account_id IS DISTINCT FROM p_actor', ARRAY['postgres=X/postgres'::aclitem,'otr_trip_create_gateway=X/postgres'::aclitem,'otr_trip_core_v2_gateway=X/postgres'::aclitem]),
    ('public.trip_create_command(uuid,uuid,uuid,text,text,date,date)', '15ea2f41652ac8db1a35cf52f01c80609b2af663085c2650e1d56a3fb576c62c',
     '7199faf7229d442901950eba781190c3575249966f934b840dde865271d7ff1b',
     'r.actor_account_id<>p_actor', 'r.actor_account_id IS DISTINCT FROM p_actor', ARRAY['postgres=X/postgres'::aclitem,'otr_trip_create_gateway=X/postgres'::aclitem]),
    ('public.trip_sustained_dev_scope_allowed(uuid,uuid,uuid,text)', '5551aeb0b41da9b89739f2c12e8f810704259642b219c738a66f6ca536141c83',
     'f2bef6b3bf80e8b1adb2870b81d8b12f5179f92561a037fb7baf2cd3b7307dc4',
     'r.actor_account_id<>actor', 'r.actor_account_id IS DISTINCT FROM actor', ARRAY['postgres=X/postgres'::aclitem,'otr_trip_core_v2_writer=X/postgres'::aclitem])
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
ALTER TABLE public.trip_create_receipts
  ALTER COLUMN actor_account_id DROP NOT NULL,
  ADD COLUMN retirement_request_id uuid,
  ADD CONSTRAINT trip_create_receipts_retirement_request_fkey
    FOREIGN KEY(retirement_request_id) REFERENCES public.otr_account_deletion_requests(request_id),
  ADD CONSTRAINT trip_create_receipts_retirement_pair
    CHECK ((actor_account_id IS NULL)=(retirement_request_id IS NOT NULL));

CREATE FUNCTION public.otr_account_deletion_creator_retirement_proven(
  target_request uuid,target_trip uuid,subject uuid
) RETURNS boolean LANGUAGE plpgsql
SET search_path=pg_catalog SET lock_timeout='2s' AS $proof$
BEGIN
  IF session_user<>'postgres' OR current_user<>'postgres'
    OR current_setting('transaction_isolation')<>'read committed' THEN RETURN false; END IF;

  PERFORM FROM public.otr_account_deletion_requests r
  JOIN public.otr_account_deletion_rehearsal a ON a.account_id=r.account_id
  WHERE r.request_id=target_request AND r.account_id=subject
    AND r.processing_at IS NOT NULL AND r.erasure_verified_at IS NULL
  FOR UPDATE OF r FOR SHARE OF a;
  IF NOT FOUND THEN RETURN false; END IF;

  PERFORM FROM auth.users WHERE id=subject AND is_anonymous IS FALSE FOR UPDATE;
  IF NOT FOUND OR EXISTS (SELECT FROM auth.sessions WHERE user_id=subject) THEN
    RETURN false;
  END IF;

  PERFORM FROM public.trips
  WHERE id=target_trip AND lifecycle_state='ACTIVE'
    AND (created_by=subject OR created_by IS NULL)
  FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;

  PERFORM FROM public.journey_members m
  JOIN auth.users other ON other.id=m.user_id
  WHERE m.trip_id=target_trip AND m.user_id<>subject AND m.status='linked'
    AND other.is_anonymous IS FALSE AND other.deleted_at IS NULL
    AND (other.banned_until IS NULL OR other.banned_until<=statement_timestamp())
    AND NOT EXISTS (
      SELECT FROM public.journey_removed_users d
      WHERE d.trip_id=target_trip AND d.user_id=m.user_id
    )
  ORDER BY m.id LIMIT 1 FOR SHARE OF m,other;
  IF NOT FOUND THEN RETURN false; END IF;

  RETURN NOT EXISTS (
    SELECT FROM public.journey_members
    WHERE trip_id=target_trip AND status='linked' AND (user_id=subject OR role='owner')
  ) AND NOT EXISTS (
    SELECT FROM public.trip_members WHERE trip_id=target_trip AND user_id=subject
  ) AND EXISTS (
    SELECT FROM public.otr_account_deletion_person_retirements p
    JOIN public.otr_account_deletion_requests r USING (request_id)
    JOIN public.otr_account_deletion_rehearsal a ON a.account_id=r.account_id
    JOIN public.journey_members m ON m.id=p.person_id AND m.trip_id=p.trip_id
       AND m.status='removed' AND m.user_id IS NULL
    JOIN public.journey_removed_users d ON d.trip_id=p.trip_id AND d.user_id=r.account_id
       AND d.reason='ACCOUNT_DELETION_OWNER_RETIREMENT'
    WHERE p.request_id=target_request AND p.trip_id=target_trip AND r.account_id=subject
      AND r.processing_at IS NOT NULL AND r.erasure_verified_at IS NULL
  );
END;
$proof$;

CREATE FUNCTION public.otr_account_deletion_guard_creator_receipt() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $guard$
BEGIN
  IF TG_OP='TRUNCATE' THEN
    IF EXISTS (SELECT FROM public.trip_create_receipts WHERE retirement_request_id IS NOT NULL) THEN
      RAISE EXCEPTION 'ACCOUNT_DELETION_CREATOR_RECEIPT_IMMUTABLE' USING ERRCODE='42501';
    END IF;
    RETURN NULL;
  END IF;
  IF TG_OP='INSERT' THEN
    IF NEW.actor_account_id IS NULL OR NEW.retirement_request_id IS NOT NULL THEN
      RAISE EXCEPTION 'ACCOUNT_DELETION_CREATOR_RECEIPT_IMMUTABLE' USING ERRCODE='42501';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.retirement_request_id IS NOT NULL THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_CREATOR_RECEIPT_IMMUTABLE' USING ERRCODE='42501';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  IF NEW.actor_account_id IS NULL OR NEW.retirement_request_id IS NOT NULL THEN
    IF session_user<>'postgres' OR current_user<>'postgres' OR NEW.actor_account_id IS NOT NULL
      OR NEW.retirement_request_id IS NULL OR OLD.actor_account_id IS NULL
      OR (to_jsonb(OLD)-ARRAY['actor_account_id','retirement_request_id']) IS DISTINCT FROM
         (to_jsonb(NEW)-ARRAY['actor_account_id','retirement_request_id'])
      OR OLD.request_payload->'formatVersion' IS DISTINCT FROM '2'::jsonb
      OR OLD.request_payload->>'tripId' IS DISTINCT FROM OLD.trip_id::text
      OR NOT public.otr_account_deletion_creator_retirement_proven(
           NEW.retirement_request_id,OLD.trip_id,OLD.actor_account_id
         )
      OR NOT EXISTS (
        SELECT FROM public.trips WHERE id=OLD.trip_id AND created_by=OLD.actor_account_id
      )
    THEN RAISE EXCEPTION 'ACCOUNT_DELETION_CREATOR_RECEIPT_IMMUTABLE' USING ERRCODE='42501'; END IF;
  END IF;
  RETURN NEW;
END;
$guard$;
CREATE TRIGGER account_deletion_guard_creator_receipt
BEFORE INSERT OR UPDATE OR DELETE ON public.trip_create_receipts
FOR EACH ROW EXECUTE FUNCTION public.otr_account_deletion_guard_creator_receipt();
CREATE TRIGGER account_deletion_guard_creator_receipt_truncate
BEFORE TRUNCATE ON public.trip_create_receipts
FOR EACH STATEMENT EXECUTE FUNCTION public.otr_account_deletion_guard_creator_receipt();

CREATE FUNCTION public.otr_account_deletion_prevent_creator_reattachment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $reattachment$
BEGIN
  IF EXISTS (
    SELECT FROM public.trip_create_receipts
    WHERE trip_id=OLD.id AND retirement_request_id IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_CREATOR_RECEIPT_IMMUTABLE' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END;
$reattachment$;
REVOKE ALL ON FUNCTION public.otr_account_deletion_prevent_creator_reattachment()
  FROM PUBLIC,anon,authenticated,service_role,otr_trip_create_gateway,otr_trip_core_v2_gateway,otr_trip_core_v2_writer;
CREATE TRIGGER account_deletion_prevent_creator_reattachment
BEFORE UPDATE ON public.trips
FOR EACH ROW WHEN (OLD.created_by IS NULL AND NEW.created_by IS NOT NULL)
EXECUTE FUNCTION public.otr_account_deletion_prevent_creator_reattachment();

CREATE FUNCTION public.otr_account_deletion_verify_creator_pair() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $pair$
BEGIN
  IF NOT EXISTS (SELECT FROM public.trips t WHERE t.id=NEW.trip_id AND t.created_by IS NULL)
  THEN RAISE EXCEPTION 'ACCOUNT_DELETION_CREATOR_POSTIMAGE' USING ERRCODE='55000'; END IF;
  RETURN NULL;
END;
$pair$;
CREATE CONSTRAINT TRIGGER account_deletion_verify_creator_pair
AFTER UPDATE ON public.trip_create_receipts DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW WHEN (OLD.retirement_request_id IS NULL AND NEW.retirement_request_id IS NOT NULL)
EXECUTE FUNCTION public.otr_account_deletion_verify_creator_pair();
REVOKE ALL ON FUNCTION public.otr_account_deletion_verify_creator_pair()
  FROM PUBLIC,anon,authenticated,service_role,otr_trip_create_gateway,otr_trip_core_v2_gateway,otr_trip_core_v2_writer;

REVOKE ALL ON FUNCTION public.otr_account_deletion_creator_retirement_proven(uuid,uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role,otr_trip_create_gateway,otr_trip_core_v2_gateway,otr_trip_core_v2_writer;
REVOKE ALL ON FUNCTION public.otr_account_deletion_guard_creator_receipt()
  FROM PUBLIC,anon,authenticated,service_role,otr_trip_create_gateway,otr_trip_core_v2_gateway,otr_trip_core_v2_writer;

CREATE FUNCTION public.otr_account_deletion_detach_trip_creator(
  target_request uuid, target_trip uuid, target_operation uuid
)
RETURNS boolean LANGUAGE plpgsql
SET search_path = pg_catalog SET lock_timeout = '2s' AS $operation$
DECLARE
  subject uuid;
  root record;
  receipt record;
  expected_revision bigint;
  new_revision bigint;
BEGIN
  IF session_user <> 'postgres' OR current_user <> 'postgres'
    OR current_setting('transaction_isolation') <> 'read committed'
    OR target_request IS NULL OR target_trip IS NULL OR target_operation IS NULL THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_CREATOR_FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  SELECT r.account_id INTO subject
  FROM public.otr_account_deletion_requests r
  JOIN public.otr_account_deletion_rehearsal a ON a.account_id = r.account_id
  WHERE r.request_id = target_request AND r.processing_at IS NOT NULL
    AND r.erasure_verified_at IS NULL
  FOR UPDATE OF r FOR SHARE OF a;

  PERFORM FROM auth.users WHERE id = subject AND is_anonymous IS FALSE FOR UPDATE;
  IF NOT FOUND OR EXISTS (SELECT FROM auth.sessions WHERE user_id = subject) THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_CREATOR_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO root FROM public.trips WHERE id = target_trip FOR UPDATE;
  IF NOT FOUND OR root.lifecycle_state IS DISTINCT FROM 'ACTIVE' THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_CREATOR_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO receipt FROM public.trip_create_receipts
  WHERE trip_id = target_trip AND operation_id = target_operation FOR UPDATE;
  IF NOT FOUND OR (receipt.request_payload -> 'formatVersion') IS DISTINCT FROM '2'::jsonb
    OR (receipt.request_payload ->> 'tripId') IS DISTINCT FROM target_trip::text THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_CREATOR_FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  IF NOT public.otr_account_deletion_creator_retirement_proven(target_request,target_trip,subject) THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_CREATOR_MEMBER_SCOPE' USING ERRCODE = '42501';
  END IF;

  IF receipt.retirement_request_id = target_request AND receipt.actor_account_id IS NULL
    AND root.created_by IS NULL THEN
    RETURN false;
  END IF;
  IF receipt.retirement_request_id IS NOT NULL OR receipt.actor_account_id IS DISTINCT FROM subject
    OR root.created_by IS DISTINCT FROM subject THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_CREATOR_FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  UPDATE public.trip_create_receipts
  SET actor_account_id = NULL, retirement_request_id = target_request
  WHERE operation_id = target_operation AND trip_id=target_trip AND actor_account_id=subject;
  IF NOT FOUND THEN RAISE EXCEPTION 'ACCOUNT_DELETION_CREATOR_POSTIMAGE' USING ERRCODE='55000'; END IF;
  expected_revision := root.metadata_revision + 1;
  UPDATE public.trips SET created_by = NULL
  WHERE id = target_trip
  RETURNING metadata_revision INTO new_revision;
  IF new_revision IS DISTINCT FROM expected_revision THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_CREATOR_POSTIMAGE' USING ERRCODE = '55000';
  END IF;
  RETURN true;
END;
$operation$;

REVOKE ALL ON FUNCTION public.otr_account_deletion_detach_trip_creator(uuid,uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role,otr_trip_create_gateway,otr_trip_core_v2_gateway,otr_trip_core_v2_writer;

CREATE FUNCTION public.otr_account_deletion_creator_retirement_fingerprint()
RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog AS $fingerprint$
  SELECT encode(sha256(convert_to(jsonb_build_object(
    'functions',(SELECT jsonb_agg(jsonb_build_array(p.oid::regprocedure::text,pg_get_userbyid(p.proowner),
      p.proacl,pg_get_functiondef(p.oid)) ORDER BY p.oid::regprocedure::text)
      FROM pg_proc p WHERE p.oid IN (
        'public.otr_account_deletion_creator_retirement_proven(uuid,uuid,uuid)'::regprocedure,
        'public.otr_account_deletion_guard_creator_receipt()'::regprocedure,
        'public.otr_account_deletion_verify_creator_pair()'::regprocedure,
        'public.otr_account_deletion_prevent_creator_reattachment()'::regprocedure,
        'public.otr_account_deletion_detach_trip_creator(uuid,uuid,uuid)'::regprocedure
      )),
    'triggers',(SELECT jsonb_agg(jsonb_build_array(t.tgenabled,pg_get_triggerdef(t.oid)) ORDER BY t.tgname)
      FROM pg_trigger t WHERE NOT t.tgisinternal AND (
        t.tgrelid='public.trip_create_receipts'::regclass OR
        (t.tgrelid='public.trips'::regclass AND t.tgname='account_deletion_prevent_creator_reattachment')
      )),
    'columns',(SELECT jsonb_agg(jsonb_build_array(a.attname,a.atttypid::regtype::text,a.attnotnull,a.attacl)
       ORDER BY a.attnum) FROM pg_attribute a WHERE a.attrelid='public.trip_create_receipts'::regclass AND a.attnum>0 AND NOT a.attisdropped),
    'constraints',(SELECT jsonb_agg(jsonb_build_array(c.conname,c.convalidated,pg_get_constraintdef(c.oid))
      ORDER BY c.conrelid::regclass::text,c.conname)
      FROM pg_constraint c WHERE c.conrelid='public.trip_create_receipts'::regclass OR c.confrelid='public.trip_create_receipts'::regclass),
    'table',(SELECT jsonb_build_array(pg_get_userbyid(c.relowner),c.relacl,c.relrowsecurity,c.relforcerowsecurity)
      FROM pg_class c WHERE c.oid='public.trip_create_receipts'::regclass)
  )::text,'UTF8')),'hex');
$fingerprint$;
REVOKE ALL ON FUNCTION public.otr_account_deletion_creator_retirement_fingerprint()
  FROM PUBLIC,anon,authenticated,service_role,otr_trip_create_gateway,otr_trip_core_v2_gateway,otr_trip_core_v2_writer;

CREATE TABLE public.otr_account_deletion_creator_install_state (
  singleton boolean PRIMARY KEY CHECK(singleton),
  bundle_sha256 text NOT NULL CHECK(bundle_sha256 ~ '^[0-9a-f]{64}$'),
  fingerprint_sha256 text NOT NULL CHECK(fingerprint_sha256 ~ '^[0-9a-f]{64}$')
);
ALTER TABLE public.otr_account_deletion_creator_install_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.otr_account_deletion_creator_install_state FROM PUBLIC,anon,authenticated,service_role,otr_trip_create_gateway,otr_trip_core_v2_gateway,otr_trip_core_v2_writer;

DO $acl$
BEGIN
  IF (SELECT count(*) FROM pg_proc p WHERE p.oid IN (
      'public.otr_account_deletion_creator_retirement_proven(uuid,uuid,uuid)'::regprocedure,
      'public.otr_account_deletion_guard_creator_receipt()'::regprocedure,
      'public.otr_account_deletion_verify_creator_pair()'::regprocedure,
      'public.otr_account_deletion_prevent_creator_reattachment()'::regprocedure,
      'public.otr_account_deletion_detach_trip_creator(uuid,uuid,uuid)'::regprocedure,
      'public.otr_account_deletion_creator_retirement_fingerprint()'::regprocedure
    ) AND p.proowner='postgres'::regrole AND p.proacl=ARRAY['postgres=X/postgres'::aclitem])<>6
    OR EXISTS (
      SELECT FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
      WHERE c.oid='public.otr_account_deletion_creator_install_state'::regclass AND a.grantee<>'postgres'::regrole::oid
    )
  THEN RAISE EXCEPTION 'ACCOUNT_DELETION_CREATOR_INSTALL_ACL' USING ERRCODE='55000'; END IF;
END;
$acl$;

INSERT INTO public.otr_account_deletion_creator_install_state VALUES (true,
  public.otr_account_deletion_creator_retirement_fingerprint(),
  encode(sha256(convert_to(pg_get_functiondef(
    'public.otr_account_deletion_creator_retirement_fingerprint()'::regprocedure
  ),'UTF8')),'hex'));

COMMIT;
