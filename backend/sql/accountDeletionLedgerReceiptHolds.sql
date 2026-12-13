-- Dormant after shared Person retirement support. Register only the audited
-- receipt IDs in the same retirement transaction. No new account access.
BEGIN;

CREATE TABLE public.otr_account_deletion_ledger_receipt_holds (
  receipt_id uuid NOT NULL REFERENCES public.ledger_idempotency_keys(id),
  trip_id uuid NOT NULL REFERENCES public.trips(id),
  person_id uuid NOT NULL REFERENCES public.otr_account_deletion_person_retirements(person_id),
  marker_sequence bigint NOT NULL REFERENCES public.ledger_changes(sequence),
  PRIMARY KEY (receipt_id, person_id)
);
ALTER TABLE public.otr_account_deletion_ledger_receipt_holds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.otr_account_deletion_ledger_receipt_holds
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT (receipt_id, trip_id) ON public.otr_account_deletion_ledger_receipt_holds TO service_role;
CREATE POLICY ledger_receipt_holds_service_lookup ON public.otr_account_deletion_ledger_receipt_holds
  FOR SELECT TO service_role USING (true);

CREATE FUNCTION public.otr_account_deletion_restrict_ledger_receipts(
  target_request uuid, target_trip uuid, target_person uuid, target_marker bigint, receipt_ids uuid[]
)
RETURNS integer LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  input_count integer;
  restricted_count integer;
BEGIN
  IF session_user <> 'postgres' OR current_user <> 'postgres'
    OR coalesce(cardinality(receipt_ids), 0) NOT BETWEEN 1 AND 1000
    OR NOT EXISTS (
      SELECT 1
      FROM public.otr_account_deletion_person_retirements p
      JOIN public.otr_account_deletion_requests r USING (request_id)
      JOIN public.otr_account_deletion_rehearsal a ON a.account_id = r.account_id
      JOIN public.ledger_changes m ON m.sequence = target_marker AND m.journey_id = p.trip_id
        AND m.entity_type = 'ACCOUNT_ERASURE'
      WHERE p.request_id = target_request AND p.trip_id = target_trip AND p.person_id = target_person
        AND p.transaction_id = txid_current() AND p.restricted_receipts = receipt_ids AND r.processing_at IS NOT NULL AND r.erasure_verified_at IS NULL
    )
  THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_LEDGER_HOLD_FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  SELECT count(DISTINCT i) INTO input_count FROM unnest(receipt_ids) i;
  IF input_count <> cardinality(receipt_ids) OR (
    SELECT count(*) FROM public.ledger_idempotency_keys j
    WHERE j.id = ANY(receipt_ids) AND j.journey_id = target_trip
      AND j.completed_at IS NOT NULL AND j.response_status IS NOT NULL
      AND j.response_body IS NOT NULL
  ) <> input_count
  THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_LEDGER_HOLD_SCOPE' USING ERRCODE = '42501';
  END IF;

  -- Legacy resolution history stores the reason on the original conflict.
  -- Verify the related receipts together, including a copied UPDATE result.
  IF EXISTS (
    WITH replay_groups AS (
      SELECT j.id AS resolution_id, u.id AS update_id, legacy.conflict_ids
      FROM public.ledger_idempotency_keys j
      LEFT JOIN public.ledger_idempotency_keys u ON u.journey_id = j.journey_id
        AND u.actor_user_id = j.actor_user_id AND u.command_type = 'UPDATE_EXPENSE'
        AND u.idempotency_key = 'resolve-' || md5(j.idempotency_key)
        AND u.payload_hash = j.payload_hash AND u.response_body = j.response_body
      CROSS JOIN LATERAL (
        SELECT coalesce(array_agg(r.conflict_id), ARRAY[]::uuid[]) AS conflict_ids
        FROM public.expense_conflict_resolutions r
        WHERE r.journey_id = j.journey_id AND r.actor_user_id = j.actor_user_id
          AND r.expense_id::text = j.response_body #>> '{entity,id}'
          AND r.resulting_expense_revision::text = j.response_body ->> 'revision'
          AND NOT EXISTS (
            SELECT 1 FROM public.expense_conflict_outcomes_v2 v WHERE v.conflict_id = r.conflict_id
          )
          AND ((u.id IS NOT NULL AND r.resolution IN ('KEEP_MINE','EDITED'))
            OR (r.resolution = 'KEEP_JOURNEY' AND EXISTS (
              SELECT 1 FROM public.expense_audit_events a
              WHERE a.id::text = j.response_body #>> '{entity,auditEvents,-1,id}'
                AND a.journey_id = r.journey_id AND a.expense_id = r.expense_id
                AND a.actor_user_id = j.actor_user_id AND a.event_type = 'CONFLICT_RESOLVED'
                AND a.metadata ->> 'conflictId' = r.conflict_id::text
            )))
      ) legacy
      WHERE j.journey_id = target_trip AND j.command_type = 'RESOLVE_EXPENSE_CONFLICT'
        AND j.response_status BETWEEN 200 AND 299
    )
    SELECT 1 FROM replay_groups g
    WHERE (g.resolution_id = ANY(receipt_ids) OR g.update_id = ANY(receipt_ids)
      OR g.conflict_ids && receipt_ids)
      AND (NOT (g.resolution_id = ANY(receipt_ids))
        OR (g.update_id IS NOT NULL AND NOT (g.update_id = ANY(receipt_ids)))
        OR cardinality(g.conflict_ids) = 0 OR NOT (g.conflict_ids <@ receipt_ids))
    UNION ALL
    SELECT 1 FROM public.expense_conflict_resolutions r
    WHERE r.journey_id = target_trip AND r.conflict_id = ANY(receipt_ids)
      AND NOT EXISTS (
        SELECT 1 FROM public.expense_conflict_outcomes_v2 v WHERE v.conflict_id = r.conflict_id
      )
      AND NOT EXISTS (
        SELECT 1 FROM replay_groups g WHERE r.conflict_id = ANY(g.conflict_ids)
      )
  ) THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_LEDGER_LEGACY_RESOLUTION_SCOPE' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.otr_account_deletion_ledger_receipt_holds (receipt_id, trip_id, person_id, marker_sequence)
  SELECT j.id, target_trip, target_person, target_marker
  FROM public.ledger_idempotency_keys j WHERE j.id = ANY(receipt_ids) AND j.journey_id = target_trip
  ON CONFLICT (receipt_id, person_id) DO NOTHING;
  GET DIAGNOSTICS restricted_count = ROW_COUNT;
  IF restricted_count <> input_count THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_LEDGER_HOLD_SCOPE' USING ERRCODE = '42501';
  END IF;
  RETURN restricted_count;
END;
$$;
REVOKE ALL ON FUNCTION public.otr_account_deletion_restrict_ledger_receipts(uuid, uuid, uuid, bigint, uuid[])
  FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
