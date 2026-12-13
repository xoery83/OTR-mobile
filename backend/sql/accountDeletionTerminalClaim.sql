-- Dormant. Retire a single consumed directed Claim after the Person is retired.
BEGIN;
SET LOCAL search_path = pg_catalog;

DO $preimage$
DECLARE
  expected record;
BEGIN
  FOR expected IN SELECT * FROM (VALUES
    ('public.trip_member_claim_receipts', 'immutable', 'trip_member_claim_receipt_immutable', false,
     '6e9f86ed1837c2e0457ccabfbab4219b5af553848449146306348a1f2ccb7477',
     '84b4af28c9eef0f36a7e9f80b4a8768a9622fc8c9cd6f28beb8688ab876f2fae'),
    ('public.journey_invites', 'directed_invite_legacy_guard', 'trip_directed_invite_legacy_guard', true,
     '51e03e80f7f5da0724a0e519ca9c6e5eb615089d89e0b211dcf82a094b0ed499',
     '3a61ee840586297a62ad121a0596c830b538c907497afc8a1ed3dd54c0c04c4f')
  ) AS pins(relation, trigger_name, routine, definer, body_hash, trigger_hash)
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
      WHERE t.tgrelid = to_regclass(expected.relation) AND t.tgname = expected.trigger_name
        AND t.tgenabled = 'O' AND NOT t.tgisinternal AND p.proname = expected.routine
        AND p.pronamespace = 'public'::regnamespace AND p.prosecdef = expected.definer
        AND p.proowner = 'postgres'::regrole AND p.proconfig = ARRAY['search_path=pg_catalog']
        AND p.proacl = ARRAY['postgres=X/postgres'::aclitem]
        AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') = expected.body_hash
        AND encode(sha256(convert_to(pg_get_triggerdef(t.oid),'UTF8')),'hex') = expected.trigger_hash
    ) THEN
      RAISE EXCEPTION 'ACCOUNT_DELETION_CLAIM_PREIMAGE' USING ERRCODE = '55000';
    END IF;
  END LOOP;
END;
$preimage$;

ALTER TABLE public.otr_account_deletion_person_retirements
  ADD COLUMN retired_invite_id uuid UNIQUE,
  ADD COLUMN retired_claim_request_id uuid UNIQUE,
  ADD COLUMN retired_claim_operation_id uuid UNIQUE,
  ADD COLUMN claim_retirement_transaction_id bigint,
  ADD CONSTRAINT otr_account_deletion_claim_retirement_complete CHECK (
    (retired_invite_id IS NULL AND retired_claim_request_id IS NULL
      AND retired_claim_operation_id IS NULL AND claim_retirement_transaction_id IS NULL)
    OR (retired_invite_id IS NOT NULL AND retired_claim_request_id IS NOT NULL
      AND retired_claim_operation_id IS NOT NULL AND claim_retirement_transaction_id IS NOT NULL)
  );

CREATE FUNCTION public.otr_account_deletion_keep_retired_claim_ids() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF OLD.retired_invite_id IS NOT NULL THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_CLAIM_RESERVATION_IMMUTABLE' USING ERRCODE = '42501';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
REVOKE ALL ON FUNCTION public.otr_account_deletion_keep_retired_claim_ids()
  FROM PUBLIC, anon, authenticated, service_role, otr_trip_core_v2_gateway;
CREATE TRIGGER account_deletion_keep_retired_claim_ids BEFORE UPDATE OR DELETE
  ON public.otr_account_deletion_person_retirements
  FOR EACH ROW EXECUTE FUNCTION public.otr_account_deletion_keep_retired_claim_ids();

CREATE OR REPLACE FUNCTION public.trip_member_claim_receipt_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF session_user = 'postgres' AND current_user = 'postgres' AND TG_OP = 'DELETE'
    AND EXISTS (
      SELECT 1 FROM public.otr_account_deletion_person_retirements p
      JOIN public.otr_account_deletion_requests r USING (request_id)
      JOIN public.otr_account_deletion_rehearsal a ON a.account_id = r.account_id
      WHERE p.claim_retirement_transaction_id = txid_current() AND p.trip_id = OLD.trip_id
        AND p.person_id = OLD.person_id AND p.retired_invite_id = OLD.invite_id
        AND p.retired_claim_request_id = OLD.request_id
        AND p.retired_claim_operation_id = OLD.operation_id
        AND OLD.actor_account_id = r.account_id AND OLD.receipt_version = 2 AND OLD.outcome = 'LINKED'
        AND r.processing_at IS NOT NULL AND r.erasure_verified_at IS NULL
    ) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'MEMBER_RECEIPT_IMMUTABLE' USING ERRCODE = '42501';
