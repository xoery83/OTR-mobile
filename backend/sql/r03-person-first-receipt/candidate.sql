-- Source candidate. Install only through the existing protected DEV release.
DO $patch$
DECLARE
 target regprocedure := 'public.trip_person_cloud_create_result(uuid,uuid,uuid)'::regprocedure;
 previous pg_proc;
 current pg_proc;
 definition text;
 changed text;
 old_header constant text := $old$DECLARE r record;p record;BEGIN

 IF (SELECT request_payload->'version' FROM public.trip_person_create_receipts
     WHERE operation_id=operation AND actor_account_id=actor AND trip_id=trip)='2'::jsonb THEN$old$;
 new_header constant text := $new$DECLARE r record;p record;stored_version jsonb;BEGIN

 SELECT request_payload->'version' INTO stored_version FROM public.trip_person_create_receipts
  WHERE operation_id=operation AND actor_account_id=actor AND trip_id=trip;
 IF stored_version='2'::jsonb OR
  (NOT FOUND AND actor IS NOT NULL AND trip IS NOT NULL AND operation IS NOT NULL
   AND session_user='otr_trip_person_command_gateway'
   AND public.trip_sustained_dev_scope_allowed(actor,trip,operation,'PERSON_OWNER_V2')) THEN$new$;
 old_return constant text := $old$  RETURN r.result_payload;
 END IF;

 IF actor IS NULL$old$;
 new_return constant text := $new$  -- An empty operation is legitimate under the same v2 scope as create.
  -- If a legacy receipt appeared before the Trip lock, use its legacy checks.
  IF NOT FOUND OR r.request_payload->'version'='2'::jsonb THEN RETURN r.result_payload; END IF;
 END IF;

 IF actor IS NULL$new$;
BEGIN
 PERFORM set_config('search_path','pg_catalog',true);
 SELECT * INTO STRICT previous FROM pg_proc WHERE oid=target;
 SELECT pg_get_functiondef(target) INTO STRICT definition;
 IF previous.proowner<>'postgres'::regrole OR NOT previous.prosecdef OR
  encode(sha256(convert_to(definition,'UTF8')),'hex') IS DISTINCT FROM
    '6f8b4fcc4cd04ea7f281efe7c986863efb8619ac7359296bfcff709ad6c0cfa3'
 THEN RAISE EXCEPTION 'R03_PERSON_RECEIPT_PREIMAGE_DRIFT'; END IF;
 IF length(previous.prosrc)-length(replace(previous.prosrc,old_header,''))<>length(old_header)
  OR length(previous.prosrc)-length(replace(previous.prosrc,old_return,''))<>length(old_return)
 THEN RAISE EXCEPTION 'R03_PERSON_RECEIPT_ANCHOR_DRIFT'; END IF;
 changed:=replace(replace(previous.prosrc,old_header,new_header),old_return,new_return);
 EXECUTE replace(definition,previous.prosrc,changed);
 SELECT * INTO STRICT current FROM pg_proc WHERE oid=target;
 IF current.prosrc IS DISTINCT FROM changed OR current.proowner<>previous.proowner
  OR current.proacl IS DISTINCT FROM previous.proacl
  OR current.proconfig IS DISTINCT FROM previous.proconfig
  OR current.prosecdef IS DISTINCT FROM previous.prosecdef
 THEN RAISE EXCEPTION 'R03_PERSON_RECEIPT_METADATA_DRIFT'; END IF;
END
$patch$;
