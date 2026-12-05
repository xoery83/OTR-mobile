-- Only with the existing Writer drained and no retained P3 instruction history.
BEGIN;
SET LOCAL search_path = pg_catalog;
DO $inverse$
DECLARE
  definition text := pg_get_functiondef('public.trip_core_finite_read_state_guard()'::regprocedure);
  anchor constant text := 'trip:=(to_jsonb(coalesce(new,old))->>''trip_id'')::uuid;';
  following constant text := E'\n  if current_setting(''otr.core.command'',true)=''SET_ITEM_TEXT''';
  head_end int;
  tail_start int;
  restored text;
BEGIN
  IF md5(definition) IS DISTINCT FROM '042dbe1a9b3786d125f5ab61629d8359'
     OR EXISTS(SELECT 1 FROM public.trip_instruction_entries)
     OR EXISTS(SELECT 1 FROM public.trip_core_command_receipts
       WHERE body->>'command' IN ('APPEND_INSTRUCTION','CORRECT_INSTRUCTION'))
  THEN RAISE EXCEPTION 'P3_INSTRUCTION_READ_STATE_INVERSE_UNAVAILABLE'; END IF;
  head_end := strpos(definition,anchor) + length(anchor) - 1;
  tail_start := strpos(definition,following);
  restored := left(definition,head_end) || substring(definition FROM tail_start);
  IF md5(restored) IS DISTINCT FROM 'e4a18f8995e758e638a5939119675b45'
  THEN RAISE EXCEPTION 'P3_INSTRUCTION_READ_STATE_PREIMAGE_MISMATCH'; END IF;
  EXECUTE restored;
END
$inverse$;
COMMIT;
