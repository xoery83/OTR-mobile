-- Synthetic-only PostgreSQL fixture. Apply after the original Ledger writer,
-- candidate state and identity-independent writer locks.
BEGIN;

INSERT INTO auth.users (id) VALUES
 ('00000000-0000-4000-8000-000000000001'),
 ('00000000-0000-4000-8000-000000000002'),
 ('00000000-0000-4000-8000-000000000009');
INSERT INTO public.profiles (id, display_name, account_role, preferred_language) VALUES
 ('00000000-0000-4000-8000-000000000001', 'Synthetic owner', 'free_user', 'en'),
 ('00000000-0000-4000-8000-000000000002', 'Synthetic member', 'free_user', 'en'),
 ('00000000-0000-4000-8000-000000000009', 'Synthetic outsider', 'free_user', 'en');
INSERT INTO public.trips (id, name, created_by) VALUES
 ('10000000-0000-4000-8000-000000000001', 'Candidate Expense fixture', '00000000-0000-4000-8000-000000000001');
INSERT INTO public.journey_members (id, trip_id, user_id, display_name, role, status, linked_at)
VALUES ('12000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001',
 '00000000-0000-4000-8000-000000000002', 'Synthetic member', 'group_member', 'linked', now());
INSERT INTO public.ledger_settings (journey_id, settlement_currency, settlement_scale, valuation_policy)
VALUES ('10000000-0000-4000-8000-000000000001', 'NZD', 2, 'REFERENCE_RATE') ON CONFLICT (journey_id) DO NOTHING;

SELECT set_config('otr.test.candidate_expense',
'{
 "entity":{"id":"89000000-0000-4000-8000-000000000001","journeyId":"10000000-0000-4000-8000-000000000001","creatorMemberId":"12000000-0000-4000-8000-000000000002","payerMemberId":"12000000-0000-4000-8000-000000000002","title":"Expense consistency isolated fixture","description":null,"category":"food","occurredAt":"2026-07-12T00:00:00Z","economicDate":"2026-07-12","original":{"minor":10000,"currency":"EUR","scale":2},"businessStatus":"RATE_REQUIRED","settlementParticipation":"EXCLUDED","revision":1,"deletedAt":null,"createdAt":"2026-07-12T00:00:00Z","updatedAt":"2026-07-12T00:00:00Z","participants":[{"memberId":"12000000-0000-4000-8000-000000000002","displayNameSnapshot":"Member","householdIdSnapshot":null}],"splits":[{"memberId":"12000000-0000-4000-8000-000000000002","method":"EQUAL_PERSON","originalMinor":10000,"settlementMinor":null,"weightUnits":null,"percentageUnits":null,"roundingAdjustmentMinor":0}],"valuation":null,"paymentRecords":[],"auditEvents":[{"id":"89000000-0000-4000-8000-000000000002","expenseId":"89000000-0000-4000-8000-000000000001","actorUserId":"00000000-0000-4000-8000-000000000002","actorMemberId":null,"eventType":"CREATED","reason":null,"changedGroups":["FINANCIAL_CORE"],"revision":1,"createdAt":"2026-07-12T00:00:00Z"}]},"serverId":"89000000-0000-4000-8000-000000000001","revision":1,"updatedAt":"2026-07-12T00:00:00Z","idempotentReplay":false
}'::jsonb::text, true) AS fixture_response
\gset

DO $assert_acl$
DECLARE
  entry_point regprocedure := 'mcp_oauth_state.mcp_issuer_execute_typed_expense_with_evidence(uuid,uuid,uuid,jsonb,text,bigint,jsonb,text,jsonb,jsonb)'::regprocedure;
  original regprocedure := 'public.ledger_execute_expense_v2(uuid,uuid,uuid,jsonb,text,bigint,jsonb,text,jsonb,jsonb,jsonb)'::regprocedure;
  writer constant text := 'otr_mcp_expense_writer_gateway';
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = writer
      AND (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
  )
    OR has_function_privilege('anon', entry_point, 'EXECUTE')
    OR has_function_privilege('authenticated', entry_point, 'EXECUTE')
    OR has_function_privilege('service_role', entry_point, 'EXECUTE')
    OR NOT has_function_privilege('service_role', original, 'EXECUTE')
    OR has_function_privilege(writer, original, 'EXECUTE')
    OR has_table_privilege(writer, 'public.expenses', 'SELECT')
    OR has_table_privilege(writer, 'public.expenses', 'INSERT')
    OR has_table_privilege(writer, 'mcp_oauth_state.artifacts', 'SELECT')
    OR NOT has_function_privilege(writer, entry_point, 'EXECUTE')
    OR NOT has_function_privilege(writer,
      'mcp_oauth_state.mcp_issuer_lock_write_binding(text,text,uuid,text,text,uuid,text,uuid,uuid,text,text,bigint,bigint,bigint,bigint)',
      'EXECUTE')
    OR NOT has_function_privilege(writer,
      'mcp_oauth_state.mcp_issuer_lock_write_consent(text,uuid,text,uuid,uuid,text,text,text)',
      'EXECUTE')
  THEN
    RAISE EXCEPTION 'Candidate Expense writer ACL mismatch';
  END IF;
END;
$assert_acl$;

