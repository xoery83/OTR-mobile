-- P3 instructions publish through the existing receipt-gated Trip read revision.
BEGIN;
SET LOCAL search_path = pg_catalog;
DO $install$
DECLARE
  definition text := pg_get_functiondef('public.trip_core_finite_read_state_guard()'::regprocedure);
  anchor constant text := 'trip:=(to_jsonb(coalesce(new,old))->>''trip_id'')::uuid;';
  branch constant text := $state$
 if current_setting('otr.core.command',true) in ('APPEND_INSTRUCTION','CORRECT_INSTRUCTION') then
  actor:=nullif(current_setting('otr.core.actor',true),'')::uuid;
  operation:=nullif(current_setting('otr.core.operation',true),'')::uuid;
  if session_user is distinct from 'otr_trip_core_v2_gateway'
   or current_user is distinct from 'otr_trip_core_v2_writer'
   or current_setting('otr.core.admission',true) is distinct from 'MANUAL'
   or current_setting('otr.core.family',true) is distinct from 'P3'
   or trip is distinct from nullif(current_setting('otr.core.trip',true),'')::uuid
   or not exists (
     select 1 from public.trip_core_command_receipts receipt
     where (receipt.trip_id,receipt.actor_account_id,receipt.operation_id)=(trip,actor,operation)
       and receipt.outcome='APPLIED'
       and public.trip_core_p3_instruction_row_allowed('trip_core_command_receipts','INSERT',to_jsonb(receipt),null) is true
   )
   or not (
     (tg_op='INSERT' and exists(select 1 from public.trip_core_read_state state where state.trip_id=trip))
     or (tg_op='UPDATE' and new.trip_id=old.trip_id and new.epoch=old.epoch
       and new.access_revision=old.access_revision and new.revision=old.revision+1)
   )
  then raise exception 'CORE_V2_CAPABILITY_CLOSED' using errcode='42501';end if;
  return new;
 end if;
$state$;
BEGIN
  IF md5(definition) IS DISTINCT FROM 'e4a18f8995e758e638a5939119675b45'
    OR array_length(string_to_array(definition,anchor),1) IS DISTINCT FROM 2
    OR md5(pg_get_functiondef('public.trip_core_p3_instruction_row_allowed(text,text,jsonb,jsonb)'::regprocedure))
       IS DISTINCT FROM 'efaafbe55519e5dba3bd682715163f2d'
  THEN RAISE EXCEPTION 'P3_INSTRUCTION_READ_STATE_PREIMAGE_MISMATCH'; END IF;
  EXECUTE replace(definition,anchor,anchor || branch);
END
$install$;
COMMIT;
