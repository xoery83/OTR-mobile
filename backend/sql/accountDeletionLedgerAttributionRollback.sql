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
        AND encode(sha256(convert_to(pg_get_triggerdef(t.oid),'UTF8')),'hex')='a98a05f77e76ea3c0eeefc2608c36ab3618f0a9117d906492394c424c247ee14'
        AND t.tgfoid='public.otr_account_deletion_ledger_attribution_commit_guard()'::regprocedure)
    OR NOT EXISTS (SELECT 1 FROM pg_constraint c JOIN pg_attribute a ON a.attrelid=c.conrelid
      WHERE c.conrelid='public.otr_account_deletion_person_retirements'::regclass
        AND c.conname='otr_account_deletion_ledger_attribution_detachment_shape' AND c.convalidated
        AND a.attname='ledger_attribution_detachment' AND a.atttypid='jsonb'::regtype
        AND NOT a.attnotnull AND NOT a.atthasdef AND NOT a.attisdropped
        AND encode(sha256(convert_to(pg_get_constraintdef(c.oid),'UTF8')),'hex')='dff8ae883a7b6c0f7ccce0276dfdb24bee1a48397a439dbbc4196001b427b143')
    OR EXISTS (
      SELECT 1 FROM (VALUES
        ('public.ledger_guard_valuation_snapshot()'::regprocedure,'6864d02a2b39f95737086729483a60d8ed0a2795a2422e3ec6185cb0b9ba21c4','{postgres=X/postgres,service_role=X/postgres}'::aclitem[],'v'),
    ('public.ledger_record_change()'::regprocedure,'355dee90a8be942fa61a9e8b103d6e5681b3bf02230154c7d96382ce4ca9a43c','{postgres=X/postgres,service_role=X/postgres}'::aclitem[],'v'),
    ('public.ledger_reject_immutable_change()'::regprocedure,'a9a8cec7a3368d1b597b715e1bb9b38aa261be41fbfba5c536b3068fe4023520','{postgres=X/postgres,service_role=X/postgres}'::aclitem[],'v'),
    ('public.ledger_touch_revision()'::regprocedure,'a9e1de1f59a0fcc283bb630a0fee719e58014f431f0b3dcd30a95b13806fe743','{postgres=X/postgres,service_role=X/postgres}'::aclitem[],'v'),
    ('public.otr_account_deletion_detach_ledger_attribution(uuid,uuid,uuid,jsonb)'::regprocedure,'2f2c904b0feb0f4d72fc7f3f67ba111702448cf452b6c7d8ba6da0b5d5e8a1f3','{postgres=X/postgres}'::aclitem[],'v'),
    ('public.otr_account_deletion_keep_retired_claim_ids()'::regprocedure,'c5a1b86077ea328a20342e8534c5a8e1e4babd44da4fc5811b60285f2f93f3c8','{postgres=X/postgres}'::aclitem[],'v'),
    ('public.otr_account_deletion_ledger_attribution_commit_guard()'::regprocedure,'ada0c97e6b211283445ad13a98651affd0b37578bdf946570a9508f87106d90d','{postgres=X/postgres}'::aclitem[],'v'),
    ('public.otr_account_deletion_ledger_attribution_valid(oid,jsonb,jsonb)'::regprocedure,'eb5fc773effa80ef351cd543f45e84f1b4742c310dfbfc9ab6986b0efa6cad33','{postgres=X/postgres}'::aclitem[],'s')
      ) AS expected(routine, definition_sha, acl, volatility)
      WHERE NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid=expected.routine
        AND p.proowner='postgres'::regrole AND NOT p.prosecdef
        AND p.proacl=expected.acl AND p.provolatile::text=expected.volatility
        AND encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')=expected.definition_sha)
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
