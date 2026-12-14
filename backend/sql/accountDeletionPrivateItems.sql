-- Default closed to application roles. Install only after the reviewed sole-owner
-- retirement and case-scoped creator receipt detachment are installed.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '10s';

DO $preimage$
DECLARE pin record;
BEGIN
  IF session_user <> 'postgres' OR current_user <> 'postgres'
    OR current_setting('otr.auth.approved_project_ref',true) IS DISTINCT FROM 'tuqigdxrvrerfewsxqgm'
    OR current_setting('otr.account_deletion.private_items_install',true) IS DISTINCT FROM 'OTR_PRIVATE_ITEM_ERASURE_DORMANT_INSTALL'
    OR to_regclass('public.otr_account_deletion_private_items') IS NOT NULL
    OR NOT EXISTS (
      SELECT FROM pg_attribute
      WHERE attrelid='public.trip_create_receipts'::regclass AND attname='retirement_request_id'
        AND atttypid='uuid'::regtype AND NOT attisdropped
    )
    OR NOT EXISTS (
      SELECT FROM pg_attribute
      WHERE attrelid='public.journey_removed_users'::regclass AND attname='account_erasure_detached'
        AND atttypid='boolean'::regtype AND NOT attisdropped
    )
  THEN RAISE EXCEPTION 'ACCOUNT_DELETION_PRIVATE_ITEM_PREIMAGE' USING ERRCODE='55000'; END IF;

  FOR pin IN SELECT * FROM (VALUES
    ('public.trip_core_guard_deleted_item()', 'postgres', '{postgres=X/postgres}', '3a167d1a9e88a32cc868892aaca9daa316a4675af43699596c6ea1ce8c3d745d', true),
    ('public.trip_core_guard_expense_link()', 'postgres', '{postgres=X/postgres}', '94c872587c03791fa04f2cd675352f673f132ce211aee849a6e31ed898170f03', true),
    ('public.trip_core_guard_write()', 'postgres', '{postgres=X/postgres,otr_trip_core_v2_writer=X/postgres}', '8a79f85df8407f4ec0374fe5e69e3c0d6a3811c4907871f9fe4e60c002bdb0ee', false),
    ('public.trip_core_invalidate_expense_relations()', 'postgres', '{postgres=X/postgres}', 'a79f113783ea611cdfda66aff5f515a0386b3c9d6e05b7ad7d89b259a0da9846', true),
    ('public.trip_event_collection_changed()', 'otr_trip_event_collection_maintainer', '{otr_trip_event_collection_maintainer=X/otr_trip_event_collection_maintainer}', '8e4c587d26461099817e8fde651e80792dc6a18b013fa22fab5304809f87c29f', true),
    ('public.trip_lifecycle_business_guard()', 'postgres', '{postgres=X/postgres}', '4cd3d6d458d44dce5f98e6ab88c876112490233445825e8715d84c86947667d3', true),
    ('public.validate_trip_core_v2_aggregate()', 'postgres', '{postgres=X/postgres,otr_trip_core_v2_writer=X/postgres}', '00ae5f19d6fac5ba8babbabed4e68cad9b86ec066229699a0503309c52c38a03', true)
  ) AS expected(signature,owner_name,permissions,definition_hash,is_definer)
  LOOP
    IF NOT EXISTS (
      SELECT FROM pg_proc p WHERE p.oid=to_regprocedure(pin.signature)
        AND p.proowner=to_regrole(pin.owner_name) AND p.prosecdef=pin.is_definer
        AND p.proconfig=ARRAY['search_path=pg_catalog']
        AND p.proacl @> pin.permissions::aclitem[] AND p.proacl <@ pin.permissions::aclitem[]
        AND encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')=pin.definition_hash
    ) THEN RAISE EXCEPTION 'ACCOUNT_DELETION_PRIVATE_ITEM_FUNCTION_PREIMAGE' USING ERRCODE='55000'; END IF;
  END LOOP;

  IF (SELECT count(*) FROM pg_trigger t WHERE NOT t.tgisinternal AND t.tgrelid IN (
    'public.itinerary_events'::regclass, 'public.expense_links'::regclass,
    'public.itinerary_transport_endpoints'::regclass, 'public.trip_endpoint_details'::regclass,
    'public.trip_flight_intents'::regclass, 'public.trip_item_participants'::regclass
  ))<>33 THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_PRIVATE_ITEM_TRIGGER_PREIMAGE' USING ERRCODE='55000';
  END IF;

  FOR pin IN SELECT * FROM (VALUES
    ('public.expense_links', 'core_v2_expense_link_guard', 'public.trip_core_guard_expense_link()', 'c9570147daa4ccc217125e6704e5fc03a6feef3c6a4d34e07846bd423d798537'),
    ('public.expense_links', 'core_v2_expense_relations_invalidation', 'public.trip_core_invalidate_expense_relations()', 'e4ad41689561eddf7c23898191ec8670288e9276b017abe6fe66532820e9a4f9'),
    ('public.expense_links', 'trip_lifecycle_business_guard', 'public.trip_lifecycle_business_guard()', '9118856e3d7ff16406c34a617ed54e483d09c0c17f97ceecb79ef2653970cc5e'),
    ('public.itinerary_events', 'core_v2_deleted_item_guard', 'public.trip_core_guard_deleted_item()', '4c63005184385412fd31ea8b818720e6224b4ab26a1165d1fee903f52fe3da0f'),
    ('public.itinerary_events', 'core_v2_item_aggregate', 'public.validate_trip_core_v2_aggregate()', '42f3e397e13889d9c4cf28ce0053babf64200b2d64d4f12378194e2149732088'),
    ('public.itinerary_events', 'core_v2_write_guard', 'public.trip_core_guard_write()', 'f503b00bb0f9fb316a77173183c830058be5fe2e3c628b3203d7d05ce4956730'),
    ('public.itinerary_events', 'flight_parent_service_check_insert_v1', 'public.validate_trip_flight_services()', '96247d6512656d03a902aca1f1b10d1fd0e8b824d950409f9d2f5f2702ae61a0'),
    ('public.itinerary_events', 'flight_parent_service_check_update_v1', 'public.validate_trip_flight_services()', '75b223f17a1c4e0822434c2dc353db97358adce6a95f8f1ac6313b72b6cfead2'),
    ('public.itinerary_events', 'itinerary_event_aggregate_check_insert_v1', 'public.validate_trip_event_aggregate()', '41442f3b94be910a945aed75d3034732bfaf15fa0a3947d81f8422623e9beb79'),
    ('public.itinerary_events', 'itinerary_event_aggregate_check_update_v1', 'public.validate_trip_event_aggregate()', '6b3f0014ef005e9b1fcfa936db7e8c21952bd2d9c43d2bcfb8baa2417ae11d85'),
    ('public.itinerary_events', 'itinerary_event_semantic_guard_delete_v1', 'public.guard_trip_event_semantics()', 'ab512194f50472f922bd4c58494f42e9433c8b51c13258b018b0b91e28d0eee3'),
    ('public.itinerary_events', 'itinerary_event_semantic_guard_insert_v1', 'public.guard_trip_event_semantics()', '871ec1e6e812d11d75fe9260ab90f18d86f9f73438001a5a8199d30367749496'),
    ('public.itinerary_events', 'itinerary_event_semantic_guard_update_v1', 'public.guard_trip_event_semantics()', '2ceba35fba926f0a817a83ecc0d664372b7525d080e61304335747612271d1ec'),
    ('public.itinerary_events', 'itinerary_events_truncate_guard', 'public.reject_trip_event_truncate()', 'd77db1ed66f1862e7d1d5985c81c4ea191e76b82cc0384573e610afff7efb9c1'),
    ('public.itinerary_events', 'trip_event_collection_root_changed', 'public.trip_event_collection_changed()', '229ffc7114d275c7f0405f09c774e3aac9a035d0a0d171ae36a861d12791055a'),
    ('public.itinerary_events', 'trip_lifecycle_business_guard', 'public.trip_lifecycle_business_guard()', '69e79fd138e14e21c2a885ca61a15d4ebf70bf2b498be7a71d45bae5e058599d'),
    ('public.itinerary_transport_endpoints', 'core_v2_endpoint_aggregate', 'public.validate_trip_core_v2_aggregate()', '045ff744f6eace9175945ddca87f7af909211cd70e01c3ea221c0c5fdf95394e'),
    ('public.itinerary_transport_endpoints', 'core_v2_write_guard', 'public.trip_core_guard_write()', 'd7371305d97776c26f4d71d1c6185179508c856c0f74d97c7d9db2bd8141a1f0'),
    ('public.itinerary_transport_endpoints', 'itinerary_transport_aggregate_check_delete_v1', 'public.validate_trip_event_aggregate()', '44822f3116c1668e4b0b1b526b4142bb5695669b1fa7e3d06b05385514f3a338'),
    ('public.itinerary_transport_endpoints', 'itinerary_transport_aggregate_check_insert_v1', 'public.validate_trip_event_aggregate()', '652367e2165836bc7a265b9a48fb962e23542b776559da220237367c229c84e9'),
    ('public.itinerary_transport_endpoints', 'itinerary_transport_aggregate_check_update_v1', 'public.validate_trip_event_aggregate()', '570185c05833d681fbe3b78afb41c5cf9b0ef91efff28f75590fbcdb3639a2d1'),
    ('public.itinerary_transport_endpoints', 'itinerary_transport_endpoint_guard_delete_v1', 'public.guard_trip_transport_endpoints()', '718427096bf51d6962c2a607c3c3ef71235a261342c00ba7b4bb3cd57300809a'),
    ('public.itinerary_transport_endpoints', 'itinerary_transport_endpoint_guard_insert_v1', 'public.guard_trip_transport_endpoints()', '8a63750e2cc144a87f845e9bc34e0d5c1983fc827e49ea36b04b766b735b3217'),
    ('public.itinerary_transport_endpoints', 'itinerary_transport_endpoint_guard_update_v1', 'public.guard_trip_transport_endpoints()', '04ceaaa7f834916ee691e265c26e353f4399f925f2129619bbe6a616a740a0d8'),
    ('public.itinerary_transport_endpoints', 'itinerary_transport_endpoints_truncate_guard', 'public.reject_trip_event_truncate()', 'ebf9f485835edd98c9690a067d0830213cb8c4cc6d9918faf7bc45b45911221a'),
    ('public.itinerary_transport_endpoints', 'trip_event_collection_endpoint_changed', 'public.trip_event_collection_changed()', 'a0c1bd8c3de5a0b6aaeb04bd3864f6c0304072f39cb9a3c05d1d1b26b1b849a6'),
    ('public.itinerary_transport_endpoints', 'trip_lifecycle_business_guard', 'public.trip_lifecycle_business_guard()', 'c5248b38fe9869513760bbe0975a4050c8a802ef2c05288153f7abbbdf76e4c9'),
    ('public.trip_endpoint_details', 'core_v2_write_guard', 'public.trip_core_guard_write()', '7ad2f9c325038b7a49308a9842e5f276042c96cc6277d76e147cd02466f10b3e'),
    ('public.trip_endpoint_details', 'trip_lifecycle_business_guard', 'public.trip_lifecycle_business_guard()', 'cbe8df0809995a2b7c7ac2b3e63bcdafb842fd71db8de410cdecd9d30bf1b0e5'),
    ('public.trip_flight_intents', 'core_v2_write_guard', 'public.trip_core_guard_write()', 'af261b56e0cc2e5a0662cff24dbf185f870c9fe675994c5a34a3069c013f0902'),
    ('public.trip_flight_intents', 'trip_lifecycle_business_guard', 'public.trip_lifecycle_business_guard()', '1c314e0b15fe0ebed24855fbfa03f06c17572d397c66bd6f2fc49d12efe74274'),
    ('public.trip_item_participants', 'core_v2_write_guard', 'public.trip_core_guard_write()', '2c8bc52d25970c8abf734abff98aad229394a88381b4fe19adeca51d57cc9836'),
    ('public.trip_item_participants', 'trip_lifecycle_business_guard', 'public.trip_lifecycle_business_guard()', '1889a8c44e9b61eadb377360d179079cbdf5e34b1866b3c1209c0a31d2d50d7a')
  ) AS expected(relation,trigger_name,routine,definition_hash)
  LOOP
    IF NOT EXISTS (
      SELECT FROM pg_trigger t
      WHERE t.tgrelid=to_regclass(pin.relation) AND t.tgname=pin.trigger_name
        AND t.tgfoid=to_regprocedure(pin.routine) AND t.tgenabled='O' AND NOT t.tgisinternal
        AND encode(sha256(convert_to(pg_get_triggerdef(t.oid),'UTF8')),'hex')=pin.definition_hash
    ) THEN RAISE EXCEPTION 'ACCOUNT_DELETION_PRIVATE_ITEM_TRIGGER_PREIMAGE' USING ERRCODE='55000'; END IF;
  END LOOP;
