-- Install as the owning SQL migration. Uses the existing Person command gateway and standing policy.
BEGIN;
ALTER TABLE public.journey_members DROP CONSTRAINT journey_members_status_check;
ALTER TABLE public.journey_members ADD CONSTRAINT journey_members_status_check CHECK (
  status IN ('linked','unlinked','invite_pending')
  OR (status='removed' AND user_id IS NULL AND linked_at IS NULL AND role='group_member')
);

CREATE TABLE public.trip_person_management_receipts (
  actor_account_id uuid NOT NULL,
  trip_id uuid NOT NULL,
  person_id uuid NOT NULL,
  operation_id uuid NOT NULL,
  transaction_id bigint NOT NULL,
  request_payload jsonb NOT NULL,
  result_payload jsonb NOT NULL,
  PRIMARY KEY (actor_account_id, operation_id)
);
ALTER TABLE public.trip_person_management_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.trip_person_management_receipts
  FROM PUBLIC,anon,authenticated,service_role,otr_trip_person_command_gateway;

CREATE FUNCTION public.trip_person_management_receipt_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'PERSON_MANAGEMENT_RECEIPT_IMMUTABLE' USING ERRCODE='42501';
END $$;
CREATE TRIGGER person_management_receipts_immutable
  BEFORE UPDATE OR DELETE OR TRUNCATE ON public.trip_person_management_receipts
  FOR EACH STATEMENT EXECUTE FUNCTION public.trip_person_management_receipt_immutable();

CREATE FUNCTION public.trip_person_removed_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF TG_OP<>'INSERT' AND OLD.status='removed' THEN
    -- Parent-owned FK cleanup still follows the existing Trip/Profile lifecycle.
    IF TG_OP='DELETE' AND NOT EXISTS (SELECT 1 FROM public.trips t WHERE t.id=OLD.trip_id)
    THEN RETURN OLD; END IF;
    IF TG_OP='UPDATE' AND OLD.invited_by_user_id IS NOT NULL AND NEW.invited_by_user_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id=OLD.invited_by_user_id)
      AND (to_jsonb(NEW)-ARRAY['invited_by_user_id','updated_at'])
        IS NOT DISTINCT FROM (to_jsonb(OLD)-ARRAY['invited_by_user_id','updated_at'])
    THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'PERSON_MANAGEMENT_REMOVED_IMMUTABLE' USING ERRCODE='42501';
  END IF;
  IF TG_OP<>'DELETE' AND NEW.status='removed' THEN
    IF TG_OP<>'UPDATE' OR session_user<>'otr_trip_person_command_gateway'
    THEN RAISE EXCEPTION 'PERSON_MANAGEMENT_RECEIPT_REQUIRED' USING ERRCODE='42501'; END IF;
  END IF;
  RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $$;
REVOKE ALL ON FUNCTION public.trip_person_management_receipt_immutable(), public.trip_person_removed_guard()
  FROM PUBLIC,anon,authenticated,service_role,otr_trip_person_command_gateway;
CREATE TRIGGER person_management_removed_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.journey_members
  FOR EACH ROW EXECUTE FUNCTION public.trip_person_removed_guard();

CREATE FUNCTION public.trip_person_remove_evidence() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.trip_person_management_receipts r
    WHERE r.trip_id=NEW.trip_id AND r.person_id=NEW.id
      AND r.transaction_id=txid_current() AND r.request_payload->>'command'='REMOVE')
  THEN RAISE EXCEPTION 'PERSON_MANAGEMENT_RECEIPT_REQUIRED' USING ERRCODE='42501'; END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.trip_person_remove_evidence()
  FROM PUBLIC,anon,authenticated,service_role,otr_trip_person_command_gateway;
CREATE CONSTRAINT TRIGGER person_management_remove_evidence
  AFTER UPDATE ON public.journey_members DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (OLD.status<>'removed' AND NEW.status='removed')
  EXECUTE FUNCTION public.trip_person_remove_evidence();

