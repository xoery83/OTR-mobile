-- Disposable fixture only. Root2 must bind the splice to the actual exact DEV preimage.
DO $patch$
DECLARE definition text;
  receipt_start constant text := $old$AND EXISTS(SELECT 1 FROM public.trip_core_command_receipts rr
 WHERE rr.actor_account_id=actor AND rr.trip_id=trip AND rr.outcome IN ('APPLIED','NO_CHANGE')$old$;
  receipt_end constant text := $old$AND EXISTS(SELECT 1 FROM jsonb_array_elements(rr.body->'targetVector') v WHERE v->>'kind'='ITEM' AND v->>'id'=current_setting('otr.core.target_item',true) AND v->>'committedRevision'='1')
 )));$old$;
  ordinary_patch constant text := $new$AND ((current_setting('otr.core.p2_field_patch',true) IS NOT DISTINCT FROM '1'
  AND current_setting('otr.core.manual_compat',true) IS NOT DISTINCT FROM 'MANUAL'
  AND current_setting('otr.core.actor',true) IS NOT DISTINCT FROM actor::text
  AND current_setting('otr.core.trip',true) IS NOT DISTINCT FROM trip::text
  AND current_setting('otr.core.command',true) IS NOT DISTINCT FROM 'SET_AUTHORED_FLIGHT_DETAILS'
  AND current_setting('otr.core.admission',true) IS NOT DISTINCT FROM 'MANUAL'
  AND current_setting('otr.core.family',true) IS NOT DISTINCT FROM 'P2'
  AND NOT EXISTS(SELECT 1 FROM public.journey_removed_users WHERE trip_id=trip AND user_id=actor))
  OR EXISTS(SELECT 1 FROM public.trip_core_command_receipts rr
 WHERE rr.actor_account_id=actor AND rr.trip_id=trip AND rr.outcome IN ('APPLIED','NO_CHANGE')$new$;
BEGIN
 IF current_setting('otr.core.p2_field_patch_fixture',true) IS DISTINCT FROM 'DISPOSABLE' THEN
  RAISE EXCEPTION 'P2_FIELD_PATCH_DISPOSABLE_FIXTURE_REQUIRED';
 END IF;
 SELECT pg_get_functiondef('public.trip_sustained_dev_scope_allowed(uuid,uuid,uuid,text)'::regprocedure) INTO STRICT definition;
 IF length(definition)-length(replace(definition,receipt_start,''))<>length(receipt_start)
  OR length(definition)-length(replace(definition,receipt_end,''))<>length(receipt_end)
  OR strpos(definition, 'p2_field_patch')<>0 THEN
  RAISE EXCEPTION 'P2_FIELD_PATCH_PREIMAGE_MISMATCH';
 END IF;
 EXECUTE replace(replace(definition,receipt_start,ordinary_patch),receipt_end,left(receipt_end,-1)||');');
END $patch$;