END;
$preimage$;

CREATE TABLE public.otr_account_deletion_private_items (
   request_id uuid NOT NULL REFERENCES public.otr_account_deletion_requests(request_id),
   -- Keep the item ID reserved even after the Trip lifecycle removes its row.
   trip_id uuid NOT NULL,
   item_id uuid PRIMARY KEY,
   erasure_xid bigint NOT NULL,
   link_ids uuid[] NOT NULL
 );
ALTER TABLE public.otr_account_deletion_private_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.otr_account_deletion_private_items FROM PUBLIC,anon,authenticated,service_role,otr_trip_core_v2_gateway,otr_trip_core_v2_writer;
CREATE FUNCTION public.otr_account_deletion_fence_item_link() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fence$
 BEGIN
   IF NEW.link_type<>'ITINERARY_EVENT' OR (
     TG_OP='UPDATE' AND (NEW.journey_id,NEW.link_type,NEW.target_id) IS NOT DISTINCT FROM (OLD.journey_id,OLD.link_type,OLD.target_id)
   ) THEN RETURN NEW; END IF;
   -- Synchronize the incoming or relocated polymorphic edge with exact item erasure.
   PERFORM FROM public.itinerary_events i WHERE (i.trip_id,i.id)=(NEW.journey_id,NEW.target_id) FOR KEY SHARE;
   IF NOT FOUND AND EXISTS(
     SELECT FROM public.otr_account_deletion_private_items p WHERE (p.trip_id,p.item_id)=(NEW.journey_id,NEW.target_id)
   ) THEN RAISE EXCEPTION 'ACCOUNT_DELETION_PRIVATE_ITEM_LINK_ERASED' USING ERRCODE='42501'; END IF;
   RETURN NEW;
 END;
 $fence$;
