-- Candidate-only additive authority. Install after expenseWriteAuthority.sql.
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
        -- Canonical typed writer after the 20260930000100 participation fix.
        AND md5(prosrc) = 'a54d367c3a3d09ce6a06f437d994b1c5'
    )
    OR NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_proc
      WHERE oid = to_regprocedure(
        'mcp_oauth_state.mcp_issuer_execute_typed_expense(uuid,uuid,uuid,jsonb,text,bigint,jsonb,text,jsonb,jsonb)'
      ) AND prosecdef AND prorettype = 'jsonb'::regtype
        AND pg_catalog.pg_get_userbyid(proowner) = 'postgres'
    )
  THEN
    RAISE EXCEPTION 'MCP_EXPENSE_COMMIT_EVIDENCE_PRECONDITION';
  END IF;
END;
$precondition$;

CREATE FUNCTION mcp_oauth_state.mcp_issuer_execute_typed_expense_with_evidence(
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
  operation_key text := p_envelope ->> 'idempotencyKey';
  existing_receipt boolean;
BEGIN
  IF session_user <> 'otr_mcp_expense_writer_gateway' THEN
    RAISE EXCEPTION 'MCP_EXPENSE_WRITER_REQUIRED' USING ERRCODE = '42501';
  END IF;

  IF p_actor IS NULL OR p_trip IS NULL OR operation_key IS NULL THEN
    RAISE EXCEPTION 'INVALID_TYPED_COMMAND';
  END IF;

  -- Match the ordinary Ledger writer's lock, including concurrent calls from
  -- Native, so only the winning request can claim a new business revision.
  PERFORM pg_advisory_xact_lock(hashtextextended(
    p_actor::text || p_trip::text || 'EXPENSE_COMMAND_V2' || operation_key, 0
  ));
  SELECT EXISTS (
    SELECT 1 FROM public.ledger_idempotency_keys
    WHERE actor_user_id = p_actor AND journey_id = p_trip
      AND command_type = 'EXPENSE_COMMAND_V2' AND idempotency_key = operation_key
  ) INTO existing_receipt;

  result := mcp_oauth_state.mcp_issuer_execute_typed_expense(
    p_actor, p_trip, p_expense, p_envelope, p_reason, p_prepared_revision,
    p_historical_base, p_eligibility, p_response_body, p_rate_snapshot
  );

  RETURN jsonb_build_object(
    'data', result,
    'freshBusinessMutation', NOT existing_receipt
      AND COALESCE((result #>> '{receipt,canonicalRevision}')::bigint > p_prepared_revision, false)
  );
END;
$function$;

REVOKE ALL ON FUNCTION mcp_oauth_state.mcp_issuer_execute_typed_expense_with_evidence(
  uuid,uuid,uuid,jsonb,text,bigint,jsonb,text,jsonb,jsonb
) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION mcp_oauth_state.mcp_issuer_execute_typed_expense_with_evidence(
  uuid,uuid,uuid,jsonb,text,bigint,jsonb,text,jsonb,jsonb
) TO otr_mcp_expense_writer_gateway;

COMMIT;
