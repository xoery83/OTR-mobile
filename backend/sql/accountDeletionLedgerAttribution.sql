BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='12s';

DO $target_catalogue$
BEGIN
  IF (SELECT count(*) FROM pg_trigger t WHERE NOT t.tgisinternal AND (t.tgtype & 16)<>0
     AND t.tgrelid IN ('public.expenses'::regclass,'public.expense_audit_events'::regclass,'public.settlement_valuation_snapshots'::regclass)) <> 15
    OR EXISTS (SELECT 1 FROM (VALUES
    ('public.expense_audit_events','expense_audit_events_immutable','public.ledger_reject_immutable_change()','0fe725c55162842ec3cf2caa1644da0ad0545bf7dbab5cee0b7dfbe9262b1157','415b50dca339086fe3a1ffcd628f828bbe4df6ced655ac276096e117a96ba702'),
    ('public.expense_audit_events','ledger_account_deletion_history_guard','public.otr_account_deletion_guard_ledger_history()','4e06c30b769eb3221960ef7d18bcbc134e3480d7bf0accc0a0ca2ea2b6548ffa','ef6975600a868fe45e5ed6dd94b5a67f43bea4f5b321c308b19c62e155ff6346'),
    ('public.expenses','expenses_adjustment_lineage_lock_7_2b','public.ledger_lock_adjustment_lineage_7_2b()','a3fd4b0dc203d35b5914db2bdd87b7b37a25dd19d0bfb3492c80c9ffd581d3a6','b91547c31bd7396822dd8fc443e4c6c9ab64a664f44111b1e6bcfa22ebc662e3'),
    ('public.expenses','expenses_change','public.ledger_record_change()','300ebade0117021ff458cbc15b48a9849f3763e09afb9e1412756b9125c62e0d','d63ca42fdaff8501ff1acf46d1ea35e60ecc1399125838a303d8f0929e10cc48'),
    ('public.expenses','expenses_currency_serialize','public.ledger_currency_serialize_input()','b2bc81049fade5a42d9756c9f600888c559fe2b785935af5d446aa9ddfb488ca','b314d0dea71f3412864023a66c20e32a664e55247ad080424b88f3d3cc3acafd'),
    ('public.expenses','expenses_economic_date','public.ledger_apply_economic_date()','5142e523b84ddb5110fbc2b12d41f42458a026eb30827196134c7c1802d162cf','90f9af11083972306ad99eb9c1a3acdb12a0bc506046ccde29a5a238fab8da35'),
    ('public.expenses','expenses_finalized_input_guard','public.ledger_guard_finalized_expense_mutation()','8810799c1ac6af384392adfe942a1bb656e222e12da747f266ca9219b8a41714','a48d83fbd181e4b5cac395e5a1f8d6cddda57b444e7a79c902a65eb265b26c0e'),
    ('public.expenses','expenses_settlement_participation','public.ledger_apply_settlement_participation()','2de57a0c820e494d6fe134e9b691e585c5c02cdfdd9f7af59c5542ced2772336','e048a4c18683daa473b22f68c40293f660c5d758a4978e5d3e62a4519396e4fd'),
    ('public.expenses','expenses_stage5_rate_state','public.ledger_validate_rate_required_trigger()','8fed3eedfc6fb0b9952d07307be01e4dcbfdc9e6bfa76c3fafc79d17edabbe4b','fb60ba627816744bcf08b270a5d3bae9d08288fd944392ffe42178f6a2a6002f'),
    ('public.expenses','expenses_stale_corrections','public.ledger_stale_corrections_after_expense_update()','998e665161d3b66a64f31c2da702a47c40a311e0e0bf64cd7b86bd90ca56337b','5c4c6d344e333c8df309b89736f523ffa722fbfbfcf8dd576f6a6435a508018b'),
    ('public.expenses','expenses_touch_revision','public.ledger_touch_revision()','b00bff38810ef4661c127a57e5ef11e2d4ceb42b31c29c70eee02e76021cc5c7','8f8e5eba5796fb3d009682cf163182b8b9cf859703001b903e6d477b96c7140f'),
    ('public.expenses','expenses_validate_deferred','public.ledger_validate_expense_trigger()','e96924fa58ea1d98db2425b78999fbadc958be9265936c417b56e43b17323ef7','10a73ee7a9008b8183f39d02f9d57003c4eace653da02810f5e29ea1675c9309'),
    ('public.expenses','trip_lifecycle_business_guard','public.trip_lifecycle_business_guard()','895ddd0e5df9842dd58172626ca0b99e4d1b9a2d1b211597dca070faf8f5529c','2eb4e79cd58db088faf9937fd63b706775cc9d1f2cabb69c567a3e2b9c378771'),
    ('public.settlement_valuation_snapshots','settlement_valuations_immutable','public.ledger_guard_valuation_snapshot()','c25daa77375a4a4dfc311d9e6a5cf1127ddbe047a677a88b2499947c544a9d72','e4428383263e90eaa32a372e9916bcaab4696e513260b9cde3c77ad4ec783fd5'),
    ('public.settlement_valuation_snapshots','valuations_stage5_rate_state','public.ledger_validate_rate_required_trigger()','8fed3eedfc6fb0b9952d07307be01e4dcbfdc9e6bfa76c3fafc79d17edabbe4b','8637e1636431803a479eb3cc016382e1e0191d37a5d432ce782ec0cf985593ef')
    ) AS e(relation_name,trigger_name,routine,body_sha,trigger_sha)
    WHERE NOT EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_proc f ON t.tgfoid=f.oid
      WHERE t.tgrelid=to_regclass(e.relation_name) AND t.tgname=e.trigger_name
        AND t.tgfoid=to_regprocedure(e.routine) AND t.tgenabled='O'
        AND encode(sha256(convert_to(pg_get_triggerdef(t.oid),'UTF8')),'hex')=e.trigger_sha
        AND encode(sha256(convert_to(f.prosrc,'UTF8')),'hex')=e.body_sha))
    OR EXISTS (SELECT 1 FROM (VALUES
    ('public.ledger_validate_expense(uuid)','c09a73ea5721d02d0690b71b4838d746b31574087721276cb87ed182bccc7c2d'),
    ('public.ledger_validate_rate_required(uuid)','162f426757f43dc8e96b03a52f30632a0d97ee8033b441164c005dab672935a0')
    ) AS e(routine,definition_sha)
    WHERE encode(sha256(convert_to(pg_get_functiondef(to_regprocedure(e.routine)),'UTF8')),'hex') IS DISTINCT FROM e.definition_sha)
  THEN RAISE EXCEPTION 'ACCOUNT_DELETION_LEDGER_ATTRIBUTION_CATALOGUE_PREIMAGE' USING ERRCODE='55000'; END IF;
