BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

-- Sydney Shared DEV catalog preimage. Never run this package on Production.
DO $preimage$
DECLARE
  expected record;
  installed record;
BEGIN
  IF current_user<>'postgres' OR session_user<>'postgres' THEN
    RAISE EXCEPTION 'OD01_OWNER_REQUIRED';
  END IF;
  FOR expected IN SELECT * FROM (VALUES
    ('public.trip_directed_invite_legacy_guard()','0e4c6ae7fa87332e007d85628ede4628','{postgres=X/postgres}'),
    ('public.is_trip_creator(uuid)','7fe6828dd33878ca732df3aca6a81784','{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
    ('public.is_trip_member(uuid)','b2d52f3a3fc09c2194a938f6cfabc6ce','{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
    ('public.is_trip_member_or_creator(uuid)','888805461c7c1efbb123ae8b8783b9fd','{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
    ('public.is_trip_owner_or_admin(uuid)','a992ebd9031f0674c31a69bd10fd628e','{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
    ('public.trip_claim_stable_invite_deactivated()','b65b1f9898e76df3f4ecb45b1ef96c08','{postgres=X/postgres}'),
    ('public.trip_core_membership_management_role(uuid,uuid)','8db15bee74028c3d7379c57d5c033471','{postgres=X/postgres}'),
    ('public.trip_metadata_revision_guard()','e357e9e9fca9bc95948362a2bd31e5ea','{postgres=X/postgres}'),
    ('public.trip_sustained_dev_scope_allowed(uuid,uuid,uuid,text)','3fa654a11901cee2bfe61f47cf1c658e','{postgres=X/postgres,otr_trip_core_v2_writer=X/postgres}')
  ) AS checks(signature,definition_md5,acl) LOOP
    SELECT pg_get_userbyid(proowner) AS owner_name, proacl::text AS acl,
      md5(pg_get_functiondef(oid)) AS definition_md5 INTO installed
    FROM pg_proc WHERE oid=to_regprocedure(expected.signature);
    IF NOT FOUND OR installed.owner_name<>'postgres'
      OR installed.acl IS DISTINCT FROM expected.acl
      OR installed.definition_md5 IS DISTINCT FROM expected.definition_md5
    THEN RAISE EXCEPTION 'OD01_PREIMAGE_CHANGED %', expected.signature;
    END IF;
  END LOOP;
  IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.journey_invites'::regclass
    AND tgname='directed_invite_legacy_guard' AND tgenabled='O'
    AND tgfoid='public.trip_directed_invite_legacy_guard()'::regprocedure)
    OR NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.journey_invites'::regclass
    AND tgname='trip_claim_stable_invite_deactivated' AND tgenabled='O'
    AND tgfoid='public.trip_claim_stable_invite_deactivated()'::regprocedure)
  THEN RAISE EXCEPTION 'OD01_INVITE_TRIGGER_PREIMAGE_CHANGED';
  END IF;
END
$preimage$;

ALTER TABLE public.trip_metadata_update_receipts
  ADD COLUMN first_party_delete boolean NOT NULL DEFAULT false;

CREATE FUNCTION public.trip_first_party_delete_account(p_actor uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
BEGIN
  IF session_user <> 'otr_trip_metadata_gateway' OR NOT EXISTS (
    SELECT 1 FROM auth.users
    WHERE id=p_actor AND is_anonymous IS FALSE AND deleted_at IS NULL
      AND (banned_until IS NULL OR banned_until <= statement_timestamp())
  ) THEN
    RAISE EXCEPTION 'TRIP_DELETE_FORBIDDEN' USING ERRCODE='42501';
  END IF;
END
$function$;

CREATE FUNCTION public.trip_first_party_delete_graph(p_actor uuid, p_trip uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE
  trip_row record;
  core_version jsonb;
  fingerprint jsonb;
BEGIN
  PERFORM public.trip_first_party_delete_account(p_actor);
  SELECT metadata_revision,lifecycle_state,created_by INTO trip_row
  FROM public.trips WHERE id=p_trip FOR SHARE;
  IF NOT FOUND OR trip_row.created_by IS DISTINCT FROM p_actor
    OR trip_row.lifecycle_state='DELETED'
    OR NOT public.trip_sustained_dev_scope_allowed(p_actor,p_trip,NULL,'METADATA')
    OR public.trip_core_membership_management_role(p_actor,p_trip) IS DISTINCT FROM 'owner'
  THEN
    RAISE EXCEPTION 'TRIP_DELETE_FORBIDDEN' USING ERRCODE='42501';
  END IF;

  -- Bind confirmation to the versioned Core and the membership/link authority.
  -- The response contains no Person, invitation, or private item data.
  SELECT jsonb_build_array(epoch,revision,access_revision) INTO core_version
  FROM public.trip_core_read_state WHERE trip_id=p_trip FOR SHARE;
  fingerprint := jsonb_build_object(
    'trip',p_trip,'state',trip_row.lifecycle_state,'revision',trip_row.metadata_revision,
    'core',core_version,
    'people',(SELECT jsonb_agg(jsonb_build_array(id,user_id,status,role,organizer_account_id) ORDER BY id)
      FROM public.journey_members WHERE trip_id=p_trip),
    'legacyMembers',(SELECT jsonb_agg(jsonb_build_array(id,user_id,role) ORDER BY id)
      FROM public.trip_members WHERE trip_id=p_trip),
    'removals',(SELECT jsonb_agg(user_id ORDER BY user_id)
      FROM public.journey_removed_users WHERE trip_id=p_trip),
    'invites',(SELECT jsonb_agg(jsonb_build_array(id,is_active,used_count,max_uses,expires_at) ORDER BY id)
      FROM public.journey_invites WHERE trip_id=p_trip)
  );

  RETURN jsonb_build_object(
    'version','otr.lifecycle.read/1','actorAccountId',p_actor,'tripId',p_trip,
    'metadataRevision',trip_row.metadata_revision,'state',trip_row.lifecycle_state,
    'graphHash',encode(sha256(convert_to(fingerprint::text,'UTF8')),'hex'),
    'availableActions','["DELETE"]'::jsonb,
    'impact',jsonb_build_object('affectedItems','[]'::jsonb,'hasFinancialReferences',
      EXISTS(SELECT 1 FROM public.expenses
        WHERE journey_id=p_trip AND created_by_user_id=p_actor),
      'changesOriginalFiles',false,'warnings','[]'::jsonb),
    'observedAt',clock_timestamp()
  );
END
$function$;

CREATE FUNCTION public.trip_first_party_delete_base(p_actor uuid,p_trip uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $function$
  SELECT public.trip_first_party_delete_graph(p_actor,p_trip);
$function$;

CREATE FUNCTION public.trip_first_party_delete_result(p_actor uuid,p_trip uuid,p_operation uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
BEGIN
  PERFORM public.trip_first_party_delete_account(p_actor);
  RETURN (SELECT result_payload FROM public.trip_metadata_update_receipts
    WHERE operation_id=p_operation AND trip_id=p_trip AND actor_account_id=p_actor
      AND first_party_delete);
END
$function$;

CREATE FUNCTION public.trip_first_party_delete_command(
  p_actor uuid,p_trip uuid,p_operation uuid,p_request jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE
  original record;
  base jsonb;
  before_revision bigint;
  after_revision bigint;
  final_state text;
  outcome text;
  receipt jsonb;
BEGIN
  PERFORM public.trip_first_party_delete_account(p_actor);
  IF p_trip IS NULL OR p_operation IS NULL OR p_request IS NULL
    OR jsonb_typeof(p_request)<>'object' OR octet_length(p_request::text)>8192
    OR NOT p_request ?& ARRAY['operationId','tripId','expectedMetadataRevision','graphHash','reason','action']
    OR p_request-ARRAY['operationId','tripId','expectedMetadataRevision','graphHash','reason','action']<>'{}'::jsonb
    OR p_request->>'operationId' IS DISTINCT FROM p_operation::text
    OR p_request->>'tripId' IS DISTINCT FROM p_trip::text
    OR p_request->>'action' IS DISTINCT FROM 'DELETE'
    OR jsonb_typeof(p_request->'expectedMetadataRevision') IS DISTINCT FROM 'number'
    OR (p_request->>'expectedMetadataRevision')!~'^[0-9]+$'
    OR (p_request->>'expectedMetadataRevision')::numeric>9007199254740991
    OR jsonb_typeof(p_request->'graphHash') IS DISTINCT FROM 'string'
    OR p_request->>'graphHash'!~'^[a-f0-9]{64}$'
    OR jsonb_typeof(p_request->'reason') IS DISTINCT FROM 'string'
    OR length(btrim(p_request->>'reason')) NOT BETWEEN 1 AND 2000
  THEN
    RAISE EXCEPTION 'TRIP_DELETE_INVALID' USING ERRCODE='22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_operation::text,0));
  SELECT * INTO original FROM public.trip_metadata_update_receipts WHERE operation_id=p_operation;
  IF FOUND AND original.first_party_delete AND original.actor_account_id=p_actor AND original.trip_id=p_trip THEN
    IF original.request_payload IS DISTINCT FROM p_request THEN
      RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT' USING ERRCODE='23505';
    END IF;
    RETURN original.result_payload;
  END IF;

  PERFORM 1 FROM public.trips WHERE id=p_trip FOR UPDATE;
  base := public.trip_first_party_delete_graph(p_actor,p_trip);
  IF original.operation_id IS NOT NULL THEN
    RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT' USING ERRCODE='23505';
  END IF;
  before_revision := (base->>'metadataRevision')::bigint;
  after_revision := before_revision;
  final_state := base->>'state';
  outcome := 'CONFLICT';

  IF before_revision=(p_request->>'expectedMetadataRevision')::bigint
    AND base->>'graphHash'=p_request->>'graphHash'
  THEN
    UPDATE public.trips SET lifecycle_state='DELETED' WHERE id=p_trip
      RETURNING metadata_revision,lifecycle_state INTO after_revision,final_state;
    outcome := 'APPLIED';
  END IF;

  receipt := jsonb_build_object(
    'operationId',p_operation,'tripId',p_trip,'actorAccountId',p_actor,
    'request',p_request,'outcome',outcome,'resultMetadataRevision',after_revision,
    'state',final_state,'committedAt',clock_timestamp()
  );
  INSERT INTO public.trip_metadata_update_receipts(
    operation_id,actor_account_id,trip_id,request_payload,result_payload,
    before_revision,after_revision,first_party_delete
  ) VALUES(p_operation,p_actor,p_trip,p_request,receipt,before_revision,after_revision,true);

  IF outcome='APPLIED' THEN
    INSERT INTO public.journey_removed_users(trip_id,user_id,removed_by_user_id,reason)
    SELECT p_trip,affected.user_id,p_actor,'TRIP_DELETE_OD01'
    FROM (
      SELECT p_actor AS user_id
      UNION SELECT user_id FROM public.journey_members WHERE trip_id=p_trip AND user_id IS NOT NULL
      UNION SELECT user_id FROM public.trip_members WHERE trip_id=p_trip
    ) affected
    ON CONFLICT(trip_id,user_id) DO NOTHING;

    UPDATE public.journey_invites SET is_active=false WHERE trip_id=p_trip AND is_active IS TRUE;
  END IF;
  RETURN receipt;
END
$function$;

CREATE FUNCTION public.trip_first_party_delete_fence()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE
  target_trip uuid;
  state text;
BEGIN
  IF TG_TABLE_NAME='trips' THEN
    IF OLD.lifecycle_state='DELETED' AND
      (TG_OP='DELETE' OR NEW.lifecycle_state IS DISTINCT FROM OLD.lifecycle_state)
    THEN
      RAISE EXCEPTION 'TRIP_DELETE_TERMINAL' USING ERRCODE='42501';
    END IF;
    RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
  END IF;

  IF TG_TABLE_NAME='journey_removed_users' THEN
    IF OLD.reason='TRIP_DELETE_OD01' THEN
      RAISE EXCEPTION 'TRIP_DELETE_TERMINAL' USING ERRCODE='42501';
    END IF;
    RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
  END IF;

  IF TG_TABLE_NAME='journey_invites' THEN
    IF TG_OP='UPDATE' AND OLD.is_active IS TRUE AND NEW.is_active IS FALSE
      AND OLD.trip_id=NEW.trip_id THEN
      RETURN NEW;
    END IF;
  END IF;
  FOR target_trip IN SELECT DISTINCT id FROM unnest(ARRAY[
    (to_jsonb(OLD)->>'trip_id')::uuid,(to_jsonb(NEW)->>'trip_id')::uuid
  ]) AS ids(id) WHERE id IS NOT NULL ORDER BY id LOOP
    SELECT lifecycle_state INTO state FROM public.trips WHERE id=target_trip FOR SHARE;
    IF state='DELETED' THEN
      RAISE EXCEPTION 'TRIP_DELETE_TERMINAL' USING ERRCODE='42501';
    END IF;
  END LOOP;
  RETURN NEW;
END
$function$;

CREATE TRIGGER od01_trip_terminal BEFORE DELETE OR UPDATE OF lifecycle_state ON public.trips
  FOR EACH ROW EXECUTE FUNCTION public.trip_first_party_delete_fence();
CREATE TRIGGER od01_trip_legacy_membership BEFORE INSERT OR UPDATE OF trip_id,user_id,role ON public.trip_members
  FOR EACH ROW EXECUTE FUNCTION public.trip_first_party_delete_fence();
CREATE TRIGGER od01_trip_person_membership BEFORE INSERT OR UPDATE OF trip_id,user_id,status,role,organizer_account_id
  ON public.journey_members FOR EACH ROW EXECUTE FUNCTION public.trip_first_party_delete_fence();
CREATE TRIGGER od01_trip_invite_open BEFORE INSERT OR UPDATE OF trip_id,is_active,used_count ON public.journey_invites
  FOR EACH ROW EXECUTE FUNCTION public.trip_first_party_delete_fence();
CREATE TRIGGER od01_trip_denial_retained BEFORE DELETE OR UPDATE ON public.journey_removed_users
  FOR EACH ROW EXECUTE FUNCTION public.trip_first_party_delete_fence();

-- The creator fallback in the original permissive policy does not use a predicate.
CREATE POLICY od01_trips_deleted_hidden ON public.trips AS RESTRICTIVE
  FOR SELECT TO authenticated USING (lifecycle_state<>'DELETED');

REVOKE ALL ON FUNCTION public.trip_first_party_delete_account(uuid),
  public.trip_first_party_delete_graph(uuid,uuid),public.trip_first_party_delete_base(uuid,uuid),
  public.trip_first_party_delete_result(uuid,uuid,uuid),public.trip_first_party_delete_command(uuid,uuid,uuid,jsonb),
  public.trip_first_party_delete_fence()
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.trip_first_party_delete_base(uuid,uuid),
  public.trip_first_party_delete_result(uuid,uuid,uuid),public.trip_first_party_delete_command(uuid,uuid,uuid,jsonb)
  TO otr_trip_metadata_gateway;

CREATE OR REPLACE FUNCTION public.trip_directed_invite_legacy_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$BEGIN
 -- The first-party Owner command can close protected links only after writing
 -- this Trip's original APPLIED receipt in the same transaction.
 IF tg_op='UPDATE' THEN
  IF session_user='otr_trip_metadata_gateway' AND old.is_active IS TRUE AND new.is_active IS FALSE
   AND (to_jsonb(new)-'is_active') IS NOT DISTINCT FROM (to_jsonb(old)-'is_active')
   AND EXISTS(SELECT 1 FROM public.trip_metadata_update_receipts r
     JOIN public.trips t ON t.id=r.trip_id AND t.created_by=r.actor_account_id
     WHERE r.trip_id=old.trip_id AND r.first_party_delete
       AND r.result_payload->>'outcome'='APPLIED' AND t.lifecycle_state='DELETED'
       AND r.xmin=pg_current_xact_id()::xid)
  THEN RETURN new; END IF;
 END IF;
 IF EXISTS(SELECT 1 FROM public.trip_directed_invite_targets WHERE invite_id=old.id) THEN
  IF tg_op='DELETE' THEN RAISE EXCEPTION 'DIRECTED_INVITE_HISTORY_PROTECTED' USING ERRCODE='42501';END IF;
  IF session_user<>'otr_trip_core_v2_gateway' OR new.is_active IS DISTINCT FROM false
   OR (to_jsonb(new)-ARRAY['used_count','is_active']) IS DISTINCT FROM (to_jsonb(old)-ARRAY['used_count','is_active'])
   OR new.used_count IS NULL OR new.used_count<old.used_count OR new.used_count>old.used_count+1 OR new.used_count>1
   THEN RAISE EXCEPTION 'DIRECTED_INVITE_LEGACY_MUTATION_DENIED' USING ERRCODE='42501';END IF;
 END IF;
 IF EXISTS(SELECT 1 FROM public.trip_claim_general_invite_purposes WHERE invite_id=old.id) THEN
  IF tg_op='DELETE' THEN RAISE EXCEPTION 'GENERAL_INVITE_HISTORY_PROTECTED' USING ERRCODE='42501'; END IF;
  IF session_user='otr_trip_core_v2_gateway' AND old.is_active IS TRUE AND new.is_active IS FALSE
   AND (to_jsonb(new)-'is_active') IS NOT DISTINCT FROM (to_jsonb(old)-'is_active')
   AND EXISTS(SELECT 1 FROM public.trip_member_claim_receipts c
    WHERE c.invite_id=old.id AND c.trip_id=old.trip_id AND c.receipt_version=3
     AND c.outcome IN ('GENERAL_INVITE_CLOSED','GENERAL_INVITE_ROTATED') AND c.xmin=pg_current_xact_id()::xid)
  THEN RETURN new; END IF;
  IF session_user<>'otr_trip_core_v2_gateway' OR old.is_active IS DISTINCT FROM true
   OR (to_jsonb(new)-ARRAY['used_count','is_active']) IS DISTINCT FROM (to_jsonb(old)-ARRAY['used_count','is_active'])
   OR new.used_count IS DISTINCT FROM old.used_count+1
   OR (old.max_uses IS NOT NULL AND old.used_count>=old.max_uses)
   OR new.is_active IS DISTINCT FROM (old.max_uses IS NULL OR new.used_count<old.max_uses)
  THEN RAISE EXCEPTION 'GENERAL_INVITE_LEGACY_MUTATION_DENIED' USING ERRCODE='42501'; END IF;
 END IF;
 RETURN CASE WHEN tg_op='DELETE' THEN old ELSE new END;
END$function$;

CREATE OR REPLACE FUNCTION public.is_trip_creator(target_trip_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1 from public.trips t
    where t.id=target_trip_id and t.lifecycle_state<>'DELETED'
  ) and (exists (
    select 1
    from public.trips t
    where t.id = target_trip_id
      and t.created_by = auth.uid()
  ));
$function$;

CREATE OR REPLACE FUNCTION public.is_trip_member(target_trip_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1 from public.trips t
    where t.id=target_trip_id and t.lifecycle_state<>'DELETED'
  ) and (exists (
    select 1
    from public.trip_members tm
    where tm.trip_id = target_trip_id
      and tm.user_id = auth.uid()
  ));
$function$;

CREATE OR REPLACE FUNCTION public.is_trip_member_or_creator(target_trip_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1 from public.trips t
    where t.id=target_trip_id and t.lifecycle_state<>'DELETED'
  ) and (exists (
    select 1
    from public.trip_members tm
    where tm.trip_id = target_trip_id
      and tm.user_id = auth.uid()
  )
  or exists (
    select 1
    from public.trips t
    where t.id = target_trip_id
      and t.created_by = auth.uid()
  ));
$function$;

CREATE OR REPLACE FUNCTION public.is_trip_owner_or_admin(target_trip_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1 from public.trips t
    where t.id=target_trip_id and t.lifecycle_state<>'DELETED'
  ) and (exists (
    select 1
    from public.trip_members tm
    where tm.trip_id = target_trip_id
      and tm.user_id = auth.uid()
      and tm.role in ('owner', 'admin')
  )
  or exists (
    select 1
    from public.trips t
    where t.id = target_trip_id
      and t.created_by = auth.uid()
  ));
$function$;

COMMIT;
