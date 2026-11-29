-- Uninstalled candidate; exact preimage/ACL/role qualification remains Root2's protected packet.
BEGIN;
DO $$ BEGIN
 IF current_setting('otr.auth.claim_resolution_candidate',true) IS DISTINCT FROM 'SOURCE_ONLY_20261115'
 THEN RAISE EXCEPTION 'CLAIM_RESOLUTION_INSTALL_CLOSED'; END IF;
 IF to_regprocedure('extensions.digest(bytea,text)') IS NULL THEN RAISE EXCEPTION 'CLAIM_DIGEST_DEPENDENCY_REQUIRED'; END IF;
 IF to_regclass('public.trip_claim_requests') IS NOT NULL OR to_regclass('public.trip_claim_provisional_grants') IS NOT NULL OR to_regclass('public.trip_claim_resolution_policy') IS NOT NULL
 THEN RAISE EXCEPTION 'CLAIM_RESOLUTION_EXPECTED_ABSENT'; END IF;
END $$;
CREATE TABLE public.trip_claim_requests (
 request_id uuid PRIMARY KEY, trip_id uuid NOT NULL REFERENCES public.trips(id),
 claimant_account_id uuid NOT NULL REFERENCES auth.users(id),
 original_person_id uuid NOT NULL REFERENCES public.journey_members(id),
 invite_id uuid NOT NULL REFERENCES public.journey_invites(id),
 revision bigint NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740991), last_operation_id uuid NOT NULL, body jsonb NOT NULL, link_proof jsonb
);
CREATE TABLE public.trip_claim_provisional_grants (
 grant_id uuid PRIMARY KEY, request_id uuid UNIQUE NOT NULL REFERENCES public.trip_claim_requests(request_id),
 trip_id uuid NOT NULL REFERENCES public.trips(id), claimant_account_id uuid NOT NULL REFERENCES auth.users(id),
 revision bigint NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740991),
 state text NOT NULL CHECK(state IN ('ACTIVE','REVOKED','EXPIRED')), revoked_operation_id uuid, created_operation_id uuid NOT NULL, expires_at timestamptz NOT NULL CHECK(isfinite(expires_at))
);
-- Provisional grants are issued only through the request-bound method below, never as Membership.
CREATE TABLE public.trip_claim_resolution_policy (
 singleton boolean PRIMARY KEY CHECK(singleton), enabled boolean NOT NULL DEFAULT false,
 trip_id uuid REFERENCES public.trips(id), actors uuid[] NOT NULL DEFAULT '{}',
 opens_at timestamptz, closes_at timestamptz, provisional_read_enabled boolean NOT NULL DEFAULT false,
 CHECK((NOT enabled OR
 (trip_id IS NULL AND cardinality(actors)=0 AND opens_at IS NULL AND closes_at IS NULL AND NOT provisional_read_enabled)
 OR (trip_id IS NOT NULL AND cardinality(actors)>0 AND
 isfinite(opens_at) AND isfinite(closes_at) AND opens_at<closes_at)) IS TRUE)
);
INSERT INTO public.trip_claim_resolution_policy(singleton) VALUES(true);
ALTER TABLE public.trip_claim_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trip_claim_provisional_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trip_claim_resolution_policy ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.trip_claim_requests,public.trip_claim_provisional_grants,public.trip_claim_resolution_policy
 FROM PUBLIC,anon,authenticated,service_role,otr_trip_core_v2_gateway;
ALTER TABLE public.trip_member_claim_receipts
 ADD COLUMN receipt_version integer NOT NULL DEFAULT 1,
 ADD COLUMN request_id uuid REFERENCES public.trip_claim_requests(request_id),
 ADD COLUMN receipt_body jsonb;
ALTER TABLE public.trip_member_claim_receipts DROP CONSTRAINT trip_member_claim_receipts_outcome_check;
ALTER TABLE public.trip_member_claim_receipts ADD CONSTRAINT trip_member_claim_receipts_outcome_check CHECK(
 (receipt_version=1 AND request_id IS NULL AND receipt_body IS NULL AND outcome IN ('ISSUED','LINKED','ALREADY_LINKED','INVITE_REVOKED')) OR
 (receipt_version=2 AND request_id IS NOT NULL AND receipt_body IS NOT NULL AND receipt_body->>'receiptVersion' IS NOT DISTINCT FROM '2' AND
 outcome IN ('PENDING_REVIEW','AWAITING_CONSENT','LINKED','REJECTED','EXPIRED')));