REVOKE ALL ON FUNCTION public.otr_account_deletion_fence_item_link() FROM PUBLIC,anon,authenticated,service_role,otr_trip_core_v2_gateway,otr_trip_core_v2_writer;
CREATE TRIGGER account_deletion_fence_item_link BEFORE INSERT OR UPDATE OF journey_id,link_type,target_id ON public.expense_links
 FOR EACH ROW EXECUTE FUNCTION public.otr_account_deletion_fence_item_link();
CREATE FUNCTION public.otr_account_deletion_reserve_item_id() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $no_reuse$
 BEGIN
    IF TG_OP='UPDATE' AND NEW.id IS NOT DISTINCT FROM OLD.id THEN RETURN NEW; END IF;
    -- Wait for an in-flight erasure before checking the permanent reservation.
    PERFORM FROM public.itinerary_events i WHERE i.id=NEW.id FOR KEY SHARE;
    IF EXISTS(SELECT FROM public.otr_account_deletion_private_items p WHERE p.item_id=NEW.id)
    THEN RAISE EXCEPTION 'ACCOUNT_DELETION_PRIVATE_ITEM_ID_RESERVED' USING ERRCODE='42501'; END IF;
    RETURN NEW;
 END;
 $no_reuse$;
REVOKE ALL ON FUNCTION public.otr_account_deletion_reserve_item_id() FROM PUBLIC,anon,authenticated,service_role,otr_trip_core_v2_gateway,otr_trip_core_v2_writer;
CREATE TRIGGER account_deletion_reserve_item_id BEFORE INSERT OR UPDATE OF id ON public.itinerary_events
 FOR EACH ROW EXECUTE FUNCTION public.otr_account_deletion_reserve_item_id();

