-- Use only while the existing Writer barrier is active and no new
-- durable instruction or original receipt has appeared. Otherwise repair forward.
BEGIN;
SET LOCAL search_path = pg_catalog;

DO $patch$
DECLARE
  row_guard text := pg_get_functiondef('public.trip_core_guard_write()'::regprocedure);
  capabilities text := pg_get_functiondef('public.trip_sustained_core_capabilities(uuid,uuid)'::regprocedure);
  row_anchor constant text := ' if current_setting(''otr.core.command'',true)=''SET_FLIGHT_JOURNEY'' then';
  caps_anchor constant text := '|| ARRAY[''CREATE_DOCUMENT_METADATA'',''RECONCILE_ITEM_DOCUMENTS'']::text[]';
  row_branch constant text := $branch$ if current_setting('otr.core.command',true) in ('APPEND_INSTRUCTION','CORRECT_INSTRUCTION') then
  if public.trip_core_p3_instruction_row_allowed(tg_table_name,tg_op,new_json,old_json) is not true
  then raise exception 'CORE_V2_CAPABILITY_CLOSED' using errcode='42501';end if;
  return new;
 end if;
$branch$;
  caps_extension constant text := $branch$ || CASE WHEN public.trip_sustained_dev_scope_allowed(actor,trip,null,'CORE_P3')
  THEN ARRAY['APPEND_INSTRUCTION','CORRECT_INSTRUCTION']::text[] ELSE ARRAY[]::text[] END$branch$;
BEGIN
  IF md5(row_guard) <> 'd964ec91656d0083a1a3235da99079ed'
    OR md5(capabilities) <> '6af8f0d7b3bc53e59d6f6badf97c53e2'
    OR md5(pg_get_functiondef('public.trip_core_p3_instruction_row_allowed(text,text,jsonb,jsonb)'::regprocedure))
      <> 'efaafbe55519e5dba3bd682715163f2d'
  THEN RAISE EXCEPTION 'P3_INSTRUCTION_POSTIMAGE_MISMATCH'; END IF;

  IF EXISTS (SELECT 1 FROM public.trip_core_command_receipts r
      WHERE r.body->>'command' IN ('APPEND_INSTRUCTION','CORRECT_INSTRUCTION'))
    OR EXISTS (SELECT 1 FROM public.trip_instruction_entries)
  THEN RAISE EXCEPTION 'P3_INSTRUCTION_DURABLE_HISTORY_EXISTS'; END IF;

  EXECUTE replace(row_guard,row_branch || row_anchor,row_anchor);
  EXECUTE replace(capabilities,caps_extension || ' ' || caps_anchor,caps_anchor);
  IF md5(pg_get_functiondef('public.trip_core_guard_write()'::regprocedure)) <> '77d427b25372cec7fa72522d71d85e90'
    OR md5(pg_get_functiondef('public.trip_sustained_core_capabilities(uuid,uuid)'::regprocedure)) <> '706f5b1fe96e5a4d13da2a4a3ed3bcc3'
  THEN RAISE EXCEPTION 'P3_INSTRUCTION_PREIMAGE_RESTORE_MISMATCH'; END IF;
END
$patch$;

DROP FUNCTION public.trip_core_p3_instruction_row_allowed(text,text,jsonb,jsonb);
COMMIT;
