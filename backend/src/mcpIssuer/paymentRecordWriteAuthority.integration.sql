-- Synthetic-only fixture. Requires original Ledger migrations and both
-- candidate Expense authority and committed typed Expense fixture in a disposable database.

BEGIN;

DO $acl$
DECLARE
  writer constant text := 'otr_mcp_expense_writer_gateway';
  entry_point regprocedure := 'mcp_oauth_state.mcp_issuer_add_payment_record(uuid,uuid,uuid,text,text,jsonb,jsonb)'::regprocedure;
  original regprocedure := 'public.ledger_add_payment_record_5_1(uuid,uuid,uuid,text,text,jsonb,jsonb)'::regprocedure;
BEGIN
  IF NOT has_function_privilege(writer, entry_point, 'EXECUTE')
    OR has_function_privilege(writer, original, 'EXECUTE')
    OR has_table_privilege(writer, 'public.payment_records', 'SELECT')
    OR has_table_privilege(writer, 'public.payment_records', 'INSERT')
    OR has_function_privilege('service_role', entry_point, 'EXECUTE')
    OR has_function_privilege('anon', entry_point, 'EXECUTE')
    OR has_function_privilege('authenticated', entry_point, 'EXECUTE')
    OR NOT has_function_privilege('service_role', original, 'EXECUTE')
  THEN
    RAISE EXCEPTION 'Candidate Payment Record ACL mismatch';
  END IF;
END;
$acl$;

SET SESSION AUTHORIZATION otr_mcp_expense_writer_gateway;
DO $commit_payment$
DECLARE
  actor constant uuid := '00000000-0000-4000-8000-000000000002';
  stranger constant uuid := '00000000-0000-4000-8000-000000000009';
  trip constant uuid := '10000000-0000-4000-8000-000000000001';
  expense constant uuid := '89000000-0000-4000-8000-000000000001';
  other_expense constant uuid := '89000000-0000-4000-8000-000000000009';
  payment_id constant uuid := 'bd56a735-e118-414f-adf7-5fdea900fa22';
  operation_key constant text := '56f41b05-5d27-47e8-9d89-50a2f49bb22e';
  payer constant uuid := '12000000-0000-4000-8000-000000000002';
  payment jsonb := jsonb_build_object(
    'localId', '4c6fdc20-228e-4399-83b0-fe72c7091652',
    'instrumentLabel', 'Synthetic debit card', 'authorization', null,
    'posted', jsonb_build_object('minor', 23100, 'currency', 'NZD', 'scale', 2),
    'authorizedAt', null, 'postedAt', '2026-07-12T00:05:00Z',
    'fee', jsonb_build_object('minor', 200, 'currency', 'NZD', 'scale', 2),
    'bankFxRate', '2.31', 'source', 'candidate fixture', 'notes', 'Synthetic posted cost',
    'supersedesPaymentRecordId', null
  );
  prepared jsonb := jsonb_build_object(
    'entity', (payment - 'localId') || jsonb_build_object('id', payment_id, 'expenseRevision', 1, 'payerMemberId', payer),
    'serverId', payment_id, 'revision', 1, 'updatedAt', '2026-07-12T00:10:00Z',
    'idempotentReplay', false
  );
  original jsonb;
  replay jsonb;
BEGIN
  BEGIN
    PERFORM mcp_oauth_state.mcp_issuer_add_payment_record(
      stranger, trip, expense, operation_key, repeat('a',64), payment, prepared
    );
    RAISE EXCEPTION 'Candidate Payment Record bypassed original ACL';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'TRIP_WRITE_FORBIDDEN' THEN RAISE; END IF;
  END;
  original := mcp_oauth_state.mcp_issuer_add_payment_record(
    actor, trip, expense, operation_key, repeat('a',64), payment,
    jsonb_set(jsonb_set(prepared, '{entity,expenseRevision}', '90'), '{entity,payerMemberId}', to_jsonb(stranger))
  );
  replay := mcp_oauth_state.mcp_issuer_add_payment_record(
    actor, trip, expense, operation_key, repeat('a',64), payment,
    jsonb_set(prepared, '{entity,id}', to_jsonb(gen_random_uuid()))
  );
  IF original IS DISTINCT FROM prepared
    OR replay IS DISTINCT FROM jsonb_set(original, '{idempotentReplay}', 'true')
  THEN
    RAISE EXCEPTION 'Candidate Payment Record replay did not return the original receipt';
  END IF;
  BEGIN
    PERFORM mcp_oauth_state.mcp_issuer_add_payment_record(
      actor, trip, other_expense, operation_key, repeat('a',64), payment, prepared
    );
    RAISE EXCEPTION 'Candidate Payment Record returned a different Expense receipt';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'IDEMPOTENCY_CONFLICT' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM mcp_oauth_state.mcp_issuer_add_payment_record(
      actor, trip, expense, operation_key, repeat('b',64), payment, prepared
    );
    RAISE EXCEPTION 'Candidate Payment Record reused a mismatched original operation';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'IDEMPOTENCY_CONFLICT' THEN RAISE; END IF;
  END;
END;
$commit_payment$;

COMMIT;
RESET SESSION AUTHORIZATION;
DO $readback$
BEGIN
  IF (SELECT COUNT(*) FROM public.payment_records
      WHERE expense_id = '89000000-0000-4000-8000-000000000001'
        AND id = 'bd56a735-e118-414f-adf7-5fdea900fa22'
        AND posted_amount_minor = 23100 AND posted_currency = 'NZD'
        AND expense_revision = 1 AND created_by = '00000000-0000-4000-8000-000000000002') <> 1
    OR (SELECT COUNT(*) FROM public.payment_records
      WHERE expense_id = '89000000-0000-4000-8000-000000000001') <> 1
    OR (SELECT COUNT(*) FROM public.ledger_idempotency_keys
      WHERE idempotency_key = '56f41b05-5d27-47e8-9d89-50a2f49bb22e'
        AND command_type = 'ADD_PAYMENT_RECORD' AND response_status = 201) <> 1
    OR (SELECT COUNT(*) FROM public.expense_audit_events
      WHERE expense_id = '89000000-0000-4000-8000-000000000001'
        AND event_type = 'PAYMENT_RECORD_ADDED') <> 1
  THEN
    RAISE EXCEPTION 'Candidate Payment Record did not commit one payment, one original receipt and one audit event';
  END IF;
END;
$readback$;