CREATE TABLE public.otr_account_deletion_private_item_guard_preimage (
  singleton boolean PRIMARY KEY CHECK(singleton),
  original_definition text NOT NULL,
  installed_sha256 text NOT NULL CHECK(installed_sha256 ~ '^[0-9a-f]{64}$'),
  bundle_sha256 text CHECK(bundle_sha256 ~ '^[0-9a-f]{64}$'),
  fingerprint_sha256 text CHECK(fingerprint_sha256 ~ '^[0-9a-f]{64}$')
);
ALTER TABLE public.otr_account_deletion_private_item_guard_preimage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.otr_account_deletion_private_item_guard_preimage FROM PUBLIC, anon, authenticated, service_role, otr_trip_core_v2_gateway, otr_trip_core_v2_writer;

DO $patch_guard$
DECLARE
  original text;
  patched text;
  anchor CONSTANT text := $anchor$ if current_setting('otr.core.command',true) in ('APPEND_INSTRUCTION','CORRECT_INSTRUCTION') then$anchor$;
BEGIN
  SELECT pg_get_functiondef('public.trip_core_guard_write()'::regprocedure) INTO STRICT original;
  IF length(original)-length(replace(original,anchor,''))<>length(anchor) THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_PRIVATE_ITEM_GUARD_ANCHOR' USING ERRCODE='55000';
  END IF;
  patched:=replace(original,anchor,$hook$
 IF TG_TABLE_SCHEMA='public' AND TG_OP='DELETE' AND session_user='postgres' AND current_user='postgres'
   AND TG_TABLE_NAME IN ('itinerary_events','trip_flight_intents','trip_item_participants','itinerary_transport_endpoints','trip_endpoint_details')
 THEN
   IF EXISTS (
     SELECT FROM public.otr_account_deletion_private_items a JOIN public.otr_account_deletion_requests r USING (request_id)
     WHERE a.erasure_xid=txid_current() AND a.trip_id=(old_json->>'trip_id')::uuid
      AND a.item_id=(CASE TG_TABLE_NAME
        WHEN 'itinerary_events' THEN old_json->>'id'
        WHEN 'trip_item_participants' THEN old_json->>'item_id'
        ELSE old_json->>'event_id'
      END)::uuid
      AND r.processing_at IS NOT NULL AND r.erasure_verified_at IS NULL
      AND (TG_TABLE_NAME<>'itinerary_events' OR old_json->>'visibility'='PRIVATE' AND old_json->>'owner_account_id'=r.account_id::text)
   )
   THEN RETURN OLD; END IF;
 END IF;
$hook$||anchor);
  EXECUTE patched;
  INSERT INTO public.otr_account_deletion_private_item_guard_preimage(singleton,original_definition,installed_sha256)
  VALUES (true,original,encode(sha256(convert_to(pg_get_functiondef('public.trip_core_guard_write()'::regprocedure),'UTF8')),'hex'));
