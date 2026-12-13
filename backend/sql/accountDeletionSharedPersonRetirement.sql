-- Dormant candidate. Requires the reviewed deletion intake, Ledger barrier,
-- and exact existing Person and Core access/read-state guards.
BEGIN;
SET LOCAL search_path = pg_catalog;

DO $preimage$
DECLARE
  guard record;
BEGIN
  FOR guard IN SELECT * FROM (VALUES
    ('trip_person_removed_guard','person_management_removed_guard','7edd1d7fb763ad3e34ed0cd8987d957d7aec15592089c8c6d15c2100b9ad7ab6','23003d670ccc30f7ea595b8996d80262db84dfe60a65613b00edf5f2eeceefbc',31,false),
    ('trip_person_remove_evidence','person_management_remove_evidence','7ff977c4278355ceb4ad8a74f706207af514a2b16f034409d3d49a5f27d6cbfc','62d3e3fb62ef309762d2459b98fcf92d7220eaa751bf49bce995caf6fe5e1888',17,true)
  ) AS pinned(function_name, trigger_name, body_sha256, trigger_sha256, trigger_type, deferred)
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_proc p JOIN pg_trigger t ON t.tgfoid = p.oid
      WHERE p.pronamespace = 'public'::regnamespace AND p.proname = guard.function_name
        AND p.pronargs = 0 AND p.prosecdef AND pg_get_userbyid(p.proowner) = 'postgres'
        AND p.proconfig = ARRAY['search_path=pg_catalog']
        AND p.proacl = ARRAY[(pg_get_userbyid(p.proowner) || '=X/' || pg_get_userbyid(p.proowner))::aclitem]
        AND encode(sha256(convert_to(pg_get_triggerdef(t.oid), 'UTF8')), 'hex') = guard.trigger_sha256
        AND encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') = guard.body_sha256
        AND t.tgrelid = 'public.journey_members'::regclass AND t.tgname = guard.trigger_name
        AND t.tgtype = guard.trigger_type AND t.tgenabled = 'O'
        AND t.tgdeferrable = guard.deferred AND t.tginitdeferred = guard.deferred
    ) THEN
      RAISE EXCEPTION 'ACCOUNT_DELETION_RETIREMENT_PERSON_PREIMAGE' USING ERRCODE = '55000';
    END IF;
  END LOOP;
END;
$preimage$;

CREATE TABLE public.otr_account_deletion_person_retirements (
  request_id uuid NOT NULL REFERENCES public.otr_account_deletion_requests(request_id),
  trip_id uuid NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  person_id uuid PRIMARY KEY REFERENCES public.journey_members(id) ON DELETE CASCADE,
  transaction_id bigint NOT NULL,
  restricted_receipts uuid[] NOT NULL
);
ALTER TABLE public.otr_account_deletion_person_retirements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.otr_account_deletion_person_retirements
  FROM PUBLIC, anon, authenticated, service_role, otr_trip_person_command_gateway;

CREATE FUNCTION public.otr_account_deletion_retirement_valid(
  old_person public.journey_members, new_person public.journey_members
)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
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
$$;
REVOKE ALL ON FUNCTION public.otr_account_deletion_retirement_valid(public.journey_members, public.journey_members)
  FROM PUBLIC, anon, authenticated, service_role, otr_trip_person_command_gateway;

