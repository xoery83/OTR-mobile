BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '12s';

-- Wait for writing transactions before retiring a Person. A writer arriving
-- after that lock is held fails without waiting while it owns business locks.
CREATE FUNCTION public.otr_account_deletion_ledger_history_key(target_trip uuid)
RETURNS bigint
LANGUAGE sql
IMMUTABLE STRICT
SET search_path = pg_catalog
AS $fn$
  SELECT hashtextextended('otr-account-erasure-ledger-v1:' || target_trip::text, 0)
$fn$;
REVOKE ALL ON FUNCTION public.otr_account_deletion_ledger_history_key(uuid)
  FROM PUBLIC, anon, authenticated, service_role;


CREATE FUNCTION public.otr_account_deletion_ledger_snapshot_names(payload jsonb)
RETURNS TABLE (person_id text, display_name text)
LANGUAGE sql
IMMUTABLE STRICT
SET search_path = pg_catalog
AS $fn$
  SELECT lower(CASE WHEN value ? 'memberId' THEN value ->> 'memberId' ELSE value ->> 'personId' END),
    CASE WHEN value ? 'memberId' THEN value ->> 'displayNameSnapshot' ELSE value ->> 'name' END
  FROM jsonb_path_query(
    payload,
    'strict $.** ? (@.type() == "object" &&
      ((exists(@.memberId) && exists(@.displayNameSnapshot)) ||
       (!exists(@.memberId) && exists(@.personId) && exists(@.name))))'
  ) value
$fn$;
REVOKE ALL ON FUNCTION public.otr_account_deletion_ledger_snapshot_names(jsonb)
  FROM PUBLIC, anon, authenticated, service_role;


-- A new derived copy may use the anonymous label. The immutable original
-- still supplies the comparison, causality checks and accepted receipt.
CREATE FUNCTION public.otr_account_deletion_project_ledger_names(value jsonb, retired_people text[])
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE STRICT
SET search_path = pg_catalog
AS $fn$
DECLARE
  projected jsonb;
BEGIN
  IF cardinality(retired_people) = 0 THEN
    RETURN value;
  END IF;
  CASE jsonb_typeof(value)
    WHEN 'object' THEN
      SELECT coalesce(jsonb_object_agg(k,
        CASE WHEN (k = 'displayNameSnapshot' AND lower(value ->> 'memberId') = ANY(retired_people))
          OR (k = 'name' AND NOT value ? 'memberId' AND lower(value ->> 'personId') = ANY(retired_people))
          THEN to_jsonb('Deleted member'::text)
          ELSE public.otr_account_deletion_project_ledger_names(v, retired_people) END
      ), '{}'::jsonb) INTO projected FROM jsonb_each(value) AS entry(k, v);
    WHEN 'array' THEN
      SELECT coalesce(jsonb_agg(
        public.otr_account_deletion_project_ledger_names(v, retired_people) ORDER BY i
      ), '[]'::jsonb) INTO projected FROM jsonb_array_elements(value) WITH ORDINALITY AS entry(v, i);
    ELSE
      projected := value;
  END CASE;
  RETURN projected;
END
$fn$;
REVOKE ALL ON FUNCTION public.otr_account_deletion_project_ledger_names(jsonb,text[])
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.otr_account_deletion_assert_ledger_history_inventory(
  target_trip uuid, target_person uuid, held_receipts uuid[]
)
RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $fn$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.ledger_idempotency_keys j
    LEFT JOIN public.expense_revision_evidence e ON e.receipt_id = j.id
    CROSS JOIN LATERAL public.otr_account_deletion_ledger_snapshot_names(
      jsonb_build_array(j.response_body, e.canonical, e.observed_base)
    ) s
    WHERE j.journey_id = target_trip AND s.person_id = target_person::text
      AND s.display_name <> 'Deleted member'
      AND NOT (j.id = ANY(held_receipts))
  ) THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_HISTORY_INVENTORY_STALE' USING ERRCODE = '55000';
  END IF;

  -- The operation journal has its own restriction mechanism. A case with
  -- another retained copy needs explicit handling before retiring the Person.
  IF EXISTS (
    SELECT 1 FROM public.settlement_member_balances b
      WHERE b.journey_id = target_trip AND b.member_id = target_person
        AND b.display_name_snapshot <> 'Deleted member'
    UNION ALL
    SELECT 1 FROM public.settlement_adjustment_deltas d
      WHERE d.journey_id = target_trip AND d.member_id = target_person
        AND d.display_name_snapshot <> 'Deleted member'
    UNION ALL
    SELECT 1 FROM (
      SELECT metadata AS payload FROM public.expense_audit_events WHERE journey_id = target_trip
      UNION ALL
      SELECT metadata FROM public.settlement_audit_events WHERE journey_id = target_trip
      UNION ALL
      SELECT proposed_aggregate FROM public.expense_correction_requests WHERE journey_id = target_trip
    ) history
    CROSS JOIN LATERAL public.otr_account_deletion_ledger_snapshot_names(history.payload) s
    WHERE s.person_id = target_person::text AND s.display_name <> 'Deleted member'
  ) THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_HISTORY_UNCOVERED_COPY' USING ERRCODE = '55000';
  END IF;