END;
$patch_guard$;

CREATE FUNCTION public.otr_account_deletion_check_private_item_dependencies(
  target_relation regclass, travel uuid, target uuid, links uuid[]
) RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $dependents$
DECLARE
  dependency record;
  referenced boolean;
  parent_filter text;
BEGIN
  parent_filter:=CASE target_relation
    WHEN 'public.expense_links'::regclass THEN 'p.id=ANY($3) AND p.journey_id=$2 AND p.target_id=$1'
    WHEN 'public.trip_endpoint_details'::regclass THEN 'p.event_id=$1 AND p.trip_id=$2'
    WHEN 'public.itinerary_transport_endpoints'::regclass THEN 'p.event_id=$1 AND p.trip_id=$2'
    WHEN 'public.trip_flight_intents'::regclass THEN 'p.event_id=$1 AND p.trip_id=$2'
    WHEN 'public.trip_item_participants'::regclass THEN 'p.item_id=$1 AND p.trip_id=$2'
    WHEN 'public.itinerary_events'::regclass THEN 'p.id=$1 AND p.trip_id=$2'
  END;
  IF parent_filter IS NULL OR session_user<>'postgres' OR current_user<>'postgres' THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_PRIVATE_ITEM_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  -- Check live incoming constraints explicitly before the parent delete.
  -- Legacy SET NULL and CASCADE relationships must never change implicitly.
  FOR dependency IN
    SELECT format('%I.%I', n.nspname, t.relname) AS child_relation,
      format('%I.%I', pn.nspname, pt.relname) AS parent_relation,
      string_agg(format('c.%I=p.%I', ca.attname, pa.attname), ' AND ' ORDER BY k.ord) AS match
    FROM pg_constraint f
    JOIN pg_class t ON t.oid=f.conrelid
    JOIN pg_namespace n ON n.oid=t.relnamespace
    JOIN pg_class pt ON pt.oid=f.confrelid
    JOIN pg_namespace pn ON pn.oid=pt.relnamespace
    CROSS JOIN LATERAL unnest(f.conkey,f.confkey) WITH ORDINALITY AS k(child,parent,ord)
    JOIN pg_attribute ca ON ca.attrelid=f.conrelid AND ca.attnum=k.child
    JOIN pg_attribute pa ON pa.attrelid=f.confrelid AND pa.attnum=k.parent
    WHERE f.contype='f' AND f.confrelid=target_relation
    GROUP BY f.oid, n.nspname, t.relname, pn.nspname, pt.relname
    ORDER BY n.nspname, t.relname, f.oid
  LOOP
    EXECUTE format(
      'SELECT EXISTS (SELECT FROM %s c JOIN %s p ON %s WHERE %s)',
      dependency.child_relation, dependency.parent_relation, dependency.match, parent_filter
    ) INTO referenced USING target, travel, links;
    IF referenced THEN RAISE EXCEPTION 'ACCOUNT_DELETION_PRIVATE_ITEM_DEPENDENCY' USING ERRCODE='55000'; END IF;
  END LOOP;

