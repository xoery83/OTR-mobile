-- Only for disposable tests after the fixed Owner-v2 and R03 candidate bodies.
BEGIN;
DO $person_v2$
DECLARE
 signature text; anchor text; delta text; body text;
BEGIN
 IF current_setting('otr.r03.local_fixture',true) IS DISTINCT FROM 'DISPOSABLE'
 THEN RAISE EXCEPTION 'R03_DISPOSABLE_FIXTURE_REQUIRED'; END IF;
 FOR signature,anchor,delta IN SELECT * FROM (VALUES
  ('trip_sustained_dev_scope_allowed(uuid,uuid,uuid,text)',
   $a$  RETURN trip IS NOT NULL
   AND EXISTS(SELECT 1 FROM public.trips WHERE id=trip)
   AND (SELECT count(*) FROM public.journey_members WHERE trip_id=trip AND role='owner' AND status='linked' AND user_id IS NOT NULL)=1
   AND EXISTS(SELECT 1 FROM public.journey_members WHERE trip_id=trip AND user_id=actor AND role='owner' AND status='linked')
   AND NOT EXISTS(SELECT 1 FROM public.journey_removed_users WHERE trip_id=trip AND user_id=actor);$a$,
   $b$  RETURN coalesce(public.trip_core_membership_management_role(actor,trip) IN ('owner','organizer'),false);$b$),
  ('trip_person_create_receipt_guard()',
   $a$IF TG_OP<>'INSERT' OR current_user<>'postgres'$a$,
   $b$IF TG_OP='INSERT' AND current_user='postgres' AND session_user='otr_trip_core_v2_gateway'
     AND NEW.request_payload->'version'='2'::jsonb
     AND NEW.request_payload->>'personId'=NEW.person_id::text
     AND NEW.request_payload->>'tripId'=NEW.trip_id::text
     AND NEW.request_payload->>'operationId'=NEW.operation_id::text
     AND NEW.result_payload->>'actorAccountId'=NEW.actor_account_id::text
     AND NEW.result_payload->'request'=NEW.request_payload
     AND public.trip_claim_resolution_person_allowed(NEW.actor_account_id,NEW.trip_id,NEW.operation_id,NEW.request_payload) IS TRUE
   THEN RETURN NEW; END IF;
   IF TG_OP<>'INSERT' OR current_user<>'postgres'$b$),
  ('trip_person_cloud_create_command(uuid,uuid,uuid,jsonb)',
   $a$DECLARE r record;person uuid;name text;instant timestamptz;result jsonb;create_operation uuid;$a$,
   $b$DECLARE r record;person uuid;name text;instant timestamptz;result jsonb;create_operation uuid;
 prior_revision bigint;$b$),
  ('trip_person_cloud_create_command(uuid,uuid,uuid,jsonb)',
   $a$  IF actor IS NULL OR trip IS NULL OR operation IS NULL OR session_user<>'otr_trip_person_command_gateway'
   OR NOT public.trip_sustained_dev_scope_allowed(actor,trip,operation,'PERSON_OWNER_V2')$a$,
   $b$  IF actor IS NULL OR trip IS NULL OR operation IS NULL
   OR session_user NOT IN ('otr_trip_person_command_gateway','otr_trip_core_v2_gateway')$b$),
  ('trip_person_cloud_create_command(uuid,uuid,uuid,jsonb)',
   $a$  PERFORM pg_advisory_xact_lock(hashtextextended('otr-person-create:'||operation::text,0));
  PERFORM 1 FROM public.trips WHERE id=trip FOR UPDATE;
  IF NOT FOUND OR NOT public.trip_sustained_dev_scope_allowed(actor,trip,operation,'PERSON_OWNER_V2')
  THEN RAISE EXCEPTION 'PERSON_CREATE_FORBIDDEN' USING ERRCODE='42501';END IF;$a$,
   $b$  PERFORM 1 FROM public.trips WHERE id=trip FOR UPDATE;
  IF NOT FOUND OR (CASE WHEN session_user='otr_trip_person_command_gateway'
      THEN public.trip_sustained_dev_scope_allowed(actor,trip,operation,'PERSON_OWNER_V2')
      ELSE public.trip_claim_resolution_person_allowed(actor,trip,operation,request)
       AND coalesce(public.trip_core_membership_management_role(actor,trip) IN ('owner','organizer'),false)
       AND coalesce((SELECT enabled IS TRUE AND revoked_at IS NULL FROM public.trip_sustained_dev_policy
         WHERE actor_account_id=actor FOR SHARE),true)
      END) IS NOT TRUE
  THEN RAISE EXCEPTION 'PERSON_CREATE_FORBIDDEN' USING ERRCODE='42501';END IF;
  -- v1 takes the same operation key before Trip. The v2 path must never wait while holding Trip.
  IF NOT pg_try_advisory_xact_lock(hashtextextended('otr-person-create:'||operation::text,0))
  THEN RAISE EXCEPTION 'PERSON_CREATE_OPERATION_BUSY' USING ERRCODE='40001';END IF;$b$),
  ('trip_person_cloud_create_command(uuid,uuid,uuid,jsonb)',
   $a$  PERFORM 1 FROM public.trip_core_read_state WHERE trip_id=trip
   AND epoch=(request->>'expectedEpoch')::uuid AND access_revision=(request->>'expectedAccessRevision')::bigint FOR UPDATE;$a$,
   $b$  SELECT revision INTO prior_revision FROM public.trip_core_read_state WHERE trip_id=trip
   AND epoch=(request->>'expectedEpoch')::uuid AND access_revision=(request->>'expectedAccessRevision')::bigint FOR UPDATE;$b$),
  ('trip_person_cloud_create_command(uuid,uuid,uuid,jsonb)',
   $a$  UPDATE public.trip_core_read_state SET revision=revision+1,access_revision=access_revision+1 WHERE trip_id=trip;
  result:=jsonb_build_object('receiptVersion',2,$a$,
   $b$  -- The canonical Person INSERT trigger owns invalidation.
  IF NOT EXISTS(SELECT 1 FROM public.trip_core_read_state
   WHERE trip_id=trip AND epoch=(request->>'expectedEpoch')::uuid
    AND revision=prior_revision+1 AND access_revision=(request->>'expectedAccessRevision')::bigint+1)
  THEN RAISE EXCEPTION 'PERSON_CREATE_READ_INVALIDATION_MISMATCH'; END IF;
  result:=jsonb_build_object('receiptVersion',2,$b$),
  ('trip_person_cloud_create_command(uuid,uuid,uuid,jsonb)',
   $a$  IF NOT public.trip_sustained_dev_scope_allowed(actor,trip,operation,'PERSON_OWNER_V2')
  THEN RAISE EXCEPTION 'PERSON_CREATE_FORBIDDEN' USING ERRCODE='42501';END IF;$a$,
   $b$  IF (CASE WHEN session_user='otr_trip_person_command_gateway'
      THEN public.trip_sustained_dev_scope_allowed(actor,trip,operation,'PERSON_OWNER_V2')
      ELSE public.trip_claim_resolution_person_allowed(actor,trip,operation,request)
       AND coalesce(public.trip_core_membership_management_role(actor,trip) IN ('owner','organizer'),false)
       AND coalesce((SELECT enabled IS TRUE AND revoked_at IS NULL FROM public.trip_sustained_dev_policy
         WHERE actor_account_id=actor FOR SHARE),true)
      END) IS NOT TRUE
  THEN RAISE EXCEPTION 'PERSON_CREATE_FORBIDDEN' USING ERRCODE='42501';END IF;$b$)
 ) v(signature,anchor,delta) LOOP
  body:=pg_get_functiondef(('public.'||signature)::regprocedure);
  IF length(body)-length(replace(body,anchor,''))<>length(anchor)
  THEN RAISE EXCEPTION 'PERSON_V2_PREIMAGE_CHANGED: %',signature; END IF;
  EXECUTE replace(body,anchor,delta);
 END LOOP;
END
$person_v2$;
COMMIT;
