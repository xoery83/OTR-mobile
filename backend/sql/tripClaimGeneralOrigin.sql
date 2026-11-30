-- General Claim schema for environments with the existing directed Claim ledger.
-- Install with the standing and lifecycle changes before serving General invites.
-- Included by tripClaimGeneralInstall.psql in one transaction.
CREATE TABLE public.trip_claim_general_invite_purposes(
 invite_id uuid PRIMARY KEY REFERENCES public.journey_invites(id),trip_id uuid NOT NULL REFERENCES public.trips(id),
 issuer_account_id uuid NOT NULL REFERENCES auth.users(id),issue_operation_id uuid NOT NULL UNIQUE REFERENCES public.trip_member_claim_receipts(operation_id) DEFERRABLE INITIALLY DEFERRED,purpose text NOT NULL CHECK(purpose='PERSON_CLAIM')
);
ALTER TABLE public.trip_claim_general_invite_purposes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.trip_claim_general_invite_purposes FROM PUBLIC,anon,authenticated,service_role,otr_trip_core_v2_gateway;
-- No generic writer is granted. The existing Invite issuer needs a separately qualified same-transaction purpose adapter.

ALTER TABLE public.trip_claim_resolution_policy ADD COLUMN general_origin_enabled boolean NOT NULL DEFAULT false;
CREATE TABLE public.trip_claim_origin_bindings(
 request_id uuid PRIMARY KEY,trip_id uuid NOT NULL REFERENCES public.trips(id),
 claimant_account_id uuid NOT NULL REFERENCES auth.users(id),invite_id uuid NOT NULL REFERENCES public.journey_invites(id),
 source_fingerprint text NOT NULL CHECK(source_fingerprint ~ '^[a-f0-9]{64}$'),
 expires_at timestamptz NOT NULL CHECK(isfinite(expires_at)),verified_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.trip_claim_origin_bindings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.trip_claim_origin_bindings FROM PUBLIC,anon,authenticated,service_role,otr_trip_core_v2_gateway;
-- Proof artifact only: not a second Receipt ledger, Membership, credential store or Source identity.
-- Same immutable ledger; no fake Person row for an invitation that has no Person yet.
ALTER TABLE public.trip_member_claim_receipts ALTER COLUMN person_id DROP NOT NULL;
ALTER TABLE public.trip_member_claim_receipts DROP CONSTRAINT trip_member_claim_receipts_outcome_check;
ALTER TABLE public.trip_member_claim_receipts ADD CONSTRAINT trip_member_claim_receipts_outcome_check CHECK(
 (receipt_version=1 AND person_id IS NOT NULL AND request_id IS NULL AND receipt_body IS NULL AND outcome IN ('ISSUED','LINKED','ALREADY_LINKED','INVITE_REVOKED')) OR
 (receipt_version=2 AND person_id IS NOT NULL AND request_id IS NOT NULL AND receipt_body IS NOT NULL AND receipt_body->>'receiptVersion' IS NOT DISTINCT FROM '2'
  AND outcome IN ('PENDING_REVIEW','AWAITING_CONSENT','LINKED','REJECTED','EXPIRED')) OR
 (receipt_version=3 AND person_id IS NULL AND request_id IS NULL AND receipt_body IS NOT NULL AND receipt_body->>'receiptVersion' IS NOT DISTINCT FROM '3' AND outcome='GENERAL_INVITE_ISSUED'));
CREATE FUNCTION public.trip_claim_general_invite_issue(actor uuid,trip uuid,operation uuid,requested_expiry timestamptz,max_uses integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
#variable_conflict use_variable
DECLARE prior public.trip_member_claim_receipts;intent jsonb;intent_digest text;deadline timestamptz;invite uuid;result jsonb;source_fingerprint text;stored_token text;
BEGIN
 IF session_user<>'otr_trip_core_v2_gateway' OR actor IS NULL OR trip IS NULL OR operation IS NULL OR (max_uses IS NOT NULL AND max_uses<=0)
 OR (requested_expiry IS NOT NULL AND NOT isfinite(requested_expiry))
 THEN RAISE EXCEPTION 'GENERAL_INVITE_INVALID' USING ERRCODE='22023';END IF;
 PERFORM public.trip_claim_resolution_state('clock',actor,trip,'{}'::jsonb);
 intent:=jsonb_build_object('actorAccountId',actor,'tripId',trip,'operationId',operation,'purpose','PERSON_CLAIM','role','member',
 'expiresAt',CASE WHEN requested_expiry IS NULL THEN NULL ELSE to_char(requested_expiry AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') END,'maxUses',max_uses);
 intent_digest:=encode(extensions.digest(convert_to('otr-general-claim-invite-v1'||chr(10)||intent::text,'UTF8'),'sha256'),'hex');
 SELECT * INTO prior FROM public.trip_member_claim_receipts WHERE operation_id=operation;
 IF FOUND THEN
  IF prior.receipt_version<>3 OR prior.actor_account_id<>actor OR prior.trip_id<>trip OR prior.intent_digest IS DISTINCT FROM intent_digest
  THEN RAISE EXCEPTION 'GENERAL_INVITE_OPERATION_CONFLICT' USING ERRCODE='23505';END IF;
  RETURN prior.receipt_body;
 END IF;
 IF NOT public.trip_claim_resolution_resolver(actor,trip) OR NOT EXISTS(SELECT 1 FROM public.trip_create_receipts t WHERE t.trip_id=trip AND t.request_payload->'formatVersion'='2'::jsonb) OR NOT EXISTS(SELECT 1 FROM public.trip_claim_resolution_policy p
 WHERE p.singleton AND p.enabled AND p.general_origin_enabled AND p.trip_id=trip AND actor=ANY(p.actors)
 AND clock_timestamp()>=p.opens_at AND clock_timestamp()<p.closes_at)
 THEN RAISE EXCEPTION 'GENERAL_INVITE_ISSUER_CLOSED' USING ERRCODE='42501';END IF;
 deadline:=coalesce(requested_expiry,clock_timestamp()+interval '168 hours');
 IF deadline<=clock_timestamp() THEN RAISE EXCEPTION 'GENERAL_INVITE_EXPIRED' USING ERRCODE='22023';END IF;
 invite:=gen_random_uuid();stored_token:=gen_random_uuid()::text||gen_random_uuid()::text;
 INSERT INTO public.journey_invites(id,trip_id,token,created_by,role,expires_at,max_uses,used_count,is_active)
 VALUES(invite,trip,stored_token,actor,'member',deadline,max_uses,0,true);
 INSERT INTO public.trip_claim_general_invite_purposes(invite_id,trip_id,issuer_account_id,issue_operation_id,purpose) VALUES(invite,trip,actor,operation,'PERSON_CLAIM');
 source_fingerprint:=encode(extensions.digest(convert_to('otr-issued-general-source-v1'||chr(10)||jsonb_build_object('tripId',trip,'inviteId',invite,'issuer',actor,'purpose','PERSON_CLAIM','role','member','maxUses',max_uses,
 'expiresAt',to_char(deadline AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'tokenDigest',encode(extensions.digest(convert_to(stored_token,'UTF8'),'sha256'),'hex'))::text,'UTF8'),'sha256'),'hex');
 result:=jsonb_build_object('receiptVersion',3,'operationId',operation,'actorAccountId',actor,'tripId',trip,'inviteId',invite,
 'intentDigest',intent_digest,'sourceFingerprint',source_fingerprint,'purpose','PERSON_CLAIM','outcome','GENERAL_INVITE_ISSUED','expiresAt',deadline,'maxUses',max_uses,'acceptedAt',clock_timestamp());
 INSERT INTO public.trip_member_claim_receipts(operation_id,actor_account_id,trip_id,person_id,invite_id,intent_digest,outcome,receipt_version,request_id,receipt_body)
 VALUES(operation,actor,trip,NULL,invite,intent_digest,'GENERAL_INVITE_ISSUED',3,NULL,result);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.trip_claim_general_invite_issue(uuid,uuid,uuid,timestamptz,integer)
 FROM PUBLIC,anon,authenticated,service_role,otr_trip_core_v2_gateway;
CREATE FUNCTION public.trip_claim_general_invite_recover(actor uuid,trip uuid,operation uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
#variable_conflict use_variable
DECLARE prior public.trip_member_claim_receipts;
BEGIN
 PERFORM public.trip_claim_resolution_state('clock',actor,trip,'{}'::jsonb);
 SELECT * INTO prior FROM public.trip_member_claim_receipts WHERE operation_id=operation;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','ABSENT_UNCONFIRMED');END IF;
 IF prior.receipt_version<>3 OR prior.actor_account_id<>actor OR prior.trip_id<>trip THEN RETURN jsonb_build_object('status','CONFLICT');END IF;
 RETURN jsonb_build_object('status','FOUND','receipt',prior.receipt_body);
END $$;
REVOKE ALL ON FUNCTION public.trip_claim_general_invite_recover(uuid,uuid,uuid)
 FROM PUBLIC,anon,authenticated,service_role,otr_trip_core_v2_gateway;
CREATE FUNCTION public.trip_claim_general_invite_delivery(actor uuid,trip uuid,operation uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
#variable_conflict use_variable
DECLARE prior public.trip_member_claim_receipts;result jsonb;
BEGIN
 PERFORM public.trip_claim_resolution_state('clock',actor,trip,'{}'::jsonb);
 IF NOT public.trip_claim_resolution_resolver(actor,trip) OR NOT EXISTS(SELECT 1 FROM public.trip_claim_resolution_policy p
 WHERE p.singleton AND p.enabled AND p.general_origin_enabled AND p.trip_id=trip AND actor=ANY(p.actors)
 AND clock_timestamp()>=p.opens_at AND clock_timestamp()<p.closes_at) THEN RETURN NULL;END IF;
 SELECT * INTO prior FROM public.trip_member_claim_receipts WHERE operation_id=operation AND actor_account_id=actor AND trip_id=trip AND receipt_version=3;
 IF NOT FOUND THEN RETURN NULL;END IF;
 SELECT jsonb_build_object('accountId',actor,'tripId',trip,'operationId',operation,'inviteId',i.id,'token',i.token,'expiresAt',i.expires_at)
 INTO result FROM public.journey_invites i JOIN public.trip_claim_general_invite_purposes p ON p.invite_id=i.id AND p.trip_id=i.trip_id AND p.issuer_account_id=i.created_by
 WHERE i.id=prior.invite_id AND i.trip_id=trip AND i.created_by=actor AND i.is_active IS TRUE AND i.expires_at>clock_timestamp()
 AND i.role='member' AND i.invited_email IS NULL AND (i.max_uses IS NULL OR i.used_count<i.max_uses) AND p.purpose='PERSON_CLAIM'
 AND prior.receipt_body->>'sourceFingerprint'=encode(extensions.digest(convert_to('otr-issued-general-source-v1'||chr(10)||jsonb_build_object('tripId',trip,'inviteId',i.id,'issuer',i.created_by,'purpose',p.purpose,'role',i.role,'maxUses',i.max_uses,
 'expiresAt',to_char(i.expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'tokenDigest',encode(extensions.digest(convert_to(i.token,'UTF8'),'sha256'),'hex'))::text,'UTF8'),'sha256'),'hex') FOR SHARE OF i,p;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.trip_claim_general_invite_delivery(uuid,uuid,uuid)
 FROM PUBLIC,anon,authenticated,service_role,otr_trip_core_v2_gateway;
CREATE FUNCTION public.trip_claim_general_origin_fact(actor uuid,trip uuid,invite uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE fact jsonb;
BEGIN
 IF session_user<>'otr_trip_core_v2_gateway' OR NOT EXISTS(SELECT 1 FROM public.trip_claim_resolution_policy p
 WHERE p.singleton AND p.enabled AND p.general_origin_enabled AND p.trip_id=trip AND actor=ANY(p.actors)
 AND clock_timestamp()>=p.opens_at AND clock_timestamp()<p.closes_at) THEN RETURN NULL;END IF;
 SELECT jsonb_build_object('inviteId',i.id,'tripId',i.trip_id,'issuer',i.created_by,'access','READ',
 'purpose',registered.purpose,'issueOperationId',registered.issue_operation_id,'invitationRole',i.role,'maxUses',i.max_uses,'expiresAt',to_char(i.expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
 'tokenDigest',encode(extensions.digest(convert_to(i.token,'UTF8'),'sha256'),'hex'))
 INTO fact FROM public.journey_invites i
 JOIN public.trip_claim_general_invite_purposes registered ON registered.invite_id=i.id AND registered.trip_id=i.trip_id AND registered.issuer_account_id=i.created_by
 JOIN public.trip_member_claim_receipts issued ON issued.operation_id=registered.issue_operation_id AND issued.invite_id=i.id AND issued.trip_id=i.trip_id AND issued.actor_account_id=i.created_by AND issued.receipt_version=3 AND issued.outcome='GENERAL_INVITE_ISSUED'
 WHERE i.id=invite AND i.trip_id=trip AND i.is_active IS TRUE
 AND registered.purpose='PERSON_CLAIM' AND i.role='member' AND i.invited_email IS NULL AND i.token IS NOT NULL AND octet_length(i.token)>0
 AND (i.max_uses IS NULL OR i.max_uses>0) AND i.used_count>=0 AND (i.max_uses IS NULL OR i.used_count<i.max_uses)
 AND i.used_count=(SELECT count(*) FROM public.trip_member_claim_receipts accepted WHERE accepted.invite_id=i.id AND accepted.receipt_version=2 AND accepted.outcome='LINKED')
 AND isfinite(i.expires_at) AND i.expires_at>clock_timestamp()
 AND issued.receipt_body->>'sourceFingerprint'=encode(extensions.digest(convert_to('otr-issued-general-source-v1'||chr(10)||jsonb_build_object('tripId',trip,'inviteId',i.id,'issuer',i.created_by,'purpose',registered.purpose,'role',i.role,'maxUses',i.max_uses,
 'expiresAt',to_char(i.expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'tokenDigest',encode(extensions.digest(convert_to(i.token,'UTF8'),'sha256'),'hex'))::text,'UTF8'),'sha256'),'hex')
 AND public.trip_claim_resolution_resolver(i.created_by,trip)
 AND NOT EXISTS(SELECT 1 FROM public.trip_directed_invite_targets d WHERE d.invite_id=i.id)
 AND EXISTS(SELECT 1 FROM auth.users u WHERE u.id=actor AND NOT u.is_anonymous AND u.deleted_at IS NULL
 AND (u.banned_until IS NULL OR u.banned_until<=clock_timestamp()))
 AND NOT EXISTS(SELECT 1 FROM public.journey_removed_users m WHERE m.trip_id=trip AND m.user_id=actor)
 AND NOT EXISTS(SELECT 1 FROM public.journey_members m WHERE m.trip_id=trip AND m.user_id=actor AND m.status='linked')
 FOR SHARE OF i;
 IF fact IS NULL THEN RETURN NULL;END IF;
 RETURN jsonb_build_object('fingerprint',encode(extensions.digest(convert_to('otr-general-claim-origin-v1'||chr(10)||fact::text,'UTF8'),'sha256'),'hex'),
 'access','READ','expiresAt',fact->'expiresAt');
END $$;
REVOKE ALL ON FUNCTION public.trip_claim_general_origin_fact(uuid,uuid,uuid)
 FROM PUBLIC,anon,authenticated,service_role,otr_trip_core_v2_gateway;
CREATE FUNCTION public.trip_claim_origin_verify(actor uuid,trip uuid,request uuid,invite uuid,presented_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
#variable_conflict use_variable
DECLARE fact jsonb;binding public.trip_claim_origin_bindings;stored_token text;
BEGIN
 IF session_user<>'otr_trip_core_v2_gateway' OR actor IS NULL OR trip IS NULL OR request IS NULL OR invite IS NULL
 OR presented_token IS NULL OR octet_length(presented_token) NOT BETWEEN 1 AND 8192
 THEN RAISE EXCEPTION 'CLAIM_ORIGIN_INVALID' USING ERRCODE='22023';END IF;
 -- 8192 is the normal HTTP body transport ceiling, not a claimed token format.
 PERFORM public.trip_claim_resolution_state('clock',actor,trip,'{}'::jsonb);
 fact:=public.trip_claim_general_origin_fact(actor,trip,invite);
 IF fact IS NULL THEN RETURN NULL;END IF;
 SELECT token INTO stored_token FROM public.journey_invites WHERE id=invite AND trip_id=trip FOR SHARE;
 IF extensions.digest(convert_to(presented_token,'UTF8'),'sha256') IS DISTINCT FROM extensions.digest(convert_to(stored_token,'UTF8'),'sha256')
 THEN RETURN NULL;END IF;
 SELECT * INTO binding FROM public.trip_claim_origin_bindings WHERE request_id=request FOR UPDATE;
 IF FOUND THEN
  IF binding.trip_id<>trip OR binding.claimant_account_id<>actor OR binding.invite_id<>invite
   OR binding.source_fingerprint IS DISTINCT FROM fact->>'fingerprint'
   OR binding.expires_at IS DISTINCT FROM (fact->>'expiresAt')::timestamptz
  THEN RETURN NULL;END IF;
 ELSE
  IF EXISTS(SELECT 1 FROM public.trip_claim_requests r WHERE r.request_id=request)
  THEN RETURN NULL;END IF;
  INSERT INTO public.trip_claim_origin_bindings(request_id,trip_id,claimant_account_id,invite_id,source_fingerprint,expires_at)
  VALUES(request,trip,actor,invite,fact->>'fingerprint',(fact->>'expiresAt')::timestamptz);
 END IF;
 RETURN jsonb_build_object('purpose','PERSON_CLAIM','verified',true,'accountId',actor,'tripId',trip,'requestId',request,'inviteId',invite,'expiresAt',fact->'expiresAt');
END $$;
REVOKE ALL ON FUNCTION public.trip_claim_origin_verify(uuid,uuid,uuid,uuid,text)
 FROM PUBLIC,anon,authenticated,service_role,otr_trip_core_v2_gateway;
CREATE FUNCTION public.trip_claim_general_bound_origin(actor uuid,trip uuid,request uuid,invite uuid,person uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
#variable_conflict use_variable
DECLARE binding public.trip_claim_origin_bindings;fact jsonb;
BEGIN
 IF session_user<>'otr_trip_core_v2_gateway' THEN RETURN NULL;END IF;
 SELECT * INTO binding FROM public.trip_claim_origin_bindings WHERE request_id=request AND trip_id=trip
 AND claimant_account_id=actor AND invite_id=invite FOR SHARE;
 IF NOT FOUND THEN RETURN NULL;END IF;
 -- Original selection is provenance, not the corrected Link target. A later conflict cannot force a fake Source/rebind.
 PERFORM 1 FROM public.journey_members p WHERE p.id=person AND p.trip_id=trip AND p.role IN ('group_member','guest') FOR SHARE;
 IF NOT FOUND THEN RETURN NULL;END IF;
 fact:=public.trip_claim_general_origin_fact(actor,trip,invite);
 IF fact IS NULL OR fact->>'fingerprint' IS DISTINCT FROM binding.source_fingerprint
 OR (fact->>'expiresAt')::timestamptz IS DISTINCT FROM binding.expires_at THEN RETURN NULL;END IF;
 RETURN fact;
END $$;
REVOKE ALL ON FUNCTION public.trip_claim_general_bound_origin(uuid,uuid,uuid,uuid,uuid)
 FROM PUBLIC,anon,authenticated,service_role,otr_trip_core_v2_gateway;