END;
$target_catalogue$;

-- Draft candidate for integration with the existing retirement phase journal.
ALTER TABLE public.otr_account_deletion_person_retirements
  ADD COLUMN ledger_attribution_detachment jsonb,
  ADD CONSTRAINT otr_account_deletion_ledger_attribution_detachment_shape CHECK (
    ledger_attribution_detachment IS NULL OR (
      identity_detachment_transaction_id IS NOT NULL
      AND jsonb_typeof(ledger_attribution_detachment) = 'object'
      AND jsonb_typeof(ledger_attribution_detachment -> 'transactionId') = 'number'
      AND jsonb_typeof(ledger_attribution_detachment -> 'markerId') = 'string'
      AND jsonb_typeof(ledger_attribution_detachment -> 'rows') = 'object'
      AND ledger_attribution_detachment - ARRAY['transactionId','markerId','rows'] = '{}'::jsonb
    ) IS TRUE
  );

CREATE FUNCTION public.otr_account_deletion_ledger_attribution_valid(
  relation_id oid, before_row jsonb, after_row jsonb
) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE
  relation_key text;
  row_id text := before_row->>'id';
  target_trip uuid := (before_row->>'journey_id')::uuid;
  candidate record;
  fields text[];
  field_name text;
  patched jsonb;
