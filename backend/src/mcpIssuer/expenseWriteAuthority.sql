-- Candidate-only supplemental authority. Install after the original Ledger
-- expense writer and candidate writeAuthority.sql in the isolated database.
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
      'mcp_oauth_state.mcp_issuer_lock_write_binding(text,text,uuid,text,text,uuid,text,uuid,uuid,text,text,bigint,bigint,bigint,bigint)'
    ) IS NULL
    OR to_regprocedure(
      'mcp_oauth_state.mcp_issuer_lock_write_consent(text,uuid,text,uuid,uuid,text,text,text)'
    ) IS NULL
  THEN
    RAISE EXCEPTION 'MCP_EXPENSE_WRITER_PRECONDITION';
  END IF;
END;
$precondition$;

CREATE ROLE otr_mcp_expense_writer_gateway
  NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;

-- Only the owning Backend transaction has this credential. It locks the live
-- Grant and Consent on the same lease before calling the bounded delegate.
CREATE FUNCTION mcp_oauth_state.mcp_issuer_execute_typed_expense(
  p_actor uuid,
  p_trip uuid,
  p_expense uuid,
  p_envelope jsonb,
  p_reason text,
  p_prepared_revision bigint,
  p_historical_base jsonb,
  p_eligibility text,
  p_response_body jsonb,
  p_rate_snapshot jsonb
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
    OR (p_envelope #>> '{patchOrIntent,type}' IN (
      'CREATE', 'UPDATE', 'DELETE', 'RESTORE', 'APPLY_VALUATION'
    )) IS DISTINCT FROM TRUE
  THEN
    RAISE EXCEPTION 'INVALID_TYPED_COMMAND';
  END IF;

  result := public.ledger_execute_expense_v2(
    p_actor, p_trip, p_expense, p_envelope, p_reason, p_prepared_revision,
    p_historical_base, p_eligibility, p_response_body, p_rate_snapshot, NULL::jsonb
  );

  -- Run the canonical deferred Expense checks with the writer's existing DB
  -- privileges, after all Ledger updates and before returning to the scoped login.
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

REVOKE ALL ON FUNCTION mcp_oauth_state.mcp_issuer_execute_typed_expense(
  uuid,uuid,uuid,jsonb,text,bigint,jsonb,text,jsonb,jsonb
) FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SCHEMA mcp_oauth_state TO otr_mcp_expense_writer_gateway;
GRANT EXECUTE ON FUNCTION
  mcp_oauth_state.mcp_issuer_execute_typed_expense(uuid,uuid,uuid,jsonb,text,bigint,jsonb,text,jsonb,jsonb),
  mcp_oauth_state.mcp_issuer_lock_write_binding(text,text,uuid,text,text,uuid,text,uuid,uuid,text,text,bigint,bigint,bigint,bigint),
  mcp_oauth_state.mcp_issuer_lock_write_consent(text,uuid,text,uuid,uuid,text,text,text)
TO otr_mcp_expense_writer_gateway;

COMMIT;