CREATE OR REPLACE FUNCTION public.trip_person_removed_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF TG_OP<>'INSERT' AND OLD.status='removed' THEN
    -- Parent-owned FK cleanup still follows the existing Trip/Profile lifecycle.
    IF TG_OP='DELETE' AND NOT EXISTS (SELECT 1 FROM public.trips t WHERE t.id=OLD.trip_id)
    THEN RETURN OLD; END IF;
    IF TG_OP='UPDATE' AND OLD.invited_by_user_id IS NOT NULL AND NEW.invited_by_user_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id=OLD.invited_by_user_id)
      AND (to_jsonb(NEW)-ARRAY['invited_by_user_id','updated_at'])
        IS NOT DISTINCT FROM (to_jsonb(OLD)-ARRAY['invited_by_user_id','updated_at'])
    THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'PERSON_MANAGEMENT_REMOVED_IMMUTABLE' USING ERRCODE='42501';
  END IF;
  IF TG_OP='UPDATE' AND OLD.status='linked' AND NEW.status='removed'
    AND public.otr_account_deletion_retirement_valid(OLD, NEW) THEN
    RETURN NEW;
  END IF;
  IF TG_OP<>'DELETE' AND NEW.status='removed' THEN
    IF TG_OP<>'UPDATE' OR session_user<>'otr_trip_person_command_gateway'
    THEN RAISE EXCEPTION 'PERSON_MANAGEMENT_RECEIPT_REQUIRED' USING ERRCODE='42501'; END IF;
  END IF;
  RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $$;

CREATE OR REPLACE FUNCTION public.trip_person_remove_evidence() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF public.otr_account_deletion_retirement_valid(OLD, NEW) IS NOT TRUE
  AND NOT EXISTS (SELECT 1 FROM public.trip_person_management_receipts r
    WHERE r.trip_id=NEW.trip_id AND r.person_id=NEW.id
      AND r.transaction_id=txid_current() AND r.request_payload->>'command'='REMOVE')
  THEN RAISE EXCEPTION 'PERSON_MANAGEMENT_RECEIPT_REQUIRED' USING ERRCODE='42501'; END IF;
  RETURN NULL;
END $$;

CREATE FUNCTION public.otr_account_deletion_retire_shared_person(
  target_request uuid, target_trip uuid, target_person uuid, receipt_inventory uuid[]
)
RETURNS boolean LANGUAGE plpgsql SET search_path = pg_catalog SET lock_timeout = '3s' AS $$
DECLARE
  subject uuid;
  person public.journey_members%ROWTYPE;
  previous_revision bigint;
  previous_access_revision bigint;
  removed_legacy integer;
  sorted_receipts uuid[];
  marker_sequence bigint;
  locked_receipts integer;