BEGIN
  IF session_user <> 'postgres' OR current_user <> 'postgres' THEN RETURN false; END IF;
  CASE relation_id
    WHEN 'public.expenses'::regclass THEN
      relation_key := 'expenses';
      fields := ARRAY['created_by_user_id','updated_by_user_id'];
    WHEN 'public.expense_audit_events'::regclass THEN
      relation_key := 'expense_audit_events';
      fields := ARRAY['actor_user_id'];
    WHEN 'public.settlement_valuation_snapshots'::regclass THEN
      relation_key := 'settlement_valuation_snapshots';
      fields := ARRAY['created_by'];
    ELSE RETURN false;
  END CASE;
  FOR candidate IN
    SELECT r.account_id, p.ledger_attribution_detachment #>> ARRAY['rows',relation_key,row_id] AS expected
    FROM public.otr_account_deletion_person_retirements p
    JOIN public.otr_account_deletion_requests r USING (request_id)
    JOIN public.otr_account_deletion_rehearsal a ON a.account_id = r.account_id
    JOIN public.journey_members m ON m.id = p.person_id AND m.trip_id = p.trip_id
    WHERE p.trip_id = target_trip
      AND p.ledger_attribution_detachment->'transactionId' = to_jsonb(txid_current())
      AND p.identity_detachment_transaction_id IS NOT NULL
      AND p.identity_detachment_transaction_id <> txid_current()
      AND m.status='removed' AND m.user_id IS NULL AND m.linked_at IS NULL
      AND r.processing_at IS NOT NULL AND r.erasure_verified_at IS NULL AND r.completed_at IS NULL
  LOOP
    IF candidate.expected IS DISTINCT FROM encode(sha256(convert_to(before_row::text,'UTF8')),'hex') THEN
      CONTINUE;
    END IF;
    patched := before_row;
    FOREACH field_name IN ARRAY fields LOOP
      IF before_row->>field_name = candidate.account_id::text THEN
        patched := jsonb_set(patched, ARRAY[field_name], 'null'::jsonb);
      END IF;
    END LOOP;
    IF patched IS DISTINCT FROM before_row AND after_row = patched THEN RETURN true; END IF;
  END LOOP;
  RETURN false;
END;
$$;
REVOKE ALL ON FUNCTION public.otr_account_deletion_ledger_attribution_valid(oid,jsonb,jsonb)
  FROM PUBLIC, anon, authenticated, service_role, otr_trip_core_v2_gateway;

DO $install_witness_guard$
DECLARE
  definition text;
  anchor constant text := '  IF OLD.retired_invite_id IS NOT NULL THEN';
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO STRICT definition FROM pg_proc p
  WHERE p.oid = 'public.otr_account_deletion_keep_retired_claim_ids()'::regprocedure
    AND p.proowner = 'postgres'::regrole AND NOT p.prosecdef
    AND p.proconfig = ARRAY['search_path=pg_catalog']::text[]
    AND p.proacl = ARRAY['postgres=X/postgres']::aclitem[]
    AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') =
        '549939103b3bdfaf6a08f52df593d7d1f322620c0a151323e5ce72317f1e8163';
  IF cardinality(string_to_array(definition, anchor)) <> 2 THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_LEDGER_ATTRIBUTION_WITNESS_PREIMAGE' USING ERRCODE='55000';
  END IF;
  EXECUTE replace(definition, anchor, $witness$
  IF TG_OP = 'UPDATE' AND OLD.ledger_attribution_detachment IS NULL
    AND OLD.retired_invite_id IS NOT NULL AND session_user = 'postgres' AND current_user = 'postgres'
    AND OLD.identity_detachment_transaction_id IS NOT NULL
    AND OLD.identity_detachment_transaction_id <> txid_current()
    AND NEW.ledger_attribution_detachment->'transactionId' = to_jsonb(txid_current())
    AND to_jsonb(NEW)-'ledger_attribution_detachment' = to_jsonb(OLD)-'ledger_attribution_detachment'
    AND EXISTS (
      SELECT 1 FROM public.otr_account_deletion_requests r
      JOIN public.otr_account_deletion_rehearsal a ON a.account_id = r.account_id
      WHERE r.request_id = OLD.request_id AND r.processing_at IS NOT NULL
        AND r.erasure_verified_at IS NULL AND r.completed_at IS NULL
    ) THEN RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.ledger_attribution_detachment IS DISTINCT FROM OLD.ledger_attribution_detachment THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_LEDGER_ATTRIBUTION_WITNESS_IMMUTABLE' USING ERRCODE = '42501';
  END IF;
$witness$ || anchor);
END
$install_witness_guard$;

