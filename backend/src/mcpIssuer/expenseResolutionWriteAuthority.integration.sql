-- Isolated fixture. Run after expenseWriteAuthority.integration.sql.
BEGIN;

DO $acl$
DECLARE
  candidate regprocedure := 'mcp_oauth_state.mcp_issuer_resolve_typed_expense(uuid,uuid,uuid,jsonb,text,bigint,jsonb,text,jsonb,jsonb,jsonb)'::regprocedure;
  original regprocedure := 'public.ledger_execute_expense_v2(uuid,uuid,uuid,jsonb,text,bigint,jsonb,text,jsonb,jsonb,jsonb)'::regprocedure;
  writer constant text := 'otr_mcp_expense_writer_gateway';
BEGIN
  IF has_function_privilege('anon', candidate, 'EXECUTE')
    OR has_function_privilege('authenticated', candidate, 'EXECUTE')
    OR has_function_privilege('service_role', candidate, 'EXECUTE')
    OR NOT has_function_privilege('service_role', original, 'EXECUTE')
    OR has_function_privilege(writer, original, 'EXECUTE')
    OR has_table_privilege(writer, 'public.expense_conflict_outcomes_v2', 'SELECT')
    OR NOT has_function_privilege(writer, candidate, 'EXECUTE')
  THEN RAISE EXCEPTION 'Candidate resolution ACL mismatch'; END IF;
END;
$acl$;

SELECT set_config('otr.test.resolve_response', response_body::text, true)
FROM public.ledger_idempotency_keys WHERE idempotency_key = '3f863376-9f42-403a-a016-f3d2cb560887'
  AND command_type = 'EXPENSE_COMMAND_V2'
\gset

SET SESSION AUTHORIZATION otr_mcp_expense_writer_gateway;

DO $conflict$
DECLARE
  actor constant uuid := '00000000-0000-4000-8000-000000000002';
  trip constant uuid := '10000000-0000-4000-8000-000000000001';
  expense constant uuid := '89000000-0000-4000-8000-000000000001';
  other_expense constant uuid := '89000000-0000-4000-8000-000000000010';
  other_create constant text := 'ff129fae-ef04-473e-9a65-09717bee2c21';
  original_command constant text := '357c6b94-4a00-47dc-81b6-d5c0cdc72742';
  first jsonb := current_setting('otr.test.resolve_response')::jsonb - 'receipt';
  other jsonb;
  stale jsonb;
BEGIN
  other := jsonb_set(jsonb_set(jsonb_set(jsonb_set(first,
    '{entity,id}',to_jsonb(other_expense)),
    '{entity,auditEvents,0,expenseId}',to_jsonb(other_expense)),
    '{entity,auditEvents,0,id}','"89000000-0000-4000-8000-000000000011"'),
    '{serverId}',to_jsonb(other_expense));
  PERFORM mcp_oauth_state.mcp_issuer_execute_typed_expense(
    actor,trip,other_expense,jsonb_build_object(
      'commandId',other_create,'idempotencyKey',other_create,'intentVersion',2,'intentSequence',1,
      'observedServerRevision',0,'patchOrIntent',jsonb_build_object('type','CREATE','expense',other->'entity')),
      null,0,null,'DIRECT',other,null
  );
  stale := mcp_oauth_state.mcp_issuer_execute_typed_expense(
    actor,trip,expense,jsonb_build_object(
      'commandId', original_command,'idempotencyKey',original_command,'intentVersion',2,'intentSequence',7,
      'observedServerRevision',0,'observedBase',null,'predecessorOperationId',null,
      'causalBaseReceipt',null,'boundExecutionRevision',0,'patchOrIntent','{"type":"DELETE"}'::jsonb),
      null,1,null,'CONFLICT',first,null
  );
  IF stale #>> '{error,code}' IS DISTINCT FROM 'REVISION_CONFLICT'
    OR stale #>> '{error,expenseId}' IS DISTINCT FROM expense::text
  THEN RAISE EXCEPTION 'Canonical typed conflict was not recorded'; END IF;
  PERFORM set_config('otr.test.original_conflict', stale::text, true);
END;
$conflict$;

RESET SESSION AUTHORIZATION;

SELECT set_config('otr.test.resolve_chain',
  public.ledger_expense_chain_v2('10000000-0000-4000-8000-000000000001','89000000-0000-4000-8000-000000000001')::text,
  true) AS chain
\gset

SET SESSION AUTHORIZATION otr_mcp_expense_writer_gateway;

