-- Protected Shared DEV candidate. This file is one transaction under the existing Claim owner.
BEGIN;
SET LOCAL search_path=pg_catalog;

DO $guard$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_class c
    WHERE c.oid='public.trip_directed_invite_targets'::regclass
      AND c.relowner='postgres'::regrole AND c.relrowsecurity AND NOT c.relforcerowsecurity
      AND NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid=c.oid)
      AND NOT EXISTS (
        SELECT 1 FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
        WHERE a.grantee<>c.relowner OR a.grantor<>c.relowner
      )
  ) OR EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid='public.trip_directed_invite_targets'::regclass
      AND attnum>0 AND NOT attisdropped AND attacl IS NOT NULL
  ) THEN RAISE EXCEPTION 'DIRECTED_ACCOUNT_TARGET_ACL_DRIFT'; END IF;
END
$guard$;

-- Existing issued invitations and ordinary links keep their original behavior.
ALTER TABLE public.trip_directed_invite_targets
  ADD COLUMN IF NOT EXISTS accept_directed_account boolean NOT NULL DEFAULT false;

DO $patch$
DECLARE
  patch record;
  target regprocedure;
  stored record;
  definition text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_attribute a JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
    WHERE a.attrelid='public.trip_directed_invite_targets'::regclass
      AND a.attname='accept_directed_account' AND NOT a.attisdropped AND a.attnotnull
      AND a.atttypid='boolean'::regtype AND pg_get_expr(d.adbin,d.adrelid)='false'
  ) THEN RAISE EXCEPTION 'DIRECTED_ACCOUNT_STAMP_DRIFT'; END IF;

  FOR patch IN SELECT * FROM (VALUES
    ('public.trip_member_claim_transaction(text,jsonb)',
     $before$INSERT INTO public.trip_directed_invite_targets(invite_id,trip_id,person_id,target_account_id,approved_by,status)
   VALUES(invite_id,trip,person_id,target_id,actor,'PENDING');$before$,
     $after$INSERT INTO public.trip_directed_invite_targets(invite_id,trip_id,person_id,target_account_id,approved_by,status,accept_directed_account)
   VALUES(invite_id,trip,person_id,target_id,actor,'PENDING',true);$after$),
    ('public.trip_claim_resolution_state(text,uuid,uuid,jsonb)',
     $before$  RETURN jsonb_build_object('fingerprint',encode(extensions.digest(convert_to('otr-claim-directed-origin-v1'||chr(10)||origin_fact::text,'UTF8'),'sha256'),'hex'),
   'access','READ','expiresAt',origin_fact->'expiresAt');$before$,
     $after$  label_fact:=NULL;
  IF payload->'acceptDirectedAccount'='true'::jsonb AND payload->>'requestId' IS NOT NULL
   AND EXISTS(SELECT 1 FROM public.trip_directed_invite_targets d
    WHERE d.invite_id=(origin_fact->>'inviteId')::uuid AND d.accept_directed_account) THEN
   SELECT jsonb_build_object(
    'inviterName',left(nullif(btrim(profile.display_name),''),150),
    'destination',left(nullif(btrim(t.destination),''),256),
    'startDate',CASE WHEN isfinite(t.start_date) THEN to_char(t.start_date,'YYYY-MM-DD') END,
    'endDate',CASE WHEN isfinite(t.end_date) THEN to_char(t.end_date,'YYYY-MM-DD') END)
   INTO label_fact
   FROM public.trip_directed_invite_targets d
   JOIN public.trips t ON t.id=d.trip_id
   JOIN public.journey_members p ON p.id=d.person_id AND p.trip_id=d.trip_id
   JOIN auth.users issuer ON issuer.id=d.approved_by
   LEFT JOIN public.profiles profile ON profile.id=d.approved_by
   WHERE d.invite_id=(origin_fact->>'inviteId')::uuid AND d.trip_id=trip AND d.target_account_id=actor
    AND d.person_id=(origin_fact->>'originalPersonId')::uuid AND d.approved_by=(origin_fact->>'approvedBy')::uuid
    AND d.accept_directed_account AND p.role IN ('group_member','guest')
    AND issuer.is_anonymous IS FALSE AND issuer.deleted_at IS NULL
    AND (issuer.banned_until IS NULL OR issuer.banned_until<=clock_timestamp())
    AND public.trip_claim_resolution_resolver(d.approved_by,trip)
    AND EXISTS(SELECT 1 FROM public.trip_claim_resolution_policy p WHERE p.singleton AND p.enabled
     AND p.trip_id IS NULL AND cardinality(p.actors)=0 AND p.opens_at IS NULL AND p.closes_at IS NULL
     AND NOT p.provisional_read_enabled FOR SHARE)
    AND EXISTS(SELECT 1 FROM public.trip_member_claim_receipts c
     WHERE c.invite_id=d.invite_id AND c.trip_id=d.trip_id AND c.person_id=d.person_id
      AND c.actor_account_id=d.approved_by AND c.receipt_version=1 AND c.outcome='ISSUED')
   FOR SHARE OF issuer;
   IF NOT FOUND THEN RETURN 'null'::jsonb; END IF;
   IF EXISTS(SELECT 1 FROM public.trip_claim_requests q
     WHERE q.invite_id=(origin_fact->>'inviteId')::uuid AND q.trip_id=trip AND q.claimant_account_id=actor
      AND q.body->'snapshot'->>'state' IN ('PENDING_REVIEW','AWAITING_CONSENT')
      AND (q.request_id IS DISTINCT FROM (payload->>'requestId')::uuid
       OR q.last_operation_id IS DISTINCT FROM (payload->>'directedAcceptOperationId')::uuid
       OR EXISTS (SELECT 1 FROM public.trip_member_claim_receipts c WHERE c.operation_id=q.last_operation_id)))
   THEN label_fact:=NULL; END IF;
  END IF;
  RETURN jsonb_build_object('fingerprint',encode(extensions.digest(convert_to('otr-claim-directed-origin-v1'||chr(10)||origin_fact::text,'UTF8'),'sha256'),'hex'),
   'access','READ','expiresAt',origin_fact->'expiresAt') ||
   CASE WHEN label_fact IS NULL THEN '{}'::jsonb
    ELSE jsonb_build_object('acceptDirectedAccount',true,'directedAccountSummary',label_fact) END;$after$),
    ('public.trip_claim_resolution_state(text,uuid,uuid,jsonb)',
     $before$ IF method='pendingIndex' THEN$before$,
     $after$ IF method='joinedIndex' THEN
  IF NOT public.trip_claim_resolution_resolver(actor,trip) THEN RETURN 'null'::jsonb; END IF;
  RETURN (WITH authorized AS (
   SELECT q.request_id,m.id AS person_id,left(btrim(m.display_name),256) AS traveler_name,
    c.receipt_body->>'acceptedAt' AS joined_at
   FROM public.trip_claim_requests q
   JOIN public.trip_member_claim_receipts c ON c.request_id=q.request_id AND c.trip_id=q.trip_id
    AND c.operation_id=q.last_operation_id AND c.actor_account_id=q.claimant_account_id
    AND c.receipt_version=2 AND c.outcome='LINKED' AND c.intent_digest=q.link_proof->>'intentDigest'
   JOIN public.journey_members m ON m.trip_id=q.trip_id AND m.id=q.original_person_id
    AND m.user_id=q.claimant_account_id AND m.status='linked' AND m.linked_at IS NOT NULL
   WHERE q.trip_id=trip AND q.revision=1 AND q.body->'snapshot'->>'state'='LINKED'
    AND q.link_proof->'directedAccountAcceptance'='true'::jsonb
    AND m.display_name IS NOT NULL AND btrim(m.display_name)<>''
    AND NOT EXISTS (SELECT 1 FROM public.journey_removed_users x WHERE x.trip_id=trip AND x.user_id=q.claimant_account_id)
    AND ((payload->>'afterRequestId') IS NULL OR q.request_id>(payload->>'afterRequestId')::uuid)
   ORDER BY q.request_id LIMIT 51
  ), page AS (SELECT * FROM authorized ORDER BY request_id LIMIT 50)
  SELECT jsonb_build_object('requests',coalesce(jsonb_agg(jsonb_build_object('requestId',request_id,
   'personId',person_id,'travelerName',traveler_name,'joinedAt',joined_at) ORDER BY request_id),'[]'::jsonb),
   'nextRequestId',CASE WHEN (SELECT count(*) FROM authorized)>50 THEN (SELECT request_id FROM page ORDER BY request_id DESC LIMIT 1) ELSE NULL END)
  FROM page);
 END IF;
 IF method='pendingIndex' THEN$after$),
    ('public.trip_claim_resolution_state(text,uuid,uuid,jsonb)',
     $before$    IF r.claimant_account_id<>actor OR rec->>'outcome' IS DISTINCT FROM 'PENDING_REVIEW'
     OR rec->>'commandKind' IS DISTINCT FROM 'SUBMIT_PENDING_CLAIM' OR rec->'beforeRevision' IS DISTINCT FROM 'null'::jsonb
     OR wire->'command'->>'inviteId' IS DISTINCT FROM r.invite_id::text
     OR wire->'command'->>'requestedPersonId' IS DISTINCT FROM r.original_person_id::text
     OR wire->'command'->'explicitConsent' IS DISTINCT FROM 'true'::jsonb
     OR rec->'effects' IS DISTINCT FROM '{"linkedPersonId":null,"personCreateReceipt":null,"provisionalRevocation":null}'::jsonb
    THEN RAISE EXCEPTION 'CLAIM_INITIAL_RECEIPT_BINDING' USING ERRCODE='42501'; END IF;$before$,
     $after$    IF r.claimant_account_id<>actor OR rec->>'commandKind' IS DISTINCT FROM 'SUBMIT_PENDING_CLAIM'
     OR rec->'beforeRevision' IS DISTINCT FROM 'null'::jsonb
     OR wire->'command'->>'inviteId' IS DISTINCT FROM r.invite_id::text
     OR wire->'command'->>'requestedPersonId' IS DISTINCT FROM r.original_person_id::text
     OR wire->'command'->'explicitConsent' IS DISTINCT FROM 'true'::jsonb
     OR (CASE WHEN wire->'command'->'acceptDirectedAccount'='true'::jsonb THEN
       rec->>'outcome'='LINKED' AND r.link_proof->'directedAccountAcceptance'='true'::jsonb
       AND r.link_proof->>'stage'='LINK' AND r.link_proof->>'actor'=actor::text
       AND r.link_proof->>'transactionId'=pg_current_xact_id()::text AND r.link_proof->>'backendPid'=pg_backend_pid()::text
       AND r.link_proof->>'operationId'=rec->>'operationId' AND r.link_proof->>'intentDigest'=rec->>'intentDigest'
       AND rec->'effects'=jsonb_build_object('linkedPersonId',r.original_person_id,'personCreateReceipt',NULL,'provisionalRevocation',NULL)
      ELSE NOT (wire->'command' ? 'acceptDirectedAccount') AND rec->>'outcome'='PENDING_REVIEW'
       AND rec->'effects'='{"linkedPersonId":null,"personCreateReceipt":null,"provisionalRevocation":null}'::jsonb
     END) IS NOT TRUE
    THEN RAISE EXCEPTION 'CLAIM_INITIAL_RECEIPT_BINDING' USING ERRCODE='42501'; END IF;$after$),
    ('public.trip_claim_resolution_finalize(uuid,uuid,text)',
     $before$affected integer; standing_claim boolean;$before$,
     $after$affected integer; standing_claim boolean; directed_acceptance boolean;$after$),
    ('public.trip_claim_resolution_finalize(uuid,uuid,text)',
     $before$ wire:=canonical_intent::jsonb;cmd:=wire->'command';op:=(cmd->>'operationId')::uuid;$before$,
     $after$ wire:=canonical_intent::jsonb;cmd:=wire->'command';op:=(cmd->>'operationId')::uuid;
 directed_acceptance:=(cmd->>'kind'='SUBMIT_PENDING_CLAIM' AND cmd->'acceptDirectedAccount'='true'::jsonb) IS TRUE;$after$),
    ('public.trip_claim_resolution_finalize(uuid,uuid,text)',
     $before$ IF NOT FOUND OR (cmd->>'expectedRevision')::bigint IS DISTINCT FROM r.revision OR r.link_proof IS NOT NULL$before$,
     $after$ IF NOT FOUND OR (CASE WHEN directed_acceptance THEN
  standing_claim AND r.revision=1 AND r.last_operation_id=op AND cmd->'expectedRevision'='null'::jsonb
 ELSE (cmd->>'expectedRevision')::bigint IS NOT DISTINCT FROM r.revision END) IS NOT TRUE
 OR r.link_proof IS NOT NULL$after$),
    ('public.trip_claim_resolution_finalize(uuid,uuid,text)',
     $before$  AND cmd->>'proposalDigest'=s->>'proposalDigest' AND cmd->'explicitConsent'='true'::jsonb)) IS TRUE$before$,
     $after$  AND cmd->>'proposalDigest'=s->>'proposalDigest' AND cmd->'explicitConsent'='true'::jsonb)
 OR (directed_acceptance AND actor=r.claimant_account_id AND s->>'state'='PENDING_REVIEW'
  AND cmd->'explicitConsent'='true'::jsonb AND cmd->>'inviteId'=r.invite_id::text
  AND cmd->>'requestedPersonId'=r.original_person_id::text AND cmd->>'expectedPreviewDigest'~'^[a-f0-9]{64}$'
  AND proposal=jsonb_build_object('kind','EXISTING_PERSON','personId',r.original_person_id)
  AND s->'consent'->>'state'='RECORDED' AND s->'consent'->>'operationId'=op::text
  AND s->>'proposedByAccountId'=actor::text AND s->>'proposalOperationId'=op::text
  AND s->'provisionalGrant'='null'::jsonb AND NOT EXISTS(
   SELECT 1 FROM public.trip_claim_provisional_grants g WHERE g.request_id=r.request_id))) IS TRUE$after$),
    ('public.trip_claim_resolution_finalize(uuid,uuid,text)',
     $before$ origin:=public.trip_claim_resolution_state('origin',r.claimant_account_id,trip,
  jsonb_build_object('requestId',r.request_id,'inviteId',r.invite_id,'requestedPersonId',r.original_person_id));$before$,
     $after$ origin:=public.trip_claim_resolution_state('origin',r.claimant_account_id,trip,
  jsonb_build_object('requestId',r.request_id,'inviteId',r.invite_id,'requestedPersonId',r.original_person_id) ||
  CASE WHEN directed_acceptance THEN jsonb_build_object('acceptDirectedAccount',true,'directedAcceptOperationId',op) ELSE '{}'::jsonb END);
 IF directed_acceptance AND origin->'acceptDirectedAccount' IS DISTINCT FROM 'true'::jsonb
 THEN RAISE EXCEPTION 'CLAIM_DIRECTED_ACCOUNT_ORIGIN_REQUIRED' USING ERRCODE='42501'; END IF;$after$),
    ('public.trip_claim_resolution_finalize(uuid,uuid,text)',
     $before$ IF standing_claim THEN proof:=proof||'{"standingClaim":true}'::jsonb; END IF;$before$,
     $after$ IF standing_claim THEN proof:=proof||'{"standingClaim":true}'::jsonb; END IF;
 IF directed_acceptance THEN proof:=proof||'{"directedAccountAcceptance":true}'::jsonb; END IF;$after$),
    ('public.trip_claim_resolution_finalize(uuid,uuid,text)',
     $before$ RETURN jsonb_build_object('linkedPersonId',person,'personCreateReceipt',child);$before$,
     $after$ IF directed_acceptance THEN
  UPDATE public.trip_claim_requests SET body=jsonb_set(body,'{snapshot,state}','"LINKED"'::jsonb)
  WHERE request_id=r.request_id AND revision=1 AND last_operation_id=op;
  IF NOT FOUND THEN RAISE EXCEPTION 'CLAIM_FINALIZE_CAS' USING ERRCODE='23505'; END IF;
 END IF;
 RETURN jsonb_build_object('linkedPersonId',person,'personCreateReceipt',child);$after$)
  ) AS replacements(signature, previous, next)
  LOOP
    target:=to_regprocedure(patch.signature);
    SELECT prosrc,proowner,proacl,prosecdef,proconfig,pg_get_functiondef(oid) AS ddl
    INTO STRICT stored FROM pg_proc WHERE oid=target;
    IF stored.proowner<>'postgres'::regrole OR NOT stored.prosecdef
      OR stored.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog']
      OR length(stored.prosrc)-length(replace(stored.prosrc,patch.previous,''))<>length(patch.previous)
    THEN RAISE EXCEPTION 'DIRECTED_ACCOUNT_ROUTINE_PREIMAGE: %',patch.signature; END IF;
    definition:=replace(stored.ddl,stored.prosrc,replace(stored.prosrc,patch.previous,patch.next));
    EXECUTE definition;
    IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=target AND proowner=stored.proowner
      AND prosecdef=stored.prosecdef AND proconfig IS NOT DISTINCT FROM stored.proconfig
      AND proacl IS NOT DISTINCT FROM stored.proacl)
    THEN RAISE EXCEPTION 'DIRECTED_ACCOUNT_ROUTINE_METADATA: %',patch.signature; END IF;
  END LOOP;
END
$patch$;

COMMIT;
