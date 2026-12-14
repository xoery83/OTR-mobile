-- Install only after the reviewed creator-receipt package. No account is admitted here.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='10s';
DO $preimage$
BEGIN
  IF session_user<>'postgres' OR current_user<>'postgres'
    OR current_setting('otr.auth.approved_project_ref',true) IS DISTINCT FROM 'tuqigdxrvrerfewsxqgm'
    OR current_setting('otr.account_deletion.owner_install',true) IS DISTINCT FROM 'OTR_SOLE_OWNER_DORMANT_INSTALL'
  THEN RAISE EXCEPTION 'ACCOUNT_DELETION_SOLE_OWNER_INSTALL_SCOPE' USING ERRCODE='42501'; END IF;
  LOCK TABLE public.trips,public.journey_members,public.journey_removed_users,public.trip_create_receipts
    IN SHARE ROW EXCLUSIVE MODE;
  IF NOT EXISTS (
    SELECT FROM public.otr_account_deletion_creator_install_state
    WHERE singleton AND bundle_sha256=public.otr_account_deletion_creator_retirement_fingerprint()
  ) OR EXISTS (
    SELECT FROM public.journey_removed_users WHERE reason='ACCOUNT_DELETION_OWNER_RETIREMENT'
  ) THEN RAISE EXCEPTION 'ACCOUNT_DELETION_SOLE_OWNER_PREIMAGE' USING ERRCODE='55000'; END IF;
END;
$preimage$;
DO $guard$
DECLARE pin record;
BEGIN
  FOR pin IN SELECT * FROM (VALUES
    ('public.ledger_capture_expense_evidence_v2()', 'a55f67d2d33c5d08be892828e939929e4778195eba5567ee5561762394ff5d18', true, ARRAY['postgres=X/postgres'::aclitem,'service_role=X/postgres'::aclitem], ARRAY['search_path=public']),
    ('public.ledger_reject_completed_expense_receipt_v2()', '3913d838515009ce05c7f004514dae1a4de85cdaa82d88128e2a8ab41c95fbc7', false, ARRAY['postgres=X/postgres'::aclitem,'service_role=X/postgres'::aclitem], ARRAY['search_path=public']),
    ('public.otr_account_deletion_assert_ledger_history_inventory(uuid,uuid,uuid[])', 'cedcfa78a8eba00e437af1262ddb42faaaa077e9f8542695459d76f464f155c5', false, ARRAY['postgres=X/postgres'::aclitem], ARRAY['search_path=pg_catalog']),
    ('public.otr_account_deletion_detach_shared_identity(uuid,uuid,uuid)', '49233bcb04dce599aadd4d1eaedba8bd4360af219a55c93a49e9e74ae567f999', false, ARRAY['postgres=X/postgres'::aclitem], ARRAY['search_path=pg_catalog','lock_timeout=3s']),
    ('public.otr_account_deletion_guard_ledger_history()', '4e06c30b769eb3221960ef7d18bcbc134e3480d7bf0accc0a0ca2ea2b6548ffa', true, ARRAY['postgres=X/postgres'::aclitem], ARRAY['search_path=pg_catalog']),
    ('public.otr_account_deletion_identity_patch_allowed(text,jsonb,jsonb)', 'e49f02c97f9f3a49e3fe27f25367402d56cd0efd672fe8a440f702fadd4ae491', true, ARRAY['postgres=X/postgres'::aclitem], ARRAY['search_path=pg_catalog']),
    ('public.otr_account_deletion_ledger_history_key(uuid)', '0b2f1a6723c236136ef5ac587bcff20987e45e4f32137475b807ebe7ff2c790e', false, ARRAY['postgres=X/postgres'::aclitem], ARRAY['search_path=pg_catalog']),
    ('public.otr_account_deletion_restrict_ledger_receipts(uuid,uuid,uuid,bigint,uuid[])', 'ebb8c01c4318ed1d36daf8e32a2a44793ba692462b4b2b22601d4f519b21afa4', false, ARRAY['postgres=X/postgres'::aclitem], ARRAY['search_path=pg_catalog']),
    ('public.otr_account_deletion_retire_shared_person(uuid,uuid,uuid,uuid[])', '6cf3109ed64fb5b9131070dd4c8ed0c69bf20d9d8ce28d35df73757c915d4f31', false, ARRAY['postgres=X/postgres'::aclitem], ARRAY['search_path=pg_catalog','lock_timeout=3s']),
    ('public.otr_account_deletion_retirement_valid(public.journey_members,public.journey_members)', '8702f4d50c70c5b31b912a3362553878b53903d8dfdc9d29e28d11e8e3a2aab0', false, ARRAY['postgres=X/postgres'::aclitem], ARRAY['search_path=pg_catalog']),
    ('public.otr_account_deletion_shared_identity_fence()', 'ee525154a5ddf5446d7505ca4dfa1d5ae7688a1622d126c48b66a3ebbc8db840', true, ARRAY['postgres=X/postgres'::aclitem], ARRAY['search_path=pg_catalog']),
    ('public.trip_core_member_denial_guard()', '55bc5bc482582128d93ec7e4c56c4c0ba8c04d38977789ee85a572708621b34f', true, ARRAY['postgres=X/postgres'::aclitem], ARRAY['search_path=pg_catalog']),
    ('public.trip_core_organizer_binding_guard()', '561f001d3104ae8293ed9c32df1f8b639809dbc6af2cf72055f4be8ad4b0f816', false, ARRAY['postgres=X/postgres'::aclitem], ARRAY['search_path=pg_catalog']),
    ('public.trip_person_remove_evidence()', '2e7985067668cbb51f6766e10ee3d5e588bf5c57c60a0c25f4ce5a5e8b1dbdd5', true, ARRAY['postgres=X/postgres'::aclitem], ARRAY['search_path=pg_catalog']),
    ('public.trip_person_removed_guard()', '3afce362ef61e2e200da8fc2b69440e37228b705db9927472a324602fe05ee80', true, ARRAY['postgres=X/postgres'::aclitem], ARRAY['search_path=pg_catalog'])
  ) AS pinned(signature, source_sha, definer, acl, config)
  LOOP
    IF NOT EXISTS (
      SELECT FROM pg_proc p WHERE p.oid=to_regprocedure(pin.signature)
        AND p.proowner='postgres'::regrole AND p.prosecdef=pin.definer
        AND p.proacl @> pin.acl AND p.proacl <@ pin.acl
        AND p.proconfig IS NOT DISTINCT FROM pin.config
        AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=pin.source_sha
    ) THEN RAISE EXCEPTION 'ACCOUNT_DELETION_SOLE_OWNER_CATALOG: %',pin.signature USING ERRCODE='55000'; END IF;
  END LOOP;
