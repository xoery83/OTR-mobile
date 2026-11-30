-- Close or replace an existing purpose-bound link through the standing Claim gateway.
-- Included by tripClaimGeneralInstall.psql in one transaction.
DO $constraint$
DECLARE definition text;
 old text:=$expr$(outcome = 'GENERAL_INVITE_ISSUED'::text)$expr$;
 next text:=$expr$(outcome IN ('GENERAL_INVITE_ISSUED','GENERAL_INVITE_CLOSED','GENERAL_INVITE_ROTATED')
  AND receipt_body->>'outcome' IS NOT DISTINCT FROM outcome)$expr$;
BEGIN
 SELECT pg_get_constraintdef(c.oid) INTO definition FROM pg_constraint c
 WHERE c.conrelid='public.trip_member_claim_receipts'::regclass
   AND c.conname='trip_member_claim_receipts_outcome_check' AND c.contype='c' AND c.convalidated;
 IF definition IS NULL OR length(definition)-length(replace(definition,old,''))<>length(old)
 THEN RAISE EXCEPTION 'GENERAL_INVITE_LIFECYCLE_RECEIPT_PREIMAGE'; END IF;
 EXECUTE format('ALTER TABLE public.trip_member_claim_receipts DROP CONSTRAINT trip_member_claim_receipts_outcome_check,
  ADD CONSTRAINT trip_member_claim_receipts_outcome_check %s',replace(definition,old,next));
END $constraint$;

CREATE FUNCTION public.trip_claim_general_invite_lifecycle(actor uuid,trip uuid,operation uuid,invite uuid,action text,
 requested_expiry timestamptz,max_uses integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
#variable_conflict use_variable
DECLARE
 original public.trip_member_claim_receipts;
 prior public.trip_member_claim_receipts;
 issued jsonb;
 receipt jsonb;
 intent jsonb;
 intent_digest text;
 effect text;
 affected integer;
 active boolean;
BEGIN
 IF session_user<>'otr_trip_core_v2_gateway' OR actor IS NULL OR trip IS NULL OR operation IS NULL OR invite IS NULL
  OR action IS NULL OR action NOT IN ('CLOSE','ROTATE')
  OR (action='CLOSE' AND (requested_expiry IS NOT NULL OR max_uses IS NOT NULL))
  OR (requested_expiry IS NOT NULL AND NOT isfinite(requested_expiry))
  OR (max_uses IS NOT NULL AND max_uses<=0)
 THEN RAISE EXCEPTION 'GENERAL_INVITE_LIFECYCLE_INVALID' USING ERRCODE='22023'; END IF;

 -- Serialize against verification, pending submission, and organizer confirmation on this Trip.
 PERFORM public.trip_claim_resolution_state('clock',actor,trip,'{}'::jsonb);
 effect:=CASE WHEN action='CLOSE' THEN 'GENERAL_INVITE_CLOSED' ELSE 'GENERAL_INVITE_ROTATED' END;
 intent:=jsonb_build_object('actorAccountId',actor,'tripId',trip,'operationId',operation,'inviteId',invite,'action',action,
  'expiresAt',CASE WHEN requested_expiry IS NULL THEN NULL
   ELSE to_char(requested_expiry AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') END,'maxUses',max_uses);
 intent_digest:=encode(extensions.digest(convert_to('otr-general-invite-lifecycle-v1'||chr(10)||intent::text,'UTF8'),'sha256'),'hex');
 SELECT * INTO prior FROM public.trip_member_claim_receipts r WHERE r.operation_id=operation;
 IF FOUND THEN
  IF prior.receipt_version<>3 OR prior.actor_account_id<>actor OR prior.trip_id<>trip OR prior.invite_id<>invite
   OR prior.outcome<>effect OR prior.intent_digest IS DISTINCT FROM intent_digest
  THEN RAISE EXCEPTION 'GENERAL_INVITE_OPERATION_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN prior.receipt_body;
 END IF;

 -- Closing remains available to current managers even when issuance is disabled.
 IF NOT public.trip_claim_resolution_resolver(actor,trip)
 THEN RAISE EXCEPTION 'GENERAL_INVITE_LIFECYCLE_DENIED' USING ERRCODE='42501'; END IF;
 SELECT r.* INTO original FROM public.journey_invites i
 JOIN public.trip_claim_general_invite_purposes p ON p.invite_id=i.id AND p.trip_id=i.trip_id AND p.issuer_account_id=i.created_by
 JOIN public.trip_member_claim_receipts r ON r.operation_id=p.issue_operation_id AND r.trip_id=i.trip_id
  AND r.invite_id=i.id AND r.actor_account_id=p.issuer_account_id AND r.receipt_version=3 AND r.outcome='GENERAL_INVITE_ISSUED'
 WHERE i.id=invite AND i.trip_id=trip AND p.purpose='PERSON_CLAIM' FOR UPDATE OF i;
 IF NOT FOUND THEN RAISE EXCEPTION 'GENERAL_INVITE_LIFECYCLE_DENIED' USING ERRCODE='42501'; END IF;
 SELECT i.is_active INTO active FROM public.journey_invites i WHERE i.id=invite AND i.trip_id=trip;

 IF action='ROTATE' THEN
  IF active IS DISTINCT FROM true THEN RAISE EXCEPTION 'GENERAL_INVITE_ALREADY_CLOSED' USING ERRCODE='23505'; END IF;
  -- The existing issuer keeps token provenance and the acceptance policy for the replacement.
  issued:=public.trip_claim_general_invite_issue(actor,trip,gen_random_uuid(),requested_expiry,max_uses);
 END IF;
 receipt:=jsonb_build_object('receiptVersion',3,'operationId',operation,'actorAccountId',actor,'tripId',trip,'inviteId',invite,
   'intentDigest',intent_digest,'sourceFingerprint',original.receipt_body->>'sourceFingerprint','purpose','PERSON_CLAIM',
   'outcome',effect,'acceptedAt',clock_timestamp());
 IF action='ROTATE' THEN receipt:=receipt||jsonb_build_object('replacement',issued); END IF;
 INSERT INTO public.trip_member_claim_receipts
   (operation_id,actor_account_id,trip_id,person_id,invite_id,intent_digest,outcome,receipt_version,request_id,receipt_body)
 VALUES(operation,actor,trip,NULL,invite,intent_digest,effect,3,NULL,receipt);
 IF active IS TRUE THEN
  UPDATE public.journey_invites i SET is_active=false WHERE i.id=invite AND i.trip_id=trip AND i.is_active;
  GET DIAGNOSTICS affected=ROW_COUNT;
  IF affected<>1 THEN RAISE EXCEPTION 'GENERAL_INVITE_LIFECYCLE_CAS' USING ERRCODE='23505'; END IF;
 END IF;
 RETURN receipt;
END $$;
REVOKE ALL ON FUNCTION public.trip_claim_general_invite_lifecycle(uuid,uuid,uuid,uuid,text,timestamptz,integer)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.trip_claim_general_invite_lifecycle(uuid,uuid,uuid,uuid,text,timestamptz,integer)
 TO otr_trip_core_v2_gateway;

DO $patch$
DECLARE definition text; previous text; next text;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_trigger t WHERE t.tgrelid='public.journey_invites'::regclass
   AND t.tgfoid='public.trip_directed_invite_legacy_guard()'::regprocedure
   AND t.tgname='directed_invite_legacy_guard' AND t.tgenabled IN ('O','A'))
 THEN RAISE EXCEPTION 'GENERAL_INVITE_LIFECYCLE_PREIMAGE'; END IF;
 definition:=pg_get_functiondef('public.trip_directed_invite_legacy_guard()'::regprocedure);
 previous:=$old$  IF tg_op='DELETE' THEN RAISE EXCEPTION 'GENERAL_INVITE_HISTORY_PROTECTED' USING ERRCODE='42501'; END IF;
  IF session_user$old$;
 next:=$new$  IF tg_op='DELETE' THEN RAISE EXCEPTION 'GENERAL_INVITE_HISTORY_PROTECTED' USING ERRCODE='42501'; END IF;
  IF session_user='otr_trip_core_v2_gateway' AND old.is_active IS TRUE AND new.is_active IS FALSE
   AND (to_jsonb(new)-'is_active') IS NOT DISTINCT FROM (to_jsonb(old)-'is_active')
   AND EXISTS(SELECT 1 FROM public.trip_member_claim_receipts c
    WHERE c.invite_id=old.id AND c.trip_id=old.trip_id AND c.receipt_version=3
     AND c.outcome IN ('GENERAL_INVITE_CLOSED','GENERAL_INVITE_ROTATED') AND c.xmin=pg_current_xact_id()::xid)
  THEN RETURN new; END IF;
  IF session_user$new$;
 IF length(definition)-length(replace(definition,previous,''))<>length(previous)
 THEN RAISE EXCEPTION 'GENERAL_INVITE_LIFECYCLE_PREIMAGE'; END IF;
 EXECUTE replace(definition,previous,next);
END $patch$;
