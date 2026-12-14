-- Restore the pre-use catalogue. After use keep the guards and remove rehearsal admission.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='10s';
DO $preimage$
BEGIN
  IF session_user<>'postgres' OR current_user<>'postgres'
    OR current_setting('otr.auth.approved_project_ref',true) IS DISTINCT FROM 'tuqigdxrvrerfewsxqgm'
    OR current_setting('otr.account_deletion.owner_install',true) IS DISTINCT FROM 'OTR_SOLE_OWNER_EXACT_ROLLBACK'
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
    ('public.otr_account_deletion_retirement_valid(public.journey_members,public.journey_members)', 'b730205fb6531199e77e1cd22661fabea791dfa53384556bd9293dc564330f6b', false, ARRAY['postgres=X/postgres'::aclitem], ARRAY['search_path=pg_catalog']),
    ('public.otr_account_deletion_identity_patch_allowed(text,jsonb,jsonb)', '36f81582529879b830567dbc2fe7fc64c37a3e4ff4984be4b8cc652602f37304', true, ARRAY['postgres=X/postgres'::aclitem], ARRAY['search_path=pg_catalog']),
    ('public.otr_account_deletion_detach_shared_identity(uuid,uuid,uuid)', '10400f66cf8273c2b07f8e0068831556d5738f9342d5784f25f9a35ccfb2759d', false, ARRAY['postgres=X/postgres'::aclitem], ARRAY['search_path=pg_catalog','lock_timeout=3s']),
    ('public.otr_account_deletion_owner_retirement_matches(uuid,uuid,uuid,uuid)', 'a8a237116b3a6cbc3b47f0a2496e54eb9cb5ecb97761a6a3c2b3bcc6a0b421f7', false, ARRAY['postgres=X/postgres'::aclitem], ARRAY['search_path=pg_catalog']),
    ('public.otr_account_deletion_refresh_owner_ledger(uuid,uuid,uuid,uuid[])', 'a21a5890d4fff26d8057034431931342cda7ba572785f7f73b64821d87a2c432', false, ARRAY['postgres=X/postgres'::aclitem], ARRAY['search_path=pg_catalog','lock_timeout=2s']),
    ('public.otr_account_deletion_retire_trip_owner(uuid,uuid,uuid,uuid,uuid[])', '736e1efed15b67b8c0243c0a06b106f31dbe4065b20b38560d26d7533b911738', false, ARRAY['postgres=X/postgres'::aclitem], ARRAY['search_path=pg_catalog','lock_timeout=2s']),
    ('public.otr_account_deletion_owner_denial_guard()', '7ec398c96a8ea98b49bca386eedddf77a964bf5c5c68916a2bbc6e6c9c655096', false, ARRAY['postgres=X/postgres'::aclitem], ARRAY['search_path=pg_catalog'])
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
CREATE OR REPLACE FUNCTION public.otr_account_deletion_retirement_valid(old_person public.journey_members, new_person public.journey_members)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  SELECT session_user = 'postgres'
    AND old_person.status = 'linked' AND old_person.role = 'group_member'
    AND new_person.status = 'removed' AND new_person.user_id IS NULL AND new_person.linked_at IS NULL
    AND new_person.display_name = 'Deleted member' AND new_person.avatar_url IS NULL
    AND new_person.notes IS NULL AND new_person.invite_email IS NULL
    AND new_person.invite_code IS NULL AND new_person.invited_by_user_id IS NULL
    AND (to_jsonb(old_person) - ARRAY[
      'status','user_id','linked_at','display_name','avatar_url','notes','invite_email',
      'invite_code','invited_by_user_id','updated_at'
    ]) = (to_jsonb(new_person) - ARRAY[
      'status','user_id','linked_at','display_name','avatar_url','notes','invite_email',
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
    IF old_row->>'reason' IS DISTINCT FROM 'CORE_MEMBER_REVOKE_V2'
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
      AND p.claim_retirement_transaction_id IS NOT NULL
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
    AND p.claim_retirement_transaction_id IS NOT NULL
    AND p.claim_retirement_transaction_id <> txid_current()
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

  IF (SELECT count(*) FROM public.journey_removed_users WHERE user_id = subject) <> 1
    OR NOT EXISTS (
      SELECT 1 FROM public.journey_removed_users WHERE trip_id = target_trip AND user_id = subject
        AND reason = 'CORE_MEMBER_REVOKE_V2' AND NOT account_erasure_detached
    )
    OR NOT EXISTS (
      SELECT 1 FROM public.trip_core_command_receipts c
      WHERE c.trip_id = target_trip AND c.body->>'command' = 'REVOKE_LINKED_MEMBER_ACCESS'
        AND c.outcome IN ('APPLIED','NO_CHANGE')
        AND c.body #>> '{accessTransition,targetAccountId}' = subject::text
    )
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
DROP TRIGGER account_deletion_verify_owner_denial ON public.journey_removed_users;
DROP TRIGGER account_deletion_bounded_owner_denial_guard ON public.journey_removed_users;
DROP TRIGGER account_deletion_bounded_owner_denial_truncate ON public.journey_removed_users;
DROP FUNCTION public.otr_account_deletion_owner_denial_guard();
DROP FUNCTION public.otr_account_deletion_retire_trip_owner(uuid,uuid,uuid,uuid,uuid[]);
DROP FUNCTION public.otr_account_deletion_refresh_owner_ledger(uuid,uuid,uuid,uuid[]);
DROP FUNCTION public.otr_account_deletion_owner_retirement_matches(uuid,uuid,uuid,uuid);
DO $guard$
DECLARE pin record;
BEGIN
  FOR pin IN SELECT * FROM (VALUES
    ('public.otr_account_deletion_retirement_valid(public.journey_members,public.journey_members)', '8702f4d50c70c5b31b912a3362553878b53903d8dfdc9d29e28d11e8e3a2aab0', false, ARRAY['postgres=X/postgres'::aclitem], ARRAY['search_path=pg_catalog']),
    ('public.otr_account_deletion_identity_patch_allowed(text,jsonb,jsonb)', 'e49f02c97f9f3a49e3fe27f25367402d56cd0efd672fe8a440f702fadd4ae491', true, ARRAY['postgres=X/postgres'::aclitem], ARRAY['search_path=pg_catalog']),
    ('public.otr_account_deletion_detach_shared_identity(uuid,uuid,uuid)', '49233bcb04dce599aadd4d1eaedba8bd4360af219a55c93a49e9e74ae567f999', false, ARRAY['postgres=X/postgres'::aclitem], ARRAY['search_path=pg_catalog','lock_timeout=3s'])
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
COMMIT;
