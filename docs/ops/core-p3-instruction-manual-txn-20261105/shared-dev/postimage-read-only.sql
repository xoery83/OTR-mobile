BEGIN READ ONLY;
SET LOCAL search_path = pg_catalog;
SELECT p.proname, md5(pg_get_functiondef(p.oid)) AS checksum
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname IN (
  'trip_core_guard_write', 'trip_core_p3_instruction_row_allowed', 'trip_sustained_core_capabilities'
)
ORDER BY p.proname;
SELECT
  EXISTS(SELECT 1 FROM public.trip_instruction_entries) AS has_instruction_history,
  EXISTS(SELECT 1 FROM public.trip_core_command_receipts WHERE operation_id='48809933-de87-49a7-bfec-839f27638eed')
    AS retained_operation_has_receipt;
ROLLBACK;
