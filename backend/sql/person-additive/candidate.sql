-- Offline candidate. Install through the existing owning SQL deployment.
BEGIN;
DO $install$
BEGIN
  IF current_user<>'postgres' THEN
    RAISE EXCEPTION 'PERSON_ADDITIVE_INSTALL_OWNER_REQUIRED';
  END IF;
END
$install$;

CREATE FUNCTION public.trip_person_cloud_create_additive(actor uuid, trip uuid, operation uuid, request jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET TimeZone='UTC'
AS $function$
DECLARE
  previous public.trip_person_create_receipts;
  before_state public.trip_core_read_state;
  person uuid;
  display_name text;
  accepted_at timestamptz;
  response jsonb;
BEGIN
  IF current_user<>'postgres' OR session_user<>'otr_trip_person_command_gateway'
    OR actor IS NULL OR trip IS NULL OR operation IS NULL
  THEN RAISE EXCEPTION 'PERSON_CREATE_FORBIDDEN' USING ERRCODE='42501'; END IF;

  IF jsonb_typeof(request) IS DISTINCT FROM 'object' OR octet_length(request::text)>8192
    OR request-ARRAY['version','operationId','tripId','personId','dataOwnership','displayName','expectedEpoch']<>'{}'::jsonb
    OR NOT request ?& ARRAY['version','operationId','tripId','personId','dataOwnership','displayName','expectedEpoch']
    OR request->'version' IS DISTINCT FROM '3'::jsonb
    OR request->'dataOwnership' IS DISTINCT FROM '"CLOUD_SHARED_AUTHORED"'::jsonb
    OR request->'operationId' IS DISTINCT FROM to_jsonb(operation::text)
    OR request->'tripId' IS DISTINCT FROM to_jsonb(trip::text)
    OR jsonb_typeof(request->'personId') IS DISTINCT FROM 'string'
    OR jsonb_typeof(request->'expectedEpoch') IS DISTINCT FROM 'string'
    OR jsonb_typeof(request->'displayName') IS DISTINCT FROM 'string'
    OR char_length(request->>'displayName') NOT BETWEEN 1 AND 256
    OR request->>'displayName'<>btrim(request->>'displayName')
  THEN RAISE EXCEPTION 'PERSON_CREATE_INVALID' USING ERRCODE='22023'; END IF;
  person:=(request->>'personId')::uuid;
  display_name:=request->>'displayName';

  PERFORM 1 FROM public.trips WHERE id=trip FOR UPDATE;
  IF NOT FOUND OR public.trip_sustained_dev_scope_allowed(actor,trip,operation,'PERSON_OWNER_V2') IS NOT TRUE
  THEN RAISE EXCEPTION 'PERSON_CREATE_FORBIDDEN' USING ERRCODE='42501'; END IF;
  -- Legacy v1 takes the operation key first. Never wait for it while holding Trip.
  IF NOT pg_try_advisory_xact_lock(hashtextextended('otr-person-create:'||operation::text,0))
  THEN RAISE EXCEPTION 'PERSON_CREATE_BUSY' USING ERRCODE='55P03'; END IF;

  SELECT * INTO previous FROM public.trip_person_create_receipts WHERE operation_id=operation;
  IF FOUND THEN
    IF previous.actor_account_id<>actor OR previous.trip_id<>trip OR previous.person_id<>person
      OR previous.request_payload IS DISTINCT FROM request
    THEN RAISE EXCEPTION 'PERSON_CREATE_OPERATION_REUSED' USING ERRCODE='PCA02'; END IF;
    RETURN previous.result_payload;
  END IF;

  SELECT * INTO before_state FROM public.trip_core_read_state WHERE trip_id=trip FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PERSON_CURRENT_READBACK_UNAVAILABLE' USING ERRCODE='55000'; END IF;
  IF before_state.epoch<>(request->>'expectedEpoch')::uuid
  THEN RAISE EXCEPTION 'PERSON_CREATE_EPOCH_CHANGED' USING ERRCODE='PCA01'; END IF;

  IF EXISTS(SELECT 1 FROM public.trip_create_receipts WHERE operation_id=operation)
    OR EXISTS(SELECT 1 FROM public.trip_metadata_update_receipts WHERE operation_id=operation)
    OR EXISTS(SELECT 1 FROM public.trip_core_command_receipts WHERE operation_id=operation AND actor_account_id=actor)
  THEN RAISE EXCEPTION 'PERSON_CREATE_OPERATION_REUSED' USING ERRCODE='PCA02'; END IF;
  IF EXISTS(SELECT 1 FROM public.journey_members WHERE id=person)
    OR EXISTS(SELECT 1 FROM public.trip_person_create_receipts WHERE person_id=person)
  THEN RAISE EXCEPTION 'PERSON_CREATE_IDENTITY_EXISTS' USING ERRCODE='PCA03'; END IF;

  accepted_at:=clock_timestamp();
  INSERT INTO public.journey_members(id,trip_id,user_id,display_name,role,status,participation_active,participation_revision,created_at,updated_at)
    VALUES(person,trip,NULL,display_name,'group_member','unlinked',true,0,accepted_at,accepted_at)
    ON CONFLICT (id) DO NOTHING;
  IF NOT FOUND THEN RAISE EXCEPTION 'PERSON_CREATE_IDENTITY_EXISTS' USING ERRCODE='PCA03'; END IF;
  -- The existing journey_members trigger still invalidates Core graph and actor read caches.
  IF NOT EXISTS(SELECT 1 FROM public.trip_core_read_state state WHERE state.trip_id=trip
    AND state.epoch=before_state.epoch
    AND state.revision=before_state.revision+1 AND state.access_revision=before_state.access_revision+1)
  THEN RAISE EXCEPTION 'PERSON_CREATE_READ_INVALIDATION_MISMATCH' USING ERRCODE='55000'; END IF;

  response:=jsonb_build_object('receiptVersion',3,'actorAccountId',actor,'request',request,
    'person',jsonb_build_object('personId',person,'tripId',trip,'displayName',display_name,
      'status','unlinked','userId',NULL,'participationActive',true,'participationRevision',0),
    'acceptedAt',accepted_at);
  INSERT INTO public.trip_person_create_receipts(operation_id,actor_account_id,trip_id,person_id,request_payload,result_payload,accepted_at)
    VALUES(operation,actor,trip,person,request,response,accepted_at);
  IF public.trip_sustained_dev_scope_allowed(actor,trip,operation,'PERSON_OWNER_V2') IS NOT TRUE
  THEN RAISE EXCEPTION 'PERSON_CREATE_FORBIDDEN' USING ERRCODE='42501'; END IF;
  RETURN response;
END
$function$;

CREATE FUNCTION public.trip_person_cloud_create_additive_result(actor uuid, trip uuid, operation uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET TimeZone='UTC'
AS $function$
DECLARE
  previous public.trip_person_create_receipts;
  current_person public.journey_members;
BEGIN
  IF current_user<>'postgres' OR session_user<>'otr_trip_person_command_gateway'
    OR actor IS NULL OR trip IS NULL OR operation IS NULL
  THEN RAISE EXCEPTION 'PERSON_CREATE_FORBIDDEN' USING ERRCODE='42501'; END IF;

  PERFORM 1 FROM public.trips WHERE id=trip FOR SHARE;
  IF NOT FOUND OR public.trip_sustained_dev_scope_allowed(actor,trip,operation,'PERSON_OWNER_V2') IS NOT TRUE
  THEN RAISE EXCEPTION 'PERSON_CREATE_FORBIDDEN' USING ERRCODE='42501'; END IF;
  SELECT * INTO previous FROM public.trip_person_create_receipts
    WHERE operation_id=operation AND actor_account_id=actor AND trip_id=trip FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF previous.request_payload->'version' IS DISTINCT FROM '3'::jsonb
  THEN RAISE EXCEPTION 'PERSON_CREATE_OPERATION_REUSED' USING ERRCODE='PCA02'; END IF;

  SELECT * INTO current_person FROM public.journey_members
    WHERE id=previous.person_id AND trip_id=trip FOR SHARE;
  IF NOT FOUND OR current_person.user_id IS NOT NULL OR current_person.status<>'unlinked'
    OR current_person.display_name IS DISTINCT FROM previous.request_payload->>'displayName'
    OR NOT current_person.participation_active OR current_person.participation_revision<>0
  THEN RAISE EXCEPTION 'PERSON_CURRENT_READBACK_UNAVAILABLE' USING ERRCODE='55000'; END IF;
  IF public.trip_sustained_dev_scope_allowed(actor,trip,operation,'PERSON_OWNER_V2') IS NOT TRUE
  THEN RAISE EXCEPTION 'PERSON_CREATE_FORBIDDEN' USING ERRCODE='42501'; END IF;
  RETURN previous.result_payload;
END
$function$;

REVOKE ALL ON FUNCTION public.trip_person_cloud_create_additive(uuid,uuid,uuid,jsonb),
  public.trip_person_cloud_create_additive_result(uuid,uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.trip_person_cloud_create_additive(uuid,uuid,uuid,jsonb),
  public.trip_person_cloud_create_additive_result(uuid,uuid,uuid)
  TO otr_trip_person_command_gateway;
COMMIT;
