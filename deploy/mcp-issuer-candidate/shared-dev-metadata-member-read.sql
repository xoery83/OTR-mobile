-- Shared DEV only. Use psql -X -v ON_ERROR_STOP=1. Default execution rehearses and rolls back.
-- Pass -v install=1 to commit after approval. Pass -v revert=1 with install=1 for exact rollback.
\if :{?install}
\else
\set install 0
\endif
\if :{?revert}
\else
\set revert 0
\endif
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='12s';
SELECT set_config('otr.metadata_member_revert', :'revert', true);
DO $package$
DECLARE
  target oid := 'public.trip_metadata_snapshot(uuid,uuid,uuid)'::regprocedure;
  baseline text := '10416fb3c367b19dd14153f86b924aab';
  definition text;
  revised text;
  marker text := E'BEGIN\n IF session_user<>''otr_trip_metadata_gateway'' AND NOT otr_auth_guest_composite.scope_allowed';
  read_branch text := $read$BEGIN
 IF p_operation IS NULL AND session_user='otr_trip_metadata_gateway' THEN
  SELECT * INTO t FROM public.trips WHERE id=p_trip FOR SHARE;
  IF NOT FOUND
   OR (t.lifecycle_state IN ('ACTIVE','ARCHIVED')) IS NOT TRUE
   OR NOT EXISTS(SELECT 1 FROM auth.users WHERE id=p_actor AND is_anonymous IS FALSE
      AND deleted_at IS NULL AND (banned_until IS NULL OR banned_until<=clock_timestamp()))
   OR EXISTS(SELECT 1 FROM public.trip_sustained_dev_policy WHERE actor_account_id=p_actor AND (NOT enabled OR revoked_at IS NOT NULL))
   OR EXISTS(SELECT 1 FROM public.journey_removed_users WHERE trip_id=p_trip AND user_id=p_actor)
   OR (t.created_by=p_actor
     OR EXISTS(SELECT 1 FROM public.trip_members WHERE trip_id=p_trip AND user_id=p_actor)
     OR EXISTS(SELECT 1 FROM public.journey_members WHERE trip_id=p_trip AND user_id=p_actor AND status='linked')) IS NOT TRUE
  THEN RAISE EXCEPTION 'METADATA_FORBIDDEN' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('formatVersion',CASE WHEN t.destinations IS NULL THEN 2 ELSE 3 END,
    'actorAccountId',p_actor,'tripId',p_trip,'metadataRevision',t.metadata_revision,
    'metadata',jsonb_build_object('name',t.name,'destination',t.destination,'startDate',t.start_date,'endDate',t.end_date)
    || CASE WHEN t.destinations IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('destinations',t.destinations) END);
 END IF;
 IF session_user<>'otr_trip_metadata_gateway' AND NOT otr_auth_guest_composite.scope_allowed$read$;
BEGIN
  IF current_user<>'postgres' OR current_database()<>'postgres' OR
     NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid=target AND prosecdef
      AND pg_get_userbyid(proowner)='postgres' AND proconfig=ARRAY['search_path=pg_catalog']::text[])
     OR NOT has_function_privilege('otr_trip_metadata_gateway',target,'EXECUTE') THEN
    RAISE EXCEPTION 'SHARED_DEV_METADATA_READ_PRECONDITION';
  END IF;
  definition := pg_get_functiondef(target);
  IF current_setting('otr.metadata_member_revert')='1' THEN
    revised := replace(definition,read_branch,marker);
    IF revised=definition OR md5(revised)<>baseline THEN
      RAISE EXCEPTION 'SHARED_DEV_METADATA_READ_ROLLBACK_DRIFT';
    END IF;
  ELSE
    IF md5(definition)<>baseline THEN RAISE EXCEPTION 'SHARED_DEV_METADATA_READ_PREIMAGE_DRIFT'; END IF;
    revised := replace(definition,marker,read_branch);
    IF revised=definition OR replace(revised,read_branch,marker)<>definition THEN
      RAISE EXCEPTION 'SHARED_DEV_METADATA_READ_PATCH_MISMATCH';
    END IF;
  END IF;
  EXECUTE revised;
  IF pg_get_functiondef(target)<>revised THEN
    RAISE EXCEPTION 'SHARED_DEV_METADATA_READ_POSTIMAGE_DRIFT';
  END IF;
END
$package$;
SELECT md5(pg_get_functiondef('public.trip_metadata_snapshot(uuid,uuid,uuid)'::regprocedure)) AS definition_md5;
\if :install
COMMIT;
\else
ROLLBACK;
\endif