END;
$dependents$;
REVOKE ALL ON FUNCTION public.otr_account_deletion_check_private_item_dependencies(regclass,uuid,uuid,uuid[])
  FROM PUBLIC, anon, authenticated, service_role, otr_trip_core_v2_gateway, otr_trip_core_v2_writer;

CREATE FUNCTION public.otr_account_deletion_erase_private_item(case_request uuid, travel uuid, target uuid, expected_links uuid[])
 RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog SET lock_timeout='2s'
 AS $proof$
 DECLARE subject_id uuid; root public.itinerary_events; actual_links uuid[];
   affected integer;
 BEGIN
  IF session_user<>'postgres' OR current_user<>'postgres' OR current_setting('transaction_isolation')<>'read committed'
   THEN RAISE EXCEPTION 'ACCOUNT_DELETION_PRIVATE_ITEM_FORBIDDEN' USING ERRCODE='42501'; END IF;
  SELECT r.account_id INTO subject_id FROM public.otr_account_deletion_requests r
   JOIN public.otr_account_deletion_rehearsal a ON a.account_id=r.account_id
   WHERE r.request_id=case_request AND r.processing_at IS NOT NULL AND r.erasure_verified_at IS NULL
   FOR UPDATE OF r FOR SHARE OF a;
  PERFORM FROM auth.users WHERE id=subject_id AND NOT is_anonymous FOR UPDATE;
  IF NOT FOUND OR EXISTS(SELECT FROM auth.sessions WHERE user_id=subject_id)
   THEN RAISE EXCEPTION 'ACCOUNT_DELETION_PRIVATE_ITEM_FORBIDDEN' USING ERRCODE='42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('otr-core2-trip:'||travel::text,0));
  PERFORM FROM public.trips WHERE id=travel AND lifecycle_state='ACTIVE' AND created_by IS NULL FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS(
    SELECT FROM public.otr_account_deletion_person_retirements p
    JOIN public.journey_members m ON m.trip_id=p.trip_id AND m.id=p.person_id AND m.user_id IS NULL AND m.status='removed'
    JOIN public.trip_create_receipts c ON c.trip_id=p.trip_id AND c.retirement_request_id=p.request_id AND c.actor_account_id IS NULL
    JOIN public.journey_removed_users d ON d.trip_id=p.trip_id AND d.user_id=subject_id
       AND d.reason='ACCOUNT_DELETION_OWNER_RETIREMENT' AND d.account_erasure_detached
    WHERE p.request_id=case_request AND p.trip_id=travel
  ) THEN RAISE EXCEPTION 'ACCOUNT_DELETION_PRIVATE_ITEM_FORBIDDEN' USING ERRCODE='42501'; END IF;
  SELECT * INTO root FROM public.itinerary_events WHERE id=target AND trip_id=travel FOR UPDATE;
  IF NOT FOUND THEN
    IF EXISTS(SELECT FROM public.otr_account_deletion_private_items p WHERE p.item_id=target AND p.trip_id=travel AND p.request_id=case_request AND p.link_ids=expected_links) THEN RETURN false; END IF;
    RAISE EXCEPTION 'ACCOUNT_DELETION_PRIVATE_ITEM_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  IF root.owner_account_id IS DISTINCT FROM subject_id OR root.business_contract_version IS DISTINCT FROM 2
    OR root.visibility IS DISTINCT FROM 'PRIVATE'
   THEN RAISE EXCEPTION 'ACCOUNT_DELETION_PRIVATE_ITEM_FORBIDDEN' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.expense_links WHERE journey_id=travel AND link_type='ITINERARY_EVENT' AND target_id=target ORDER BY id FOR UPDATE;
  SELECT coalesce(array_agg(id ORDER BY id),ARRAY[]::uuid[]) INTO actual_links FROM public.expense_links
   WHERE journey_id=travel AND link_type='ITINERARY_EVENT' AND target_id=target;
  IF expected_links IS DISTINCT FROM actual_links OR EXISTS (
      SELECT FROM public.expense_links l WHERE l.id=ANY(actual_links) AND l.created_by IS DISTINCT FROM subject_id
  ) THEN RAISE EXCEPTION 'ACCOUNT_DELETION_PRIVATE_ITEM_LINK_SCOPE' USING ERRCODE='42501'; END IF;
  INSERT INTO public.otr_account_deletion_private_items VALUES (case_request,travel,target,txid_current(),actual_links);
  -- Prevent a new FK definition during the catalog check, then lock the exact
  -- delete targets against concurrent references using FK key-share locks.
  LOCK TABLE public.itinerary_events, public.expense_links, public.trip_endpoint_details,
    public.itinerary_transport_endpoints, public.trip_flight_intents, public.trip_item_participants
    IN ROW EXCLUSIVE MODE;
  PERFORM FROM public.trip_endpoint_details WHERE event_id=target AND trip_id=travel
    ORDER BY role FOR UPDATE;
  PERFORM FROM public.itinerary_transport_endpoints WHERE event_id=target AND trip_id=travel
    ORDER BY role FOR UPDATE;
  PERFORM FROM public.trip_flight_intents WHERE event_id=target AND trip_id=travel FOR UPDATE;
  PERFORM FROM public.trip_item_participants WHERE item_id=target AND trip_id=travel
    ORDER BY person_id FOR UPDATE;

  -- Reject unknown incoming references before deleting any dependent record.
  PERFORM public.otr_account_deletion_check_private_item_dependencies(
    'public.expense_links',travel,target,actual_links);
  PERFORM public.otr_account_deletion_check_private_item_dependencies(
    'public.trip_endpoint_details',travel,target,actual_links);
  PERFORM public.otr_account_deletion_check_private_item_dependencies(
    'public.itinerary_transport_endpoints',travel,target,actual_links);
  PERFORM public.otr_account_deletion_check_private_item_dependencies(
    'public.trip_flight_intents',travel,target,actual_links);
  PERFORM public.otr_account_deletion_check_private_item_dependencies(
    'public.trip_item_participants',travel,target,actual_links);
  DELETE FROM public.expense_links WHERE id=ANY(actual_links) AND journey_id=travel AND link_type='ITINERARY_EVENT' AND target_id=target;
  GET DIAGNOSTICS affected=ROW_COUNT;
  IF affected<>cardinality(actual_links) THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_PRIVATE_ITEM_LINK_SCOPE' USING ERRCODE='42501';
  END IF;
  DELETE FROM public.trip_endpoint_details WHERE event_id=target AND trip_id=travel;
  DELETE FROM public.itinerary_transport_endpoints WHERE event_id=target AND trip_id=travel;
  DELETE FROM public.trip_flight_intents WHERE event_id=target AND trip_id=travel;
  DELETE FROM public.trip_item_participants WHERE item_id=target AND trip_id=travel;
  PERFORM public.otr_account_deletion_check_private_item_dependencies(
    'public.itinerary_events',travel,target,actual_links);
  DELETE FROM public.itinerary_events WHERE id=target AND trip_id=travel;
  IF NOT FOUND THEN RAISE EXCEPTION 'ACCOUNT_DELETION_PRIVATE_ITEM_STATE' USING ERRCODE='55000'; END IF;
  UPDATE public.trip_core_read_state SET revision=revision+1,access_revision=access_revision+1 WHERE trip_id=travel;
  IF NOT FOUND THEN RAISE EXCEPTION 'ACCOUNT_DELETION_PRIVATE_ITEM_STATE' USING ERRCODE='55000'; END IF;
  RETURN true;
 END;
 $proof$;