CREATE FUNCTION public.trip_claim_resolution_resolver(actor uuid,trip uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce(public.trip_core_membership_management_role(actor,trip) IN ('owner','organizer'),false)
$$;
REVOKE ALL ON FUNCTION public.trip_claim_resolution_resolver(uuid,uuid)
 FROM PUBLIC,anon,authenticated,service_role,otr_trip_core_v2_gateway;

CREATE FUNCTION public.trip_claim_resolution_state(method text,actor uuid,trip uuid,payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
#variable_conflict use_variable
DECLARE r public.trip_claim_requests; prior public.trip_member_claim_receipts; g public.trip_claim_provisional_grants;
 row_json jsonb; snap jsonb; rec jsonb; wire jsonb; origin_fact jsonb; label_fact jsonb; source_current boolean; allowed boolean; standing_policy boolean:=false; standing_request boolean:=false; request_key uuid; expected bigint; at_time timestamptz;
BEGIN
 IF session_user<>'otr_trip_core_v2_gateway' OR actor IS NULL OR trip IS NULL OR jsonb_typeof(payload) IS DISTINCT FROM 'object' OR octet_length(payload::text)>32768
 THEN RAISE EXCEPTION 'CLAIM_RESOLUTION_PRINCIPAL_REQUIRED' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM auth.users u WHERE u.id=actor AND NOT u.is_anonymous AND u.deleted_at IS NULL
 AND (u.banned_until IS NULL OR u.banned_until<=clock_timestamp()) FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'CLAIM_RESOLUTION_NORMAL_ACCOUNT_REQUIRED' USING ERRCODE='42501'; END IF;
 -- Same first lock as existing Claim: serialize Trip before Person/receipt/grant work.
 PERFORM 1 FROM public.trips WHERE id=trip FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'CLAIM_RESOLUTION_TRIP_REQUIRED' USING ERRCODE='42501'; END IF;
 IF method='origin' THEN
  origin_fact:=public.trip_claim_resolution_state('directedOrigin',actor,trip,payload);
  IF origin_fact IS NOT NULL AND origin_fact<>'null'::jsonb THEN RETURN origin_fact;END IF;
  IF to_regprocedure('public.trip_claim_general_bound_origin(uuid,uuid,uuid,uuid,uuid)') IS NULL THEN RETURN 'null'::jsonb; END IF;
  RETURN public.trip_claim_general_bound_origin(actor,trip,(payload->>'requestId')::uuid,(payload->>'inviteId')::uuid,(payload->>'requestedPersonId')::uuid);
 END IF;
 IF method='generalInitialPersons' THEN
  -- AUTH-06 Choose another: only names of currently unconnected Persons, never a member roster.
  IF EXISTS(SELECT 1 FROM public.trip_claim_requests q WHERE q.request_id=(payload->>'requestId')::uuid) THEN RETURN 'null'::jsonb;END IF;
  origin_fact:=public.trip_claim_general_origin_fact(actor,trip,(payload->>'inviteId')::uuid);
  IF origin_fact IS NULL OR NOT EXISTS(SELECT 1 FROM public.trip_claim_origin_bindings b
   WHERE b.request_id=(payload->>'requestId')::uuid AND b.trip_id=trip AND b.claimant_account_id=actor
   AND b.invite_id=(payload->>'inviteId')::uuid AND b.source_fingerprint=origin_fact->>'fingerprint'
   AND b.expires_at=(origin_fact->>'expiresAt')::timestamptz) THEN RETURN 'null'::jsonb;END IF;
  RETURN (WITH eligible AS (
   SELECT p.id,p.display_name FROM public.journey_members p WHERE p.trip_id=trip
   AND p.role IN ('group_member','guest') AND p.user_id IS NULL AND p.status='unlinked' AND p.linked_at IS NULL
   AND p.display_name IS NOT NULL AND btrim(p.display_name)<>'' AND char_length(p.display_name)<=256
   AND ((payload->>'afterPersonId') IS NULL OR p.id>(payload->>'afterPersonId')::uuid)
   ORDER BY p.id LIMIT 51
  ), page AS (SELECT * FROM eligible ORDER BY id LIMIT 50)
  SELECT jsonb_build_object('version',1,'accountId',actor,'tripId',trip,'requestId',payload->>'requestId','inviteId',payload->>'inviteId',
   'tripName',(SELECT t.name FROM public.trips t WHERE t.id=trip),'expiresAt',origin_fact->'expiresAt','persons',coalesce((SELECT jsonb_agg(jsonb_build_object('personId',id,'displayName',display_name) ORDER BY id) FROM page),'[]'::jsonb),
   'nextPersonId',CASE WHEN (SELECT count(*) FROM eligible)>50 THEN (SELECT id FROM page ORDER BY id DESC LIMIT 1) ELSE NULL END));
 END IF;
 IF method='directedOrigin' THEN
  -- This qualifies only an existing recipient-bound directed source, never UUID possession or a general token.
  SELECT jsonb_build_object('inviteId',i.id,'tripId',i.trip_id,'claimant',d.target_account_id,
   'originalPersonId',d.person_id,'approvedBy',d.approved_by,'access','READ','expiresAt',i.expires_at)
  INTO origin_fact FROM public.journey_invites i
  JOIN public.trip_directed_invite_targets d ON d.invite_id=i.id AND d.trip_id=i.trip_id
  JOIN public.journey_members p ON p.id=d.person_id AND p.trip_id=d.trip_id
  JOIN public.trips t ON t.id=d.trip_id
  WHERE i.id=(payload->>'inviteId')::uuid AND i.trip_id=trip
   AND d.target_account_id=actor AND d.person_id=(payload->>'requestedPersonId')::uuid
   AND d.status='PENDING' AND d.claimed_by IS NULL AND i.created_by=d.approved_by
   AND i.is_active IS FALSE AND i.max_uses=1 AND i.used_count=0
   AND i.expires_at>clock_timestamp() AND isfinite(i.expires_at)
   AND p.status='unlinked' AND p.user_id IS NULL AND p.linked_at IS NULL
   AND NOT EXISTS(SELECT 1 FROM public.journey_removed_users x WHERE x.trip_id=trip AND x.user_id=actor)
   AND NOT EXISTS(SELECT 1 FROM public.journey_members x WHERE x.trip_id=trip AND x.user_id=actor AND x.status='linked')
  FOR SHARE OF i,d,p;
  IF origin_fact IS NULL THEN RETURN 'null'::jsonb; END IF;
  RETURN jsonb_build_object('fingerprint',encode(extensions.digest(convert_to('otr-claim-directed-origin-v1'||chr(10)||origin_fact::text,'UTF8'),'sha256'),'hex'),
   'access','READ','expiresAt',origin_fact->'expiresAt');
 END IF;
 IF method='clock' THEN RETURN to_jsonb(clock_timestamp()); END IF;
 IF method='resolver' THEN RETURN to_jsonb(public.trip_claim_resolution_resolver(actor,trip)); END IF;
 IF method IN ('writeAllowed','createPersonContext','saveRequest','saveReceipt','issueGrant','revokeGrant') THEN
  SELECT EXISTS(SELECT 1 FROM public.trip_claim_resolution_policy p WHERE p.singleton AND p.enabled
   AND p.trip_id=trip AND actor=ANY(p.actors) AND clock_timestamp()>=p.opens_at AND clock_timestamp()<p.closes_at) INTO allowed;
  IF NOT allowed THEN
   SELECT EXISTS(SELECT 1 FROM public.trip_claim_resolution_policy p WHERE p.singleton AND p.enabled
    AND p.trip_id IS NULL AND cardinality(p.actors)=0 AND p.opens_at IS NULL AND p.closes_at IS NULL
    AND NOT p.provisional_read_enabled FOR SHARE) INTO standing_policy;
   IF standing_policy THEN
    request_key:=(CASE method WHEN 'saveRequest' THEN payload->'row'->'snapshot'->>'requestId'
     WHEN 'saveReceipt' THEN payload->'receipt'->>'requestId' ELSE payload->>'requestId' END)::uuid;
    standing_request:=EXISTS(SELECT 1 FROM public.trip_claim_requests q
     JOIN public.trip_directed_invite_targets d ON d.invite_id=q.invite_id AND d.trip_id=q.trip_id
      AND d.target_account_id=q.claimant_account_id AND d.person_id=q.original_person_id
     WHERE q.request_id=request_key AND q.trip_id=trip
      AND (q.claimant_account_id=actor OR public.trip_claim_resolution_resolver(actor,trip)));
   END IF;
  END IF;
 END IF;
 IF method='writeAllowed' THEN RETURN to_jsonb(allowed OR standing_request); END IF;
 IF method='receipt' THEN
  SELECT * INTO prior FROM public.trip_member_claim_receipts WHERE operation_id=(payload->>'operationId')::uuid;
  IF NOT FOUND THEN RETURN 'null'::jsonb; END IF;
  -- Identity metadata is internal; bridges must never expose a foreign receipt body.
  RETURN jsonb_build_object('version',prior.receipt_version,'actor',prior.actor_account_id,'trip',prior.trip_id,
   'request',prior.request_id,'digest',prior.intent_digest,
   'body',CASE WHEN prior.receipt_version=2 AND prior.actor_account_id=actor AND prior.trip_id=trip THEN prior.receipt_body ELSE NULL END);
 END IF;
 IF method='decisionFacts' THEN
  SELECT * INTO r FROM public.trip_claim_requests WHERE request_id=(payload->>'requestId')::uuid AND trip_id=trip FOR UPDATE;
  IF NOT FOUND OR NOT(r.claimant_account_id=actor OR public.trip_claim_resolution_resolver(actor,trip)) THEN RETURN 'null'::jsonb;END IF;
  source_current:=false;
  IF EXISTS(SELECT 1 FROM auth.users u WHERE u.id=r.claimant_account_id AND NOT u.is_anonymous AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<=clock_timestamp())) THEN
   origin_fact:=public.trip_claim_resolution_state('origin',r.claimant_account_id,trip,jsonb_build_object('requestId',r.request_id,'inviteId',r.invite_id,'requestedPersonId',r.original_person_id));
   source_current:=(origin_fact IS NOT NULL AND origin_fact<>'null'::jsonb AND origin_fact->>'fingerprint'=r.body->>'sourceFingerprint'
    AND origin_fact->>'access'=r.body->'snapshot'->>'proposedAccess'
    AND (origin_fact->>'expiresAt')::timestamptz=(r.body->'snapshot'->>'expiresAt')::timestamptz) IS TRUE;
  END IF;
  IF r.body->'snapshot'->'proposal'->>'kind'='EXISTING_PERSON' AND (public.trip_claim_resolution_resolver(actor,trip)
   OR (actor=r.claimant_account_id AND source_current AND r.body->'snapshot'->>'state' IN ('PENDING_REVIEW','AWAITING_CONSENT') AND (r.body->'snapshot'->>'expiresAt')::timestamptz>clock_timestamp())) THEN
   SELECT jsonb_build_object('personId',p.id,'displayName',p.display_name) INTO label_fact FROM public.journey_members p
   WHERE p.id=(r.body->'snapshot'->'proposal'->>'personId')::uuid AND p.trip_id=trip AND p.role IN ('group_member','guest')
    AND p.display_name IS NOT NULL AND btrim(p.display_name)<>'' AND char_length(p.display_name)<=256
    AND (public.trip_claim_resolution_resolver(actor,trip) OR (p.user_id IS NULL AND p.status='unlinked' AND p.linked_at IS NULL)) FOR SHARE;
  END IF;
  RETURN jsonb_build_object('sourceCurrent',source_current,'proposalPreview',label_fact);
 END IF;
 IF method='createPersonContext' THEN
  IF NOT public.trip_claim_resolution_resolver(actor,trip) OR NOT (allowed OR standing_request)
  THEN RETURN 'null'::jsonb;END IF;
  SELECT * INTO r FROM public.trip_claim_requests WHERE request_id=(payload->>'requestId')::uuid AND trip_id=trip FOR UPDATE;
  IF NOT FOUND OR r.body->'snapshot'->>'state' NOT IN ('PENDING_REVIEW','AWAITING_CONSENT')
   OR (r.body->'snapshot'->>'expiresAt')::timestamptz<=clock_timestamp() THEN RETURN 'null'::jsonb;END IF;
  origin_fact:=public.trip_claim_resolution_state('decisionFacts',actor,trip,payload);
  IF origin_fact->'sourceCurrent' IS DISTINCT FROM 'true'::jsonb THEN RETURN 'null'::jsonb;END IF;
  RETURN (SELECT jsonb_build_object('version',1,'actorAccountId',actor,'tripId',trip,'requestId',r.request_id,'requestRevision',r.revision,
   'expectedEpoch',c.epoch,'expectedAccessRevision',c.access_revision) FROM public.trip_core_read_state c WHERE c.trip_id=trip);
 END IF;
 IF method='pendingIndex' THEN
  IF NOT public.trip_claim_resolution_resolver(actor,trip) AND NOT EXISTS(SELECT 1 FROM public.trip_claim_requests q WHERE q.trip_id=trip AND q.claimant_account_id=actor) THEN RETURN 'null'::jsonb;END IF;
  RETURN (WITH authorized AS (
   SELECT q.* FROM public.trip_claim_requests q WHERE q.trip_id=trip
    AND (q.claimant_account_id=actor OR public.trip_claim_resolution_resolver(actor,trip))
    AND q.body->'snapshot'->>'state' IN ('PENDING_REVIEW','AWAITING_CONSENT')
    AND (q.body->'snapshot'->>'expiresAt')::timestamptz>clock_timestamp()
    AND ((payload->>'afterRequestId') IS NULL OR q.request_id>(payload->>'afterRequestId')::uuid)
   ORDER BY q.request_id LIMIT 51
  ), page AS (
   SELECT q.*,c.operation_id AS initial_operation FROM authorized q JOIN LATERAL (
    SELECT c.operation_id FROM public.trip_member_claim_receipts c WHERE c.request_id=q.request_id AND c.trip_id=q.trip_id
    AND c.actor_account_id=q.claimant_account_id AND c.receipt_version=2
    AND c.receipt_body->>'commandKind'='SUBMIT_PENDING_CLAIM'
    AND c.receipt_body->'beforeRevision'='null'::jsonb AND c.receipt_body->'afterRevision'='1'::jsonb
   ) c ON true ORDER BY q.request_id LIMIT 50
  ) SELECT jsonb_build_object('requests',coalesce(jsonb_agg(jsonb_build_object('requestId',request_id,'inviteId',invite_id,
   'initialSubmitOperationId',initial_operation,'revision',revision,'state',body->'snapshot'->>'state',
   'originalPersonId',original_person_id,'claimantAccountId',claimant_account_id,'expiresAt',body->'snapshot'->>'expiresAt') ORDER BY request_id),'[]'::jsonb),
   'nextRequestId',CASE WHEN (SELECT count(*) FROM authorized)>50 THEN (SELECT request_id FROM page ORDER BY request_id DESC LIMIT 1) ELSE NULL END)
   FROM page);
 END IF;
 IF method='request' THEN
  SELECT * INTO r FROM public.trip_claim_requests WHERE request_id=(payload->>'requestId')::uuid AND trip_id=trip FOR UPDATE;
  IF NOT FOUND OR NOT(r.claimant_account_id=actor OR public.trip_claim_resolution_resolver(actor,trip)) THEN RETURN 'null'::jsonb; END IF;
  SELECT * INTO g FROM public.trip_claim_provisional_grants WHERE request_id=r.request_id FOR UPDATE;
  IF FOUND AND (g.trip_id<>trip OR g.claimant_account_id<>r.claimant_account_id) THEN RAISE EXCEPTION 'CLAIM_GRANT_BINDING'; END IF;
  RETURN jsonb_set(r.body,'{snapshot,provisionalGrant}',CASE WHEN g.grant_id IS NULL THEN 'null'::jsonb ELSE
   jsonb_build_object('grantId',g.grant_id,'requestId',g.request_id,'tripId',g.trip_id,'claimantAccountId',g.claimant_account_id,
    'revision',g.revision,'access','SHARED_READ_ONLY','state',CASE WHEN g.state='ACTIVE' AND g.expires_at<=clock_timestamp() THEN 'EXPIRED' ELSE g.state END,'expiresAt',g.expires_at) END);
 END IF;
 IF method='sharedGrant' THEN
  SELECT * INTO r FROM public.trip_claim_requests WHERE request_id=(payload->>'requestId')::uuid AND trip_id=trip AND claimant_account_id=actor FOR UPDATE;
  IF NOT FOUND OR r.body->'snapshot'->>'state' NOT IN ('PENDING_REVIEW','AWAITING_CONSENT') THEN RETURN 'null'::jsonb;END IF;
  SELECT * INTO g FROM public.trip_claim_provisional_grants WHERE request_id=r.request_id AND trip_id=trip AND claimant_account_id=actor FOR UPDATE;
  IF NOT FOUND OR g.state<>'ACTIVE' OR g.expires_at<=clock_timestamp() THEN RETURN 'null'::jsonb;END IF;
  IF NOT EXISTS(SELECT 1 FROM public.trip_claim_resolution_policy p WHERE p.singleton AND p.enabled AND p.provisional_read_enabled
   AND p.trip_id=trip AND actor=ANY(p.actors) AND clock_timestamp()>=p.opens_at AND clock_timestamp()<p.closes_at)
  THEN RETURN 'null'::jsonb;END IF;
  origin_fact:=public.trip_claim_resolution_state('origin',actor,trip,jsonb_build_object('requestId',r.request_id,'inviteId',r.invite_id,'requestedPersonId',r.original_person_id));
  IF origin_fact IS NULL OR origin_fact='null'::jsonb OR origin_fact->>'fingerprint' IS DISTINCT FROM r.body->>'sourceFingerprint'
   OR g.expires_at>(origin_fact->>'expiresAt')::timestamptz THEN RETURN 'null'::jsonb;END IF;
  RETURN jsonb_build_object('grantId',g.grant_id,'requestId',g.request_id,'tripId',g.trip_id,'claimantAccountId',g.claimant_account_id,
   'revision',g.revision,'access','SHARED_READ_ONLY','state','ACTIVE','expiresAt',g.expires_at);
 END IF;
 IF allowed IS NOT TRUE AND NOT (standing_policy AND (CASE method
  WHEN 'saveRequest' THEN payload->'expectedRevision'='null'::jsonb OR standing_request
  WHEN 'saveReceipt' THEN standing_request
  WHEN 'issueGrant' THEN standing_request
  WHEN 'revokeGrant' THEN standing_request
  ELSE false END) IS TRUE)
 THEN RAISE EXCEPTION 'CLAIM_RESOLUTION_WRITE_CLOSED' USING ERRCODE='42501'; END IF;
 IF method='issueGrant' THEN
  SELECT * INTO r FROM public.trip_claim_requests WHERE request_id=(payload->>'requestId')::uuid AND trip_id=trip AND claimant_account_id=actor FOR UPDATE;
  IF NOT FOUND OR r.revision<>1 OR r.last_operation_id IS DISTINCT FROM (payload->>'operationId')::uuid
   OR r.body->'snapshot'->>'state' IS DISTINCT FROM 'PENDING_REVIEW'
  THEN RAISE EXCEPTION 'CLAIM_GRANT_ISSUE_BINDING' USING ERRCODE='42501';END IF;
  IF standing_policy OR NOT EXISTS(SELECT 1 FROM public.trip_claim_resolution_policy p WHERE p.singleton AND p.provisional_read_enabled)
  THEN RETURN 'null'::jsonb;END IF;
  origin_fact:=public.trip_claim_resolution_state('origin',actor,trip,jsonb_build_object('requestId',r.request_id,'inviteId',r.invite_id,'requestedPersonId',r.original_person_id));
  IF origin_fact IS NULL OR origin_fact='null'::jsonb OR origin_fact->>'fingerprint' IS DISTINCT FROM r.body->>'sourceFingerprint'
   OR (origin_fact->>'expiresAt')::timestamptz IS DISTINCT FROM (r.body->'snapshot'->>'expiresAt')::timestamptz
  THEN RAISE EXCEPTION 'CLAIM_GRANT_ORIGIN_CHANGED' USING ERRCODE='42501';END IF;
  INSERT INTO public.trip_claim_provisional_grants(grant_id,request_id,trip_id,claimant_account_id,revision,state,created_operation_id,expires_at)
   VALUES(r.request_id,r.request_id,trip,actor,1,'ACTIVE',r.last_operation_id,least((origin_fact->>'expiresAt')::timestamptz,(SELECT p.closes_at FROM public.trip_claim_resolution_policy p WHERE p.singleton)));
  RETURN public.trip_claim_resolution_state('sharedGrant',actor,trip,jsonb_build_object('requestId',r.request_id));
 END IF;
 IF method='saveRequest' THEN
  row_json:=payload->'row';snap:=row_json->'snapshot';expected:=(payload->>'expectedRevision')::bigint;
  IF (snap->>'tripId')::uuid IS DISTINCT FROM trip OR (snap->>'requestId') IS NULL OR jsonb_typeof(snap) IS DISTINCT FROM 'object'
   OR row_json->>'sourceFingerprint' IS NULL OR row_json->>'sourceFingerprint' !~ '^[a-f0-9]{64}$'
  THEN RAISE EXCEPTION 'CLAIM_REQUEST_SCOPE' USING ERRCODE='42501'; END IF;
  SELECT * INTO r FROM public.trip_claim_requests WHERE request_id=(snap->>'requestId')::uuid FOR UPDATE;
  IF expected IS NULL THEN
   IF FOUND OR (snap->>'claimantAccountId')::uuid IS DISTINCT FROM actor OR snap->>'revision' IS DISTINCT FROM '1' OR snap->>'state' IS DISTINCT FROM 'PENDING_REVIEW'
   THEN RAISE EXCEPTION 'CLAIM_REQUEST_CAS' USING ERRCODE='23505'; END IF;
   IF NOT EXISTS(SELECT 1 FROM public.journey_members p WHERE p.id=(snap->>'originalPersonId')::uuid AND p.trip_id=trip
    AND p.user_id IS NULL AND p.status='unlinked' AND p.linked_at IS NULL AND p.role IN ('group_member','guest'))
   THEN RAISE EXCEPTION 'CLAIM_INITIAL_PERSON_NOT_UNLINKED' USING ERRCODE='42501';END IF;
   origin_fact:=public.trip_claim_resolution_state(CASE WHEN standing_policy THEN 'directedOrigin' ELSE 'origin' END,
    actor,trip,jsonb_build_object('requestId',snap->'requestId','inviteId',row_json->'inviteId','requestedPersonId',snap->'originalPersonId'));
   IF origin_fact IS NULL OR origin_fact='null'::jsonb
    OR origin_fact->>'fingerprint' IS DISTINCT FROM row_json->>'sourceFingerprint'
    OR origin_fact->>'access' IS DISTINCT FROM snap->>'proposedAccess'
    OR (origin_fact->>'expiresAt')::timestamptz IS DISTINCT FROM (snap->>'expiresAt')::timestamptz
   THEN RAISE EXCEPTION 'CLAIM_REQUEST_ORIGIN_CHANGED' USING ERRCODE='42501'; END IF;
   IF standing_policy AND (
    snap->'proposal' IS DISTINCT FROM jsonb_build_object('kind','EXISTING_PERSON','personId',snap->'originalPersonId')
    OR snap->>'proposedByAccountId' IS DISTINCT FROM actor::text OR snap->>'proposalRevision' IS DISTINCT FROM '1'
    OR snap->>'proposalOperationId' IS DISTINCT FROM payload->>'operationId'
    OR snap->'consent' IS DISTINCT FROM jsonb_build_object('state','RECORDED','proposalDigest',snap->'proposalDigest','operationId',payload->'operationId')
    OR snap->>'proposalDigest' IS NULL OR snap->'provisionalGrant' IS DISTINCT FROM 'null'::jsonb)
   THEN RAISE EXCEPTION 'CLAIM_REQUEST_INITIAL_BINDING' USING ERRCODE='42501'; END IF;
   IF standing_policy AND EXISTS(SELECT 1 FROM public.trip_claim_requests q
    WHERE q.trip_id=trip AND q.claimant_account_id=actor AND q.invite_id=(row_json->>'inviteId')::uuid
    AND q.body->'snapshot'->>'state' IN ('PENDING_REVIEW','AWAITING_CONSENT'))
   THEN RAISE EXCEPTION 'CLAIM_REQUEST_ALREADY_PENDING' USING ERRCODE='23505'; END IF;
   INSERT INTO public.trip_claim_requests(request_id,trip_id,claimant_account_id,original_person_id,invite_id,revision,last_operation_id,body) VALUES((snap->>'requestId')::uuid,trip,actor,(snap->>'originalPersonId')::uuid,
    (row_json->>'inviteId')::uuid,1,(payload->>'operationId')::uuid,row_json);
  ELSE
   IF NOT FOUND OR r.trip_id<>trip OR r.revision<>expected OR (snap->>'revision')::bigint IS DISTINCT FROM expected+1
    OR (snap->>'claimantAccountId')::uuid IS DISTINCT FROM r.claimant_account_id OR (snap->>'originalPersonId')::uuid IS DISTINCT FROM r.original_person_id
    OR (row_json->>'inviteId')::uuid IS DISTINCT FROM r.invite_id OR row_json->>'sourceFingerprint' IS DISTINCT FROM r.body->>'sourceFingerprint'
    OR r.body->'snapshot'->>'state' IN ('LINKED','REJECTED','EXPIRED')
   THEN RAISE EXCEPTION 'CLAIM_REQUEST_CAS' USING ERRCODE='23505'; END IF;
   IF NOT public.trip_claim_resolution_resolver(actor,trip) AND NOT(r.claimant_account_id=actor
    AND r.body->'snapshot'->>'state'='AWAITING_CONSENT' AND snap->>'state'='LINKED'
    AND (snap-ARRAY['revision','state','consent','provisionalGrant']) IS NOT DISTINCT FROM
      ((r.body->'snapshot')-ARRAY['revision','state','consent','provisionalGrant']))
   THEN RAISE EXCEPTION 'CLAIM_RESOLVER_DENIED' USING ERRCODE='42501'; END IF;
   IF standing_policy THEN
    IF (r.body->'snapshot'->>'expiresAt')::timestamptz<=clock_timestamp()
     OR snap->'expiresAt' IS DISTINCT FROM r.body->'snapshot'->'expiresAt'
     OR snap->'proposedAccess' IS DISTINCT FROM r.body->'snapshot'->'proposedAccess'
    THEN RAISE EXCEPTION 'CLAIM_REQUEST_ORIGIN_CHANGED' USING ERRCODE='42501'; END IF;
    IF snap->>'state'='LINKED' THEN
     -- The invite has already been consumed by finalize in this transaction.
     IF (r.link_proof->>'stage'='LINK' AND r.link_proof->'standingDirected'='true'::jsonb
      AND r.link_proof->>'transactionId'=pg_current_xact_id()::text AND r.link_proof->>'backendPid'=pg_backend_pid()::text
      AND r.link_proof->>'actor'=actor::text AND r.link_proof->>'operationId'=payload->>'operationId') IS NOT TRUE
     THEN RAISE EXCEPTION 'CLAIM_LINK_NOT_VERIFIED' USING ERRCODE='42501'; END IF;
    ELSIF snap->>'state'='AWAITING_CONSENT' THEN
     IF (snap->>'proposedByAccountId'=actor::text AND snap->>'proposalOperationId'=payload->>'operationId'
      AND snap->'proposalRevision'=snap->'revision' AND snap->>'proposalDigest' IS NOT NULL
      AND snap->'consent'=jsonb_build_object('state','REQUIRED','proposalDigest',snap->'proposalDigest','operationId',NULL)
      AND CASE snap->'proposal'->>'kind'
       WHEN 'EXISTING_PERSON' THEN EXISTS(SELECT 1 FROM public.journey_members m
        WHERE m.trip_id=trip AND m.id=(snap->'proposal'->>'personId')::uuid AND m.status='unlinked'
         AND m.user_id IS NULL AND m.linked_at IS NULL AND m.role IN ('group_member','guest') FOR SHARE)
       WHEN 'NEW_PERSON' THEN snap->'proposal'->'create'->>'tripId'=trip::text
       ELSE false END) IS NOT TRUE
     THEN RAISE EXCEPTION 'CLAIM_REQUEST_PROPOSAL_BINDING' USING ERRCODE='42501'; END IF;
     origin_fact:=public.trip_claim_resolution_state('directedOrigin',r.claimant_account_id,trip,
      jsonb_build_object('inviteId',r.invite_id,'requestedPersonId',r.original_person_id));
     IF origin_fact->>'fingerprint' IS DISTINCT FROM r.body->>'sourceFingerprint'
      OR origin_fact->>'access' IS DISTINCT FROM r.body->'snapshot'->>'proposedAccess'
      OR (origin_fact->>'expiresAt')::timestamptz IS DISTINCT FROM (r.body->'snapshot'->>'expiresAt')::timestamptz
     THEN RAISE EXCEPTION 'CLAIM_REQUEST_ORIGIN_CHANGED' USING ERRCODE='42501'; END IF;
    ELSIF snap->>'state' IS DISTINCT FROM 'REJECTED' THEN
     RAISE EXCEPTION 'CLAIM_RESOLUTION_WRITE_CLOSED' USING ERRCODE='42501';
    END IF;
   END IF;
   IF snap->>'state'='LINKED' AND NOT EXISTS(SELECT 1 FROM public.journey_members m WHERE m.trip_id=trip
    AND m.id=coalesce(snap->'proposal'->>'personId',snap->'proposal'->'create'->>'personId')::uuid
    AND m.user_id=r.claimant_account_id AND m.status='linked') THEN RAISE EXCEPTION 'CLAIM_LINK_NOT_VERIFIED'; END IF;
   UPDATE public.trip_claim_requests SET revision=expected+1,last_operation_id=(payload->>'operationId')::uuid,body=row_json WHERE request_id=r.request_id;
  END IF;
  RETURN 'true'::jsonb;
 ELSIF method='revokeGrant' THEN
  SELECT * INTO r FROM public.trip_claim_requests WHERE request_id=(payload->>'requestId')::uuid AND trip_id=trip FOR UPDATE;
  IF NOT FOUND OR NOT(r.claimant_account_id=actor OR public.trip_claim_resolution_resolver(actor,trip))
  THEN RAISE EXCEPTION 'CLAIM_GRANT_DENIED' USING ERRCODE='42501'; END IF;
  IF standing_policy AND (CASE payload->>'reason'
   WHEN 'REQUEST_REJECTED' THEN public.trip_claim_resolution_resolver(actor,trip)
   WHEN 'REQUEST_LINKED' THEN r.link_proof->'standingDirected'='true'::jsonb
    AND r.link_proof->>'transactionId'=pg_current_xact_id()::text AND r.link_proof->>'backendPid'=pg_backend_pid()::text
    AND r.link_proof->>'actor'=actor::text AND r.link_proof->>'operationId'=payload->>'operationId'
   ELSE false END) IS NOT TRUE
  THEN RAISE EXCEPTION 'CLAIM_GRANT_DENIED' USING ERRCODE='42501'; END IF;
  SELECT * INTO g FROM public.trip_claim_provisional_grants WHERE request_id=r.request_id FOR UPDATE;
  IF NOT FOUND OR g.state<>'ACTIVE' THEN RETURN 'null'::jsonb; END IF;
  IF g.trip_id<>trip OR g.claimant_account_id<>r.claimant_account_id
   OR (payload->>'reason' IN ('REQUEST_REJECTED','REQUEST_LINKED')) IS DISTINCT FROM true THEN RAISE EXCEPTION 'CLAIM_GRANT_BINDING'; END IF;
  at_time:=clock_timestamp();
  UPDATE public.trip_claim_provisional_grants SET state='REVOKED',revision=revision+1,revoked_operation_id=(payload->>'operationId')::uuid WHERE grant_id=g.grant_id AND revision=g.revision;
  RETURN jsonb_build_object('operationId',(payload->>'operationId')::uuid,'requestId',r.request_id,'grantId',g.grant_id,
   'tripId',trip,'claimantAccountId',g.claimant_account_id,'beforeRevision',g.revision,'afterRevision',g.revision+1,
   'reason',payload->>'reason','effectiveAt',at_time);
 ELSIF method='saveReceipt' THEN
  rec:=payload->'receipt';wire:=(payload->>'canonicalIntent')::jsonb;
  SELECT * INTO r FROM public.trip_claim_requests WHERE request_id=(rec->>'requestId')::uuid AND trip_id=trip FOR UPDATE;
  IF NOT FOUND OR (rec->>'actorAccountId')::uuid IS DISTINCT FROM actor OR (rec->>'tripId')::uuid IS DISTINCT FROM trip
   OR (rec->>'operationId')::uuid IS DISTINCT FROM r.last_operation_id
   OR rec->>'receiptVersion' IS DISTINCT FROM '2' OR (rec->>'afterRevision')::bigint IS DISTINCT FROM r.revision
   OR rec->>'outcome' IS DISTINCT FROM r.body->'snapshot'->>'state'
   OR (wire->'scope') IS DISTINCT FROM jsonb_build_object('actorAccountId',actor,'tripId',trip)
   OR rec->>'commandKind' IS DISTINCT FROM wire->'command'->>'kind'
   OR wire->'command'->>'operationId' IS DISTINCT FROM rec->>'operationId'
   OR wire->'command'->>'requestId' IS DISTINCT FROM rec->>'requestId'
   OR wire->'command'->'expectedRevision' IS DISTINCT FROM rec->'beforeRevision'
   OR rec->>'intentDigest' IS DISTINCT FROM encode(extensions.digest(convert_to('otr-claim-resolution-v1'||chr(10)||(payload->>'canonicalIntent'),'UTF8'),'sha256'),'hex')
  THEN RAISE EXCEPTION 'CLAIM_RECEIPT_BINDING' USING ERRCODE='42501'; END IF;
  IF standing_policy THEN
   IF r.revision=1 THEN
    IF r.claimant_account_id<>actor OR rec->>'outcome' IS DISTINCT FROM 'PENDING_REVIEW'
     OR rec->>'commandKind' IS DISTINCT FROM 'SUBMIT_PENDING_CLAIM' OR rec->'beforeRevision' IS DISTINCT FROM 'null'::jsonb
     OR wire->'command'->>'inviteId' IS DISTINCT FROM r.invite_id::text
     OR wire->'command'->>'requestedPersonId' IS DISTINCT FROM r.original_person_id::text
     OR wire->'command'->'explicitConsent' IS DISTINCT FROM 'true'::jsonb
     OR rec->'effects' IS DISTINCT FROM '{"linkedPersonId":null,"personCreateReceipt":null,"provisionalRevocation":null}'::jsonb
    THEN RAISE EXCEPTION 'CLAIM_INITIAL_RECEIPT_BINDING' USING ERRCODE='42501'; END IF;
   ELSIF (rec->'beforeRevision' IS NOT DISTINCT FROM to_jsonb(r.revision-1) AND CASE rec->>'outcome'
    WHEN 'AWAITING_CONSENT' THEN rec->>'commandKind'='RESOLVE_CLAIM_REQUEST'
     AND wire->'command'->'decision'->>'kind'=CASE r.body->'snapshot'->'proposal'->>'kind'
      WHEN 'EXISTING_PERSON' THEN 'CHOOSE_ANOTHER' WHEN 'NEW_PERSON' THEN 'CREATE_NEW' END
     AND CASE r.body->'snapshot'->'proposal'->>'kind'
      WHEN 'EXISTING_PERSON' THEN wire->'command'->'decision'->'personId'=r.body->'snapshot'->'proposal'->'personId'
      WHEN 'NEW_PERSON' THEN wire->'command'->'decision'->'create'=r.body->'snapshot'->'proposal'->'create' END
     AND r.body->'snapshot'->>'proposedByAccountId'=actor::text
     AND rec->'effects'='{"linkedPersonId":null,"personCreateReceipt":null,"provisionalRevocation":null}'::jsonb
    WHEN 'REJECTED' THEN rec->>'commandKind'='RESOLVE_CLAIM_REQUEST'
     AND wire->'command'->'decision'->>'kind'='REJECT' AND public.trip_claim_resolution_resolver(actor,trip)
    WHEN 'LINKED' THEN r.link_proof->'standingDirected'='true'::jsonb
     AND r.link_proof->>'transactionId'=pg_current_xact_id()::text AND r.link_proof->>'backendPid'=pg_backend_pid()::text
     AND r.link_proof->>'actor'=actor::text AND r.link_proof->>'intentDigest'=rec->>'intentDigest'
    ELSE false END) IS NOT TRUE
   THEN RAISE EXCEPTION 'CLAIM_RECEIPT_BINDING' USING ERRCODE='42501'; END IF;
  END IF;
  INSERT INTO public.trip_member_claim_receipts(operation_id,actor_account_id,trip_id,person_id,invite_id,intent_digest,outcome,receipt_version,request_id,receipt_body)
  VALUES((rec->>'operationId')::uuid,actor,trip,r.original_person_id,r.invite_id,rec->>'intentDigest',rec->>'outcome',2,r.request_id,rec);
  RETURN 'true'::jsonb;
 END IF;
 RAISE EXCEPTION 'CLAIM_RESOLUTION_METHOD_INVALID' USING ERRCODE='22023';
END $$;
REVOKE ALL ON FUNCTION public.trip_claim_resolution_state(text,uuid,uuid,jsonb)
 FROM PUBLIC,anon,authenticated,service_role,otr_trip_core_v2_gateway;
-- Reuse one immutable operation namespace: legacy recovery must never reinterpret v2 as absent.
DO $legacy_receipt$
DECLARE body text; anchor text:='IF NOT FOUND THEN RETURN ''null''::jsonb;END IF;
  RETURN jsonb_build_object(''operationId'',receipt_row.operation_id';
BEGIN
 body:=pg_get_functiondef('public.trip_member_claim_transaction(text,jsonb)'::regprocedure);
 IF (length(body)-length(replace(body,anchor,'')))/length(anchor)<>1
 THEN RAISE EXCEPTION 'CLAIM_LEGACY_RECEIPT_PREIMAGE_MISMATCH'; END IF;
 EXECUTE replace(body,anchor,'IF NOT FOUND THEN RETURN ''null''::jsonb;END IF;
  IF receipt_row.receipt_version<>1 THEN RAISE EXCEPTION ''CLAIM_RECEIPT_VERSION_CONFLICT'' USING ERRCODE=''23505'';END IF;
  RETURN jsonb_build_object(''operationId'',receipt_row.operation_id');
END $legacy_receipt$;
CREATE FUNCTION public.trip_claim_resolution_receipt_fence() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE operation uuid; expected_revision bigint;
BEGIN
 IF TG_TABLE_NAME='trip_claim_requests' THEN
  operation:=NEW.last_operation_id;expected_revision:=NEW.revision;
  IF NOT EXISTS(SELECT 1 FROM public.trip_member_claim_receipts r WHERE r.operation_id=operation
   AND r.receipt_version=2 AND r.request_id=NEW.request_id AND (r.receipt_body->>'afterRevision')::bigint=expected_revision)
  THEN RAISE EXCEPTION 'CLAIM_REQUEST_RECEIPT_REQUIRED'; END IF;
  IF EXISTS(SELECT 1 FROM public.trip_claim_requests q WHERE q.request_id=NEW.request_id AND q.link_proof IS NOT NULL
   AND NOT EXISTS(SELECT 1 FROM public.trip_member_claim_receipts c WHERE c.operation_id=(q.link_proof->>'operationId')::uuid
    AND c.receipt_version=2 AND c.request_id=q.request_id AND c.outcome='LINKED'
    AND c.intent_digest=q.link_proof->>'intentDigest'
    AND c.receipt_body->'effects'->>'linkedPersonId'=q.link_proof->>'personId'
    AND c.receipt_body->'effects'->'personCreateReceipt' IS NOT DISTINCT FROM q.link_proof->'personCreateReceipt'))
  THEN RAISE EXCEPTION 'CLAIM_LINK_OUTER_RECEIPT_REQUIRED'; END IF;
  IF NEW.body->'snapshot'->>'state' IN ('LINKED','REJECTED','EXPIRED') AND EXISTS(
   SELECT 1 FROM public.trip_claim_provisional_grants g WHERE g.request_id=NEW.request_id AND g.state='ACTIVE')
  THEN RAISE EXCEPTION 'CLAIM_TERMINAL_GRANT_ACTIVE'; END IF;
 ELSE
  IF TG_OP='INSERT' AND NOT EXISTS(SELECT 1 FROM public.trip_member_claim_receipts c
   WHERE c.operation_id=NEW.created_operation_id AND c.receipt_version=2 AND c.request_id=NEW.request_id
   AND c.actor_account_id=NEW.claimant_account_id AND c.trip_id=NEW.trip_id AND c.outcome='PENDING_REVIEW')
  THEN RAISE EXCEPTION 'CLAIM_GRANT_ISSUE_RECEIPT_REQUIRED';END IF;
  IF NEW.state='REVOKED' AND (OLD.state IS DISTINCT FROM NEW.state OR OLD.revision<>NEW.revision)
   AND NOT EXISTS(SELECT 1 FROM public.trip_member_claim_receipts r WHERE r.operation_id=NEW.revoked_operation_id
    AND r.receipt_version=2 AND r.request_id=NEW.request_id
    AND r.receipt_body->'effects'->'provisionalRevocation'->>'grantId'=NEW.grant_id::text
    AND (r.receipt_body->'effects'->'provisionalRevocation'->>'afterRevision')::bigint=NEW.revision)
  THEN RAISE EXCEPTION 'CLAIM_GRANT_RECEIPT_REQUIRED'; END IF;
 END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.trip_claim_resolution_receipt_fence() FROM PUBLIC,anon,authenticated,service_role,otr_trip_core_v2_gateway;
CREATE CONSTRAINT TRIGGER request_receipt AFTER INSERT OR UPDATE ON public.trip_claim_requests
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.trip_claim_resolution_receipt_fence();
CREATE CONSTRAINT TRIGGER grant_receipt AFTER INSERT OR UPDATE ON public.trip_claim_provisional_grants
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.trip_claim_resolution_receipt_fence();
COMMIT;
