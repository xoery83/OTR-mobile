-- Archived owning Metadata and Trip Parent inputs for fresh Consumer QA.
-- Metadata from bfca3b1d9 with the current removed-member denial, original guarded Parent Reader from 553e9148b.
-- Additive ordinary read overload. Existing non-null operation recovery and ACLs remain.
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
DO $$ BEGIN
 IF current_user<>'postgres' OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid='public.trip_metadata_snapshot(uuid,uuid,uuid)'::regprocedure AND prosecdef AND pg_get_userbyid(proowner)='postgres' AND proconfig=ARRAY['search_path=pg_catalog']::text[] AND md5(prosrc) IN ('7054a10869fe9c23d523681de3efedc7','8dae49e0c2845dc57f4717c13c9b87ae')) THEN
  RAISE EXCEPTION 'METADATA_READ_OWNING_BASE_REQUIRED';
 END IF;
END $$;
CREATE OR REPLACE FUNCTION public.trip_metadata_snapshot(p_actor uuid,p_trip uuid,p_operation uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t record;member_id uuid;result jsonb;
BEGIN
 IF session_user<>'otr_trip_metadata_gateway' THEN RAISE EXCEPTION 'METADATA_PRINCIPAL_REQUIRED' USING ERRCODE='42501'; END IF;
 IF p_operation IS NOT NULL AND NOT public.trip_metadata_finite_scope_allowed(p_actor,p_trip,p_operation) THEN RAISE EXCEPTION 'METADATA_CLOSED' USING ERRCODE='55000'; END IF;
 SELECT * INTO t FROM public.trips WHERE id=p_trip FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'METADATA_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM public.journey_removed_users WHERE trip_id=p_trip AND user_id=p_actor)
 THEN RAISE EXCEPTION 'METADATA_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_operation IS NULL THEN
  IF NOT EXISTS(SELECT 1 FROM auth.users WHERE id=p_actor AND is_anonymous IS FALSE)
  OR EXISTS(SELECT 1 FROM public.trip_sustained_dev_policy WHERE actor_account_id=p_actor AND (NOT enabled OR revoked_at IS NOT NULL))
  OR NOT (t.created_by=p_actor OR EXISTS(SELECT 1 FROM public.trip_members WHERE trip_id=p_trip AND user_id=p_actor)
    OR EXISTS(SELECT 1 FROM public.journey_members WHERE trip_id=p_trip AND user_id=p_actor AND status='linked'))
  THEN RAISE EXCEPTION 'METADATA_FORBIDDEN' USING ERRCODE='42501'; END IF;
 ELSE
  IF t.created_by IS DISTINCT FROM p_actor THEN RAISE EXCEPTION 'METADATA_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT id INTO member_id FROM public.journey_members WHERE trip_id=p_trip AND user_id=p_actor AND status='linked' AND role='owner' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'METADATA_FORBIDDEN' USING ERRCODE='42501'; END IF;
 END IF;
 result:=jsonb_build_object('formatVersion',CASE WHEN t.destinations IS NULL THEN 2 ELSE 3 END,'actorAccountId',p_actor,'tripId',p_trip,'metadataRevision',t.metadata_revision,
 'metadata',jsonb_build_object('name',t.name,'destination',t.destination,'startDate',t.start_date,'endDate',t.end_date)||CASE WHEN t.destinations IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('destinations',t.destinations) END);
 IF p_operation IS NOT NULL AND NOT public.trip_metadata_finite_scope_allowed(p_actor,p_trip,p_operation) THEN RAISE EXCEPTION 'METADATA_CLOSED' USING ERRCODE='55000'; END IF;
 RETURN result;
END $$;
-- Normal V3 original-operation recovery uses owning provenance, not the closed finite QA payload.
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
DO $patch$
DECLARE definition text;
 old text:='IF r.request_payload IS DISTINCT FROM (SELECT request_payload FROM public.trip_metadata_activation_gate WHERE singleton) THEN';
 replacement text:='IF NOT (r.request_payload->''formatVersion''=''3''::jsonb AND public.trip_sustained_dev_scope_allowed(p_actor,r.trip_id,p_operation,''METADATA'')) AND r.request_payload IS DISTINCT FROM (SELECT request_payload FROM public.trip_metadata_activation_gate WHERE singleton) THEN';
BEGIN
 IF current_user<>'postgres' OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid='public.trip_metadata_update_result(uuid,uuid)'::regprocedure AND prosecdef AND pg_get_userbyid(proowner)='postgres' AND proconfig=ARRAY['search_path=pg_catalog']::text[]) THEN
  RAISE EXCEPTION 'METADATA_RECOVERY_OWNING_BASE_REQUIRED';
 END IF;
 definition:=pg_get_functiondef('public.trip_metadata_update_result(uuid,uuid)'::regprocedure);
 IF position(replacement IN definition)>0 THEN RETURN;END IF;
 IF position(old IN definition)=0 THEN RAISE EXCEPTION 'METADATA_RECOVERY_PREIMAGE_MISMATCH';END IF;
 EXECUTE replace(definition,old,replacement);
END $patch$;
CREATE FUNCTION public.trip_create_parent_result(p_actor uuid,p_trip uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog
AS $$
DECLARE operations uuid[];
BEGIN
 IF session_user<>'otr_trip_create_gateway' OR p_actor IS NULL OR p_trip IS NULL THEN
  RAISE EXCEPTION 'TRIP_CREATE_PRINCIPAL_UNAVAILABLE' USING ERRCODE='42501';
 END IF;
 SELECT ARRAY(
  SELECT operation_id FROM public.trip_create_receipts
  WHERE actor_account_id=p_actor AND trip_id=p_trip
    AND request_payload->'formatVersion'='2'::jsonb
  ORDER BY operation_id LIMIT 2
 ) INTO operations;
 IF cardinality(operations)=0 THEN RETURN NULL; END IF;
 IF cardinality(operations)<>1 THEN
  RAISE EXCEPTION 'TRIP_CREATE_PARENT_AMBIGUOUS' USING ERRCODE='55000';
 END IF;
 RETURN public.trip_create_result(operations[1],p_actor);
END $$;
ALTER FUNCTION public.trip_create_parent_result(uuid,uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.trip_create_parent_result(uuid,uuid)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.trip_create_parent_result(uuid,uuid)
 TO otr_trip_create_gateway;
