BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='10s';
DO $change$
DECLARE
  target constant regprocedure := 'public.otr_account_deletion_detach_ledger_attribution(uuid,uuid,uuid,jsonb)'::regprocedure;
  anchor constant text := $anchor$    AND (
      p.claim_retirement_transaction_id IS NOT NULL
      OR public.otr_account_deletion_owner_retirement_matches(p.request_id,p.trip_id,p.person_id,r.account_id)
    )$anchor$;
  replacement constant text := $replacement$    AND p.claim_retirement_transaction_id IS NOT NULL$replacement$;
  definition text;
BEGIN
  IF session_user<>'postgres' OR current_user<>'postgres'
    OR current_setting('otr.auth.approved_project_ref',true) IS DISTINCT FROM 'tuqigdxrvrerfewsxqgm'
    OR current_setting('otr.account_deletion.owner_attribution_install',true) IS DISTINCT FROM 'OTR_SOLE_OWNER_LEDGER_ATTRIBUTION_EXACT_ROLLBACK'
  THEN RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_ATTRIBUTION_INSTALL_SCOPE' USING ERRCODE='42501'; END IF;

  LOCK TABLE public.trip_create_receipts,public.otr_account_deletion_person_retirements
    IN SHARE ROW EXCLUSIVE MODE;
  IF EXISTS (
    SELECT FROM public.otr_account_deletion_person_retirements p
    JOIN public.trip_create_receipts c ON (c.trip_id,c.retirement_request_id)=(p.trip_id,p.request_id)
    WHERE c.actor_account_id IS NULL AND p.ledger_attribution_detachment IS NOT NULL
  ) THEN RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_ATTRIBUTION_IN_USE' USING ERRCODE='55000'; END IF;
  IF NOT EXISTS (
    SELECT FROM pg_proc p
    WHERE p.oid=to_regprocedure('public.otr_account_deletion_owner_retirement_matches(uuid,uuid,uuid,uuid)')
      AND p.proowner='postgres'::regrole AND p.proacl=ARRAY['postgres=X/postgres'::aclitem]
      AND p.provolatile='s' AND NOT p.prosecdef AND p.proconfig=ARRAY['search_path=pg_catalog']
      AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='a8a237116b3a6cbc3b47f0a2496e54eb9cb5ecb97761a6a3c2b3bcc6a0b421f7'
  ) OR NOT EXISTS (
    SELECT FROM pg_proc p JOIN pg_trigger t ON t.tgfoid=p.oid
    WHERE p.oid='public.otr_account_deletion_ledger_attribution_commit_guard()'::regprocedure
      AND t.tgrelid='public.otr_account_deletion_person_retirements'::regclass
      AND t.tgname='account_deletion_ledger_attribution_commit_guard'
      AND t.tgdeferrable AND t.tginitdeferred AND t.tgenabled='O'
      AND encode(sha256(convert_to(pg_get_triggerdef(t.oid),'UTF8')),'hex')='a98a05f77e76ea3c0eeefc2608c36ab3618f0a9117d906492394c424c247ee14'
      AND p.proowner='postgres'::regrole AND p.proacl=ARRAY['postgres=X/postgres'::aclitem]
      AND encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')='ada0c97e6b211283445ad13a98651affd0b37578bdf946570a9508f87106d90d'
  ) THEN RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_ATTRIBUTION_DEPENDENCY' USING ERRCODE='55000'; END IF;

  SELECT pg_get_functiondef(p.oid) INTO definition FROM pg_proc p
  WHERE p.oid=target AND p.proowner='postgres'::regrole AND NOT p.prosecdef
    AND p.proacl=ARRAY['postgres=X/postgres'::aclitem] AND p.proconfig=ARRAY['search_path=pg_catalog']
    AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='7d48338d3745b39959c08042da7ca1782a4cedc39f762024ba0d2225eed451ca';
  IF definition IS NULL OR cardinality(string_to_array(definition,anchor))<>2
  THEN RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_ATTRIBUTION_PREIMAGE' USING ERRCODE='55000'; END IF;

  EXECUTE replace(definition,anchor,replacement);
  IF NOT EXISTS (
    SELECT FROM pg_proc p WHERE p.oid=target AND p.proowner='postgres'::regrole AND NOT p.prosecdef
      AND p.proacl=ARRAY['postgres=X/postgres'::aclitem] AND p.proconfig=ARRAY['search_path=pg_catalog']
      AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='3289d1761e2ce594770b96e2e5d7a4e090144f5faea2bd4c38ff117e61a27a8c'
  ) THEN RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_ATTRIBUTION_POSTIMAGE' USING ERRCODE='55000'; END IF;
  SELECT pg_get_functiondef(p.oid) INTO definition
  FROM pg_proc p JOIN pg_trigger t ON t.tgfoid=p.oid
  WHERE p.oid='public.otr_account_deletion_keep_retired_claim_ids()'::regprocedure
    AND p.proowner='postgres'::regrole AND NOT p.prosecdef
    AND p.proacl=ARRAY['postgres=X/postgres'::aclitem] AND p.proconfig=ARRAY['search_path=pg_catalog']
    AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='ec88d5ad7fdf64022e05c860c0953bf42ae1aefdf74dbf80a428e6db2abf1c27'
    AND t.tgrelid='public.otr_account_deletion_person_retirements'::regclass
    AND t.tgname='account_deletion_keep_retired_claim_ids' AND t.tgenabled='O'
    AND NOT t.tgisinternal AND t.tgtype=27 AND t.tgqual IS NULL AND t.tgnargs=0
    AND encode(sha256(convert_to(pg_get_triggerdef(t.oid),'UTF8')),'hex')='1964575d719bd97501f604645c83a6479eafae0fa070efcecbfc9aa47940e70f';
  IF definition IS NULL OR cardinality(string_to_array(definition,$old$    AND session_user = 'postgres' AND current_user = 'postgres'
    AND (
      OLD.retired_invite_id IS NOT NULL OR EXISTS (
        SELECT FROM public.otr_account_deletion_requests r
        WHERE r.request_id=OLD.request_id
          AND public.otr_account_deletion_owner_retirement_matches(OLD.request_id,OLD.trip_id,OLD.person_id,r.account_id)
      )
    )$old$))<>2
  THEN RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_ATTRIBUTION_WITNESS_PREIMAGE' USING ERRCODE='55000'; END IF;
  EXECUTE replace(definition,$old$    AND session_user = 'postgres' AND current_user = 'postgres'
    AND (
      OLD.retired_invite_id IS NOT NULL OR EXISTS (
        SELECT FROM public.otr_account_deletion_requests r
        WHERE r.request_id=OLD.request_id
          AND public.otr_account_deletion_owner_retirement_matches(OLD.request_id,OLD.trip_id,OLD.person_id,r.account_id)
      )
    )$old$,$new$    AND OLD.retired_invite_id IS NOT NULL AND session_user = 'postgres' AND current_user = 'postgres'$new$);
  IF NOT EXISTS (
    SELECT FROM pg_proc p WHERE p.oid='public.otr_account_deletion_keep_retired_claim_ids()'::regprocedure
      AND p.proowner='postgres'::regrole AND NOT p.prosecdef
      AND p.proacl=ARRAY['postgres=X/postgres'::aclitem] AND p.proconfig=ARRAY['search_path=pg_catalog']
      AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='544851de723aa110b293edbdc6c4cb2f673e588733fe805d92c48cbb4780cf81'
  ) THEN RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_ATTRIBUTION_WITNESS_POSTIMAGE' USING ERRCODE='55000'; END IF;
END;
$change$;
COMMIT;
