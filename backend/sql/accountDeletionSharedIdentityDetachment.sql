-- Dormant. Keep an effective denial and immutable Ledger evidence after Auth removal.
BEGIN;
SET LOCAL search_path = pg_catalog;

DO $preimage$
DECLARE
  expected record;
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_roles role
    WHERE role.rolname IN ('anon','authenticated') AND (
      SELECT count(DISTINCT a.privilege_type)
      FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
      WHERE c.oid = 'public.journey_removed_users'::regclass AND a.grantee = role.oid
        AND a.privilege_type IN ('SELECT','INSERT','UPDATE')
    ) <> 3
  ) THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_IDENTITY_PREIMAGE' USING ERRCODE = '55000';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    WHERE c.conrelid = 'public.journey_removed_users'::regclass
      AND c.conname = 'journey_removed_users_user_id_fkey' AND c.contype = 'f'
      AND c.convalidated
      AND pg_get_constraintdef(c.oid) = 'FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    WHERE c.conrelid = 'public.ledger_idempotency_keys'::regclass
      AND c.conname = 'ledger_idempotency_keys_actor_user_id_fkey' AND c.contype = 'f'
      AND c.convalidated
      AND pg_get_constraintdef(c.oid) = 'FOREIGN KEY (actor_user_id) REFERENCES public.profiles(id) ON DELETE CASCADE'
  ) THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_IDENTITY_PREIMAGE' USING ERRCODE = '55000';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
    WHERE t.tgrelid = 'public.ledger_idempotency_keys'::regclass
      AND t.tgname = 'idempotency_currency_serialize' AND t.tgenabled = 'O' AND NOT t.tgisinternal
      AND p.oid = 'public.ledger_currency_serialize_input()'::regprocedure
      AND p.proowner = 'postgres'::regrole AND NOT p.prosecdef
      AND p.proconfig = ARRAY['search_path=public']
      AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') = 'b2bc81049fade5a42d9756c9f600888c559fe2b785935af5d446aa9ddfb488ca'
      AND encode(sha256(convert_to(pg_get_triggerdef(t.oid),'UTF8')),'hex') = 'e41af285d34b4d7e18cc99e22a9f912c75a9ac2076057ea4852d6688bca84ba1'
  ) THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_IDENTITY_PREIMAGE' USING ERRCODE = '55000';
  END IF;
  FOR expected IN SELECT * FROM (VALUES
    ('public.journey_removed_users', 'core_member_revoke_retain', 'trip_core_member_denial_guard',
     true, 'pg_catalog', false, 'af8693b962289ef75481d3ec78ee2fa14487ba4f1d1fef9f7a0197bfaefcfa19',
     '15f35322b71984a3364c5df56ae16e0703e009387118b13858bc4864517e5363'),
    ('public.journey_removed_users', 'od01_trip_denial_retained', 'trip_first_party_delete_fence',
     true, 'pg_catalog', false, '1f6a44163ae60c29930de9bff0ec5edd2bd108d113fd098a2eeb038f99924c73',
     '5aa6c785c3c8865184b65be4caa736932c71f44608c13f6c716f9dd2b7d13657'),
    ('public.ledger_idempotency_keys', 'ledger_completed_expense_receipt_v2', 'ledger_reject_completed_expense_receipt_v2',
     false, 'public', true, '2fd36a8f9c0eb39832242996a17a903b75a7b0cd2444260ee9784a2b89dfc0f6',
     '05081afa243fd76b4088d36b20e80529535e88009992ef0f7fd0e3317da55576'),
    ('public.ledger_idempotency_keys', 'ledger_idempotency_expense_evidence_v2', 'ledger_capture_expense_evidence_v2',
     true, 'public', true, '137e8097967b0c9bf5b7d30b3db54cb4ae60a57e6fc6ec8d21ecd5c094128520',
     '2ed8b7e057fbb0488b953f75dfd9621a3b17798e60b18eb26ebe82db8eb4c5fc'),
    ('public.ledger_idempotency_keys', 'ledger_conflict_adjustment_readiness_7_2b', 'ledger_touch_adjustment_readiness_7_2b',
     false, 'public', true, '7b07628560b70e263bcc07a8c41bcc997a016227f868bcc5a48dd806e6786f86',
     'b3d6f75dfee9ebf9e63597783fcde19298e85acc4dcda040dd23e0c929b0f732')
  ) AS pins(relation, trigger_name, routine, definer, routine_path, service_exec, body_hash, trigger_hash)
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
      WHERE t.tgrelid = to_regclass(expected.relation) AND t.tgname = expected.trigger_name
        AND t.tgenabled = 'O' AND NOT t.tgisinternal AND p.proname = expected.routine
        AND p.pronamespace = 'public'::regnamespace AND p.prosecdef = expected.definer
        AND p.proowner = 'postgres'::regrole AND p.proconfig = ARRAY['search_path=' || expected.routine_path]
        AND p.proacl @> ARRAY['postgres=X/postgres'::aclitem]
        AND cardinality(p.proacl) = CASE WHEN expected.service_exec THEN 2 ELSE 1 END
        AND (NOT expected.service_exec OR p.proacl @> ARRAY['service_role=X/postgres'::aclitem])
        AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') = expected.body_hash
        AND encode(sha256(convert_to(pg_get_triggerdef(t.oid),'UTF8')),'hex') = expected.trigger_hash
    ) THEN
      RAISE EXCEPTION 'ACCOUNT_DELETION_IDENTITY_PREIMAGE' USING ERRCODE = '55000';
    END IF;
  END LOOP;
