-- Forward patch for the installed standing Claim schema. Apply as one transaction.
-- Require the expected routine anchors and preserve existing grants and Person authority.
BEGIN;
ALTER TABLE public.trip_claim_requests ALTER COLUMN original_person_id DROP NOT NULL;
ALTER TABLE public.trip_claim_requests ADD CONSTRAINT trip_claim_original_person_binding CHECK (
 (body->'snapshot'->>'originalPersonId')::uuid IS NOT DISTINCT FROM original_person_id
 AND (body->'snapshot'->'proposal'->>'kind' IS DISTINCT FROM 'UNLISTED'
  OR (original_person_id IS NULL AND body->'snapshot'->>'state' IN ('PENDING_REVIEW','REJECTED','EXPIRED'))));
DO $patch$
DECLARE delta record; definition text;
BEGIN
  FOR delta IN SELECT * FROM (VALUES
    ('public.trip_claim_general_bound_origin(uuid,uuid,uuid,uuid,uuid)',
     $old$ PERFORM 1 FROM public.journey_members p WHERE p.id=person AND p.trip_id=trip AND p.role IN ('group_member','guest') FOR SHARE;
 IF NOT FOUND THEN RETURN NULL;END IF;$old$,
     $new$ IF person IS NOT NULL THEN
 PERFORM 1 FROM public.journey_members p WHERE p.id=person AND p.trip_id=trip AND p.role IN ('group_member','guest') FOR SHARE;
 IF NOT FOUND THEN RETURN NULL;END IF;
 END IF;$new$),
    ('public.trip_claim_resolution_state(text,uuid,uuid,jsonb)',
     $old$IF NOT EXISTS(SELECT 1 FROM public.journey_members p WHERE p.id=(snap->>'originalPersonId')::uuid$old$,
     $new$IF snap->>'originalPersonId' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.journey_members p WHERE p.id=(snap->>'originalPersonId')::uuid$new$),
    ('public.trip_claim_resolution_state(text,uuid,uuid,jsonb)',
     $old$snap->'proposal' IS DISTINCT FROM jsonb_build_object('kind','EXISTING_PERSON','personId',snap->'originalPersonId')$old$,
     $new$(CASE WHEN snap->>'originalPersonId' IS NOT NULL THEN
      snap->'proposal'=jsonb_build_object('kind','EXISTING_PERSON','personId',snap->'originalPersonId')
     ELSE snap->'proposal'=jsonb_build_object('kind','UNLISTED','displayName',snap->'proposal'->>'displayName')
      AND char_length(snap->'proposal'->>'displayName') BETWEEN 1 AND 256
      AND btrim(snap->'proposal'->>'displayName')=snap->'proposal'->>'displayName'
      AND EXISTS(SELECT 1 FROM public.trip_claim_origin_bindings b
       WHERE b.request_id=(snap->>'requestId')::uuid AND b.trip_id=trip AND b.claimant_account_id=actor
        AND b.invite_id=(row_json->>'inviteId')::uuid)
     END) IS NOT TRUE$new$),
    ('public.trip_claim_resolution_state(text,uuid,uuid,jsonb)',
     $old$OR wire->'command'->>'requestedPersonId' IS DISTINCT FROM r.original_person_id::text$old$,
     $new$OR wire->'command'->'requestedPersonId' IS DISTINCT FROM coalesce(to_jsonb(r.original_person_id),'null'::jsonb)
     OR wire->'command'->>'requestedDisplayName' IS DISTINCT FROM
      (CASE WHEN r.original_person_id IS NULL THEN r.body->'snapshot'->'proposal'->>'displayName' END)$new$),
    ('public.trip_claim_resolution_state(text,uuid,uuid,jsonb)',
     $old$actor,trip,r.original_person_id,r.invite_id,rec->>'intentDigest'$old$,
     $new$actor,trip,coalesce(r.original_person_id,(rec->'effects'->>'linkedPersonId')::uuid),r.invite_id,rec->>'intentDigest'$new$),
    ('public.trip_claim_resolution_state(text,uuid,uuid,jsonb)',
     $old$AND ((payload->>'afterRequestId') IS NULL OR q.request_id>(payload->>'afterRequestId')::uuid)$old$,
     $new$AND (payload->'includeUnlisted' IS DISTINCT FROM 'false'::jsonb OR q.original_person_id IS NOT NULL)
    AND ((payload->>'afterRequestId') IS NULL OR q.request_id>(payload->>'afterRequestId')::uuid)$new$),
    ('public.trip_claim_resolution_state(text,uuid,uuid,jsonb)',
     $old$IF origin_fact->'sourceCurrent' IS DISTINCT FROM 'true'::jsonb THEN RETURN 'null'::jsonb;END IF;$old$,
     $new$IF origin_fact->'sourceCurrent' IS DISTINCT FROM 'true'::jsonb THEN RETURN 'null'::jsonb;END IF;
  IF r.original_person_id IS NULL THEN
   RETURN (SELECT jsonb_build_object('version',1,'actorAccountId',actor,'tripId',trip,'requestId',r.request_id,
    'requestRevision',r.revision,'expectedEpoch',c.epoch,'expectedAccessRevision',c.access_revision)
    FROM public.trip_core_read_state c WHERE c.trip_id=trip);
  END IF;$new$),
    ('public.trip_claim_resolution_finalize(uuid,uuid,text)',
     $old$ OR (cmd->>'kind'='CONSENT_TO_RESOLUTION'$old$,
     $new$ OR (cmd->>'kind'='RESOLVE_CLAIM_REQUEST' AND cmd->'decision'->>'kind'='CREATE_NEW'
  AND public.trip_claim_resolution_resolver(actor,trip) AND s->>'state'='PENDING_REVIEW'
  AND r.original_person_id IS NULL AND proposal->>'kind'='UNLISTED'
  AND s->'consent'->>'state'='RECORDED' AND s->'consent'->>'operationId' IS NOT NULL
  AND cmd->'decision'->'create'->>'displayName'=proposal->>'displayName')
 OR (cmd->>'kind'='CONSENT_TO_RESOLUTION'$new$),
    ('public.trip_claim_resolution_finalize(uuid,uuid,text)',
     $old$ IF proposal->>'kind'='NEW_PERSON' THEN
  IF NOT public.trip_claim_resolution_resolver$old$,
     $new$ IF proposal->>'kind'='UNLISTED' AND cmd->>'kind'='RESOLVE_CLAIM_REQUEST' AND cmd->'decision'->>'kind'='CREATE_NEW' THEN
  proposal:=jsonb_build_object('kind','NEW_PERSON','create',cmd->'decision'->'create');
  s:=jsonb_set(s,'{proposedByAccountId}',to_jsonb(actor::text));
 END IF;
 IF proposal->>'kind'='NEW_PERSON' THEN
  IF NOT public.trip_claim_resolution_resolver$new$)
  ) AS changes(signature, previous, next)
  LOOP
    SELECT pg_get_functiondef(p.oid) INTO definition FROM pg_proc p
    WHERE p.oid=to_regprocedure(delta.signature) AND p.prosecdef
     AND p.proowner='postgres'::regrole AND p.proconfig @> ARRAY['search_path=pg_catalog'];
    IF definition IS NULL OR length(definition)-length(replace(definition,delta.previous,''))<>length(delta.previous)
    THEN RAISE EXCEPTION 'CLAIM_UNLISTED_ROUTINE_PREIMAGE: %',delta.signature;END IF;
    EXECUTE replace(definition,delta.previous,delta.next);
  END LOOP;
END $patch$;

DO $receipt$
DECLARE definition text;
 old text:=$expr$(receipt_version = 2) AND (person_id IS NOT NULL)$expr$;
 next text:=$expr$(receipt_version = 2) AND (person_id IS NOT NULL OR outcome IN ('PENDING_REVIEW','AWAITING_CONSENT','REJECTED','EXPIRED'))$expr$;
BEGIN
 SELECT pg_get_constraintdef(c.oid) INTO definition FROM pg_constraint c
 WHERE c.conrelid='public.trip_member_claim_receipts'::regclass
  AND c.conname='trip_member_claim_receipts_outcome_check' AND c.contype='c' AND c.convalidated;
 IF definition IS NULL OR length(definition)-length(replace(definition,old,''))<>length(old)
 THEN RAISE EXCEPTION 'CLAIM_UNLISTED_RECEIPT_PREIMAGE'; END IF;
 EXECUTE format('ALTER TABLE public.trip_member_claim_receipts DROP CONSTRAINT trip_member_claim_receipts_outcome_check,
  ADD CONSTRAINT trip_member_claim_receipts_outcome_check %s',replace(definition,old,next));
END $receipt$;
COMMIT;