END;
$guard$;
CREATE FUNCTION public.otr_account_deletion_owner_retirement_matches(
  target_request uuid,target_trip uuid,target_person uuid,subject uuid
) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $matches$
  SELECT session_user='postgres' AND current_user='postgres' AND EXISTS (
    SELECT FROM public.otr_account_deletion_person_retirements p
    JOIN public.otr_account_deletion_requests r USING (request_id)
    JOIN public.otr_account_deletion_rehearsal a ON a.account_id=r.account_id
    JOIN public.trips t ON t.id=p.trip_id AND t.created_by IS NULL
    JOIN public.journey_members m ON m.id=p.person_id AND m.trip_id=p.trip_id
      AND m.status='removed' AND m.user_id IS NULL AND m.linked_at IS NULL
    JOIN public.journey_removed_users d ON (d.trip_id,d.user_id)=(p.trip_id,r.account_id)
      AND d.reason='ACCOUNT_DELETION_OWNER_RETIREMENT'
    JOIN public.trip_create_receipts c ON (c.trip_id,c.retirement_request_id)=(p.trip_id,p.request_id)
      AND c.actor_account_id IS NULL
    WHERE (p.request_id,p.trip_id,p.person_id)=(target_request,target_trip,target_person)
      AND r.account_id=subject AND r.processing_at IS NOT NULL AND r.erasure_verified_at IS NULL
      AND p.transaction_id<>txid_current()
  );