SET SESSION AUTHORIZATION otr_mcp_expense_writer_gateway;

DO $assert_delegate$
DECLARE
  actor constant uuid := '00000000-0000-4000-8000-000000000002';
  stranger constant uuid := '00000000-0000-4000-8000-000000000009';
  trip constant uuid := '10000000-0000-4000-8000-000000000001';
  expense constant uuid := '89000000-0000-4000-8000-000000000001';
  command constant text := '3f863376-9f42-403a-a016-f3d2cb560887';
  prepared jsonb := current_setting('otr.test.candidate_expense')::jsonb;
  envelope jsonb := jsonb_build_object(
    'commandId', command, 'intentVersion', 2, 'intentSequence', 1, 'predecessorOperationId', null,
    'observedServerRevision', 0, 'observedBase', null,
    'patchOrIntent', jsonb_build_object('type', 'CREATE', 'expense', prepared->'entity'),
    'causalBaseReceipt', null, 'boundExecutionRevision', 0, 'idempotencyKey', command
  );
  result jsonb;
  replay jsonb;
  previous_candidate_replay jsonb;
  equivalent jsonb;
BEGIN
  IF session_user <> 'otr_mcp_expense_writer_gateway' THEN
    RAISE EXCEPTION 'Fixture did not use the dedicated Expense gateway session';
  END IF;
  BEGIN
    PERFORM mcp_oauth_state.mcp_issuer_execute_typed_expense_with_evidence(
      stranger, trip, expense, envelope, 'Synthetic actor denial', 0,
      NULL, 'DIRECT', prepared, NULL
    );
    RAISE EXCEPTION 'Candidate Expense bypassed original membership ACL';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'TRIP_WRITE_FORBIDDEN' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM mcp_oauth_state.mcp_issuer_execute_typed_expense_with_evidence(
      actor, trip, expense, jsonb_set(envelope, '{patchOrIntent,type}', '"RESOLVE"'),
      'Synthetic scope denial', 0, NULL, 'DIRECT', prepared, NULL
    );
    RAISE EXCEPTION 'Unqualified candidate intent was accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'INVALID_TYPED_COMMAND' THEN RAISE; END IF;
  END;

  result := mcp_oauth_state.mcp_issuer_execute_typed_expense_with_evidence(
    actor, trip, expense, envelope, 'Synthetic Expense CREATE', 0, NULL, 'DIRECT', prepared, NULL
  );
  replay := mcp_oauth_state.mcp_issuer_execute_typed_expense_with_evidence(
    actor, trip, expense, envelope, 'Synthetic Expense CREATE', 0, NULL, 'DIRECT', prepared, NULL
  );
  previous_candidate_replay := mcp_oauth_state.mcp_issuer_execute_typed_expense(
    actor, trip, expense, envelope, 'Synthetic Expense CREATE', 0, NULL, 'DIRECT', prepared, NULL
  );
  IF result #>> '{data,receipt,operationId}' IS DISTINCT FROM command
    OR result #>> '{data,receipt,expenseId}' IS DISTINCT FROM expense::text
    OR result #>> '{data,receipt,disposition}' IS DISTINCT FROM 'APPLIED'
    OR result -> 'freshBusinessMutation' IS DISTINCT FROM 'true'::jsonb
    OR replay -> 'freshBusinessMutation' IS DISTINCT FROM 'false'::jsonb
    OR replay -> 'data' IS DISTINCT FROM result -> 'data'
    OR previous_candidate_replay IS DISTINCT FROM result -> 'data'
  THEN
    RAISE EXCEPTION 'Candidate Expense receipt or replay mismatch';
  END IF;

  equivalent := mcp_oauth_state.mcp_issuer_execute_typed_expense_with_evidence(
    actor, trip, expense, envelope || jsonb_build_object(
      'commandId', 'synthetic-equivalent-operation', 'idempotencyKey', 'synthetic-equivalent-operation',
      'observedServerRevision', 1, 'boundExecutionRevision', 1,
      'patchOrIntent', jsonb_build_object('type', 'UPDATE', 'patch', jsonb_build_object(
        'descriptive', jsonb_build_object('title', prepared #>> '{entity,title}')))
    ), NULL, 1, NULL, 'EQUIVALENT', result -> 'data', NULL
  );
  IF equivalent #>> '{data,receipt,operationId}' IS DISTINCT FROM 'synthetic-equivalent-operation'
    OR equivalent #>> '{data,receipt,canonicalRevision}' IS DISTINCT FROM '1'
    OR equivalent -> 'freshBusinessMutation' IS DISTINCT FROM 'false'::jsonb
  THEN
    RAISE EXCEPTION 'Equivalent intent produced new business mutation evidence';
  END IF;
END;
$assert_delegate$;

COMMIT;
RESET SESSION AUTHORIZATION;
DO $assert_one$
BEGIN
  IF (SELECT COUNT(*) FROM public.expenses WHERE id = '89000000-0000-4000-8000-000000000001') <> 1
    OR (SELECT COUNT(*) FROM public.ledger_idempotency_keys WHERE idempotency_key = '3f863376-9f42-403a-a016-f3d2cb560887') <> 1
  THEN
    RAISE EXCEPTION 'Candidate Expense replay created duplicate persisted rows';
  END IF;
END;
$assert_one$;