CREATE FUNCTION public.otr_account_deletion_ledger_attribution_commit_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  subject uuid;
  marker uuid := (NEW.ledger_attribution_detachment->>'markerId')::uuid;
  rows_for_case jsonb := NEW.ledger_attribution_detachment->'rows';
BEGIN
  IF TG_OP = 'INSERT' THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_LEDGER_ATTRIBUTION_WITNESS_INSERT' USING ERRCODE='42501';
  END IF;
  IF OLD.ledger_attribution_detachment IS NOT NULL THEN RETURN NULL; END IF;
  SELECT r.account_id INTO STRICT subject FROM public.otr_account_deletion_requests r
  JOIN public.otr_account_deletion_rehearsal a ON a.account_id=r.account_id
  WHERE r.request_id=NEW.request_id AND r.processing_at IS NOT NULL
    AND r.erasure_verified_at IS NULL AND r.completed_at IS NULL;
  IF NEW.ledger_attribution_detachment->'transactionId' IS DISTINCT FROM to_jsonb(txid_current())
    OR rows_for_case - ARRAY['expenses','expense_audit_events','settlement_valuation_snapshots'] <> '{}'::jsonb
    OR jsonb_typeof(rows_for_case->'expenses') IS DISTINCT FROM 'object'
    OR jsonb_typeof(rows_for_case->'expense_audit_events') IS DISTINCT FROM 'object'
    OR jsonb_typeof(rows_for_case->'settlement_valuation_snapshots') IS DISTINCT FROM 'object'
    OR rows_for_case = '{"expenses":{},"expense_audit_events":{},"settlement_valuation_snapshots":{}}'::jsonb
    OR NOT EXISTS (
      SELECT 1 FROM pg_locks WHERE locktype='relation' AND pid=pg_backend_pid()
        AND relation='public.ledger_changes'::regclass AND mode='ShareRowExclusiveLock' AND granted
    )
    OR NOT EXISTS (
      SELECT 1 FROM public.ledger_changes c WHERE c.journey_id=NEW.trip_id
        AND c.entity_id=marker AND c.entity_type='ACCOUNT_ERASURE' AND c.revision=1 AND NOT c.is_tombstone
        AND c.xmin::text::bigint = txid_current() % 4294967296
    ) OR EXISTS (
      SELECT 1 FROM public.expenses WHERE created_by_user_id=subject OR updated_by_user_id=subject
    ) OR EXISTS (
      SELECT 1 FROM public.expense_audit_events WHERE actor_user_id=subject
    ) OR EXISTS (
      SELECT 1 FROM public.settlement_valuation_snapshots WHERE created_by=subject
    ) OR EXISTS (
      SELECT 1 FROM jsonb_object_keys(rows_for_case->'expenses') row_id
      WHERE NOT EXISTS (SELECT 1 FROM public.expenses e WHERE e.id=row_id::uuid AND e.journey_id=NEW.trip_id)
    ) OR EXISTS (
      SELECT 1 FROM jsonb_object_keys(rows_for_case->'expense_audit_events') row_id
      WHERE NOT EXISTS (SELECT 1 FROM public.expense_audit_events a WHERE a.id=row_id::uuid AND a.journey_id=NEW.trip_id)
    ) OR EXISTS (
      SELECT 1 FROM jsonb_object_keys(rows_for_case->'settlement_valuation_snapshots') row_id
      WHERE NOT EXISTS (SELECT 1 FROM public.settlement_valuation_snapshots v WHERE v.id=row_id::uuid AND v.journey_id=NEW.trip_id)
    ) THEN RAISE EXCEPTION 'ACCOUNT_DELETION_LEDGER_ATTRIBUTION_COMMIT_GUARD' USING ERRCODE='55000'; END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.otr_account_deletion_ledger_attribution_commit_guard()
  FROM PUBLIC, anon, authenticated, service_role, otr_trip_core_v2_gateway;