$matches$;
REVOKE ALL ON FUNCTION public.otr_account_deletion_owner_retirement_matches(uuid,uuid,uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role,otr_trip_core_v2_gateway;
CREATE OR REPLACE FUNCTION public.otr_account_deletion_retirement_valid(old_person public.journey_members, new_person public.journey_members)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  SELECT session_user = 'postgres'
    AND old_person.status = 'linked'
    AND (
      (old_person.role = 'group_member' AND new_person.role = 'group_member'
        AND new_person.organizer_account_id IS NOT DISTINCT FROM old_person.organizer_account_id)
      OR (old_person.role = 'owner' AND new_person.role = 'group_member'
        AND new_person.organizer_account_id IS NULL AND EXISTS (
          SELECT FROM public.journey_removed_users d
          WHERE d.trip_id=old_person.trip_id AND d.user_id=old_person.user_id
            AND d.reason='ACCOUNT_DELETION_OWNER_RETIREMENT'
        ))
    )
    AND new_person.status = 'removed' AND new_person.user_id IS NULL AND new_person.linked_at IS NULL
    AND new_person.display_name = 'Deleted member' AND new_person.avatar_url IS NULL
    AND new_person.notes IS NULL AND new_person.invite_email IS NULL
    AND new_person.invite_code IS NULL AND new_person.invited_by_user_id IS NULL
    AND (to_jsonb(old_person) - ARRAY[
      'status','user_id','linked_at','role','organizer_account_id','display_name','avatar_url','notes','invite_email',
      'invite_code','invited_by_user_id','updated_at'
    ]) = (to_jsonb(new_person) - ARRAY[
      'status','user_id','linked_at','role','organizer_account_id','display_name','avatar_url','notes','invite_email',
      'invite_code','invited_by_user_id','updated_at'
    ])
    AND EXISTS (
      SELECT 1 FROM public.otr_account_deletion_person_retirements p
      JOIN public.otr_account_deletion_requests r USING (request_id)
      WHERE p.trip_id = old_person.trip_id AND p.person_id = old_person.id
        AND p.transaction_id = txid_current()
        AND r.account_id = old_person.user_id AND r.processing_at IS NOT NULL
        AND r.erasure_verified_at IS NULL
    );
$function$
;

CREATE OR REPLACE FUNCTION public.otr_account_deletion_identity_patch_allowed(relation_name text, old_row jsonb, new_row jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  previous_account uuid;
  target_trip uuid;
BEGIN
  IF session_user <> 'postgres' THEN RETURN false; END IF;
  IF relation_name = 'journey_removed_users' THEN
    previous_account := (old_row->>'user_id')::uuid;
    target_trip := (old_row->>'trip_id')::uuid;
    IF coalesce(old_row->>'reason','') NOT IN ('CORE_MEMBER_REVOKE_V2','ACCOUNT_DELETION_OWNER_RETIREMENT')
      OR old_row->>'account_erasure_detached' IS DISTINCT FROM 'false'
      OR new_row->>'account_erasure_detached' IS DISTINCT FROM 'true'
      OR old_row - ARRAY['account_erasure_detached','live_profile_user_id']
        IS DISTINCT FROM new_row - ARRAY['account_erasure_detached','live_profile_user_id']
    THEN RETURN false; END IF;
  ELSIF relation_name = 'ledger_idempotency_keys' THEN
    previous_account := (old_row->>'actor_user_id')::uuid;
    target_trip := (old_row->>'journey_id')::uuid;
    IF previous_account IS NULL OR new_row->>'actor_user_id' IS NOT NULL
      OR old_row - 'actor_user_id' IS DISTINCT FROM new_row - 'actor_user_id'
      OR old_row->>'completed_at' IS NULL OR old_row->>'response_status' IS NULL
      OR old_row->'response_body' IS NULL OR old_row->'response_body' = 'null'::jsonb
    THEN RETURN false; END IF;
  ELSE
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1 FROM public.otr_account_deletion_person_retirements p
    JOIN public.otr_account_deletion_requests r USING (request_id)
    JOIN public.otr_account_deletion_rehearsal a ON a.account_id = r.account_id
    WHERE p.trip_id = target_trip AND r.account_id = previous_account
      AND p.identity_detachment_transaction_id = txid_current()
      AND (
        (p.claim_retirement_transaction_id IS NOT NULL
          AND (relation_name <> 'journey_removed_users' OR old_row->>'reason'='CORE_MEMBER_REVOKE_V2'))
        OR public.otr_account_deletion_owner_retirement_matches(p.request_id,p.trip_id,p.person_id,r.account_id)
      )
      AND r.processing_at IS NOT NULL AND r.erasure_verified_at IS NULL
      AND (relation_name = 'journey_removed_users' OR (
        (old_row->>'id')::uuid = ANY(p.identity_detached_receipt_ids)
        AND EXISTS (
          SELECT 1 FROM public.otr_account_deletion_ledger_receipt_holds h
          WHERE h.receipt_id = (old_row->>'id')::uuid AND h.trip_id = p.trip_id AND h.person_id = p.person_id
        )
      ))
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.otr_account_deletion_detach_shared_identity(target_request uuid, target_trip uuid, target_person uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
 SET lock_timeout TO '3s'
AS $function$
DECLARE
  subject uuid;
  retirement public.otr_account_deletion_person_retirements%ROWTYPE;
  receipt_ids uuid[];
  affected integer;
  owner_retirement boolean;
BEGIN
  IF session_user <> 'postgres' OR current_user <> 'postgres'
    OR current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_IDENTITY_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  SELECT r.account_id INTO subject
  FROM public.otr_account_deletion_requests r
  JOIN public.otr_account_deletion_rehearsal a ON a.account_id = r.account_id
  WHERE r.request_id = target_request AND r.processing_at IS NOT NULL AND r.erasure_verified_at IS NULL;
  IF subject IS NULL THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_IDENTITY_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  -- Establish the currency writer's order before locking the Profile or journal.
  PERFORM 1 FROM public.ledger_settings WHERE journey_id = target_trip FOR SHARE;
  PERFORM 1 FROM auth.users WHERE id = subject FOR UPDATE;
  IF NOT FOUND OR EXISTS (SELECT 1 FROM auth.sessions WHERE user_id = subject) THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_IDENTITY_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.trips WHERE id = target_trip FOR UPDATE;
  PERFORM 1 FROM public.profiles WHERE id = subject FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_IDENTITY_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  SELECT p.* INTO retirement
  FROM public.otr_account_deletion_person_retirements p
  JOIN public.otr_account_deletion_requests r USING (request_id)
  JOIN public.otr_account_deletion_rehearsal a ON a.account_id = r.account_id
  JOIN public.journey_members m ON m.id = p.person_id AND m.trip_id = p.trip_id
  WHERE p.request_id = target_request AND p.trip_id = target_trip AND p.person_id = target_person
    AND r.account_id = subject AND r.processing_at IS NOT NULL AND r.erasure_verified_at IS NULL
    AND (
      (p.claim_retirement_transaction_id IS NOT NULL AND p.claim_retirement_transaction_id <> txid_current())
      OR public.otr_account_deletion_owner_retirement_matches(p.request_id,p.trip_id,p.person_id,r.account_id)
    )
    AND m.status = 'removed' AND m.user_id IS NULL AND m.linked_at IS NULL
  FOR UPDATE OF p, r FOR SHARE OF a;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_IDENTITY_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF retirement.identity_detachment_transaction_id IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.ledger_idempotency_keys WHERE actor_user_id = subject)
      OR EXISTS (
        SELECT 1 FROM unnest(retirement.identity_detached_receipt_ids) AS ids(receipt_id)
        WHERE NOT EXISTS (
          SELECT 1 FROM public.ledger_idempotency_keys j
          JOIN public.otr_account_deletion_ledger_receipt_holds h ON h.receipt_id = j.id
          WHERE j.id = ids.receipt_id AND j.journey_id = target_trip AND j.actor_user_id IS NULL
            AND h.person_id = target_person AND h.trip_id = target_trip
        )
      )
      OR NOT EXISTS (
        SELECT 1 FROM public.journey_removed_users
        WHERE trip_id = target_trip AND user_id = subject AND account_erasure_detached AND live_profile_user_id IS NULL
      )
    THEN RAISE EXCEPTION 'ACCOUNT_DELETION_IDENTITY_POSTIMAGE' USING ERRCODE = '55000'; END IF;
    RETURN false;
  END IF;

  owner_retirement := public.otr_account_deletion_owner_retirement_matches(target_request,target_trip,target_person,subject);
  IF (SELECT count(*) FROM public.journey_removed_users WHERE user_id = subject) <> 1
    OR NOT EXISTS (
      SELECT 1 FROM public.journey_removed_users WHERE trip_id = target_trip AND user_id = subject
        AND reason = CASE WHEN owner_retirement THEN 'ACCOUNT_DELETION_OWNER_RETIREMENT' ELSE 'CORE_MEMBER_REVOKE_V2' END
        AND NOT account_erasure_detached
    )
    OR (NOT owner_retirement AND NOT EXISTS (
      SELECT 1 FROM public.trip_core_command_receipts c
      WHERE c.trip_id = target_trip AND c.body->>'command' = 'REVOKE_LINKED_MEMBER_ACCESS'
        AND c.outcome IN ('APPLIED','NO_CHANGE')
        AND c.body #>> '{accessTransition,targetAccountId}' = subject::text
    ))
  THEN RAISE EXCEPTION 'ACCOUNT_DELETION_IDENTITY_SCOPE' USING ERRCODE = '42501'; END IF;

  SELECT coalesce(array_agg(j.id ORDER BY j.id), ARRAY[]::uuid[]) INTO receipt_ids
  FROM public.ledger_idempotency_keys j WHERE j.actor_user_id = subject;
  IF NOT (receipt_ids <@ retirement.restricted_receipts) OR EXISTS (
    SELECT 1 FROM public.ledger_idempotency_keys j WHERE j.id = ANY(receipt_ids)
      AND (j.journey_id <> target_trip OR j.completed_at IS NULL OR j.response_status IS NULL
        OR j.response_body IS NULL OR j.response_body = 'null'::jsonb OR NOT EXISTS (
          SELECT 1 FROM public.otr_account_deletion_ledger_receipt_holds h
          WHERE h.receipt_id = j.id AND h.trip_id = target_trip AND h.person_id = target_person
        ))
  ) THEN RAISE EXCEPTION 'ACCOUNT_DELETION_IDENTITY_SCOPE' USING ERRCODE = '42501'; END IF;

  UPDATE public.otr_account_deletion_person_retirements
  SET identity_detachment_transaction_id = txid_current(), identity_detached_receipt_ids = receipt_ids
  WHERE person_id = target_person;
  UPDATE public.journey_removed_users SET account_erasure_detached = true
  WHERE trip_id = target_trip AND user_id = subject;
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 1 THEN RAISE EXCEPTION 'ACCOUNT_DELETION_IDENTITY_POSTIMAGE' USING ERRCODE = '55000'; END IF;
  UPDATE public.ledger_idempotency_keys SET actor_user_id = NULL
  WHERE actor_user_id = subject AND id = ANY(receipt_ids);
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> cardinality(receipt_ids)
    OR EXISTS (SELECT 1 FROM public.ledger_idempotency_keys WHERE actor_user_id = subject)
    OR NOT EXISTS (
      SELECT 1 FROM public.journey_removed_users
      WHERE trip_id = target_trip AND user_id = subject AND account_erasure_detached AND live_profile_user_id IS NULL
    )
  THEN RAISE EXCEPTION 'ACCOUNT_DELETION_IDENTITY_POSTIMAGE' USING ERRCODE = '55000'; END IF;
  RETURN true;
END;
$function$
;
CREATE FUNCTION public.otr_account_deletion_refresh_owner_ledger(
  target_request uuid, target_trip uuid, target_person uuid, receipt_inventory uuid[]
)
RETURNS bigint LANGUAGE plpgsql SET search_path=pg_catalog SET lock_timeout='2s' AS $operation$
DECLARE
  marker bigint;
  receipts uuid[];
BEGIN
  IF session_user<>'postgres' OR current_user<>'postgres' OR receipt_inventory IS NULL
    OR NOT EXISTS(
      SELECT FROM public.otr_account_deletion_person_retirements p
      JOIN public.otr_account_deletion_requests r USING (request_id)
      JOIN public.otr_account_deletion_rehearsal a ON a.account_id=r.account_id
      WHERE (p.request_id,p.trip_id,p.person_id)=(target_request,target_trip,target_person)
        AND p.transaction_id=txid_current() AND p.restricted_receipts=receipt_inventory
        AND EXISTS (
          SELECT FROM public.trip_create_receipts c
          WHERE c.trip_id=p.trip_id AND c.retirement_request_id=p.request_id
            AND c.actor_account_id IS NULL
        )
        AND r.processing_at IS NOT NULL AND r.erasure_verified_at IS NULL
    ) THEN RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_LEDGER_FORBIDDEN' USING ERRCODE='42501'; END IF;

  SELECT coalesce(array_agg(j.id ORDER BY j.id),ARRAY[]::uuid[]) INTO receipts
    FROM public.ledger_idempotency_keys j
    JOIN public.otr_account_deletion_requests r ON r.request_id=target_request
    WHERE j.journey_id=target_trip AND j.actor_user_id=r.account_id;
  IF NOT (receipts <@ receipt_inventory) THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_LEDGER_SCOPE' USING ERRCODE='42501';
  END IF;
  receipts := receipt_inventory;
  PERFORM FROM public.ledger_idempotency_keys WHERE id=ANY(receipts) ORDER BY id FOR KEY SHARE;
  IF EXISTS (
    SELECT FROM public.ledger_idempotency_keys WHERE id=ANY(receipts)
      AND (completed_at IS NULL OR response_status IS NULL OR response_body IS NULL OR response_body='null'::jsonb)
  ) THEN RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_LEDGER_SCOPE' USING ERRCODE='42501'; END IF;
  UPDATE public.expense_participants SET display_name_snapshot='Deleted member'
   WHERE journey_id=target_trip AND member_id=target_person;
  SET CONSTRAINTS public.person_management_remove_evidence, public.account_deletion_verify_creator_pair IMMEDIATE;
  LOCK TABLE public.ledger_changes IN SHARE ROW EXCLUSIVE MODE;
  IF pg_get_serial_sequence('public.ledger_changes','sequence') IS DISTINCT FROM 'public.ledger_changes_sequence_seq'
    OR NOT EXISTS (
      SELECT FROM pg_sequences WHERE schemaname='public' AND sequencename='ledger_changes_sequence_seq'
        AND cache_size=1 AND increment_by=1 AND NOT cycle
    ) THEN RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_LEDGER_SEQUENCE' USING ERRCODE='55000'; END IF;
  INSERT INTO public.ledger_changes(journey_id,entity_type,entity_id,revision,is_tombstone)
   VALUES (target_trip,'ACCOUNT_ERASURE',target_person,1,false)
   RETURNING sequence INTO marker;
  IF cardinality(receipts)>0 THEN
    PERFORM public.otr_account_deletion_restrict_ledger_receipts(target_request,target_trip,target_person,marker,receipts);
  END IF;
  RETURN marker;
END;
$operation$;
REVOKE ALL ON FUNCTION public.otr_account_deletion_refresh_owner_ledger(uuid,uuid,uuid,uuid[])
 FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.otr_account_deletion_retire_trip_owner(
  target_request uuid, target_trip uuid, target_person uuid, target_operation uuid, receipt_inventory uuid[]
)
RETURNS boolean LANGUAGE plpgsql
SET search_path = pg_catalog SET lock_timeout = '2s' AS $operation$
DECLARE
  subject uuid;
  trip_root record;
  owner_person public.journey_members%ROWTYPE;
  revision_before bigint;
  access_before bigint;
  legacy_removed integer;
  sorted_receipts uuid[];
BEGIN
  IF session_user <> 'postgres' OR current_user <> 'postgres'
    OR current_setting('transaction_isolation') <> 'read committed'
    OR target_request IS NULL OR target_trip IS NULL OR target_person IS NULL OR target_operation IS NULL THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  SELECT coalesce(array_agg(DISTINCT x ORDER BY x),ARRAY[]::uuid[]) INTO sorted_receipts
  FROM unnest(receipt_inventory) AS ids(x) WHERE x IS NOT NULL;
  IF receipt_inventory IS NULL OR cardinality(receipt_inventory)>1000
    OR cardinality(receipt_inventory)<>cardinality(sorted_receipts)
  THEN RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_LEDGER_SCOPE' USING ERRCODE='42501'; END IF;

  PERFORM pg_advisory_xact_lock(public.otr_account_deletion_ledger_history_key(target_trip));
  PERFORM FROM public.ledger_settings WHERE journey_id=target_trip FOR SHARE;
  SELECT r.account_id INTO subject
    FROM public.otr_account_deletion_requests r
    JOIN public.otr_account_deletion_rehearsal a USING (account_id)
    WHERE r.request_id = target_request AND r.processing_at IS NOT NULL AND r.erasure_verified_at IS NULL
    FOR UPDATE OF r FOR SHARE OF a;
  PERFORM FROM auth.users WHERE id = subject AND is_anonymous IS FALSE FOR UPDATE;
  IF NOT FOUND OR EXISTS (SELECT FROM auth.sessions WHERE user_id = subject) THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO trip_root FROM public.trips WHERE id = target_trip FOR UPDATE;
  IF NOT FOUND OR trip_root.lifecycle_state IS DISTINCT FROM 'ACTIVE' THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO owner_person FROM public.journey_members WHERE trip_id = target_trip AND id = target_person FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  IF trip_root.created_by IS NULL AND owner_person.status = 'removed'
    AND EXISTS (
      SELECT FROM public.otr_account_deletion_person_retirements p
      WHERE (p.request_id,p.trip_id,p.person_id) = (target_request,target_trip,target_person)
        AND p.restricted_receipts=sorted_receipts
    ) AND EXISTS (
      SELECT FROM public.journey_removed_users d
      WHERE (d.trip_id,d.user_id) = (target_trip,subject) AND d.reason = 'ACCOUNT_DELETION_OWNER_RETIREMENT'
    ) AND EXISTS (
      SELECT FROM public.trip_create_receipts c
      WHERE (c.operation_id,c.trip_id,c.retirement_request_id) = (target_operation,target_trip,target_request)
        AND c.actor_account_id IS NULL
    )
  THEN RETURN false; END IF;

  IF trip_root.created_by IS DISTINCT FROM subject OR owner_person.user_id IS DISTINCT FROM subject
    OR owner_person.role IS DISTINCT FROM 'owner' OR owner_person.status IS DISTINCT FROM 'linked'
    OR EXISTS (
      SELECT FROM public.journey_members p
      WHERE p.trip_id = target_trip AND p.id <> target_person AND p.status = 'linked' AND p.role = 'owner'
    ) THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (
    SELECT FROM public.journey_members m
    WHERE m.trip_id=target_trip AND m.user_id=subject AND m.id<>target_person
  ) OR EXISTS (
    SELECT FROM public.trip_members m
    WHERE m.trip_id=target_trip AND m.user_id=subject AND m.role IS DISTINCT FROM 'owner'
  ) OR EXISTS (
    SELECT FROM public.trip_claim_requests q
    WHERE q.trip_id=target_trip AND (q.original_person_id=target_person OR q.claimant_account_id=subject)
  ) OR EXISTS (
    SELECT FROM public.trip_claim_provisional_grants g
    WHERE g.trip_id=target_trip AND g.claimant_account_id=subject AND g.state='ACTIVE'
  ) OR EXISTS (
    SELECT FROM public.trip_directed_invite_targets d
    WHERE d.trip_id=target_trip AND (d.person_id=target_person OR d.target_account_id=subject)
  ) OR EXISTS (
    SELECT FROM public.trip_targeted_member_links l
    WHERE l.trip_id=target_trip AND l.person_id=target_person AND l.status='OPEN'
  ) OR EXISTS (
    SELECT FROM public.journey_members m JOIN auth.users u ON u.id=subject
    WHERE m.trip_id=target_trip AND m.id<>target_person AND m.status IN ('unlinked','invite_pending')
      AND (lower(m.invite_email)=lower(coalesce(u.email,'')) OR lower(m.invite_email)=lower(owner_person.invite_email))
  ) OR EXISTS (
    SELECT FROM public.journey_invites i JOIN auth.users u ON u.id=subject
    WHERE i.trip_id=target_trip AND i.is_active IS TRUE
      AND (lower(i.invited_email)=lower(coalesce(u.email,'')) OR lower(i.invited_email)=lower(owner_person.invite_email))
  ) THEN RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_CLAIM_SCOPE' USING ERRCODE='42501'; END IF;
  PERFORM public.otr_account_deletion_assert_ledger_history_inventory(target_trip,target_person,sorted_receipts);
  IF EXISTS (
    SELECT FROM public.ledger_changes
    WHERE journey_id=target_trip AND entity_type='ACCOUNT_ERASURE' AND entity_id=target_person
  ) THEN RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_POSTIMAGE' USING ERRCODE='55000'; END IF;
  PERFORM FROM public.expenses e
  WHERE e.journey_id=target_trip AND EXISTS (
    SELECT FROM public.expense_participants p
    WHERE p.journey_id=target_trip AND p.expense_id=e.id AND p.member_id=target_person
  ) ORDER BY e.id FOR UPDATE;
  SELECT revision,access_revision INTO STRICT revision_before,access_before
    FROM public.trip_core_read_state WHERE trip_id=target_trip FOR UPDATE;
  INSERT INTO public.otr_account_deletion_person_retirements
    (request_id,trip_id,person_id,transaction_id,restricted_receipts)
  VALUES (target_request,target_trip,target_person,txid_current(),sorted_receipts);
  INSERT INTO public.journey_removed_users (trip_id,user_id,reason)
  VALUES (target_trip,subject,'ACCOUNT_DELETION_OWNER_RETIREMENT');
  UPDATE public.journey_members
  SET status = 'removed', role = 'group_member', user_id = NULL, linked_at = NULL,
      display_name = 'Deleted member', avatar_url = NULL, notes = NULL, invite_email = NULL,
      invite_code = NULL, invited_by_user_id = NULL, updated_at = clock_timestamp()
  WHERE trip_id = target_trip AND id=target_person;
  DELETE FROM public.trip_members WHERE trip_id=target_trip AND user_id=subject AND role='owner';
  GET DIAGNOSTICS legacy_removed = ROW_COUNT;
  IF NOT EXISTS (
    SELECT FROM public.trip_core_read_state
    WHERE trip_id=target_trip AND revision=revision_before+1+legacy_removed
      AND access_revision=access_before+1+legacy_removed
  ) THEN RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_READ_STATE' USING ERRCODE = '55000'; END IF;
  IF public.otr_account_deletion_detach_trip_creator(target_request,target_trip,target_operation) IS NOT TRUE
  THEN RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_POSTIMAGE' USING ERRCODE='55000'; END IF;
  PERFORM public.otr_account_deletion_refresh_owner_ledger(target_request,target_trip,target_person,sorted_receipts);
  RETURN true;
END;
$operation$;
REVOKE ALL ON FUNCTION public.otr_account_deletion_retire_trip_owner(uuid,uuid,uuid,uuid,uuid[])
  FROM PUBLIC, anon, authenticated, service_role;
CREATE FUNCTION public.otr_account_deletion_owner_denial_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $guard$
DECLARE
  retired_person uuid;
  held_receipts uuid[];
BEGIN
  IF TG_WHEN='AFTER' THEN
    SELECT p.person_id,p.restricted_receipts INTO retired_person,held_receipts
      FROM public.otr_account_deletion_person_retirements p
      JOIN public.otr_account_deletion_requests r USING (request_id)
      JOIN public.journey_members m ON (m.id,m.trip_id)=(p.person_id,p.trip_id)
      JOIN public.trip_create_receipts c ON (c.trip_id,c.retirement_request_id)=(p.trip_id,p.request_id)
      JOIN public.trips t ON t.id=c.trip_id
      WHERE (p.trip_id,r.account_id)=(NEW.trip_id,NEW.user_id)
        AND p.transaction_id=txid_current() AND m.status='removed' AND m.user_id IS NULL
        AND r.processing_at IS NOT NULL AND r.erasure_verified_at IS NULL
        AND m.display_name='Deleted member' AND m.linked_at IS NULL
        AND t.created_by IS NULL AND c.actor_account_id IS NULL
        AND NOT EXISTS (
          SELECT FROM public.trip_members x WHERE (x.trip_id,x.user_id)=(p.trip_id,r.account_id)
        )
        AND EXISTS (
          SELECT FROM public.ledger_changes l
          WHERE l.journey_id=p.trip_id AND l.entity_type='ACCOUNT_ERASURE'
            AND l.entity_id=p.person_id AND l.revision=1 AND NOT l.is_tombstone
            AND l.xmin::text::bigint=txid_current()%4294967296
            AND NOT EXISTS (
              SELECT FROM unnest(p.restricted_receipts) ids(receipt_id)
              WHERE NOT EXISTS (
                SELECT FROM public.otr_account_deletion_ledger_receipt_holds h
                WHERE (h.receipt_id,h.trip_id,h.person_id,h.marker_sequence)
                    =(ids.receipt_id,p.trip_id,p.person_id,l.sequence)
              )
            )
        );
    IF retired_person IS NULL
      OR NOT EXISTS (
        SELECT FROM pg_locks WHERE locktype='relation' AND pid=pg_backend_pid()
          AND relation='public.ledger_changes'::regclass AND mode='ShareRowExclusiveLock' AND granted
      ) OR NOT pg_try_advisory_xact_lock(public.otr_account_deletion_ledger_history_key(NEW.trip_id))
      OR EXISTS (
        SELECT FROM public.expense_participants p
        WHERE p.journey_id=NEW.trip_id AND p.member_id=retired_person
          AND p.display_name_snapshot IS DISTINCT FROM 'Deleted member'
      ) OR EXISTS (
        SELECT FROM public.ledger_idempotency_keys j
        WHERE j.journey_id=NEW.trip_id AND j.actor_user_id=NEW.user_id AND NOT (j.id=ANY(held_receipts))
      )
    THEN RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_POSTIMAGE' USING ERRCODE='55000'; END IF;
    PERFORM public.otr_account_deletion_assert_ledger_history_inventory(NEW.trip_id,retired_person,held_receipts);
    RETURN NULL;
  END IF;
  IF TG_OP='TRUNCATE' THEN
    IF EXISTS (SELECT FROM public.journey_removed_users WHERE reason='ACCOUNT_DELETION_OWNER_RETIREMENT')
    THEN RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_DENIAL_IMMUTABLE' USING ERRCODE='42501'; END IF;
    RETURN NULL;
  END IF;
  IF TG_OP <> 'INSERT' AND OLD.reason = 'ACCOUNT_DELETION_OWNER_RETIREMENT' THEN
    IF TG_OP='UPDATE' AND session_user='postgres' AND current_user='postgres'
      AND public.otr_account_deletion_identity_patch_allowed(TG_TABLE_NAME,to_jsonb(OLD),to_jsonb(NEW)) IS TRUE
    THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_DENIAL_IMMUTABLE' USING ERRCODE = '42501';
  END IF;
  IF TG_OP <> 'DELETE' AND NEW.reason = 'ACCOUNT_DELETION_OWNER_RETIREMENT' THEN
    IF TG_OP <> 'INSERT' OR session_user <> 'postgres' OR current_user <> 'postgres'
      OR NEW.account_erasure_detached OR NEW.removed_by_user_id IS NOT NULL
      OR EXISTS (SELECT FROM auth.sessions WHERE user_id=NEW.user_id) THEN
      RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_DENIAL_FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (
      SELECT FROM public.otr_account_deletion_person_retirements p
      JOIN public.otr_account_deletion_requests r USING (request_id)
      JOIN public.otr_account_deletion_rehearsal a ON a.account_id=r.account_id
      JOIN public.journey_members m ON m.trip_id=p.trip_id AND m.id=p.person_id
      JOIN public.trips t ON t.id=p.trip_id
      WHERE p.trip_id=NEW.trip_id AND p.transaction_id=txid_current()
        AND r.account_id=NEW.user_id AND r.processing_at IS NOT NULL AND r.erasure_verified_at IS NULL
        AND m.user_id=r.account_id AND m.role='owner' AND m.status='linked' AND t.created_by=r.account_id
    ) THEN RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_DENIAL_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  END IF;
  RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END;
$guard$;
REVOKE ALL ON FUNCTION public.otr_account_deletion_owner_denial_guard() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER account_deletion_bounded_owner_denial_guard BEFORE INSERT OR UPDATE OR DELETE
 ON public.journey_removed_users FOR EACH ROW EXECUTE FUNCTION public.otr_account_deletion_owner_denial_guard();
CREATE TRIGGER account_deletion_bounded_owner_denial_truncate
BEFORE TRUNCATE ON public.journey_removed_users
FOR EACH STATEMENT EXECUTE FUNCTION public.otr_account_deletion_owner_denial_guard();
CREATE CONSTRAINT TRIGGER account_deletion_verify_owner_denial
AFTER INSERT ON public.journey_removed_users DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW WHEN (NEW.reason='ACCOUNT_DELETION_OWNER_RETIREMENT')
EXECUTE FUNCTION public.otr_account_deletion_owner_denial_guard();
DO $guard$
DECLARE pin record;
BEGIN
  FOR pin IN SELECT * FROM (VALUES
    ('public.otr_account_deletion_retirement_valid(public.journey_members,public.journey_members)', 'b730205fb6531199e77e1cd22661fabea791dfa53384556bd9293dc564330f6b', false, ARRAY['postgres=X/postgres'::aclitem], ARRAY['search_path=pg_catalog']),
    ('public.otr_account_deletion_identity_patch_allowed(text,jsonb,jsonb)', '36f81582529879b830567dbc2fe7fc64c37a3e4ff4984be4b8cc652602f37304', true, ARRAY['postgres=X/postgres'::aclitem], ARRAY['search_path=pg_catalog']),
    ('public.otr_account_deletion_detach_shared_identity(uuid,uuid,uuid)', '10400f66cf8273c2b07f8e0068831556d5738f9342d5784f25f9a35ccfb2759d', false, ARRAY['postgres=X/postgres'::aclitem], ARRAY['search_path=pg_catalog','lock_timeout=3s'])
  ) AS pinned(signature, source_sha, definer, acl, config)
  LOOP
    IF NOT EXISTS (
      SELECT FROM pg_proc p WHERE p.oid=to_regprocedure(pin.signature)
        AND p.proowner='postgres'::regrole AND p.prosecdef=pin.definer
        AND p.proacl @> pin.acl AND p.proacl <@ pin.acl
        AND p.proconfig IS NOT DISTINCT FROM pin.config
        AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=pin.source_sha
    ) THEN RAISE EXCEPTION 'ACCOUNT_DELETION_SOLE_OWNER_CATALOG: %',pin.signature USING ERRCODE='55000'; END IF;
  END LOOP;
END;
$guard$;
DO $guard$
DECLARE pin record;
BEGIN
  FOR pin IN SELECT * FROM (VALUES
    ('public.otr_account_deletion_owner_retirement_matches(uuid,uuid,uuid,uuid)', 'a8a237116b3a6cbc3b47f0a2496e54eb9cb5ecb97761a6a3c2b3bcc6a0b421f7', false, ARRAY['postgres=X/postgres'::aclitem], ARRAY['search_path=pg_catalog']),
    ('public.otr_account_deletion_refresh_owner_ledger(uuid,uuid,uuid,uuid[])', 'a21a5890d4fff26d8057034431931342cda7ba572785f7f73b64821d87a2c432', false, ARRAY['postgres=X/postgres'::aclitem], ARRAY['search_path=pg_catalog','lock_timeout=2s']),
    ('public.otr_account_deletion_retire_trip_owner(uuid,uuid,uuid,uuid,uuid[])', '736e1efed15b67b8c0243c0a06b106f31dbe4065b20b38560d26d7533b911738', false, ARRAY['postgres=X/postgres'::aclitem], ARRAY['search_path=pg_catalog','lock_timeout=2s']),
    ('public.otr_account_deletion_owner_denial_guard()', '42fa92bab7bc543b7bb68a01b193f9ccd902e4b47f4d000bb49902e233175013', false, ARRAY['postgres=X/postgres'::aclitem], ARRAY['search_path=pg_catalog'])
  ) AS pinned(signature, source_sha, definer, acl, config)
  LOOP
    IF NOT EXISTS (
      SELECT FROM pg_proc p WHERE p.oid=to_regprocedure(pin.signature)
        AND p.proowner='postgres'::regrole AND p.prosecdef=pin.definer
        AND p.proacl @> pin.acl AND p.proacl <@ pin.acl
        AND p.proconfig IS NOT DISTINCT FROM pin.config
        AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=pin.source_sha
    ) THEN RAISE EXCEPTION 'ACCOUNT_DELETION_SOLE_OWNER_CATALOG: %',pin.signature USING ERRCODE='55000'; END IF;
  END LOOP;
END;
$guard$;
DO $guard$
BEGIN
  IF NOT EXISTS (
    SELECT FROM pg_trigger t WHERE t.tgrelid='public.journey_removed_users'::regclass
      AND t.tgname='account_deletion_bounded_owner_denial_guard' AND t.tgenabled='O'
      AND NOT t.tgisinternal AND tgtype=31
      AND t.tgfoid='public.otr_account_deletion_owner_denial_guard()'::regprocedure
      AND t.tgqual IS NULL AND t.tgnargs=0
  ) OR NOT EXISTS (
    SELECT FROM pg_trigger t WHERE t.tgrelid='public.journey_removed_users'::regclass
      AND t.tgname='account_deletion_bounded_owner_denial_truncate' AND t.tgenabled='O'
      AND NOT t.tgisinternal AND tgtype=34
      AND t.tgfoid='public.otr_account_deletion_owner_denial_guard()'::regprocedure
      AND t.tgqual IS NULL AND t.tgnargs=0
  ) OR NOT EXISTS (
    SELECT FROM pg_trigger t WHERE t.tgrelid='public.journey_removed_users'::regclass
      AND t.tgname='account_deletion_verify_owner_denial' AND t.tgenabled='O'
      AND NOT t.tgisinternal AND tgtype=5 AND t.tgdeferrable AND t.tginitdeferred
      AND t.tgfoid='public.otr_account_deletion_owner_denial_guard()'::regprocedure
      AND t.tgqual IS NOT NULL AND t.tgnargs=0
  ) THEN RAISE EXCEPTION 'ACCOUNT_DELETION_SOLE_OWNER_TRIGGER' USING ERRCODE='55000'; END IF;
END;
$guard$;
COMMIT;