END;
$$;

DO $patch_invite$
DECLARE
  definition text;
  anchor constant text := 'BEGIN' || chr(10) || ' -- The first-party Owner command can close protected links';
  retired_guard constant text := $body$
  IF EXISTS (
    SELECT 1 FROM public.otr_account_deletion_person_retirements p
    WHERE p.retired_invite_id = OLD.id
  ) THEN
    IF TG_OP = 'UPDATE' AND session_user = 'postgres'
      AND EXISTS (
        SELECT 1 FROM public.otr_account_deletion_person_retirements p
        JOIN public.otr_account_deletion_requests r USING (request_id)
        JOIN public.otr_account_deletion_rehearsal a ON a.account_id = r.account_id
        WHERE p.retired_invite_id = OLD.id AND p.trip_id = OLD.trip_id
          AND p.claim_retirement_transaction_id = txid_current()
          AND r.processing_at IS NOT NULL AND r.erasure_verified_at IS NULL
      )
      AND OLD.is_active IS FALSE AND NEW.is_active IS FALSE
      AND OLD.max_uses = 1 AND OLD.used_count = 1 AND NEW.invited_email IS NULL
      AND NEW.token ~ '^[0-9a-f]{64}$' AND NEW.token IS DISTINCT FROM OLD.token
      AND (to_jsonb(NEW) - ARRAY['token','invited_email']) =
          (to_jsonb(OLD) - ARRAY['token','invited_email'])
    THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'DIRECTED_INVITE_HISTORY_PROTECTED' USING ERRCODE = '42501';
  END IF;
$body$;
BEGIN
  definition := pg_get_functiondef('public.trip_directed_invite_legacy_guard()'::regprocedure);
  IF length(definition) - length(replace(definition, anchor, '')) <> length(anchor) THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_CLAIM_PREIMAGE' USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(definition, anchor, 'BEGIN' || retired_guard || substring(anchor FROM 7));
END;
$patch_invite$;

-- Keep the purged identities reserved in their original request/operation
-- namespaces. Restrict the exact consumed invite across all Claim inserts.
CREATE FUNCTION public.otr_account_deletion_claim_identity_fence() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  candidate jsonb := to_jsonb(NEW);
  invite uuid := (candidate->>'invite_id')::uuid;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_CLAIM_ISOLATION_REQUIRED' USING ERRCODE = '25000';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('otr.claim.invite:' || invite::text, 0));
  IF TG_TABLE_NAME = 'trip_claim_requests' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('otr.claim.request:' || (candidate->>'request_id'), 0));
  ELSIF TG_TABLE_NAME = 'trip_member_claim_receipts' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('otr.claim.operation:' || (candidate->>'operation_id'), 0));
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.otr_account_deletion_person_retirements p
    WHERE p.retired_invite_id = (candidate->>'invite_id')::uuid
      OR (TG_TABLE_NAME = 'trip_claim_requests'
        AND p.retired_claim_request_id = (candidate->>'request_id')::uuid)
      OR (TG_TABLE_NAME = 'trip_member_claim_receipts'
        AND p.retired_claim_operation_id = (candidate->>'operation_id')::uuid)
  ) THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_CLAIM_ID_RETIRED' USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.otr_account_deletion_claim_identity_fence()
  FROM PUBLIC, anon, authenticated, service_role, otr_trip_core_v2_gateway;
CREATE TRIGGER account_deletion_claim_identity_fence BEFORE INSERT ON public.trip_claim_requests
  FOR EACH ROW EXECUTE FUNCTION public.otr_account_deletion_claim_identity_fence();
CREATE TRIGGER account_deletion_claim_identity_fence BEFORE INSERT ON public.trip_member_claim_receipts
  FOR EACH ROW EXECUTE FUNCTION public.otr_account_deletion_claim_identity_fence();
CREATE TRIGGER account_deletion_claim_identity_fence BEFORE INSERT ON public.trip_directed_invite_targets
  FOR EACH ROW EXECUTE FUNCTION public.otr_account_deletion_claim_identity_fence();