CREATE CONSTRAINT TRIGGER account_deletion_ledger_attribution_commit_guard
AFTER INSERT OR UPDATE OF ledger_attribution_detachment ON public.otr_account_deletion_person_retirements
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
WHEN (NEW.ledger_attribution_detachment IS NOT NULL)
EXECUTE FUNCTION public.otr_account_deletion_ledger_attribution_commit_guard();

DO $install$
DECLARE
  target record;
  definition text;
  original_sha text;
  original_acl aclitem[];
  anchor constant text := E'\nbegin\n';
BEGIN
  FOR target IN SELECT * FROM (VALUES
    ('public.ledger_reject_immutable_change()'::regprocedure, 'public.expense_audit_events', '0fe725c55162842ec3cf2caa1644da0ad0545bf7dbab5cee0b7dfbe9262b1157'),
    ('public.ledger_guard_valuation_snapshot()'::regprocedure, 'public.settlement_valuation_snapshots', 'c25daa77375a4a4dfc311d9e6a5cf1127ddbe047a677a88b2499947c544a9d72'),
    ('public.ledger_touch_revision()'::regprocedure, 'public.expenses', 'b00bff38810ef4661c127a57e5ef11e2d4ceb42b31c29c70eee02e76021cc5c7'),
    ('public.ledger_record_change()'::regprocedure, 'public.expenses', '300ebade0117021ff458cbc15b48a9849f3763e09afb9e1412756b9125c62e0d')
  ) AS pinned(routine, relation_name, source_sha)
  LOOP
    SELECT pg_get_functiondef(p.oid), encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex'), p.proacl
      INTO STRICT definition, original_sha, original_acl
    FROM pg_proc p WHERE p.oid = target.routine AND p.proowner = 'postgres'::regrole
      AND NOT p.prosecdef AND p.proconfig = ARRAY['search_path=public']::text[];
    IF original_sha IS DISTINCT FROM target.source_sha
      OR original_acl IS DISTINCT FROM ARRAY['postgres=X/postgres', 'service_role=X/postgres']::aclitem[]
      OR cardinality(string_to_array(definition, anchor)) <> 2
    THEN RAISE EXCEPTION 'ACCOUNT_DELETION_LEDGER_ATTRIBUTION_PREIMAGE' USING ERRCODE = '55000'; END IF;

    EXECUTE replace(definition, anchor, anchor || format($transition$
  if tg_op = 'UPDATE' and tg_relid = %L::regclass
    and session_user = 'postgres' and current_user = 'postgres' then
    if public.otr_account_deletion_ledger_attribution_valid(tg_relid, to_jsonb(old), to_jsonb(new)) is true then
      return new;
    end if;
  end if;
$transition$, target.relation_name));
  END LOOP;
END
$install$;


CREATE FUNCTION public.otr_account_deletion_detach_ledger_attribution(
  target_request uuid, target_trip uuid, target_person uuid, reviewed_rows jsonb
) RETURNS bigint
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  subject uuid;
  retirement public.otr_account_deletion_person_retirements%ROWTYPE;
  target record;
  rows_for_relation jsonb;
  stripped_before jsonb := '{}'::jsonb;
  stripped_after jsonb;
  relation_was_exact boolean;
  affected bigint;
  refresh_id uuid := gen_random_uuid();
  refresh_sequence bigint;
