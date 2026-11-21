-- Candidate for the installed sustained DEV guards. Apply only with Native's
-- reviewed exact preimages. This file does not enable the Backend capability.
\set ON_ERROR_STOP on
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
select set_config('otr.install.core_write_preimage', :'core_write_md5', true);
select set_config('otr.install.core_read_state_preimage', :'core_read_state_md5', true);

do $install$
declare
  definition text;
  anchor text;
  patch text;
begin
  if to_regclass('public.trip_flight_journeys') is null or
     to_regprocedure('public.trip_sustained_dev_scope_allowed(uuid,uuid,uuid,text)') is null
  then raise exception 'MANUAL_FLIGHT_JOURNEY_SCHEMA_REQUIRED'; end if;

  definition := pg_get_functiondef('public.trip_core_guard_write()'::regprocedure);
  anchor := $anchor$if tg_op='UPDATE' then old_json:=to_jsonb(old);end if;$anchor$;
  if md5(definition) is distinct from current_setting('otr.install.core_write_preimage', true)
     or array_length(string_to_array(definition, anchor), 1) is distinct from 2
     or position('otr_auth_guest_composite.mutation_allowed()' in split_part(definition, anchor, 1)) = 0
  then raise exception 'MANUAL_FLIGHT_JOURNEY_WRITE_GUARD_PREIMAGE_CHANGED'; end if;
  patch := $write$
 if current_setting('otr.core.command',true)='SET_FLIGHT_JOURNEY' then
  actor:=nullif(current_setting('otr.core.actor',true),'')::uuid;
  trip:=(new_json->>'trip_id')::uuid;
  if session_user<>'otr_trip_core_v2_gateway' or current_user<>'otr_trip_core_v2_writer'
   or current_setting('otr.core.admission',true) is distinct from 'MANUAL'
   or current_setting('otr.core.family',true) is distinct from 'P2'
   or trip is distinct from nullif(current_setting('otr.core.trip',true),'')::uuid
   or not coalesce(public.trip_sustained_dev_scope_allowed(actor,trip,null,'CORE_P2_DETAILS'),false)
   or not coalesce(public.trip_core_actor_has_trip(actor,trip),false)
   or not (
     (tg_table_name='trip_flight_journeys' and tg_op in ('INSERT','UPDATE')
      and new_json->>'id' is not distinct from current_setting('otr.core.flight_journey_id',true)
      and new_json->>'owner_account_id' is not distinct from actor::text
      and (tg_op='INSERT' or
        (old_json->'id',old_json->'trip_id',old_json->'owner_account_id',old_json->'created_at')
        is not distinct from
        (new_json->'id',new_json->'trip_id',new_json->'owner_account_id',new_json->'created_at')))
     or
     (tg_table_name='trip_core_command_receipts' and tg_op='INSERT'
      and new_json->>'actor_account_id' is not distinct from actor::text
      and new_json->>'operation_id' is not distinct from current_setting('otr.core.operation',true)
      and new_json->'body'->>'command' is not distinct from 'SET_FLIGHT_JOURNEY'
      and (new_json->>'canonical_intent_text')::jsonb->'target'->>'id'
        is not distinct from current_setting('otr.core.flight_journey_id',true))
   )
  then raise exception 'CORE_V2_CAPABILITY_CLOSED' using errcode='42501'; end if;
  return new;
 end if;
$write$;
  execute replace(definition, anchor, anchor || patch);

  definition := pg_get_functiondef('public.trip_core_finite_read_state_guard()'::regprocedure);
  anchor := $anchor$trip:=(to_jsonb(coalesce(new,old))->>'trip_id')::uuid;$anchor$;
  if md5(definition) is distinct from current_setting('otr.install.core_read_state_preimage', true)
     or array_length(string_to_array(definition, anchor), 1) is distinct from 2
  then raise exception 'MANUAL_FLIGHT_JOURNEY_READ_STATE_GUARD_PREIMAGE_CHANGED'; end if;
  patch := $state$
 if current_setting('otr.core.command',true)='SET_FLIGHT_JOURNEY' then
  actor:=nullif(current_setting('otr.core.actor',true),'')::uuid;
  if session_user<>'otr_trip_core_v2_gateway' or current_user<>'otr_trip_core_v2_writer'
   or current_setting('otr.core.admission',true) is distinct from 'MANUAL'
   or current_setting('otr.core.family',true) is distinct from 'P2'
   or trip is distinct from nullif(current_setting('otr.core.trip',true),'')::uuid
   or not coalesce(otr_auth_guest_composite.mutation_allowed(),false)
   or not coalesce(public.trip_sustained_dev_scope_allowed(actor,trip,null,'CORE_P2_DETAILS'),false)
   or not exists (
     select 1 from public.trip_core_command_receipts receipt
     where receipt.trip_id=trip and receipt.actor_account_id=actor
       and receipt.operation_id=nullif(current_setting('otr.core.operation',true),'')::uuid
       and receipt.outcome='APPLIED' and receipt.body->>'command'='SET_FLIGHT_JOURNEY'
   )
   or not (
     (tg_op='INSERT' and exists(select 1 from public.trip_core_read_state where trip_id=trip))
     or (tg_op='UPDATE' and new.trip_id=old.trip_id and new.epoch=old.epoch
       and new.access_revision=old.access_revision and new.revision=old.revision+1)
   )
  then raise exception 'CORE_V2_CAPABILITY_CLOSED' using errcode='42501'; end if;
  return new;
 end if;
$state$;
  execute replace(definition, anchor, anchor || patch);
end
$install$;
commit;
