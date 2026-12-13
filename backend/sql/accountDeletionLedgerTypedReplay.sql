-- Dormant. Requires the private Ledger hold registry before installation.
BEGIN;
SET LOCAL search_path = pg_catalog;

DO $patch$
DECLARE
  target record;
  definition text;
  anchor constant text := 'return existing.response_body;';
  hold_check constant text := $body$
    if exists (
      select 1 from public.otr_account_deletion_ledger_receipt_holds h
      where h.receipt_id = existing.id and h.trip_id = existing.journey_id
    ) then
      raise exception 'LEDGER_RECEIPT_RESTRICTED' using errcode = 'PT409';
    end if;
    return existing.response_body;
$body$;
BEGIN
  IF to_regclass('public.otr_account_deletion_ledger_receipt_holds') IS NULL THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_LEDGER_REPLAY_REGISTRY' USING ERRCODE = '55000';
  END IF;
  FOR target IN SELECT * FROM (VALUES
    ('public.ledger_replay_expense_v2(uuid,uuid,uuid,jsonb,text,jsonb)',
     '4cd22f40ea703b64a32f1b13c7a686e45482cff6a5b6eb25a7de2d22d98b9591'),
    ('public.ledger_execute_expense_v2(uuid,uuid,uuid,jsonb,text,bigint,jsonb,text,jsonb,jsonb,jsonb)',
     '11873a4ba37dd25017985faa88007301bf664c90ac0f7bbe073337f63eda85e2')
  ) AS pinned(signature, body_sha256)
  LOOP
    SELECT pg_get_functiondef(p.oid) INTO definition
    FROM pg_proc p
    WHERE p.oid = to_regprocedure(target.signature)
      AND p.prosecdef AND pg_get_userbyid(p.proowner) = 'postgres'
      AND p.proconfig = ARRAY['search_path=public']
      AND cardinality(p.proacl) = 2
      AND p.proacl @> ARRAY['postgres=X/postgres'::aclitem, 'service_role=X/postgres'::aclitem]
      AND encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') = target.body_sha256;
    IF definition IS NULL OR length(definition) - length(replace(definition, anchor, '')) <> length(anchor) THEN
      RAISE EXCEPTION 'ACCOUNT_DELETION_LEDGER_REPLAY_PREIMAGE' USING ERRCODE = '55000';
    END IF;
    EXECUTE replace(definition, anchor, hold_check);
  END LOOP;
END;
$patch$;
COMMIT;
