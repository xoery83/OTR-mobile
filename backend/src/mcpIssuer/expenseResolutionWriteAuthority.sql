-- Candidate typed chain resolution authority. Install after expenseWriteAuthority.sql.
BEGIN;

DO $precondition$
DECLARE
  canonical regprocedure := to_regprocedure(
    'public.ledger_execute_expense_v2(uuid,uuid,uuid,jsonb,text,bigint,jsonb,text,jsonb,jsonb,jsonb)'
  );
BEGIN
  IF current_user <> 'postgres'
    OR NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_proc
      WHERE oid = canonical AND prosecdef AND prorettype = 'jsonb'::regtype
        AND pg_catalog.pg_get_userbyid(proowner) = 'postgres'
    )
    OR to_regprocedure(
      'mcp_oauth_state.mcp_issuer_execute_typed_expense(uuid,uuid,uuid,jsonb,text,bigint,jsonb,text,jsonb,jsonb)'
    ) IS NULL
  THEN
    RAISE EXCEPTION 'MCP_EXPENSE_RESOLUTION_WRITER_PRECONDITION';
  END IF;
END;
$precondition$;

-- The admitted Backend lease has already locked the exact Grant and Consent.
CREATE FUNCTION mcp_oauth_state.mcp_issuer_resolve_typed_expense(
  p_actor uuid,
  p_trip uuid,
  p_expense uuid,
  p_envelope jsonb,
  p_reason text,
  p_prepared_revision bigint,
  p_historical_base jsonb,
  p_eligibility text,
  p_response_body jsonb,
  p_rate_snapshot jsonb,
  p_resolution jsonb
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  result jsonb;
BEGIN
  IF session_user <> 'otr_mcp_expense_writer_gateway' THEN
    RAISE EXCEPTION 'MCP_EXPENSE_WRITER_REQUIRED' USING ERRCODE = '42501';
  END IF;

  IF p_actor IS NULL OR p_trip IS NULL OR p_expense IS NULL
    OR (p_resolution -> 'contractVersion') IS DISTINCT FROM '2'::jsonb
    OR (p_resolution ->> 'intentType' IN ('UPDATE', 'APPLY_VALUATION', 'DELETE', 'RESTORE')) IS DISTINCT FROM TRUE
    OR p_resolution -> 'submittedIntent' IS DISTINCT FROM p_envelope -> 'patchOrIntent'
    OR p_resolution ->> 'commandId' IS DISTINCT FROM p_envelope ->> 'commandId'
  THEN
    RAISE EXCEPTION 'INVALID_RESOLUTION_INTENT';
  END IF;

  result := public.ledger_execute_expense_v2(
    p_actor, p_trip, p_expense, p_envelope, p_reason, p_prepared_revision,
    p_historical_base, p_eligibility, p_response_body, p_rate_snapshot, p_resolution
  );
  IF result #>> '{resolutionReceipt,expenseId}' IS DISTINCT FROM p_expense::text
    OR result #>> '{canonical,id}' IS DISTINCT FROM p_expense::text
    OR result #>> '{canonical,journeyId}' IS DISTINCT FROM p_trip::text
  THEN
    RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT';
  END IF;

  SET CONSTRAINTS
    public.expenses_validate_deferred,
    public.expense_participants_validate_deferred,
    public.expense_splits_validate_deferred,
    public.settlement_valuations_validate_deferred,
    public.expenses_stage5_rate_state,
    public.expense_splits_stage5_rate_state,
    public.valuations_stage5_rate_state
  IMMEDIATE;
  RETURN result;
END;
$function$;

REVOKE ALL ON FUNCTION mcp_oauth_state.mcp_issuer_resolve_typed_expense(
  uuid,uuid,uuid,jsonb,text,bigint,jsonb,text,jsonb,jsonb,jsonb
) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION mcp_oauth_state.mcp_issuer_resolve_typed_expense(
  uuid,uuid,uuid,jsonb,text,bigint,jsonb,text,jsonb,jsonb,jsonb
) TO otr_mcp_expense_writer_gateway;

COMMIT;
