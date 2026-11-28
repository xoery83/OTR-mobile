-- Isolated candidate only. Root2 must pin actual live definitions before any install.
BEGIN;
DO $patch$
DECLARE
 write_fn regprocedure := 'public.trip_core_guard_write()'::regprocedure;
 state_fn regprocedure := 'public.trip_core_finite_read_state_guard()'::regprocedure;
 definition text;
 anchor text;
 scope_guard constant text := $scope$
   if session_user<>'otr_trip_core_v2_gateway' or current_user<>'otr_trip_core_v2_writer'
    or current_setting('otr.core.admission',true) is distinct from 'MANUAL'
    or nullif(current_setting('otr.core.operation',true),'') is null
    or trip is distinct from nullif(current_setting('otr.core.trip',true),'')::uuid
    or not coalesce(public.trip_sustained_dev_scope_allowed(actor,trip,null,'CORE'),false)
    or not coalesce(public.trip_core_actor_has_trip(actor,trip),false)
   then raise exception 'CORE_V2_CAPABILITY_CLOSED' using errcode='42501';end if;
$scope$;
BEGIN
 IF current_setting('otr.r13.local_fixture',true) IS DISTINCT FROM 'DISPOSABLE'
 THEN RAISE EXCEPTION 'R13_DISPOSABLE_FIXTURE_REQUIRED'; END IF;

 anchor := $a$  actor:=nullif(current_setting('otr.core.actor',true),'')::uuid;trip:=(coalesce(new_json,old_json)->>'trip_id')::uuid;$a$;
 definition := pg_get_functiondef(write_fn);
 IF length(definition)-length(replace(definition,anchor,''))<>length(anchor)
 THEN RAISE EXCEPTION 'R13_WRITE_GUARD_PREIMAGE_CHANGED'; END IF;
 EXECUTE replace(definition,anchor,anchor||$b$
  if current_setting('otr.core.command',true)='SET_ITEM_TEXT'
   and nullif(current_setting('otr.core.document_title_target',true),'') is not null then
$b$||scope_guard||$b$
   if tg_table_name='trip_operational_documents' and tg_op='UPDATE'
    and old_json->>'id'=current_setting('otr.core.document_title_target',true)
    and old_json->>'owner_account_id'=actor::text and old_json->'hidden_at'='null'::jsonb
    and new_json-array['title','revision','updated_at','field_state']=
        old_json-array['title','revision','updated_at','field_state']
    and new_json->>'title' is distinct from old_json->>'title'
    and char_length(btrim(new_json->>'title'))>0 and char_length(new_json->>'title')<=200
    and (new_json->>'revision')::bigint=(old_json->>'revision')::bigint+1
    and ((new_json->'field_state')-'trip_operational_documents.title')=
        ((old_json->'field_state')-'trip_operational_documents.title')
    and new_json->'field_state'->'trip_operational_documents.title'=jsonb_build_object(
      'state','KNOWN','origin','MANUAL','protected',true,'changed_revision',(new_json->>'revision')::bigint,
      'evidence_ref',NULL)
   then return new;end if;
   if tg_table_name='trip_core_command_receipts' and tg_op='INSERT'
    and new_json->>'actor_account_id'=actor::text
    and new_json->>'operation_id'=current_setting('otr.core.operation',true)
    and new_json->'body'->>'command'='SET_ITEM_TEXT'
    and (new_json->>'canonical_intent_text')::jsonb#>>'{target,kind}'='DOCUMENT'
    and (new_json->>'canonical_intent_text')::jsonb#>>'{target,id}'=current_setting('otr.core.document_title_target',true)
   then return new;end if;
   raise exception 'CORE_V2_CAPABILITY_CLOSED' using errcode='42501';
  end if;
$b$);

 anchor := $a$trip:=(to_jsonb(coalesce(new,old))->>'trip_id')::uuid;$a$;
 definition := pg_get_functiondef(state_fn);
 IF length(definition)-length(replace(definition,anchor,''))<>length(anchor)
 THEN RAISE EXCEPTION 'R13_STATE_GUARD_PREIMAGE_CHANGED'; END IF;
 EXECUTE replace(definition,anchor,anchor||$b$
  if current_setting('otr.core.command',true)='SET_ITEM_TEXT'
   and nullif(current_setting('otr.core.document_title_target',true),'') is not null then
   actor:=nullif(current_setting('otr.core.actor',true),'')::uuid;
   if not coalesce(otr_auth_guest_composite.mutation_allowed(),false) then
    raise exception 'AUTH_ADOPTION_MUTATION_ALREADY_FINALIZED' using errcode='42501';
   end if;
$b$||scope_guard||$b$
   if not exists (
    select 1 from public.trip_core_command_receipts r
    where r.trip_id=trip and r.actor_account_id=actor
     and r.operation_id=nullif(current_setting('otr.core.operation',true),'')::uuid
     and r.outcome='APPLIED' and r.body->>'command'='SET_ITEM_TEXT'
     and (r.canonical_intent_text::jsonb#>>'{target,kind}')='DOCUMENT'
     and (r.canonical_intent_text::jsonb#>>'{target,id}')=current_setting('otr.core.document_title_target',true)
   ) or not (
    (tg_op='INSERT' and exists(select 1 from public.trip_core_read_state where trip_id=trip))
    or (tg_op='UPDATE' and new.trip_id=old.trip_id and new.epoch=old.epoch
        and new.access_revision=old.access_revision and new.revision=old.revision+1)
   ) then raise exception 'CORE_V2_CAPABILITY_CLOSED' using errcode='42501';end if;
   return new;
  end if;
$b$);
END
$patch$;
COMMIT;