END;
$preimage$;

ALTER TABLE public.journey_removed_users
  ADD COLUMN account_erasure_detached boolean NOT NULL DEFAULT false,
  ADD COLUMN live_profile_user_id uuid GENERATED ALWAYS AS (
    CASE WHEN account_erasure_detached THEN NULL ELSE user_id END
  ) STORED,
  ADD CONSTRAINT journey_removed_users_live_profile_user_id_fkey
    FOREIGN KEY (live_profile_user_id) REFERENCES public.profiles(id) ON DELETE CASCADE,
  DROP CONSTRAINT journey_removed_users_user_id_fkey;
-- Keep the original columns available through the existing Owner RLS.
REVOKE SELECT, INSERT, UPDATE ON public.journey_removed_users FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, trip_id, user_id, removed_by_user_id, reason, removed_at),
  INSERT (id, trip_id, user_id, removed_by_user_id, reason, removed_at),
  UPDATE (id, trip_id, user_id, removed_by_user_id, reason, removed_at)
  ON public.journey_removed_users TO anon, authenticated;
DO $policy_check$
BEGIN
  IF EXISTS (
    SELECT 1 FROM (VALUES ('anon'),('authenticated')) AS actors(role_name)
    CROSS JOIN (VALUES ('account_erasure_detached'),('live_profile_user_id')) AS columns(column_name)
    WHERE has_column_privilege(actors.role_name, 'public.journey_removed_users',
      columns.column_name, 'SELECT,INSERT,UPDATE')
  ) THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_IDENTITY_PRIVILEGES' USING ERRCODE = '55000';
  END IF;
END;
$policy_check$;
CREATE INDEX journey_removed_users_live_profile_idx ON public.journey_removed_users(live_profile_user_id)
  WHERE live_profile_user_id IS NOT NULL;

-- The old actor FK still cascades normally. Only a verified hold can clear it.
ALTER TABLE public.ledger_idempotency_keys ALTER COLUMN actor_user_id DROP NOT NULL;
ALTER TABLE public.otr_account_deletion_person_retirements
  ADD COLUMN identity_detachment_transaction_id bigint,
  ADD COLUMN identity_detached_receipt_ids uuid[],
  ADD CONSTRAINT otr_account_deletion_identity_detachment_complete CHECK (
    (identity_detachment_transaction_id IS NULL AND identity_detached_receipt_ids IS NULL)
    OR (identity_detachment_transaction_id IS NOT NULL AND identity_detached_receipt_ids IS NOT NULL
      AND identity_detached_receipt_ids <@ restricted_receipts)
  );

-- Preserve every reserved Claim key. Record this later phase once on the same case.
CREATE OR REPLACE FUNCTION public.otr_account_deletion_keep_retired_claim_ids() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF OLD.retired_invite_id IS NOT NULL THEN
    IF TG_OP = 'UPDATE' AND session_user = 'postgres' AND current_user = 'postgres'
      AND OLD.identity_detachment_transaction_id IS NULL
      AND NEW.identity_detachment_transaction_id = txid_current()
      AND OLD.claim_retirement_transaction_id <> txid_current()
      AND NEW.identity_detached_receipt_ids IS NOT NULL
      AND NEW.identity_detached_receipt_ids <@ OLD.restricted_receipts
      AND to_jsonb(NEW) - ARRAY['identity_detachment_transaction_id','identity_detached_receipt_ids']
        = to_jsonb(OLD) - ARRAY['identity_detachment_transaction_id','identity_detached_receipt_ids']
      AND EXISTS (
        SELECT 1 FROM public.otr_account_deletion_requests r
        JOIN public.otr_account_deletion_rehearsal a ON a.account_id = r.account_id
        WHERE r.request_id = OLD.request_id AND r.processing_at IS NOT NULL
          AND r.erasure_verified_at IS NULL
      )
    THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'ACCOUNT_DELETION_CLAIM_RESERVATION_IMMUTABLE' USING ERRCODE = '42501';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

