-- Dormant. Requires the private Ledger hold registry before installation.
BEGIN;
SET LOCAL search_path = pg_catalog;

DO $patch$
DECLARE
  target record;
  definition text;
  replay_body constant text := 'return existing.response_body;';
  legacy_body constant text := $$return jsonb_set(existing.response_body, '{idempotentReplay}', 'true'::jsonb);$$;
  hold_check constant text := $body$
    if exists (
      select 1 from public.otr_account_deletion_ledger_receipt_holds h
      where h.receipt_id = existing.id and h.trip_id = existing.journey_id
    ) then
      raise exception 'LEDGER_RECEIPT_RESTRICTED' using errcode = 'PT409';
    end if;
$body$;
BEGIN
  IF to_regclass('public.otr_account_deletion_ledger_receipt_holds') IS NULL THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_LEDGER_REPLAY_REGISTRY' USING ERRCODE = '55000';
  END IF;
  FOR target IN SELECT * FROM (VALUES
    ('public.ledger_replay_expense_v2(uuid,uuid,uuid,jsonb,text,jsonb)',
     '4cd22f40ea703b64a32f1b13c7a686e45482cff6a5b6eb25a7de2d22d98b9591', replay_body, true),
    ('public.ledger_execute_expense_v2(uuid,uuid,uuid,jsonb,text,bigint,jsonb,text,jsonb,jsonb,jsonb)',
     '11873a4ba37dd25017985faa88007301bf664c90ac0f7bbe073337f63eda85e2', replay_body, true),
    ('public.ledger_create_expense_4a_pre_settlement_participation(uuid,uuid,text,text,jsonb)',
     '4221c12d5b06d9671f2f5dea5d9634054df7af11c00d169e950ae096707a8000', legacy_body, true),
    ('public.ledger_mutate_expense_4b_pre_settlement_participation(uuid,uuid,uuid,text,bigint,text,text,text,jsonb)',
     '7cb106816814bb97392a0861544636aef44247c36ce5433798888889116420b7', legacy_body, true),
    ('public.ledger_resolve_expense_conflict_4c_pre_v2(uuid,uuid,uuid,uuid,bigint,text,jsonb,text,text,text,jsonb)',
     'e82c7b7910872ef37c39cfe82969678ad9842f0a3bf51126666dcc870efc6b80', legacy_body, false),
    ('public.ledger_record_conflict_4c_pre_v2(uuid,uuid,uuid,text,text,text,jsonb)',
     'c8077ad8072a68577299da613da6eab0fa7a5ba05dcf34a3e6d6c52e97f585e3', replay_body, false),
    ('public.ledger_complete_expense_economic_date_v1(uuid,uuid,uuid,bigint,date,text,text,text,jsonb)',
     'd8270486f492262de86a9615d4b545f39cc9c55fea332ca88dc7a074b879af14', legacy_body, true),
    ('public.ledger_apply_valuation_5_1_unprotected(uuid,uuid,uuid,text,text,jsonb,jsonb,jsonb)',
     '1cbfc5aa6bf05558e8db833909e547f1ab31fa3533cdf31a7a926d391b47b91d', legacy_body, false)
  ) AS pinned(signature, body_sha256, anchor, service_role_granted)
  LOOP
    SELECT pg_get_functiondef(p.oid) INTO definition
    FROM pg_proc p
    WHERE p.oid = to_regprocedure(target.signature)
      AND p.prosecdef AND pg_get_userbyid(p.proowner) = 'postgres'
      AND p.proconfig = ARRAY['search_path=public']
      AND cardinality(p.proacl) = CASE WHEN target.service_role_granted THEN 2 ELSE 1 END
      AND p.proacl @> ARRAY['postgres=X/postgres'::aclitem]
      AND (NOT target.service_role_granted OR p.proacl @> ARRAY['service_role=X/postgres'::aclitem])
      AND encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') = target.body_sha256;
    IF definition IS NULL OR length(definition) - length(replace(definition, target.anchor, '')) <> length(target.anchor) THEN
      RAISE EXCEPTION 'ACCOUNT_DELETION_LEDGER_REPLAY_PREIMAGE' USING ERRCODE = '55000';
    END IF;
    EXECUTE replace(definition, target.anchor, hold_check || '    ' || target.anchor);
  END LOOP;
END;
$patch$;
COMMIT;
