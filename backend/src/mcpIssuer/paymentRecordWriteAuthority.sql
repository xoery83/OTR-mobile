-- Candidate Payment Record authority. Install after expenseWriteAuthority.sql.
BEGIN;

DO $precondition$
DECLARE
  canonical regprocedure := to_regprocedure(
    'public.ledger_add_payment_record_5_1(uuid,uuid,uuid,text,text,jsonb,jsonb)'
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
    RAISE EXCEPTION 'MCP_PAYMENT_RECORD_WRITER_PRECONDITION';
  END IF;
END;
$precondition$;

-- The owning Backend lease has already locked the exact Grant and Consent.
CREATE FUNCTION mcp_oauth_state.mcp_issuer_add_payment_record(
  p_actor uuid,
  p_trip uuid,
  p_expense uuid,
  p_idempotency_key text,
  p_payload_hash text,
  p_payment jsonb,
  p_response jsonb
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  expense_revision bigint;
  payer_member uuid;
  result jsonb;
BEGIN
  IF session_user <> 'otr_mcp_expense_writer_gateway' THEN
    RAISE EXCEPTION 'MCP_EXPENSE_WRITER_REQUIRED' USING ERRCODE = '42501';
  END IF;

  -- Preserve the canonical lock order and existing replay, including earlier Hosted records.
  PERFORM 1 FROM public.ledger_idempotency_keys
  WHERE actor_user_id = p_actor AND journey_id = p_trip
    AND command_type = 'ADD_PAYMENT_RECORD' AND idempotency_key = p_idempotency_key
  FOR UPDATE;
  IF NOT FOUND THEN
    SELECT e.revision, e.payer_member_id INTO expense_revision, payer_member
      FROM public.expenses AS e WHERE e.id = p_expense AND e.journey_id = p_trip FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'ENTITY_NOT_FOUND'; END IF;
    p_response := jsonb_set(
      jsonb_set(p_response, '{entity,expenseRevision}', to_jsonb(expense_revision)),
      '{entity,payerMemberId}', to_jsonb(payer_member)
    );
  END IF;

  result := public.ledger_add_payment_record_5_1(
    p_actor, p_trip, p_expense, p_idempotency_key, p_payload_hash, p_payment, p_response
  );
  IF NOT EXISTS (
    SELECT 1 FROM public.payment_records AS record
    WHERE record.id = (result #>> '{entity,id}')::uuid
      AND record.id::text = result->>'serverId'
      AND record.expense_id = p_expense AND record.journey_id = p_trip
      AND record.created_by = p_actor
      AND record.expense_revision::text = result #>> '{entity,expenseRevision}'
      AND record.payer_member_id::text = result #>> '{entity,payerMemberId}'
  )
  THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF;
  RETURN result;
END;
$function$;

REVOKE ALL ON FUNCTION mcp_oauth_state.mcp_issuer_add_payment_record(
  uuid,uuid,uuid,text,text,jsonb,jsonb
) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION mcp_oauth_state.mcp_issuer_add_payment_record(
  uuid,uuid,uuid,text,text,jsonb,jsonb
) TO otr_mcp_expense_writer_gateway;

COMMIT;