REVOKE ALL ON FUNCTION public.otr_account_deletion_erase_private_item(uuid,uuid,uuid,uuid[]) FROM PUBLIC,anon,authenticated,service_role,otr_trip_core_v2_gateway,otr_trip_core_v2_writer;

CREATE FUNCTION public.otr_account_deletion_private_item_fingerprint()
RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog AS $fingerprint$
 SELECT encode(sha256(convert_to(jsonb_build_object(
   'functions', (SELECT jsonb_agg(jsonb_build_array(p.oid::regprocedure::text,
       pg_get_userbyid(p.proowner),p.proacl,pg_get_functiondef(p.oid)) ORDER BY p.oid::regprocedure::text)
     FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
     WHERE n.nspname='public' AND p.proname IN (
       'trip_core_guard_write','otr_account_deletion_check_private_item_dependencies',
       'otr_account_deletion_fence_item_link','otr_account_deletion_reserve_item_id','otr_account_deletion_erase_private_item'
     )),
   'triggers', (SELECT jsonb_agg(jsonb_build_array(t.tgrelid::regclass::text,
       t.tgname,t.tgenabled,pg_get_triggerdef(t.oid)) ORDER BY t.tgrelid::regclass::text,t.tgname)
     FROM pg_trigger t WHERE NOT t.tgisinternal AND t.tgrelid IN (
       'public.itinerary_events'::regclass, 'public.expense_links'::regclass,
       'public.itinerary_transport_endpoints'::regclass, 'public.trip_endpoint_details'::regclass,
       'public.trip_flight_intents'::regclass, 'public.trip_item_participants'::regclass
     )),
   'tables', (SELECT jsonb_agg(jsonb_build_array(c.relname,pg_get_userbyid(c.relowner),c.relacl,
       c.relrowsecurity,c.relforcerowsecurity,
       (SELECT jsonb_agg(jsonb_build_array(a.attname,a.atttypid::regtype::text,a.attnotnull,a.attacl)
          ORDER BY a.attnum) FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped),
       (SELECT jsonb_agg(pg_get_constraintdef(k.oid) ORDER BY k.conname) FROM pg_constraint k
          WHERE k.conrelid=c.oid OR k.confrelid=c.oid),
       (SELECT jsonb_agg(pg_get_triggerdef(h.oid) ORDER BY h.tgname) FROM pg_trigger h
          WHERE h.tgrelid=c.oid AND NOT h.tgisinternal),
       (SELECT jsonb_agg(to_jsonb(v) ORDER BY v.policyname) FROM pg_policies v
          WHERE v.schemaname='public' AND v.tablename=c.relname)
     ) ORDER BY c.relname) FROM pg_class c WHERE c.oid IN (
       'public.otr_account_deletion_private_items'::regclass,
       'public.otr_account_deletion_private_item_guard_preimage'::regclass
     ))
 )::text,'UTF8')),'hex');
