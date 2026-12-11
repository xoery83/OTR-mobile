BEGIN;
SELECT set_config('fixture.' || name, gen_random_uuid()::text, true)
FROM unnest(ARRAY['trip','owner','member','outsider','person','epoch','revoke','organizer','item']) AS n(name);
INSERT INTO public.trips VALUES (current_setting('fixture.trip')::uuid);
INSERT INTO auth.users(id)
SELECT current_setting('fixture.' || name)::uuid FROM unnest(ARRAY['owner','member','outsider']) AS n(name);
INSERT INTO public.journey_members VALUES
  (gen_random_uuid(), current_setting('fixture.trip')::uuid, current_setting('fixture.owner')::uuid, 'linked'),
  (current_setting('fixture.person')::uuid, current_setting('fixture.trip')::uuid, current_setting('fixture.member')::uuid, 'linked');
INSERT INTO public.trip_core_read_state VALUES
  (current_setting('fixture.trip')::uuid, current_setting('fixture.epoch')::uuid, 3, 2);
INSERT INTO public.trip_core_command_receipts
SELECT gen_random_uuid(), current_setting('fixture.trip')::uuid, current_setting('fixture.owner')::uuid,
  current_setting('fixture.' || name)::uuid, jsonb_build_object('command',command)
FROM (VALUES ('revoke','REVOKE_LINKED_MEMBER_ACCESS'), ('organizer','SET_TRIP_ORGANIZER'), ('item','CREATE_ITEM')) v(name,command);

DO $acl$
DECLARE fn regprocedure := 'public.trip_core_member_access(uuid,uuid,text,jsonb)'::regprocedure;
BEGIN
  IF EXISTS (SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role','otr_trip_core_v2_writer']) AS r(name)
             WHERE has_function_privilege(name,fn,'EXECUTE'))
     OR has_table_privilege('otr_trip_core_v2_gateway','public.trip_core_command_receipts','SELECT,INSERT,UPDATE,DELETE')
  THEN RAISE EXCEPTION 'Unexpected direct MemberAccess authority'; END IF;
END $acl$;

SET SESSION AUTHORIZATION otr_trip_core_v2_gateway;
DO $reads$
DECLARE
  actor uuid := current_setting('fixture.owner')::uuid;
  member uuid := current_setting('fixture.member')::uuid;
  trip uuid := current_setting('fixture.trip')::uuid;
  revoke jsonb := jsonb_build_object('operationId',current_setting('fixture.revoke'));
  person jsonb := jsonb_build_object('personId',current_setting('fixture.person'));
BEGIN
  IF public.trip_core_member_access(actor,trip,'RECEIPT',revoke)#>>'{receipt,command}'
       IS DISTINCT FROM 'REVOKE_LINKED_MEMBER_ACCESS'
     OR public.trip_core_member_access(actor,trip,'RECEIPT',jsonb_build_object('operationId',current_setting('fixture.organizer')))
          #>>'{receipt,command}' IS DISTINCT FROM 'SET_TRIP_ORGANIZER'
     OR public.trip_core_member_access(actor,trip,'RECEIPT',jsonb_build_object('operationId',current_setting('fixture.item'))) IS NOT NULL
     OR public.trip_core_member_access(member,trip,'RECEIPT',revoke) IS NOT NULL
     OR public.trip_core_member_access(actor,trip,'COMMAND_INPUT',person) IS NOT NULL
     OR public.trip_core_member_access(member,trip,'ACCESS_LOSS','{}') IS NOT NULL
  THEN RAISE EXCEPTION 'MemberAccess receipt or closed capability mismatch'; END IF;
  BEGIN
    PERFORM public.trip_core_member_access(actor,trip,'EXECUTE',revoke);
    RAISE EXCEPTION 'MemberAccess EXECUTE was accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.trip_core_member_access(current_setting('fixture.outsider')::uuid,trip,'ACCESS_LOSS','{}');
    RAISE EXCEPTION 'Unlinked caller read MemberAccess';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $reads$;
RESET SESSION AUTHORIZATION;

INSERT INTO public.journey_removed_users VALUES (current_setting('fixture.trip')::uuid,current_setting('fixture.member')::uuid);
SET SESSION AUTHORIZATION otr_trip_core_v2_gateway;
DO $loss$
DECLARE
  actor uuid := current_setting('fixture.member')::uuid;
  trip uuid := current_setting('fixture.trip')::uuid;
  result jsonb := public.trip_core_member_access(actor,trip,'ACCESS_LOSS','{}');
BEGIN
  IF result IS DISTINCT FROM jsonb_build_object('schemaId','otr.trip.core-access-loss/1','accountId',actor,'tripId',trip,
    'personId',current_setting('fixture.person')::uuid,'state','ACCESS_REVOKED','coreReference',jsonb_build_object(
      'epoch',current_setting('fixture.epoch')::uuid,'revision',3,'accessRevision',2))
  THEN RAISE EXCEPTION 'MemberAccess loss result differs'; END IF;
END $loss$;
RESET SESSION AUTHORIZATION;
ROLLBACK;
