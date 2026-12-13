BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='12s';
LOCK TABLE public.otr_account_deletion_person_retirements IN ACCESS EXCLUSIVE MODE;

DO $preimage$
BEGIN
  IF EXISTS (SELECT 1 FROM public.otr_account_deletion_person_retirements
    WHERE ledger_attribution_detachment IS NOT NULL)
    OR NOT EXISTS (SELECT 1 FROM pg_trigger t
      WHERE t.tgrelid='public.otr_account_deletion_person_retirements'::regclass
        AND t.tgname='account_deletion_ledger_attribution_commit_guard' AND t.tgenabled='O'
        AND t.tgdeferrable AND t.tginitdeferred
        AND t.tgfoid='public.otr_account_deletion_ledger_attribution_commit_guard()'::regprocedure)
    OR EXISTS (
      SELECT 1 FROM (VALUES
        ('public.ledger_guard_valuation_snapshot()'::regprocedure,'61e4ee83ca1a39871ea483bb15f187dfbb9e4ef9cc8a99ba93a095ac031ce01c'),
    ('public.ledger_record_change()'::regprocedure,'f77d6f84d27a10c493fde196e7104519276760af66d294d55f56ed65972104b0'),
    ('public.ledger_reject_immutable_change()'::regprocedure,'231e1f3ba3329b5cbf80cd2e91bee1d594cde5835a11e5483189720e77d956ab'),
    ('public.ledger_touch_revision()'::regprocedure,'684431e1620e0462b1c555801e1d42f16c86008ef7c38b7a6050435dbd4c4301'),
    ('public.otr_account_deletion_detach_ledger_attribution(uuid,uuid,uuid,jsonb)'::regprocedure,'7640bc638b503d4da999a86e7ba26fea87869a7bc1514992d23cfa0248709fc2'),
    ('public.otr_account_deletion_keep_retired_claim_ids()'::regprocedure,'544851de723aa110b293edbdc6c4cb2f673e588733fe805d92c48cbb4780cf81'),
    ('public.otr_account_deletion_ledger_attribution_commit_guard()'::regprocedure,'0a0ce1a01ddea3728aeaa1ff9ed4c2f70290b23ffb2bab5ceda3cb213b3af8bc'),
    ('public.otr_account_deletion_ledger_attribution_valid(oid,jsonb,jsonb)'::regprocedure,'536986456eed196e3897a224880c8517b34e6f46074b5c5828adea8fe9f65844')
      ) AS expected(routine, source_sha)
      WHERE NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid=expected.routine
        AND p.proowner='postgres'::regrole AND NOT p.prosecdef
        AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=expected.source_sha)
    ) THEN RAISE EXCEPTION 'ACCOUNT_DELETION_LEDGER_ATTRIBUTION_ROLLBACK_BLOCKED' USING ERRCODE='55000'; END IF;
END;
$preimage$;

CREATE OR REPLACE FUNCTION public.ledger_guard_valuation_snapshot()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  if tg_op = 'DELETE' or (to_jsonb(new) - 'is_active') <> (to_jsonb(old) - 'is_active')
    or not old.is_active or new.is_active then
    raise exception 'Settlement valuation snapshots are append-only' using errcode = '23514';
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.ledger_record_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  kind text := tg_argv[0];
  target_id uuid;
  target_journey uuid;
  target_revision bigint;
  tombstone boolean := false;
begin
  target_id := coalesce(
    (to_jsonb(new) ->> 'id')::uuid,
    (to_jsonb(old) ->> 'id')::uuid
  );
  target_journey := coalesce(
    (to_jsonb(new) ->> 'journey_id')::uuid,
    (to_jsonb(old) ->> 'journey_id')::uuid
  );
  target_revision := coalesce(
    (to_jsonb(new) ->> 'revision')::bigint,
    (to_jsonb(old) ->> 'revision')::bigint,
    1
  );
  if kind = 'EXPENSE' then
    tombstone := coalesce(to_jsonb(new) ->> 'business_status', to_jsonb(old) ->> 'business_status') = 'DELETED';
  end if;
  insert into public.ledger_changes(journey_id, entity_type, entity_id, revision, is_tombstone)
  values (target_journey, kind, target_id, target_revision, tombstone)
  on conflict (entity_type, entity_id, revision) do nothing;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.ledger_reject_immutable_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  raise exception '% is append-only', tg_table_name using errcode = '23514';
end;
$function$;

CREATE OR REPLACE FUNCTION public.ledger_touch_revision()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  new.updated_at := now();
  new.revision := old.revision + 1;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.otr_account_deletion_keep_retired_claim_ids()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF OLD.retired_invite_id IS NOT NULL THEN
    IF TG_OP = 'UPDATE' AND session_user = 'postgres' AND current_user = 'postgres'
      AND OLD.identity_detachment_transaction_id IS NULL
      AND NEW.identity_detachment_transaction_id = txid_current()
      AND OLD.claim_retirement_transaction_id <> txid_current()
      AND NEW.identity_detached_receipt_ids IS NOT NULL
      AND NEW.identity_detached_receipt_ids <@ OLD.restricted_receipts
      AND to_jsonb(NEW) - ARRAY['identity_detachment_transaction_id','identity_detached_receipt_ids']
        = to_jsonb(OLD) - ARRAY['identity_detachment_transaction_id','identity_detached_receipt_ids']
      AND EXISTS (
        SELECT 1 FROM public.otr_account_deletion_requests r
        JOIN public.otr_account_deletion_rehearsal a ON a.account_id = r.account_id
        WHERE r.request_id = OLD.request_id AND r.processing_at IS NOT NULL
          AND r.erasure_verified_at IS NULL
      )
    THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'ACCOUNT_DELETION_CLAIM_RESERVATION_IMMUTABLE' USING ERRCODE = '42501';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$function$;
DROP TRIGGER account_deletion_ledger_attribution_commit_guard ON public.otr_account_deletion_person_retirements;
DROP FUNCTION public.otr_account_deletion_detach_ledger_attribution(uuid,uuid,uuid,jsonb);
DROP FUNCTION public.otr_account_deletion_ledger_attribution_valid(oid,jsonb,jsonb);
DROP FUNCTION public.otr_account_deletion_ledger_attribution_commit_guard();
ALTER TABLE public.otr_account_deletion_person_retirements DROP COLUMN ledger_attribution_detachment;
COMMIT;
