-- Exact inverse before any committed erasure. After erasure, keep the link
-- and ID fences installed and remove the existing per-account rehearsal grant.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '10s';

DO $rollback$
DECLARE original text; installed text; bundle text; fingerprint text;
BEGIN
  IF session_user <> 'postgres' OR current_user <> 'postgres'
    OR current_setting('otr.auth.approved_project_ref',true) IS DISTINCT FROM 'tuqigdxrvrerfewsxqgm'
    OR current_setting('otr.account_deletion.private_items_install',true) IS DISTINCT FROM 'OTR_PRIVATE_ITEM_ERASURE_EXACT_ROLLBACK'
  THEN RAISE EXCEPTION 'ACCOUNT_DELETION_PRIVATE_ITEM_ROLLBACK_SCOPE' USING ERRCODE='42501'; END IF;

  LOCK TABLE public.itinerary_events, public.expense_links, public.itinerary_transport_endpoints,
    public.trip_endpoint_details, public.trip_flight_intents, public.trip_item_participants,
    public.otr_account_deletion_private_items, public.otr_account_deletion_private_item_guard_preimage
    IN SHARE ROW EXCLUSIVE MODE;
  SELECT original_definition,installed_sha256,bundle_sha256,fingerprint_sha256
    INTO STRICT original,installed,bundle,fingerprint
    FROM public.otr_account_deletion_private_item_guard_preimage WHERE singleton;
  IF EXISTS(SELECT FROM public.otr_account_deletion_private_items)
    OR encode(sha256(convert_to(pg_get_functiondef('public.trip_core_guard_write()'::regprocedure),'UTF8')),'hex')<>installed
    OR encode(sha256(convert_to(original,'UTF8')),'hex')<>'8a79f85df8407f4ec0374fe5e69e3c0d6a3811c4907871f9fe4e60c002bdb0ee'
  THEN RAISE EXCEPTION 'ACCOUNT_DELETION_PRIVATE_ITEM_ROLLBACK_PREIMAGE' USING ERRCODE='55000'; END IF;
  IF NOT EXISTS (
    SELECT FROM pg_proc p WHERE p.oid='public.otr_account_deletion_private_item_fingerprint()'::regprocedure
      AND p.proowner='postgres'::regrole AND p.proacl=ARRAY['postgres=X/postgres'::aclitem]
      AND encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')=fingerprint
  ) THEN RAISE EXCEPTION 'ACCOUNT_DELETION_PRIVATE_ITEM_ROLLBACK_FINGERPRINT' USING ERRCODE='55000'; END IF;
  IF public.otr_account_deletion_private_item_fingerprint() IS DISTINCT FROM bundle THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_PRIVATE_ITEM_ROLLBACK_PREIMAGE' USING ERRCODE='55000';
  END IF;
  EXECUTE original;
  IF NOT EXISTS (
    SELECT FROM pg_proc p WHERE p.oid='public.trip_core_guard_write()'::regprocedure
      AND p.proowner='postgres'::regrole AND NOT p.prosecdef AND p.proconfig=ARRAY['search_path=pg_catalog']
      AND p.proacl @> ARRAY['postgres=X/postgres','otr_trip_core_v2_writer=X/postgres']::aclitem[]
      AND cardinality(p.proacl)=2
  ) THEN RAISE EXCEPTION 'ACCOUNT_DELETION_PRIVATE_ITEM_ROLLBACK_PREIMAGE' USING ERRCODE='55000'; END IF;
END;
$rollback$;

DROP TRIGGER account_deletion_reserve_item_id ON public.itinerary_events;
DROP TRIGGER account_deletion_fence_item_link ON public.expense_links;
DROP FUNCTION public.otr_account_deletion_reserve_item_id();
DROP FUNCTION public.otr_account_deletion_fence_item_link();
DROP FUNCTION public.otr_account_deletion_erase_private_item(uuid,uuid,uuid,uuid[]);
DROP FUNCTION public.otr_account_deletion_check_private_item_dependencies(regclass,uuid,uuid,uuid[]);
DROP FUNCTION public.otr_account_deletion_private_item_fingerprint();
DROP TABLE public.otr_account_deletion_private_item_guard_preimage;
DROP TABLE public.otr_account_deletion_private_items;
COMMIT;