CREATE FUNCTION public.otr_account_deletion_forget_terminal_claim(
  target_request uuid, target_trip uuid, target_person uuid, target_claim uuid, target_operation uuid
)
RETURNS boolean LANGUAGE plpgsql SET search_path = pg_catalog SET lock_timeout = '3s' AS $$
DECLARE
  subject uuid;
  person_retirement public.otr_account_deletion_person_retirements%ROWTYPE;
  invitation uuid;
  locked_invite uuid;
BEGIN
  IF session_user <> 'postgres' OR current_user <> 'postgres'
    OR target_claim IS NULL OR target_operation IS NULL
    OR current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_CLAIM_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.trips WHERE id = target_trip FOR UPDATE;
  SELECT r.account_id INTO subject FROM public.otr_account_deletion_requests r
  JOIN public.otr_account_deletion_rehearsal a ON a.account_id = r.account_id
  WHERE r.request_id = target_request AND r.processing_at IS NOT NULL AND r.erasure_verified_at IS NULL
  FOR UPDATE OF r FOR SHARE OF a;

  SELECT p.* INTO person_retirement
  FROM public.otr_account_deletion_person_retirements p
  JOIN public.journey_members m ON m.id = p.person_id AND m.trip_id = p.trip_id
  WHERE p.request_id = target_request AND p.trip_id = target_trip AND p.person_id = target_person
    AND m.status = 'removed' AND m.user_id IS NULL AND m.linked_at IS NULL
  FOR UPDATE OF p, m;
  IF subject IS NULL OR NOT FOUND OR person_retirement.transaction_id = txid_current() THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_CLAIM_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF person_retirement.claim_retirement_transaction_id IS NOT NULL THEN
    IF person_retirement.retired_claim_request_id = target_claim
      AND person_retirement.retired_claim_operation_id = target_operation THEN RETURN false; END IF;
    RAISE EXCEPTION 'ACCOUNT_DELETION_CLAIM_FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  SELECT q.invite_id INTO locked_invite FROM public.trip_claim_requests q
  WHERE q.request_id = target_claim AND q.trip_id = target_trip AND q.claimant_account_id = subject;
  IF locked_invite IS NULL THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_CLAIM_NOT_TERMINAL' USING ERRCODE = '42501';
  END IF;
  -- Match the owning INSERT fence order and let its volatile check see our commit.
  PERFORM pg_advisory_xact_lock(hashtextextended('otr.claim.invite:' || locked_invite::text, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('otr.claim.request:' || target_claim::text, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('otr.claim.operation:' || target_operation::text, 0));

  SELECT q.invite_id INTO invitation
  FROM public.trip_claim_requests q
  JOIN public.trip_directed_invite_targets d ON d.invite_id = q.invite_id AND d.trip_id = q.trip_id
  JOIN public.journey_invites i ON i.id = q.invite_id AND i.trip_id = q.trip_id
  JOIN public.trip_member_claim_receipts c ON c.request_id = q.request_id
    AND c.trip_id = q.trip_id AND c.invite_id = q.invite_id AND c.person_id = q.original_person_id
  WHERE q.request_id = target_claim AND q.trip_id = target_trip AND q.original_person_id = target_person
    AND q.claimant_account_id = subject AND q.body #>> '{snapshot,state}' = 'LINKED'
    AND d.person_id = target_person AND d.target_account_id = subject AND d.claimed_by = subject
    AND d.status = 'CLAIMED' AND i.is_active IS FALSE AND i.max_uses = 1 AND i.used_count = 1
    AND q.last_operation_id = target_operation AND q.link_proof->>'operationId' = target_operation::text
    AND q.link_proof->>'personId' = target_person::text
    AND c.operation_id = target_operation AND c.intent_digest = q.link_proof->>'intentDigest'
    AND c.actor_account_id = subject AND c.receipt_version = 2 AND c.outcome = 'LINKED'
    AND c.receipt_body #>> '{effects,linkedPersonId}' = target_person::text
  FOR UPDATE OF q, d, i, c;

  IF invitation IS DISTINCT FROM locked_invite THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_CLAIM_NOT_TERMINAL' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.trip_targeted_member_links l WHERE l.invite_id = invitation FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.trip_claim_provisional_grants g WHERE g.request_id = target_claim)
    OR EXISTS (SELECT 1 FROM public.trip_claim_origin_bindings b WHERE b.request_id = target_claim OR b.invite_id = invitation)
    OR EXISTS (SELECT 1 FROM public.trip_claim_general_invite_purposes g WHERE g.invite_id = invitation)
    OR EXISTS (
      SELECT 1 FROM public.trip_targeted_member_links l WHERE l.invite_id = invitation
        AND NOT (l.trip_id = target_trip AND l.person_id = target_person AND l.status = 'CLAIMED'
          AND l.delivery_token IS NULL AND l.issuer_account_id <> subject
          AND EXISTS (
            SELECT 1 FROM public.trip_member_claim_receipts r
            WHERE r.operation_id = l.issue_operation_id AND r.invite_id = invitation
              AND r.trip_id = target_trip AND r.person_id = target_person
              AND r.actor_account_id = l.issuer_account_id AND r.request_id IS NULL
              AND r.receipt_version = 1 AND r.outcome = 'ISSUED' AND r.receipt_body IS NULL
          ))
    )
    OR EXISTS (SELECT 1 FROM public.trip_claim_requests q WHERE q.invite_id = invitation AND q.request_id <> target_claim)
    OR EXISTS (
      SELECT 1 FROM public.trip_member_claim_receipts c
      WHERE (c.request_id = target_claim OR c.invite_id = invitation) AND c.operation_id <> target_operation
        AND NOT (c.request_id IS NULL AND c.invite_id = invitation AND c.receipt_version = 1
          AND c.outcome = 'ISSUED' AND c.actor_account_id <> subject AND c.receipt_body IS NULL)
    )
  THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_CLAIM_NOT_TERMINAL' USING ERRCODE = '42501';
  END IF;

  -- A newly introduced cascading FK or delete hook would enlarge this exact
  -- case. Restrictive FKs can instead reject the transaction at the actual row.
  IF EXISTS (
    SELECT 1 FROM pg_constraint c
    WHERE c.contype = 'f' AND c.confdeltype IN ('c','d','n')
      AND c.confrelid IN ('public.trip_claim_requests'::regclass,
        'public.trip_member_claim_receipts'::regclass,
        'public.trip_directed_invite_targets'::regclass,
        'public.trip_targeted_member_links'::regclass)
  ) OR EXISTS (
    SELECT 1 FROM pg_trigger t
    WHERE NOT t.tgisinternal AND t.tgenabled <> 'D' AND (t.tgtype & 8) <> 0
      AND t.tgrelid IN ('public.trip_claim_requests'::regclass,
        'public.trip_member_claim_receipts'::regclass,
        'public.trip_directed_invite_targets'::regclass,
        'public.trip_targeted_member_links'::regclass)
      AND (t.tgrelid, t.tgname, t.tgfoid, t.tgenabled, t.tgtype) IS DISTINCT FROM
        ('public.trip_member_claim_receipts'::regclass::oid, 'immutable'::name,
         'public.trip_member_claim_receipt_immutable()'::regprocedure::oid, 'O'::"char", 27::smallint)
  ) THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_CLAIM_PREIMAGE' USING ERRCODE = '55000';
  END IF;

  UPDATE public.otr_account_deletion_person_retirements
  SET retired_invite_id = invitation, retired_claim_request_id = target_claim,
    retired_claim_operation_id = target_operation, claim_retirement_transaction_id = txid_current()
  WHERE person_id = target_person;
  DELETE FROM public.trip_member_claim_receipts WHERE operation_id = target_operation;
  DELETE FROM public.trip_claim_requests WHERE request_id = target_claim;
  DELETE FROM public.trip_directed_invite_targets WHERE invite_id = invitation;
  DELETE FROM public.trip_targeted_member_links WHERE invite_id = invitation;
  UPDATE public.journey_invites
  SET invited_email = NULL, token = replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
  WHERE id = invitation;
  IF EXISTS (SELECT 1 FROM public.trip_member_claim_receipts WHERE operation_id = target_operation)
    OR EXISTS (SELECT 1 FROM public.trip_claim_requests WHERE request_id = target_claim)
    OR EXISTS (SELECT 1 FROM public.trip_directed_invite_targets WHERE invite_id = invitation)
    OR EXISTS (SELECT 1 FROM public.trip_targeted_member_links WHERE invite_id = invitation)
    OR NOT EXISTS (SELECT 1 FROM public.journey_invites WHERE id = invitation AND is_active IS FALSE
      AND used_count = 1 AND max_uses = 1 AND invited_email IS NULL) THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_CLAIM_POSTIMAGE' USING ERRCODE = '55000';
  END IF;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.otr_account_deletion_forget_terminal_claim(uuid, uuid, uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role, otr_trip_core_v2_gateway;
COMMIT;
