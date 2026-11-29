-- Isolated fixture only. Derive a fresh exact Hosted CAS from its installed R03 body.
DO $patch$
DECLARE body text;
 methods constant text := $old$method NOT IN ('EXECUTE','RECEIPT','ACCESS_LOSS')$old$;
 anchor constant text := $old$IF public.trip_event_keys(payload,ARRAY['command','canonicalIntent','intentSha256']) IS NOT TRUE$old$;
 branch constant text := $new$
 IF method='COMMAND_INPUT' THEN
  IF public.trip_event_keys(payload,ARRAY['personId']) IS NOT TRUE THEN
   RAISE EXCEPTION 'INVALID_PAYLOAD';
  END IF;
  IF public.trip_core_membership_management_role(actor,trip) IS DISTINCT FROM 'owner' THEN
   RETURN NULL;
  END IF;
  person:=(payload->>'personId')::uuid;
  SELECT * INTO target_person FROM public.journey_members m WHERE m.id=person AND m.trip_id=trip FOR SHARE;
  target_account:=target_person.user_id;
  IF NOT FOUND OR target_account IS NULL OR target_account=actor OR target_person.status<>'linked'
   OR target_person.role='owner'
   OR (SELECT count(*) FROM public.journey_members WHERE trip_id=trip AND user_id=target_account AND status='linked')<>1
   OR EXISTS(SELECT 1 FROM public.journey_removed_users WHERE trip_id=trip AND user_id=target_account)
  THEN RETURN NULL;END IF;
  SELECT * INTO STRICT current_state FROM public.trip_core_read_state WHERE trip_id=trip FOR SHARE;
  b:=jsonb_build_object(
   'canRemove',public.trip_core_member_scope_allowed(actor,trip) IS TRUE,
   'canSetOrganizer',public.trip_core_organizer_scope_allowed(actor,trip) IS TRUE AND target_person.role='group_member'
    AND EXISTS(SELECT 1 FROM auth.users WHERE id=target_account AND is_anonymous IS FALSE
         AND deleted_at IS NULL AND (banned_until IS NULL OR banned_until<=clock_timestamp())));
  IF b->>'canRemove'<>'true' AND b->>'canSetOrganizer'<>'true' THEN RETURN NULL;END IF;
  RETURN b||jsonb_build_object('actorAccountId',actor,'tripId',trip,'personId',person,'targetAccountId',target_account,
   'coreReference',jsonb_build_object('epoch',current_state.epoch,'revision',current_state.revision,'accessRevision',current_state.access_revision));
 END IF;
 $new$;
BEGIN
 IF current_setting('otr.core.member_command_input_fixture',true) IS DISTINCT FROM 'DISPOSABLE' THEN
  RAISE EXCEPTION 'MEMBER_COMMAND_INPUT_FIXTURE_REQUIRED';
 END IF;
 IF to_regprocedure('public.trip_core_membership_management_role(uuid,uuid)') IS NULL
  OR to_regprocedure('public.trip_core_organizer_scope_allowed(uuid,uuid)') IS NULL THEN
  RAISE EXCEPTION 'MEMBER_COMMAND_INPUT_R03_REQUIRED';
 END IF;
 SELECT pg_get_functiondef('public.trip_core_member_access(uuid,uuid,text,jsonb)'::regprocedure) INTO STRICT body;
 IF length(body)-length(replace(body,methods,''))<>length(methods)
  OR length(body)-length(replace(body,anchor,''))<>length(anchor)
  OR strpos(body,'organizer_command')=0 THEN
  RAISE EXCEPTION 'MEMBER_COMMAND_INPUT_PREIMAGE_MISMATCH';
 END IF;
 EXECUTE replace(replace(body,methods,$new$method NOT IN ('EXECUTE','RECEIPT','ACCESS_LOSS','COMMAND_INPUT')$new$),anchor,branch||anchor);
END $patch$;
