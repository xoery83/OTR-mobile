-- SOURCE CANDIDATE ONLY; installed after State and exact-qualified Person/read-state adapters.
BEGIN;
DO $$ BEGIN IF current_setting('otr.auth.claim_resolution_candidate',true) IS DISTINCT FROM 'SOURCE_ONLY_20261115'
 THEN RAISE EXCEPTION 'CLAIM_RESOLUTION_INSTALL_CLOSED';END IF;END $$;
CREATE FUNCTION public.trip_claim_resolution_person_allowed(author uuid,trip uuid,operation uuid,request jsonb)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT session_user='otr_trip_core_v2_gateway' AND EXISTS(
 SELECT 1 FROM public.trip_claim_requests r WHERE r.trip_id=trip AND r.link_proof->>'stage'='PERSON'
 AND r.link_proof->>'transactionId'=pg_current_xact_id()::text AND r.link_proof->>'backendPid'=pg_backend_pid()::text
 AND r.link_proof->>'proposer'=author::text AND r.link_proof->'create' IS NOT DISTINCT FROM request
 AND r.link_proof->'create'->>'operationId'=operation::text
 AND public.trip_claim_resolution_resolver(author,trip)
 AND NOT EXISTS(SELECT 1 FROM public.trip_member_claim_receipts c WHERE c.operation_id=(r.link_proof->>'operationId')::uuid)
 AND EXISTS(SELECT 1 FROM public.trip_claim_resolution_policy p WHERE p.singleton AND p.enabled AND (
  (p.trip_id=trip AND (r.link_proof->>'actor')::uuid=ANY(p.actors)
   AND clock_timestamp()>=p.opens_at AND clock_timestamp()<p.closes_at)
  OR (r.link_proof->'standingDirected'='true'::jsonb AND p.trip_id IS NULL AND cardinality(p.actors)=0
   AND p.opens_at IS NULL AND p.closes_at IS NULL AND NOT p.provisional_read_enabled)))
 AND (r.body->'snapshot'->>'expiresAt')::timestamptz>clock_timestamp())
$$;
REVOKE ALL ON FUNCTION public.trip_claim_resolution_person_allowed(uuid,uuid,uuid,jsonb)
 FROM PUBLIC,anon,authenticated,service_role,otr_trip_core_v2_gateway;
