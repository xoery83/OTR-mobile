-- Protected Shared DEV Guest Adoption capability read before command context.
BEGIN;
DO $guard$
DECLARE
  target constant regprocedure := 'public.trip_sustained_core_capabilities(uuid,uuid)'::regprocedure;
  original_owner oid;
  original_acl aclitem[];
BEGIN
  SELECT proowner, proacl INTO STRICT original_owner, original_acl FROM pg_proc WHERE oid=target;
  IF original_owner <> 'postgres'::regrole
     OR md5(pg_get_functiondef(target)) IS DISTINCT FROM '6af8f0d7b3bc53e59d6f6badf97c53e2'
  THEN
    RAISE EXCEPTION 'GUEST_ADOPTION_CAPABILITY_PREIMAGE_MISMATCH';
  END IF;
  EXECUTE $definition$CREATE OR REPLACE FUNCTION public.trip_sustained_core_capabilities(actor uuid, trip uuid)
 RETURNS TABLE(runtime_enabled boolean, enabled_commands text[], enabled_families text[], enabled_admission_modes text[])
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$BEGIN
 IF NOT public.trip_sustained_dev_scope_allowed(actor,trip,null,'CORE') THEN RAISE EXCEPTION 'CORE_CAPABILITY_CLOSED' USING ERRCODE='42501';END IF;
 IF otr_auth_guest_composite.has_scope() AND EXISTS (
   SELECT FROM otr_auth_guest_composite.transaction_scopes s
   JOIN otr_auth_guest_composite.sealed_stages plan USING (adoption_id)
   WHERE s.backend_pid=pg_backend_pid() AND s.transaction_id=pg_current_xact_id_if_assigned()
     AND plan.actor_account_id=actor
     AND (((plan.plan_text::jsonb#>>'{preparation,canonicalText}')::jsonb)#>>'{source,canonicalText}')::jsonb
       ->>'coverage'='SERVER_TRIP_PERSON_MANUAL_P1_P6'
 ) THEN
   RETURN QUERY SELECT true,
     ARRAY['CREATE_ITEM','SET_ITEM_TEXT','SET_ITEM_SCHEDULE','SET_ITEM_PLACE','SET_ITEM_PARTICIPATION',
       'SET_STAY_DETAILS','SET_RENTAL_DETAILS','SET_TRANSPORT_DETAILS','SET_ACTIVITY_DETAILS',
       'CREATE_SPARSE_FLIGHT','SET_AUTHORED_FLIGHT_DETAILS']::text[],
     ARRAY['P1','P2','P3','P4','P5','P6']::text[], ARRAY['MANUAL']::text[];
   RETURN;
 END IF;
 IF public.trip_sustained_dev_scope_allowed(actor,trip,null,'CORE_P2') THEN
 RETURN QUERY SELECT true,ARRAY['CREATE_ITEM','SET_ITEM_TEXT','SET_ITEM_SCHEDULE','SET_ITEM_PLACE','SET_ITEM_PARTICIPATION','SET_STAY_DETAILS','SET_RENTAL_DETAILS','SET_TRANSPORT_DETAILS','SET_ACTIVITY_DETAILS','CREATE_SPARSE_FLIGHT','SET_AUTHORED_FLIGHT_DETAILS','SET_ITEM_CATEGORY','SET_ITEM_GROUPING','SET_ITEM_STATUS','HIDE_OBJECT','RESTORE_OBJECT','DELETE_ITEM','SET_OBJECT_VISIBILITY','LINK_EXPENSE','UNLINK_EXPENSE']::text[]  || CASE WHEN public.trip_sustained_dev_scope_allowed(actor,trip,null,'CORE_P3')
  THEN ARRAY['APPEND_INSTRUCTION','CORRECT_INSTRUCTION']::text[] ELSE ARRAY[]::text[] END || ARRAY['CREATE_DOCUMENT_METADATA','RECONCILE_ITEM_DOCUMENTS']::text[],ARRAY['P1','P2','P3','P4','P5','P6']::text[],ARRAY['MANUAL','IMPORT']::text[];
 ELSIF public.trip_sustained_dev_scope_allowed(actor,trip,null,'CORE_P6') THEN
 RETURN QUERY SELECT true,ARRAY['CREATE_ITEM','SET_ITEM_TEXT','SET_ITEM_SCHEDULE','SET_ITEM_PLACE','SET_ITEM_PARTICIPATION','SET_STAY_DETAILS','SET_RENTAL_DETAILS','SET_TRANSPORT_DETAILS','SET_ACTIVITY_DETAILS']::text[],ARRAY['P1','P3','P4','P5','P6']::text[],ARRAY['MANUAL','IMPORT']::text[];
 ELSIF public.trip_sustained_dev_scope_allowed(actor,trip,null,'CORE_P5') THEN
 RETURN QUERY SELECT true,ARRAY['CREATE_ITEM','SET_ITEM_TEXT','SET_ITEM_SCHEDULE','SET_ITEM_PLACE','SET_ITEM_PARTICIPATION','SET_STAY_DETAILS','SET_RENTAL_DETAILS','SET_TRANSPORT_DETAILS']::text[],ARRAY['P1','P3','P4','P5']::text[],ARRAY['MANUAL','IMPORT']::text[];
 ELSIF public.trip_sustained_dev_scope_allowed(actor,trip,null,'CORE_P4') THEN
 RETURN QUERY SELECT true,ARRAY['CREATE_ITEM','SET_ITEM_TEXT','SET_ITEM_SCHEDULE','SET_ITEM_PLACE','SET_ITEM_PARTICIPATION','SET_STAY_DETAILS','SET_RENTAL_DETAILS']::text[],ARRAY['P1','P3','P4']::text[],ARRAY['MANUAL','IMPORT']::text[];
 ELSIF public.trip_sustained_dev_scope_allowed(actor,trip,null,'CORE_P3') THEN
 RETURN QUERY SELECT true,ARRAY['CREATE_ITEM','SET_ITEM_TEXT','SET_ITEM_SCHEDULE','SET_ITEM_PLACE','SET_ITEM_PARTICIPATION','SET_STAY_DETAILS']::text[],ARRAY['P1','P3']::text[],ARRAY['MANUAL','IMPORT']::text[];
 ELSE
 RETURN QUERY SELECT true,ARRAY['CREATE_ITEM','SET_ITEM_TEXT','SET_ITEM_SCHEDULE','SET_ITEM_PLACE','SET_ITEM_PARTICIPATION']::text[],ARRAY['P1']::text[],ARRAY['MANUAL','IMPORT']::text[];
 END IF;
END $function$
$definition$;
  IF md5(pg_get_functiondef(target)) IS DISTINCT FROM 'bf247aa692cc6e1b9dc4fa8c6bfc8bbc'
     OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=target AND proowner=original_owner
       AND proacl IS NOT DISTINCT FROM original_acl)
  THEN
    RAISE EXCEPTION 'GUEST_ADOPTION_CAPABILITY_POSTIMAGE_MISMATCH';
  END IF;
END
$guard$;
COMMIT;