BEGIN
  IF session_user <> 'postgres' OR current_user <> 'postgres'
    OR target_request IS NULL OR target_trip IS NULL OR target_person IS NULL THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_RETIREMENT_FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(array_agg(DISTINCT receipt_id ORDER BY receipt_id), ARRAY[]::uuid[])
    INTO sorted_receipts FROM unnest(receipt_inventory) AS ids(receipt_id)
    WHERE receipt_id IS NOT NULL;
  IF receipt_inventory IS NULL OR cardinality(receipt_inventory) > 1000
    OR cardinality(receipt_inventory) <> cardinality(sorted_receipts) THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_LEDGER_HOLD_SCOPE' USING ERRCODE = '42501';
  END IF;

  PERFORM 1 FROM public.trips WHERE id = target_trip FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_RETIREMENT_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  SELECT r.account_id INTO subject FROM public.otr_account_deletion_requests r
  JOIN public.otr_account_deletion_rehearsal a ON a.account_id = r.account_id
  WHERE r.request_id = target_request AND r.processing_at IS NOT NULL AND r.erasure_verified_at IS NULL
  FOR UPDATE OF r FOR SHARE OF a;
  IF subject IS NULL THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_RETIREMENT_FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO person FROM public.journey_members m
  WHERE m.id = target_person AND m.trip_id = target_trip FOR UPDATE;
  IF FOUND AND person.status = 'removed' AND EXISTS (
    SELECT 1 FROM public.otr_account_deletion_person_retirements p
    WHERE p.person_id = target_person AND p.trip_id = target_trip AND p.request_id = target_request
  ) THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.otr_account_deletion_person_retirements p
      WHERE p.person_id = target_person AND p.restricted_receipts = sorted_receipts
    ) THEN
      RAISE EXCEPTION 'ACCOUNT_DELETION_LEDGER_HOLD_SCOPE' USING ERRCODE = '42501';
    END IF;
    RETURN false;
  END IF;
  IF person.role IS DISTINCT FROM 'group_member' OR person.status IS DISTINCT FROM 'linked'
    OR person.user_id IS DISTINCT FROM subject OR to_jsonb(person)->>'organizer_account_id' IS NOT NULL
    OR EXISTS (
      SELECT 1 FROM public.trips t WHERE t.id = target_trip AND t.created_by = subject
    ) OR EXISTS (
      SELECT 1 FROM public.journey_members m
      WHERE m.trip_id = target_trip AND m.user_id = subject AND m.id <> target_person
    ) THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_RETIREMENT_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.journey_removed_users d
  WHERE d.trip_id = target_trip AND d.user_id = subject AND d.reason = 'CORE_MEMBER_REVOKE_V2'
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_RETIREMENT_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.trip_members m
    WHERE m.trip_id = target_trip AND m.user_id = subject AND m.role IS DISTINCT FROM 'member'
  ) THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_RETIREMENT_FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.trip_claim_requests q
    JOIN public.trip_directed_invite_targets d ON d.invite_id = q.invite_id AND d.trip_id = q.trip_id
    JOIN public.journey_invites i ON i.id = q.invite_id AND i.trip_id = q.trip_id
    JOIN public.trip_member_claim_receipts c ON c.request_id = q.request_id AND c.trip_id = q.trip_id
      AND c.invite_id = q.invite_id AND c.person_id = q.original_person_id
      AND c.operation_id::text = q.link_proof->>'operationId'
    WHERE q.trip_id = target_trip AND q.original_person_id = target_person
      AND q.claimant_account_id = subject AND q.body #>> '{snapshot,state}' = 'LINKED'
      AND d.person_id = target_person AND d.target_account_id = subject
      AND d.claimed_by = subject AND d.status = 'CLAIMED' AND i.is_active IS FALSE
      AND i.max_uses = 1 AND i.used_count = 1
      AND c.receipt_version = 2 AND c.outcome = 'LINKED' AND c.actor_account_id = subject
      AND c.intent_digest = q.link_proof->>'intentDigest'
      AND q.link_proof->>'personId' = target_person::text
      AND c.receipt_body #>> '{effects,linkedPersonId}' = target_person::text
  ) OR EXISTS (
    SELECT 1 FROM public.trip_claim_requests q
    WHERE q.trip_id = target_trip AND (q.original_person_id = target_person OR q.claimant_account_id = subject)
      AND q.body #>> '{snapshot,state}' IN ('PENDING_REVIEW','AWAITING_CONSENT')
  ) OR EXISTS (
    SELECT 1 FROM public.trip_claim_provisional_grants g
    WHERE g.trip_id = target_trip AND g.claimant_account_id = subject AND g.state = 'ACTIVE'
  ) OR EXISTS (
    SELECT 1 FROM public.trip_directed_invite_targets d
    WHERE d.trip_id = target_trip AND (d.person_id = target_person OR d.target_account_id = subject)
      AND d.status = 'PENDING'
  ) OR EXISTS (
    SELECT 1 FROM public.trip_targeted_member_links l
    WHERE l.trip_id = target_trip AND l.person_id = target_person AND l.status = 'OPEN'
  ) OR EXISTS (
    SELECT 1 FROM public.journey_members m JOIN auth.users u ON u.id = subject
    WHERE m.trip_id = target_trip AND m.id <> target_person AND m.status IN ('unlinked','invite_pending')
      AND (lower(m.invite_email) = lower(coalesce(u.email, '')) OR lower(m.invite_email) = lower(person.invite_email))
  ) OR EXISTS (
    SELECT 1 FROM public.journey_invites i JOIN auth.users u ON u.id = subject
    WHERE i.trip_id = target_trip AND i.is_active IS TRUE
      AND (lower(i.invited_email) = lower(coalesce(u.email, '')) OR lower(i.invited_email) = lower(person.invite_email))
  ) THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_RETIREMENT_CLAIM_NOT_TERMINAL' USING ERRCODE = '42501';
  END IF;

  SELECT revision, access_revision INTO STRICT previous_revision, previous_access_revision
    FROM public.trip_core_read_state WHERE trip_id = target_trip FOR UPDATE;
  PERFORM 1 FROM public.expenses e
  WHERE e.journey_id = target_trip AND EXISTS (
    SELECT 1 FROM public.expense_participants p
    WHERE p.journey_id = target_trip AND p.expense_id = e.id AND p.member_id = target_person
  ) ORDER BY e.id FOR UPDATE;

  INSERT INTO public.otr_account_deletion_person_retirements VALUES (
    target_request, target_trip, target_person, txid_current(), sorted_receipts
  );
  UPDATE public.journey_members SET status = 'removed', user_id = NULL, linked_at = NULL,
    display_name = 'Deleted member', avatar_url = NULL, notes = NULL, invite_email = NULL,
    invite_code = NULL, invited_by_user_id = NULL, updated_at = clock_timestamp()
  WHERE id = target_person AND trip_id = target_trip;
  DELETE FROM public.trip_members WHERE trip_id = target_trip AND user_id = subject AND role = 'member';
  GET DIAGNOSTICS removed_legacy = ROW_COUNT;
  IF NOT EXISTS (
    SELECT 1 FROM public.trip_core_read_state
    WHERE trip_id = target_trip AND revision = previous_revision + 1 + removed_legacy
      AND access_revision = previous_access_revision + 1 + removed_legacy
  ) THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_RETIREMENT_READ_STATE' USING ERRCODE = '55000';
  END IF;

  UPDATE public.expense_participants SET display_name_snapshot = 'Deleted member'
  WHERE journey_id = target_trip AND member_id = target_person;
  -- Acquire journal row locks before the feed lock, matching the Writer order.
  IF cardinality(sorted_receipts) > 0 THEN
    PERFORM 1 FROM public.ledger_idempotency_keys j
    WHERE j.id = ANY(sorted_receipts) AND j.journey_id = target_trip
      AND j.completed_at IS NOT NULL AND j.response_status IS NOT NULL
      AND j.response_body IS NOT NULL
    ORDER BY j.id FOR KEY SHARE;
    GET DIAGNOSTICS locked_receipts = ROW_COUNT;
    IF locked_receipts <> cardinality(sorted_receipts) THEN
      RAISE EXCEPTION 'ACCOUNT_DELETION_LEDGER_HOLD_SCOPE' USING ERRCODE = '42501';
    END IF;
  END IF;
  -- Run the deferred Person and Ledger checks before serializing the feed.
  SET CONSTRAINTS ALL IMMEDIATE;
  LOCK TABLE public.ledger_changes IN SHARE ROW EXCLUSIVE MODE;
  IF pg_get_serial_sequence('public.ledger_changes', 'sequence') IS DISTINCT FROM 'public.ledger_changes_sequence_seq'
    OR NOT EXISTS (
      SELECT 1 FROM pg_sequences WHERE schemaname = 'public'
        AND sequencename = 'ledger_changes_sequence_seq'
        AND cache_size = 1 AND increment_by = 1 AND NOT cycle
    ) THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_RETIREMENT_LEDGER_SEQUENCE' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.ledger_changes (journey_id, entity_type, entity_id, revision, is_tombstone)
  VALUES (target_trip, 'ACCOUNT_ERASURE', gen_random_uuid(), 1, false)
  RETURNING sequence INTO marker_sequence;
  IF cardinality(sorted_receipts) > 0 THEN
    PERFORM public.otr_account_deletion_restrict_ledger_receipts(
      target_request, target_trip, target_person, marker_sequence, sorted_receipts
    );
  END IF;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.otr_account_deletion_retire_shared_person(uuid, uuid, uuid, uuid[])
  FROM PUBLIC, anon, authenticated, service_role, otr_trip_person_command_gateway;

COMMIT;