END
$fn$;
REVOKE ALL ON FUNCTION public.otr_account_deletion_assert_ledger_history_inventory(uuid,uuid,uuid[])
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.otr_account_deletion_guard_ledger_history()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
  target_trip uuid;
  snapshots jsonb;
BEGIN
  IF TG_RELID = 'public.expense_revision_evidence'::regclass THEN
    SELECT journey_id INTO STRICT target_trip FROM public.ledger_idempotency_keys
      WHERE id = NEW.receipt_id;
    snapshots := jsonb_build_array(NEW.canonical, NEW.observed_base);
  ELSE
    target_trip := NEW.journey_id;
    IF TG_NARGS = 0 THEN
      snapshots := jsonb_build_object(
        'memberId', NEW.member_id, 'displayNameSnapshot', NEW.display_name_snapshot
      );
    ELSE
      snapshots := to_jsonb(NEW) -> TG_ARGV[0];
    END IF;
  END IF;

  IF snapshots IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.otr_account_deletion_ledger_snapshot_names(snapshots)
    WHERE person_id IS NOT NULL AND display_name IS NOT NULL
  ) THEN
    RETURN NEW;
  END IF;
  IF NOT pg_try_advisory_xact_lock_shared(public.otr_account_deletion_ledger_history_key(target_trip)) THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_LEDGER_BUSY' USING ERRCODE = 'PT503';
  END IF;
  -- Lock acquisition and the registry read are separate statements. Require
  -- a fresh snapshot where a transaction started before the retirement.
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_LEDGER_ISOLATION' USING ERRCODE = '55000';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.otr_account_deletion_person_retirements r WHERE r.trip_id = target_trip
  ) THEN
    RETURN NEW;
  END IF;
  IF EXISTS (
    SELECT 1
    FROM public.otr_account_deletion_ledger_snapshot_names(snapshots) name_snapshot
    JOIN public.otr_account_deletion_person_retirements r
      ON r.trip_id = target_trip AND r.person_id::text = name_snapshot.person_id
    WHERE name_snapshot.display_name <> 'Deleted member'
  ) THEN
    RAISE EXCEPTION 'STALE_PARTICIPANT_SNAPSHOT' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION public.otr_account_deletion_guard_ledger_history()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER ledger_account_deletion_history_guard
BEFORE INSERT OR UPDATE OF journey_id, member_id, display_name_snapshot ON public.expense_participants
FOR EACH ROW EXECUTE FUNCTION public.otr_account_deletion_guard_ledger_history();

CREATE TRIGGER ledger_account_deletion_history_guard
BEFORE INSERT OR UPDATE OF journey_id, member_id, display_name_snapshot ON public.settlement_adjustment_deltas
FOR EACH ROW EXECUTE FUNCTION public.otr_account_deletion_guard_ledger_history();

CREATE TRIGGER ledger_account_deletion_history_guard
BEFORE INSERT OR UPDATE OF journey_id, member_id, display_name_snapshot ON public.settlement_member_balances
FOR EACH ROW EXECUTE FUNCTION public.otr_account_deletion_guard_ledger_history();

CREATE TRIGGER ledger_account_deletion_history_guard
BEFORE INSERT OR UPDATE OF journey_id, response_body ON public.ledger_idempotency_keys
FOR EACH ROW EXECUTE FUNCTION public.otr_account_deletion_guard_ledger_history('response_body');

CREATE TRIGGER ledger_account_deletion_history_guard
BEFORE INSERT ON public.expense_revision_evidence
FOR EACH ROW EXECUTE FUNCTION public.otr_account_deletion_guard_ledger_history();

-- PostgreSQL runs same-kind triggers by name. Inspect after
-- expense_audit_evidence_v2 has added the historical command evidence.
CREATE TRIGGER ledger_account_deletion_history_guard
BEFORE INSERT OR UPDATE OF journey_id, metadata ON public.expense_audit_events
FOR EACH ROW EXECUTE FUNCTION public.otr_account_deletion_guard_ledger_history('metadata');

CREATE TRIGGER ledger_account_deletion_history_guard
BEFORE INSERT OR UPDATE OF journey_id, metadata ON public.settlement_audit_events
FOR EACH ROW EXECUTE FUNCTION public.otr_account_deletion_guard_ledger_history('metadata');

CREATE TRIGGER ledger_account_deletion_history_guard
BEFORE INSERT OR UPDATE OF journey_id, proposed_aggregate ON public.expense_correction_requests
FOR EACH ROW EXECUTE FUNCTION public.otr_account_deletion_guard_ledger_history('proposed_aggregate');