BEGIN
  IF session_user <> 'postgres' OR current_user <> 'postgres'
    OR current_setting('transaction_isolation') <> 'read committed'
    OR jsonb_typeof(reviewed_rows) IS DISTINCT FROM 'object'
    OR reviewed_rows - ARRAY['expenses','expense_audit_events','settlement_valuation_snapshots'] <> '{}'::jsonb
  THEN RAISE EXCEPTION 'ACCOUNT_DELETION_LEDGER_ATTRIBUTION_FORBIDDEN' USING ERRCODE='42501'; END IF;
  SELECT r.account_id INTO STRICT subject
  FROM public.otr_account_deletion_requests r
  JOIN public.otr_account_deletion_rehearsal a ON a.account_id = r.account_id
  WHERE r.request_id=target_request AND r.processing_at IS NOT NULL
    AND r.erasure_verified_at IS NULL AND r.completed_at IS NULL;
  PERFORM 1 FROM public.ledger_settings WHERE journey_id=target_trip FOR SHARE;
  PERFORM 1 FROM auth.users WHERE id=subject FOR UPDATE;
  IF NOT FOUND OR EXISTS (SELECT 1 FROM auth.sessions WHERE user_id=subject) THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_LEDGER_ATTRIBUTION_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM public.trips WHERE id=target_trip FOR UPDATE;
  PERFORM 1 FROM public.profiles WHERE id=subject FOR UPDATE;
  IF NOT FOUND OR NOT pg_try_advisory_xact_lock(public.otr_account_deletion_ledger_history_key(target_trip)) THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_LEDGER_BUSY' USING ERRCODE='PT503';
  END IF;
  SELECT p.* INTO STRICT retirement FROM public.otr_account_deletion_person_retirements p
  JOIN public.otr_account_deletion_requests r USING (request_id)
  JOIN public.otr_account_deletion_rehearsal a ON a.account_id=r.account_id
  JOIN public.journey_members m ON m.trip_id=p.trip_id AND m.id=p.person_id
  WHERE p.request_id=target_request AND p.trip_id=target_trip AND p.person_id=target_person
    AND p.claim_retirement_transaction_id IS NOT NULL
    AND p.identity_detachment_transaction_id IS NOT NULL
    AND p.identity_detachment_transaction_id <> txid_current()
    AND p.ledger_attribution_detachment IS NULL
    AND r.account_id=subject AND r.processing_at IS NOT NULL
    AND r.erasure_verified_at IS NULL AND r.completed_at IS NULL
    AND m.status='removed' AND m.user_id IS NULL AND m.linked_at IS NULL
  FOR UPDATE OF p,r FOR SHARE OF a;

  FOR target IN SELECT * FROM (VALUES
    ('expenses','created_by_user_id=$1 OR updated_by_user_id=$1',
      'created_by_user_id=CASE WHEN created_by_user_id=$1 THEN NULL ELSE created_by_user_id END, updated_by_user_id=CASE WHEN updated_by_user_id=$1 THEN NULL ELSE updated_by_user_id END',
      ARRAY['created_by_user_id','updated_by_user_id']),
    ('expense_audit_events','actor_user_id=$1','actor_user_id=NULL',ARRAY['actor_user_id']),
    ('settlement_valuation_snapshots','created_by=$1','created_by=NULL',ARRAY['created_by'])
  ) AS targets(relation_name, actor_predicate, assignment, attribution_fields)
  LOOP
    EXECUTE format($read$
      SELECT coalesce(jsonb_object_agg(id,encode(sha256(convert_to(to_jsonb(locked)::text,'UTF8')),'hex')), '{}'::jsonb),
        coalesce(jsonb_object_agg(id,to_jsonb(locked)-$2), '{}'::jsonb),
        coalesce(bool_and(journey_id=$3), true)
      FROM (SELECT * FROM public.%I WHERE %s ORDER BY id FOR UPDATE) locked
    $read$, target.relation_name, target.actor_predicate)
      INTO rows_for_relation, stripped_after, relation_was_exact USING subject,target.attribution_fields,target_trip;
    IF NOT relation_was_exact OR rows_for_relation IS DISTINCT FROM reviewed_rows->target.relation_name THEN
      RAISE EXCEPTION 'ACCOUNT_DELETION_LEDGER_ATTRIBUTION_SCOPE' USING ERRCODE='42501';
    END IF;
    stripped_before := stripped_before || jsonb_build_object(target.relation_name,stripped_after);
  END LOOP;
  IF reviewed_rows = '{"expenses":{},"expense_audit_events":{},"settlement_valuation_snapshots":{}}'::jsonb THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_LEDGER_ATTRIBUTION_EMPTY' USING ERRCODE='42501';
  END IF;

  UPDATE public.otr_account_deletion_person_retirements
  SET ledger_attribution_detachment=jsonb_build_object('transactionId',txid_current(),'markerId',refresh_id,'rows',reviewed_rows)
  WHERE person_id=target_person AND request_id=target_request AND ledger_attribution_detachment IS NULL;
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 1 THEN RAISE EXCEPTION 'ACCOUNT_DELETION_LEDGER_ATTRIBUTION_SCOPE' USING ERRCODE='42501'; END IF;

  FOR target IN SELECT * FROM (VALUES
    ('expenses','created_by_user_id=$1 OR updated_by_user_id=$1',
      'created_by_user_id=CASE WHEN created_by_user_id=$1 THEN NULL ELSE created_by_user_id END, updated_by_user_id=CASE WHEN updated_by_user_id=$1 THEN NULL ELSE updated_by_user_id END',
      ARRAY['created_by_user_id','updated_by_user_id']),
    ('expense_audit_events','actor_user_id=$1','actor_user_id=NULL',ARRAY['actor_user_id']),
    ('settlement_valuation_snapshots','created_by=$1','created_by=NULL',ARRAY['created_by'])
  ) AS targets(relation_name, actor_predicate, assignment, attribution_fields)
  LOOP
    EXECUTE format($write$
      WITH changed AS (UPDATE public.%I SET %s WHERE (%s) AND $2 ? id::text RETURNING *)
      SELECT coalesce(jsonb_object_agg(id,to_jsonb(changed)-$3), '{}'::jsonb) FROM changed
    $write$,target.relation_name,target.assignment,target.actor_predicate)
      INTO stripped_after USING subject,reviewed_rows->target.relation_name,target.attribution_fields;
    IF stripped_after IS DISTINCT FROM stripped_before->target.relation_name THEN
      RAISE EXCEPTION 'ACCOUNT_DELETION_LEDGER_ATTRIBUTION_POSTIMAGE' USING ERRCODE='55000';
    END IF;
    EXECUTE format('SELECT NOT EXISTS (SELECT 1 FROM public.%I WHERE %s)',target.relation_name,target.actor_predicate)
      INTO relation_was_exact USING subject;
    IF NOT relation_was_exact THEN
      RAISE EXCEPTION 'ACCOUNT_DELETION_LEDGER_ATTRIBUTION_POSTIMAGE' USING ERRCODE='55000';
    END IF;
  END LOOP;

  SET CONSTRAINTS public.expenses_validate_deferred, public.expenses_stage5_rate_state, public.valuations_stage5_rate_state IMMEDIATE;
  LOCK TABLE public.ledger_changes IN SHARE ROW EXCLUSIVE MODE;
  IF pg_get_serial_sequence('public.ledger_changes','sequence') IS DISTINCT FROM 'public.ledger_changes_sequence_seq'
    OR NOT EXISTS (
      SELECT 1 FROM pg_sequences WHERE schemaname='public' AND sequencename='ledger_changes_sequence_seq'
        AND cache_size=1 AND increment_by=1 AND NOT cycle
    ) THEN RAISE EXCEPTION 'ACCOUNT_DELETION_LEDGER_ATTRIBUTION_SEQUENCE' USING ERRCODE='55000'; END IF;
  INSERT INTO public.ledger_changes(journey_id,entity_type,entity_id,revision,is_tombstone)
  VALUES (target_trip,'ACCOUNT_ERASURE',refresh_id,1,false) RETURNING sequence INTO refresh_sequence;
  RETURN refresh_sequence;
END;
$$;
REVOKE ALL ON FUNCTION public.otr_account_deletion_detach_ledger_attribution(uuid,uuid,uuid,jsonb)
  FROM PUBLIC, anon, authenticated, service_role, otr_trip_core_v2_gateway;

COMMIT;