CREATE FUNCTION public.trip_claim_resolution_read_state_allowed(trip uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT session_user='otr_trip_core_v2_gateway' AND EXISTS(
 SELECT 1 FROM public.trip_claim_requests r JOIN public.journey_members m ON m.id=(r.link_proof->>'personId')::uuid AND m.trip_id=r.trip_id
 WHERE r.trip_id=trip AND r.link_proof->>'transactionId'=pg_current_xact_id()::text
 AND r.link_proof->>'backendPid'=pg_backend_pid()::text
 AND ((r.link_proof->>'stage'='PERSON' AND m.user_id IS NULL AND m.status='unlinked'
   AND m.display_name=r.link_proof->'create'->>'displayName'
   AND public.trip_claim_resolution_person_allowed((r.link_proof->>'proposer')::uuid,trip,(r.link_proof->'create'->>'operationId')::uuid,r.link_proof->'create'))
 OR (r.link_proof->>'stage'='LINK' AND m.user_id=r.claimant_account_id AND m.status='linked'))
 AND NOT EXISTS(SELECT 1 FROM public.trip_member_claim_receipts c WHERE c.operation_id=(r.link_proof->>'operationId')::uuid)
 AND EXISTS(SELECT 1 FROM public.trip_claim_resolution_policy p WHERE p.singleton AND p.enabled AND (
  (p.trip_id=trip AND (r.link_proof->>'actor')::uuid=ANY(p.actors)
   AND clock_timestamp()>=p.opens_at AND clock_timestamp()<p.closes_at)
  OR (r.link_proof->'standingDirected'='true'::jsonb AND p.trip_id IS NULL AND cardinality(p.actors)=0
   AND p.opens_at IS NULL AND p.closes_at IS NULL AND NOT p.provisional_read_enabled)))
 AND (r.body->'snapshot'->>'expiresAt')::timestamptz>clock_timestamp())
$$;
REVOKE ALL ON FUNCTION public.trip_claim_resolution_read_state_allowed(uuid)
 FROM PUBLIC,anon,authenticated,service_role,otr_trip_core_v2_gateway,otr_trip_core_v2_writer;
CREATE FUNCTION public.trip_claim_resolution_finalize(actor uuid,trip uuid,canonical_intent text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
#variable_conflict use_variable
DECLARE wire jsonb; cmd jsonb; s jsonb; r public.trip_claim_requests; origin jsonb; op uuid;
 person uuid; proposal jsonb; child jsonb:='null'::jsonb; proof jsonb; affected integer; standing_directed boolean;
BEGIN
 IF session_user<>'otr_trip_core_v2_gateway' OR actor IS NULL OR trip IS NULL OR canonical_intent IS NULL OR octet_length(canonical_intent)>32768
 THEN RAISE EXCEPTION 'CLAIM_FINALIZE_PRINCIPAL' USING ERRCODE='42501';END IF;
 wire:=canonical_intent::jsonb;cmd:=wire->'command';op:=(cmd->>'operationId')::uuid;
 IF wire->'scope' IS DISTINCT FROM jsonb_build_object('actorAccountId',actor,'tripId',trip) OR op IS NULL
 OR jsonb_typeof(cmd) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'CLAIM_FINALIZE_SCOPE' USING ERRCODE='42501';END IF;
 -- Reuse normal-account and Trip-first lock/policy checks. No substituted Session or Auth actor.
 PERFORM public.trip_claim_resolution_state('clock',actor,trip,'{}'::jsonb);
 standing_directed:=NOT EXISTS(SELECT 1 FROM public.trip_claim_resolution_policy p WHERE p.singleton AND p.enabled AND p.trip_id=trip
 AND actor=ANY(p.actors) AND clock_timestamp()>=p.opens_at AND clock_timestamp()<p.closes_at);
 IF standing_directed AND public.trip_claim_resolution_state('writeAllowed',actor,trip,
  jsonb_build_object('requestId',cmd->'requestId')) IS DISTINCT FROM 'true'::jsonb
 THEN RAISE EXCEPTION 'CLAIM_RESOLUTION_WRITE_CLOSED' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM public.trip_claim_requests WHERE request_id=(cmd->>'requestId')::uuid AND trip_id=trip FOR UPDATE;
 IF NOT FOUND OR (cmd->>'expectedRevision')::bigint IS DISTINCT FROM r.revision OR r.link_proof IS NOT NULL
 OR EXISTS(SELECT 1 FROM public.trip_member_claim_receipts c WHERE c.operation_id=op)
 THEN RAISE EXCEPTION 'CLAIM_FINALIZE_CAS' USING ERRCODE='23505';END IF;
 s:=r.body->'snapshot';proposal:=s->'proposal';
 IF (s->>'expiresAt')::timestamptz<=clock_timestamp() OR s->'consent'->>'proposalDigest' IS DISTINCT FROM s->>'proposalDigest'
 OR NOT ((cmd->>'kind'='RESOLVE_CLAIM_REQUEST' AND cmd->'decision'=jsonb_build_object('kind','CONFIRM')
  AND public.trip_claim_resolution_resolver(actor,trip) AND s->>'state'='PENDING_REVIEW'
  AND s->'consent'->>'state'='RECORDED' AND s->'consent'->>'operationId' IS NOT NULL)
 OR (cmd->>'kind'='CONSENT_TO_RESOLUTION' AND actor=r.claimant_account_id AND s->>'state'='AWAITING_CONSENT'
  AND cmd->>'proposalDigest'=s->>'proposalDigest' AND cmd->'explicitConsent'='true'::jsonb)) IS TRUE
 THEN RAISE EXCEPTION 'CLAIM_FINALIZE_CONSENT' USING ERRCODE='42501';END IF;
 origin:=public.trip_claim_resolution_state(CASE WHEN standing_directed THEN 'directedOrigin' ELSE 'origin' END,r.claimant_account_id,trip,
  jsonb_build_object('requestId',r.request_id,'inviteId',r.invite_id,'requestedPersonId',r.original_person_id));
 IF origin IS NULL OR origin='null'::jsonb OR origin->>'fingerprint' IS DISTINCT FROM r.body->>'sourceFingerprint'
 OR origin->>'access' IS DISTINCT FROM s->>'proposedAccess'
 OR (origin->>'expiresAt')::timestamptz IS DISTINCT FROM (s->>'expiresAt')::timestamptz
 THEN RAISE EXCEPTION 'CLAIM_FINALIZE_ORIGIN_CHANGED' USING ERRCODE='42501';END IF;
 IF proposal->>'kind'='NEW_PERSON' THEN
  IF NOT public.trip_claim_resolution_resolver((s->>'proposedByAccountId')::uuid,trip)
   OR proposal->'create'->>'tripId' IS DISTINCT FROM trip::text
  THEN RAISE EXCEPTION 'CLAIM_PERSON_ISSUER_DENIED' USING ERRCODE='42501';END IF;
  person:=(proposal->'create'->>'personId')::uuid;
  IF (proposal->'create'->>'operationId')::uuid IS NOT DISTINCT FROM op
   OR EXISTS(SELECT 1 FROM public.trip_member_claim_receipts c WHERE c.operation_id=(proposal->'create'->>'operationId')::uuid)
   OR EXISTS(SELECT 1 FROM public.trip_person_create_receipts c WHERE c.operation_id=(proposal->'create'->>'operationId')::uuid OR c.person_id=person)
   OR EXISTS(SELECT 1 FROM public.journey_members m WHERE m.id=person)
  THEN RAISE EXCEPTION 'CLAIM_CHILD_OPERATION_COLLISION' USING ERRCODE='23505';END IF;
 ELSE
  IF proposal->>'kind' IS DISTINCT FROM 'EXISTING_PERSON' THEN RAISE EXCEPTION 'CLAIM_TARGET_INVALID';END IF;
  person:=(proposal->>'personId')::uuid;
 END IF;
 IF person IS NULL OR EXISTS(SELECT 1 FROM public.journey_removed_users x WHERE x.trip_id=trip AND x.user_id=r.claimant_account_id)
 OR EXISTS(SELECT 1 FROM public.journey_members x WHERE x.trip_id=trip AND x.user_id=r.claimant_account_id AND x.status='linked')
 THEN RAISE EXCEPTION 'CLAIM_PERSON_LINK_CONFLICT' USING ERRCODE='23505';END IF;
 proof:=jsonb_build_object('operationId',op,'intentDigest',encode(extensions.digest(convert_to('otr-claim-resolution-v1'||chr(10)||canonical_intent,'UTF8'),'sha256'),'hex'),
 'actor',actor,'proposer',s->>'proposedByAccountId','transactionId',pg_current_xact_id()::text,'backendPid',pg_backend_pid(),
 'personId',person,'create',proposal->'create','stage',CASE WHEN proposal->>'kind'='NEW_PERSON' THEN 'PERSON' ELSE 'LINK' END,'personCreateReceipt',child);
 IF standing_directed THEN proof:=proof||'{"standingDirected":true}'::jsonb; END IF;
 UPDATE public.trip_claim_requests SET link_proof=proof WHERE request_id=r.request_id;
 IF proposal->>'kind'='NEW_PERSON' THEN
  -- This is the existing formal Person command, with a separately qualified same-request issuer adapter.
  child:=public.trip_person_cloud_create_command((s->>'proposedByAccountId')::uuid,trip,(proposal->'create'->>'operationId')::uuid,proposal->'create');
  IF child IS NULL OR child->'request' IS DISTINCT FROM proposal->'create'
   OR child->>'actorAccountId' IS DISTINCT FROM s->>'proposedByAccountId'
   OR child->'person'->>'personId' IS DISTINCT FROM person::text OR child->'person'->>'status' IS DISTINCT FROM 'unlinked'
  THEN RAISE EXCEPTION 'CLAIM_CHILD_RECEIPT_BINDING';END IF;
 END IF;
 PERFORM 1 FROM public.journey_members p WHERE p.id=person AND p.trip_id=trip AND p.user_id IS NULL
 AND p.status='unlinked' AND p.linked_at IS NULL AND p.role IN ('group_member','guest') FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'CLAIM_TARGET_NOT_UNLINKED' USING ERRCODE='23505';END IF;
 proof:=jsonb_set(jsonb_set(proof,'{stage}','"LINK"'),'{personCreateReceipt}',child);
 UPDATE public.trip_claim_requests SET link_proof=proof WHERE request_id=r.request_id;
 UPDATE public.journey_members SET user_id=r.claimant_account_id,status='linked',linked_at=clock_timestamp(),updated_at=clock_timestamp()
 WHERE id=person AND trip_id=trip AND user_id IS NULL AND status='unlinked';
 GET DIAGNOSTICS affected=ROW_COUNT;
 IF affected<>1 THEN RAISE EXCEPTION 'CLAIM_TARGET_CONCURRENT' USING ERRCODE='23505';END IF;
 -- Preserve the original directed Person/source; do not retarget it to manufacture a v1 proof.
 IF EXISTS(SELECT 1 FROM public.trip_directed_invite_targets d WHERE d.invite_id=r.invite_id) THEN
  UPDATE public.trip_directed_invite_targets SET status='CLAIMED',claimed_by=r.claimant_account_id WHERE invite_id=r.invite_id AND status='PENDING';
  IF NOT FOUND THEN RAISE EXCEPTION 'CLAIM_SOURCE_CONCURRENT' USING ERRCODE='23505';END IF;
  UPDATE public.journey_invites SET used_count=used_count+1,is_active=false WHERE id=r.invite_id;
 ELSE
  UPDATE public.journey_invites SET used_count=used_count+1,is_active=(max_uses IS NULL OR used_count+1<max_uses) WHERE id=r.invite_id AND is_active AND (max_uses IS NULL OR used_count<max_uses);
  IF NOT FOUND THEN RAISE EXCEPTION 'CLAIM_SOURCE_CONCURRENT' USING ERRCODE='23505';END IF;
 END IF;
 RETURN jsonb_build_object('linkedPersonId',person,'personCreateReceipt',child);
END $$;
REVOKE ALL ON FUNCTION public.trip_claim_resolution_finalize(uuid,uuid,text)
 FROM PUBLIC,anon,authenticated,service_role,otr_trip_core_v2_gateway;
COMMIT;