DO $install$
DECLARE
  signature regprocedure := 'public.otr_account_deletion_retire_shared_person(uuid,uuid,uuid,uuid[])'::regprocedure;
  exact_body text;
  definition text;
  inventory_anchor constant text := '  SELECT revision, access_revision INTO STRICT previous_revision, previous_access_revision';
  anchor constant text := '  PERFORM 1 FROM public.trips WHERE id = target_trip FOR UPDATE;';
  typed_variables constant text := '  causal_base jsonb; execution_revision bigint;';
  base_anchor constant text := $typed$  perform set_config('otr.expense_base_v2',coalesce(coalesce(causal_base,historical_base_value)::text,''),true);$typed$;
  typed_intent constant text := $typed$'typedIntent',intent$typed$;
  audit_base constant text := $typed$'base',public.ledger_expense_evidence_projection_v2(coalesce(causal_base,historical_base_value))$typed$;
  base_digest constant text := $typed$'baseDigest',case when coalesce(causal_base,historical_base_value) is not null then encode(extensions.digest(public.ledger_expense_evidence_projection_v2(coalesce(causal_base,historical_base_value))::text,'sha256'),'hex') end$typed$;
BEGIN
  SELECT prosrc, pg_get_functiondef(oid) INTO STRICT exact_body, definition
    FROM pg_proc WHERE oid = signature AND proowner = 'postgres'::regrole AND NOT prosecdef;
  IF encode(sha256(convert_to(exact_body, 'UTF8')), 'hex') <>
    '570c6791b0f824d1ccaaf64a65fff459ffeb4a83250724fb17f0e9816adafa13'
    OR cardinality(string_to_array(definition, anchor)) <> 2
    OR cardinality(string_to_array(definition, inventory_anchor)) <> 2 THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_HISTORY_RETIREMENT_DRIFT' USING ERRCODE = '55000';
  END IF;
  definition := replace(definition, inventory_anchor,
    '  PERFORM public.otr_account_deletion_assert_ledger_history_inventory(target_trip, target_person, sorted_receipts);'
    || chr(10) || inventory_anchor);
  EXECUTE replace(definition, anchor, $retire$  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_LEDGER_ISOLATION' USING ERRCODE = '55000';
  END IF;
  PERFORM pg_advisory_xact_lock(public.otr_account_deletion_ledger_history_key(target_trip));
$retire$ || anchor);

  signature := 'public.ledger_execute_expense_v2(uuid,uuid,uuid,jsonb,text,bigint,jsonb,text,jsonb,jsonb,jsonb)'::regprocedure;
  SELECT prosrc, pg_get_functiondef(oid) INTO STRICT exact_body, definition
    FROM pg_proc WHERE oid = signature AND proowner = 'postgres'::regrole AND prosecdef;
  IF encode(sha256(convert_to(exact_body, 'UTF8')), 'hex') <>
    '32a928674882aed2981f4069fc909c8e86630e2b23be7c5356e3a702199aff0c'
    OR cardinality(string_to_array(definition, typed_variables)) <> 2
    OR cardinality(string_to_array(definition, base_anchor)) <> 2
    OR cardinality(string_to_array(definition, typed_intent)) <> 2
    OR cardinality(string_to_array(definition, audit_base)) <> 2
    OR cardinality(string_to_array(definition, base_digest)) <> 2 THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_HISTORY_TYPED_PREIMAGE' USING ERRCODE = '55000';
  END IF;

  definition := replace(definition, typed_variables, typed_variables
    || chr(10) || '  retired_people text[]; history_base jsonb;');
  definition := replace(definition, base_anchor, $typed$
  IF NOT pg_try_advisory_xact_lock_shared(public.otr_account_deletion_ledger_history_key(target_journey)) THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_LEDGER_BUSY' USING ERRCODE = 'PT503';
  END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_LEDGER_ISOLATION' USING ERRCODE = '55000';
  END IF;
  SELECT coalesce(array_agg(person_id::text), ARRAY[]::text[]) INTO retired_people
    FROM public.otr_account_deletion_person_retirements WHERE trip_id = target_journey;
  history_base := public.otr_account_deletion_project_ledger_names(
    coalesce(causal_base,historical_base_value), retired_people
  );
  perform set_config('otr.expense_base_v2',coalesce(history_base::text,''),true);$typed$);
  definition := replace(definition, typed_intent,
    $typed$'typedIntent',public.otr_account_deletion_project_ledger_names(intent,retired_people)$typed$);
  definition := replace(definition, audit_base,
    $typed$'base',public.ledger_expense_evidence_projection_v2(history_base)$typed$);
  definition := replace(definition, base_digest,
    $typed$'baseDigest',case when history_base is not null then encode(extensions.digest(public.ledger_expense_evidence_projection_v2(history_base)::text,'sha256'),'hex') end$typed$);
  EXECUTE definition;
END
$install$;

COMMIT;