CREATE FUNCTION public.trip_person_manage(actor uuid, trip uuid, person uuid, method text, request jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET TimeZone='UTC'
AS $$
DECLARE
  operation uuid;
  prior public.trip_person_management_receipts;
  target public.journey_members;
  before_state public.trip_core_read_state;
  after_state public.trip_core_read_state;
  person_updated_at timestamptz;
  acting_role text;
  command text;
  next_name text;
  remove_allowed boolean;
  checked_at timestamptz;
  changed boolean;
  response jsonb;
BEGIN
  IF current_user<>'postgres' OR session_user<>'otr_trip_person_command_gateway'
    OR actor IS NULL OR trip IS NULL OR person IS NULL
  THEN RAISE EXCEPTION 'PERSON_MANAGEMENT_FORBIDDEN' USING ERRCODE='42501'; END IF;
  IF method IS NULL OR method NOT IN ('CONTEXT','EXECUTE','RECEIPT')
    OR jsonb_typeof(request) IS DISTINCT FROM 'object' OR octet_length(request::text)>8192
  THEN RAISE EXCEPTION 'PERSON_MANAGEMENT_INVALID' USING ERRCODE='22023'; END IF;
  IF method IN ('EXECUTE','RECEIPT') THEN
    IF jsonb_typeof(request->'operationId') IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'PERSON_MANAGEMENT_INVALID' USING ERRCODE='22023';
    END IF;
    operation:=(request->>'operationId')::uuid;
  ELSE
    IF request<>'{}'::jsonb THEN RAISE EXCEPTION 'PERSON_MANAGEMENT_INVALID' USING ERRCODE='22023'; END IF;
    operation:=person;
  END IF;
  IF method='RECEIPT' AND request-ARRAY['operationId']<> '{}'::jsonb
  THEN RAISE EXCEPTION 'PERSON_MANAGEMENT_INVALID' USING ERRCODE='22023'; END IF;

  PERFORM 1 FROM auth.users u WHERE u.id=actor AND u.is_anonymous IS FALSE AND u.deleted_at IS NULL
    AND (u.banned_until IS NULL OR u.banned_until<=clock_timestamp()) FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PERSON_MANAGEMENT_FORBIDDEN' USING ERRCODE='42501'; END IF;
  -- Claim issuance/finalization, Core writers and manager changes share the Trip lock.
  IF method='EXECUTE' THEN PERFORM 1 FROM public.trips t WHERE t.id=trip FOR UPDATE;
  ELSE PERFORM 1 FROM public.trips t WHERE t.id=trip FOR SHARE; END IF;
  IF NOT FOUND OR public.trip_sustained_dev_scope_allowed(actor,trip,operation,'PERSON_OWNER_V2') IS NOT TRUE
  THEN RAISE EXCEPTION 'PERSON_MANAGEMENT_FORBIDDEN' USING ERRCODE='42501'; END IF;
  acting_role:=public.trip_core_membership_management_role(actor,trip);
  IF acting_role IS NULL OR acting_role NOT IN ('owner','organizer')
  THEN RAISE EXCEPTION 'PERSON_MANAGEMENT_FORBIDDEN' USING ERRCODE='42501'; END IF;

  IF method<>'CONTEXT' THEN
    IF method='EXECUTE' AND NOT pg_try_advisory_xact_lock(hashtextextended(
        'otr-person-management:'||actor::text||':'||operation::text,0))
    THEN RAISE EXCEPTION 'PERSON_MANAGEMENT_BUSY' USING ERRCODE='55P03'; END IF;
    SELECT * INTO prior FROM public.trip_person_management_receipts r
      WHERE r.actor_account_id=actor AND r.operation_id=operation;
    IF FOUND AND prior.trip_id=trip AND prior.person_id=person
       AND (method='RECEIPT' OR prior.request_payload=request)
    THEN RETURN prior.result_payload; END IF;
    IF method='RECEIPT' THEN RETURN NULL; END IF;
    IF FOUND THEN RAISE EXCEPTION 'PERSON_MANAGEMENT_OPERATION_REUSED' USING ERRCODE='PM002'; END IF;
  END IF;

  SELECT * INTO target FROM public.journey_members m WHERE m.id=person AND m.trip_id=trip FOR SHARE;
  IF NOT FOUND OR (target.status IS NULL OR target.status NOT IN ('unlinked','invite_pending')) OR target.role IS DISTINCT FROM 'group_member'
    OR target.user_id IS NOT NULL OR target.linked_at IS NOT NULL
  THEN RAISE EXCEPTION 'PERSON_MANAGEMENT_NOT_FOUND' USING ERRCODE='PM003'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.trip_claim_requests q WHERE q.trip_id=trip AND q.original_person_id=person
      AND q.body#>>'{snapshot,state}' IN ('PENDING_REVIEW','AWAITING_CONSENT')
      AND (q.body#>>'{snapshot,expiresAt}')::timestamptz > clock_timestamp()
    UNION ALL SELECT 1 FROM public.trip_claim_requests q
      JOIN public.trip_claim_provisional_grants g ON g.request_id=q.request_id AND g.trip_id=q.trip_id
      WHERE q.trip_id=trip AND q.original_person_id=person AND g.state='ACTIVE' AND g.expires_at>clock_timestamp()
  ) THEN RAISE EXCEPTION 'PERSON_MANAGEMENT_CLAIM_PENDING' USING ERRCODE='PM004'; END IF;
  SELECT * INTO before_state FROM public.trip_core_read_state s WHERE s.trip_id=trip FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PERSON_MANAGEMENT_UNAVAILABLE' USING ERRCODE='55000'; END IF;

  IF method='CONTEXT' OR request->>'command'='REMOVE' THEN
    checked_at:=clock_timestamp();
    -- A retained Ledger identity may be referenced financially. Core/legacy itinerary
    -- relationships require the current author to resolve references before removal.
    remove_allowed:=NOT EXISTS (
      SELECT 1 FROM public.trip_item_participants WHERE trip_id=trip AND person_id=person AND active
      UNION ALL SELECT 1 FROM public.trip_entitlement_holders WHERE trip_id=trip AND person_id=person AND active
      UNION ALL SELECT 1 FROM public.trip_item_visibility_people WHERE trip_id=trip AND person_id=person
      UNION ALL SELECT 1 FROM public.trip_booking_visibility_people WHERE trip_id=trip AND person_id=person
      UNION ALL SELECT 1 FROM public.trip_entitlement_visibility_people WHERE trip_id=trip AND person_id=person
      UNION ALL SELECT 1 FROM public.trip_document_visibility_people WHERE trip_id=trip AND person_id=person
      UNION ALL SELECT 1 FROM public.trip_instruction_visibility_people WHERE trip_id=trip AND person_id=person
      UNION ALL SELECT 1 FROM public.itinerary_events WHERE trip_id=trip AND self_person_id=person
      UNION ALL SELECT 1 FROM public.itinerary_event_participants WHERE journey_member_id=person
      UNION ALL SELECT 1 FROM public.itinerary_reservation_participants WHERE journey_member_id=person
    ) AND (acting_role='owner' OR NOT EXISTS (
      SELECT 1 FROM public.trip_directed_invite_targets d
      JOIN public.journey_invites i ON i.id=d.invite_id AND i.trip_id=d.trip_id AND i.created_by=d.approved_by
      WHERE d.trip_id=trip AND d.person_id=person AND d.status='PENDING' AND i.expires_at>checked_at
    ));
  END IF;
  IF method='CONTEXT' THEN
    RETURN jsonb_build_object('actorAccountId',actor,'tripId',trip,'personId',person,
      'epoch',before_state.epoch,'accessRevision',before_state.access_revision,'canRemove',remove_allowed,
      'displayName',target.display_name,'personUpdatedAt',public.trip_event_utc_timestamp(target.updated_at));
  END IF;

  command:=request->>'command';
  IF command IS NULL OR command NOT IN ('RENAME','REMOVE')
    OR request-ARRAY['tripId','personId','version','operationId','expectedEpoch','expectedAccessRevision','expectedPersonUpdatedAt','command','displayName']<>'{}'::jsonb
    OR request->'version' IS DISTINCT FROM '1'::jsonb
    OR request->'tripId' IS DISTINCT FROM to_jsonb(trip::text)
    OR request->'personId' IS DISTINCT FROM to_jsonb(person::text)
    OR request->'operationId' IS DISTINCT FROM to_jsonb(operation::text)
    OR jsonb_typeof(request->'expectedEpoch') IS DISTINCT FROM 'string'
    OR jsonb_typeof(request->'expectedPersonUpdatedAt') IS DISTINCT FROM 'string'
    OR jsonb_typeof(request->'expectedAccessRevision') IS DISTINCT FROM 'number'
    OR request->>'expectedAccessRevision' !~ '^(0|[1-9][0-9]{0,15})$'
    OR (request->>'expectedAccessRevision')::numeric > 9007199254740991
    OR (command='REMOVE' AND request?'displayName')
    OR (command='RENAME' AND (
      jsonb_typeof(request->'displayName') IS DISTINCT FROM 'string'
      OR char_length(request->>'displayName') NOT BETWEEN 1 AND 256
      OR request->>'displayName'<>btrim(request->>'displayName')
    ))
  THEN RAISE EXCEPTION 'PERSON_MANAGEMENT_INVALID' USING ERRCODE='22023'; END IF;
  IF before_state.epoch<>(request->>'expectedEpoch')::uuid
    OR before_state.access_revision<>(request->>'expectedAccessRevision')::bigint
    OR public.trip_event_utc_timestamp(target.updated_at) IS DISTINCT FROM request->>'expectedPersonUpdatedAt'
  THEN RAISE EXCEPTION 'PERSON_MANAGEMENT_STALE' USING ERRCODE='PM001'; END IF;
  IF command='REMOVE' AND remove_allowed IS NOT TRUE
  THEN RAISE EXCEPTION 'PERSON_MANAGEMENT_REFERENCED' USING ERRCODE='PM005'; END IF;

  next_name:=CASE WHEN command='RENAME' THEN request->>'displayName' ELSE target.display_name END;
  changed:=command='REMOVE' OR target.display_name IS DISTINCT FROM next_name;
  after_state:=before_state;
  person_updated_at:=target.updated_at;
  IF changed AND before_state.access_revision>=9007199254740991
  THEN RAISE EXCEPTION 'PERSON_MANAGEMENT_REVISION_EXHAUSTED' USING ERRCODE='55000'; END IF;
  IF changed THEN
    IF command='REMOVE' THEN
      -- Directed invites are already inactive as bearer links. The target is the authority.
      UPDATE public.trip_directed_invite_targets d SET status='REVOKED'
        FROM public.journey_invites i
        WHERE d.trip_id=trip AND d.person_id=person AND d.status='PENDING'
          AND i.id=d.invite_id AND i.trip_id=d.trip_id AND i.created_by=d.approved_by AND i.expires_at>checked_at;
      UPDATE public.journey_members m SET status='removed',
        invite_email=NULL,invite_code=NULL,updated_at=clock_timestamp()
        WHERE m.id=person AND m.trip_id=trip RETURNING m.updated_at INTO person_updated_at;
    ELSE
      UPDATE public.journey_members m SET display_name=next_name,updated_at=clock_timestamp()
        WHERE m.id=person AND m.trip_id=trip RETURNING m.updated_at INTO person_updated_at;
    END IF;
    SELECT * INTO STRICT after_state FROM public.trip_core_read_state s WHERE s.trip_id=trip;
    IF after_state.epoch<>before_state.epoch OR after_state.revision<>before_state.revision+1
      OR after_state.access_revision NOT BETWEEN before_state.access_revision+(command='REMOVE')::int
        AND before_state.access_revision+1
    THEN RAISE EXCEPTION 'PERSON_MANAGEMENT_READ_INVALIDATION_MISMATCH' USING ERRCODE='55000'; END IF;
  END IF;
  IF public.trip_sustained_dev_scope_allowed(actor,trip,operation,'PERSON_OWNER_V2') IS NOT TRUE
  THEN RAISE EXCEPTION 'PERSON_MANAGEMENT_FORBIDDEN' USING ERRCODE='42501'; END IF;
  response:=jsonb_build_object('receiptVersion',1,'actorAccountId',actor,'request',request,
    'displayName',next_name,'removed',command='REMOVE','acceptedAt',public.trip_event_utc_timestamp(clock_timestamp()),
    'personUpdatedAt',public.trip_event_utc_timestamp(person_updated_at),
    'committedAccessRevision',after_state.access_revision);
  INSERT INTO public.trip_person_management_receipts
    VALUES(actor,trip,person,operation,txid_current(),request,response);
  RETURN response;
END $$;
REVOKE ALL ON FUNCTION public.trip_person_manage(uuid,uuid,uuid,text,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.trip_person_manage(uuid,uuid,uuid,text,jsonb)
  TO otr_trip_person_command_gateway;
COMMIT;
