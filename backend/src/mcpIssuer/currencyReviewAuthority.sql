-- Candidate only. Uses the Review v2 journey lock and the existing findings table.
BEGIN;

CREATE FUNCTION public.reconcile_ledger_deterministic_review(
  p_journey_id uuid, p_expense_revisions jsonb, p_members jsonb, p_findings jsonb
) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog AS $review$
DECLARE
  snapshot_matches boolean;
BEGIN
  IF p_journey_id IS NULL OR jsonb_typeof(p_expense_revisions) IS DISTINCT FROM 'object'
     OR jsonb_typeof(p_members) IS DISTINCT FROM 'object'
     OR jsonb_typeof(p_findings) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'INVALID_REVIEW_OBSERVATIONS' USING ERRCODE = '23514';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_journey_id::text, 192));

  -- Snapshot validation and both mutations must share the same statement view.
  WITH snapshot AS MATERIALIZED (
    SELECT
      (SELECT coalesce(jsonb_object_agg(e.id::text, e.revision), '{}'::jsonb)
       FROM public.expenses e WHERE e.journey_id = p_journey_id) = p_expense_revisions
      AND
      (SELECT coalesce(jsonb_object_agg(m.id::text, true), '{}'::jsonb)
       FROM public.journey_members m WHERE m.trip_id = p_journey_id) = p_members
      AND NOT EXISTS (
        SELECT 1 FROM jsonb_to_recordset(p_findings) AS f(expense_id uuid, entity_revision bigint)
        WHERE f.expense_id IS NULL OR f.entity_revision IS NULL
          OR p_expense_revisions->f.expense_id::text IS DISTINCT FROM to_jsonb(f.entity_revision)
      ) AS matches
  ), observations AS MATERIALIZED (
    SELECT * FROM jsonb_to_recordset(p_findings) AS f(
      id uuid, expense_id uuid, entity_revision bigint, finding_type text, evidence_codes text[]
    )
  ), stale AS (
    UPDATE public.ledger_review_findings f SET status = 'STALE'
    WHERE (SELECT matches FROM snapshot)
      AND f.journey_id = p_journey_id AND f.layer = 'DETERMINISTIC'
      AND f.status <> 'STALE'
      AND NOT EXISTS (
        SELECT 1 FROM observations o WHERE o.expense_id = f.expense_id
          AND o.entity_revision = f.entity_revision AND o.finding_type = f.finding_type
          AND o.evidence_codes = f.evidence_codes AND f.ruleset_version = 'ledger-validation-v1'
      )
  ), inserted AS (
    INSERT INTO public.ledger_review_findings(
      id, journey_id, expense_id, layer, finding_type, severity, evidence_codes,
      status, ruleset_version, entity_revision
    )
    SELECT id, p_journey_id, expense_id, 'DETERMINISTIC', finding_type, 'BLOCKING',
           evidence_codes, 'OPEN', 'ledger-validation-v1', entity_revision
      FROM observations WHERE (SELECT matches FROM snapshot)
    ON CONFLICT (id) DO NOTHING
  )
  SELECT matches INTO snapshot_matches FROM snapshot;

  IF NOT snapshot_matches THEN
    RAISE EXCEPTION 'REVIEW_SNAPSHOT_STALE' USING ERRCODE = 'PT409';
  END IF;
END;
$review$;
REVOKE ALL ON FUNCTION public.reconcile_ledger_deterministic_review(uuid,jsonb,jsonb,jsonb)
  FROM PUBLIC,anon,authenticated,otr_mcp_operation_approval_gateway,otr_mcp_expense_writer_gateway;
GRANT EXECUTE ON FUNCTION public.reconcile_ledger_deterministic_review(uuid,jsonb,jsonb,jsonb) TO service_role;

COMMIT;