$fingerprint$;
REVOKE ALL ON FUNCTION public.otr_account_deletion_private_item_fingerprint()
  FROM PUBLIC, anon, authenticated, service_role, otr_trip_core_v2_gateway, otr_trip_core_v2_writer;

DO $installed_acl$
DECLARE installed_count integer;
BEGIN
  SELECT count(*) INTO installed_count FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND p.proname IN (
    'otr_account_deletion_fence_item_link','otr_account_deletion_reserve_item_id',
    'otr_account_deletion_check_private_item_dependencies','otr_account_deletion_erase_private_item',
    'otr_account_deletion_private_item_fingerprint'
  ) AND p.proowner='postgres'::regrole AND p.proacl=ARRAY['postgres=X/postgres'::aclitem];

  IF installed_count<>5 OR EXISTS (
    SELECT FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
    WHERE c.oid IN ('public.otr_account_deletion_private_items'::regclass,
      'public.otr_account_deletion_private_item_guard_preimage'::regclass)
      AND a.grantee<>'postgres'::regrole::oid
  ) THEN RAISE EXCEPTION 'ACCOUNT_DELETION_PRIVATE_ITEM_INSTALL_ACL' USING ERRCODE='55000'; END IF;
END;
$installed_acl$;

UPDATE public.otr_account_deletion_private_item_guard_preimage
  SET bundle_sha256=public.otr_account_deletion_private_item_fingerprint(),
    fingerprint_sha256=encode(sha256(convert_to(
      pg_get_functiondef('public.otr_account_deletion_private_item_fingerprint()'::regprocedure),'UTF8')),'hex')
  WHERE singleton;

COMMIT;