CREATE FUNCTION public.otr_account_deletion_identity_patch_allowed(
  relation_name text, old_row jsonb, new_row jsonb
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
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
$$;
REVOKE ALL ON FUNCTION public.otr_account_deletion_identity_patch_allowed(text, jsonb, jsonb)
  FROM PUBLIC, anon, authenticated, service_role, otr_trip_core_v2_gateway;

-- Existing immutable and evidence rules keep their exact bodies outside this transition.
DO $patch$
DECLARE
  target record;
  definition text;
  branch constant text := $body$
  IF TG_OP = 'UPDATE' AND session_user = 'postgres' THEN
    IF public.otr_account_deletion_identity_patch_allowed(TG_TABLE_NAME, to_jsonb(OLD), to_jsonb(NEW))
    THEN RETURN NEW; END IF;
  END IF;
$body$;
BEGIN
  FOR target IN SELECT * FROM (VALUES
    ('public.trip_core_member_denial_guard()', 'BEGIN' || chr(10) || ' -- Formal Claim already uses this'),
    ('public.ledger_reject_completed_expense_receipt_v2()', 'begin' || chr(10) || '  if old.command_type'),
    ('public.ledger_capture_expense_evidence_v2()', 'begin' || chr(10) || '  if new.response_status')
  ) AS pins(signature, anchor)
  LOOP
    definition := pg_get_functiondef(to_regprocedure(target.signature));
    IF definition IS NULL OR length(definition) - length(replace(definition, target.anchor, '')) <> length(target.anchor) THEN
      RAISE EXCEPTION 'ACCOUNT_DELETION_IDENTITY_PREIMAGE' USING ERRCODE = '55000';
    END IF;
    EXECUTE replace(definition, target.anchor, 'BEGIN' || branch || substring(target.anchor FROM 7));
  END LOOP;
END;
$patch$;

CREATE FUNCTION public.otr_account_deletion_shared_identity_fence() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_TABLE_NAME = 'journey_removed_users' THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.account_erasure_detached THEN
        RAISE EXCEPTION 'ACCOUNT_DELETION_IDENTITY_RESTRICTED' USING ERRCODE = '42501';
      END IF;
    ELSIF (OLD.account_erasure_detached OR NEW.account_erasure_detached)
      AND NOT public.otr_account_deletion_identity_patch_allowed(TG_TABLE_NAME, to_jsonb(OLD), to_jsonb(NEW))
    THEN
      RAISE EXCEPTION 'ACCOUNT_DELETION_IDENTITY_RESTRICTED' USING ERRCODE = '42501';
    END IF;
  ELSIF TG_OP = 'INSERT' AND NEW.actor_user_id IS NULL THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_IDENTITY_RESTRICTED' USING ERRCODE = '42501';
  ELSIF TG_OP = 'UPDATE' AND (OLD.actor_user_id IS NULL OR NEW.actor_user_id IS NULL) THEN
    IF NOT public.otr_account_deletion_identity_patch_allowed(TG_TABLE_NAME, to_jsonb(OLD), to_jsonb(NEW)) THEN
      RAISE EXCEPTION 'ACCOUNT_DELETION_IDENTITY_RESTRICTED' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.otr_account_deletion_shared_identity_fence()
  FROM PUBLIC, anon, authenticated, service_role, otr_trip_core_v2_gateway;
CREATE TRIGGER account_deletion_denial_identity_fence BEFORE INSERT OR UPDATE ON public.journey_removed_users
  FOR EACH ROW EXECUTE FUNCTION public.otr_account_deletion_shared_identity_fence();
CREATE TRIGGER account_deletion_journal_identity_fence BEFORE INSERT OR UPDATE ON public.ledger_idempotency_keys
  FOR EACH ROW EXECUTE FUNCTION public.otr_account_deletion_shared_identity_fence();

CREATE FUNCTION public.otr_account_deletion_detach_shared_identity(
  target_request uuid, target_trip uuid, target_person uuid
)
RETURNS boolean LANGUAGE plpgsql SET search_path = pg_catalog SET lock_timeout = '3s' AS $$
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
$$;
REVOKE ALL ON FUNCTION public.otr_account_deletion_detach_shared_identity(uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role, otr_trip_core_v2_gateway;

COMMIT;