DO $resolution$
DECLARE
  actor constant uuid := '00000000-0000-4000-8000-000000000002';
  outsider constant uuid := '00000000-0000-4000-8000-000000000009';
  trip constant uuid := '10000000-0000-4000-8000-000000000001';
  expense constant uuid := '89000000-0000-4000-8000-000000000001';
  other_expense constant uuid := '89000000-0000-4000-8000-000000000010';
  decision_key constant text := '67ea23e7-b85f-46df-9ed8-279a2bdc4072';
  first jsonb := current_setting('otr.test.resolve_response')::jsonb - 'receipt';
  conflict jsonb := current_setting('otr.test.original_conflict')::jsonb -> 'error';
  chain jsonb := current_setting('otr.test.resolve_chain')::jsonb;
  envelope jsonb := jsonb_set(conflict -> 'envelope', '{idempotencyKey}', to_jsonb(decision_key));
  decision jsonb := jsonb_build_object(
    'contractVersion',2,'choice','KEEP_SERVER','reason','Keep the reviewed server Expense',
    'commandId',conflict -> 'commandId','intentType',conflict -> 'commandType',
    'submittedIntent',conflict -> 'submittedIntent','observedBaseRevision',0,'currentServerRevision',1,
    'coveredConflictIds',jsonb_build_array(conflict -> 'conflictId'),'expectedChainDigest',chain -> 'chainDigest'
  );
  result jsonb;
  attempt record;
BEGIN
  FOR attempt IN SELECT * FROM (VALUES
    (actor, expense, decision || '{"currentServerRevision":2}'::jsonb, 'REVISION_CONFLICT'),
    (actor, expense, decision || jsonb_build_object('expectedChainDigest',repeat('a',64)), 'CONFLICT_CHAIN_DRIFT'),
    (outsider, expense, decision, 'TRIP_WRITE_FORBIDDEN'),
    (actor, expense, NULL::jsonb, 'INVALID_RESOLUTION_INTENT')
  ) AS v(actor, expense, decision, wanted_error)
  LOOP
    BEGIN
      PERFORM mcp_oauth_state.mcp_issuer_resolve_typed_expense(
        attempt.actor,trip,attempt.expense,envelope,decision->>'reason',1,null,'CONFLICT',first,null,attempt.decision
      );
      RAISE EXCEPTION 'Candidate accepted invalid resolution';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM <> attempt.wanted_error THEN RAISE; END IF;
    END;
  END LOOP;

  result := mcp_oauth_state.mcp_issuer_resolve_typed_expense(
    actor,trip,expense,envelope,decision->>'reason',1,null,'CONFLICT',first,null,decision
  );
  IF result #>> '{resolutionReceipt,disposition}' IS DISTINCT FROM 'KEPT_SERVER'
    OR result #>> '{resolutionReceipt,operationId}' IS DISTINCT FROM conflict ->> 'commandId'
    OR result #>> '{resolutionReceipt,idempotencyKey}' IS DISTINCT FROM decision_key
    OR result #>> '{resolutionReceipt,intentSequence}' IS DISTINCT FROM '7'
    OR result #>> '{canonical,id}' IS DISTINCT FROM expense::text
    OR result #>> '{canonical,revision}' IS DISTINCT FROM '1'
    OR result -> 'openConflictIds' IS DISTINCT FROM '[]'::jsonb
    OR result IS DISTINCT FROM mcp_oauth_state.mcp_issuer_resolve_typed_expense(
      actor,trip,expense,envelope,decision->>'reason',1,null,'CONFLICT',first,null,decision)
  THEN RAISE EXCEPTION 'Candidate resolution lost the original decision or exact replay'; END IF;
  BEGIN
    PERFORM mcp_oauth_state.mcp_issuer_resolve_typed_expense(
      actor,trip,other_expense,envelope,decision->>'reason',1,null,'CONFLICT',first,null,decision
    );
    RAISE EXCEPTION 'Candidate resolution replay accepted a different real Expense';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'IDEMPOTENCY_CONFLICT' THEN RAISE; END IF;
  END;
END;
$resolution$;

COMMIT;
RESET SESSION AUTHORIZATION;

DO $committed$
BEGIN
  IF (SELECT COUNT(*) FROM public.ledger_idempotency_keys
      WHERE command_type = 'RESOLVE_EXPENSE_CHAIN_V2' AND response_status = 200
        AND idempotency_key = '67ea23e7-b85f-46df-9ed8-279a2bdc4072') <> 1
    OR (SELECT COUNT(*) FROM public.expense_conflict_outcomes_v2 WHERE lifecycle = 'RESOLVED') <> 1
    OR (SELECT COUNT(*) FROM public.expense_audit_events
        WHERE event_type = 'CONFLICT_RESOLVED' AND expense_id = '89000000-0000-4000-8000-000000000001') <> 1
  THEN RAISE EXCEPTION 'Expected one durable original resolution receipt, closure and audit'; END IF;
END;
$committed$;
