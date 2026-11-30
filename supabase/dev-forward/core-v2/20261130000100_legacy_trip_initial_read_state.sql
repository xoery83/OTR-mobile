-- Run inside an explicit transaction with a locally bound JSON array of Trip/Owner pairs.
-- BEGIN READ ONLY uses the same eligibility checks and reports the plan without locks or writes.
DO $bootstrap$
DECLARE
 targets jsonb := nullif(current_setting('otr.core.legacy_read_state_targets', true), '')::jsonb;
 verify_only boolean := current_setting('transaction_read_only')::boolean;
 target record;
 verdict text;
BEGIN
 IF session_user <> 'postgres' OR current_user <> 'postgres' THEN
  RAISE EXCEPTION 'LEGACY_TRIP_STATE_MAINTENANCE_REQUIRED' USING ERRCODE='42501';
 END IF;
 IF jsonb_typeof(targets) IS DISTINCT FROM 'array' THEN
  RAISE EXCEPTION 'LEGACY_TRIP_STATE_TARGETS_REQUIRED';
 END IF;
 IF jsonb_array_length(targets)<1 OR EXISTS(
  SELECT 1 FROM jsonb_to_recordset(targets) AS x("tripId" uuid,"ownerAccountId" uuid)
  GROUP BY x."tripId" HAVING x."tripId" IS NULL OR count(*)<>1 OR count(x."ownerAccountId")<>1
 ) THEN
  RAISE EXCEPTION 'LEGACY_TRIP_STATE_TARGETS_INVALID';
 END IF;

 -- Use the existing Trip-first lock order before rechecking owner and receipt lineage.
 IF NOT verify_only THEN
  PERFORM t.id FROM public.trips t
  JOIN jsonb_to_recordset(targets) AS x("tripId" uuid,"ownerAccountId" uuid) ON t.id=x."tripId"
  ORDER BY t.id FOR UPDATE OF t;
 END IF;
 FOR target IN
  SELECT x."tripId" AS trip_id,x."ownerAccountId" AS owner_id
  FROM jsonb_to_recordset(targets) AS x("tripId" uuid,"ownerAccountId" uuid)
  ORDER BY x."tripId"
 LOOP
  SELECT CASE
   WHEN NOT EXISTS(SELECT 1 FROM public.trips t WHERE t.id=target.trip_id) THEN 'TRIP_MISSING'
   WHEN public.trip_core_membership_management_role(target.owner_id,target.trip_id) IS DISTINCT FROM 'owner'
    THEN 'OWNER_NOT_QUALIFIED'
   WHEN EXISTS(SELECT 1 FROM public.trip_core_read_state s WHERE s.trip_id=target.trip_id) THEN 'ALREADY_INITIALIZED'
   WHEN EXISTS(SELECT 1 FROM public.trip_create_receipts r WHERE r.trip_id=target.trip_id)
     OR EXISTS(SELECT 1 FROM public.trip_core_command_receipts r WHERE r.trip_id=target.trip_id)
     OR EXISTS(SELECT 1 FROM public.trip_person_create_receipts r WHERE r.trip_id=target.trip_id)
     OR EXISTS(SELECT 1 FROM public.trip_member_claim_receipts r WHERE r.trip_id=target.trip_id)
     OR EXISTS(SELECT 1 FROM public.trip_metadata_update_receipts r WHERE r.trip_id=target.trip_id) THEN 'FORMAL_HISTORY_PRESENT'
   ELSE 'FIRST_STATE_ELIGIBLE'
  END INTO verdict;

  IF verify_only THEN
   RAISE NOTICE 'LEGACY_TRIP_STATE % %',target.trip_id,verdict;
  ELSIF verdict='FIRST_STATE_ELIGIBLE' THEN
   INSERT INTO public.trip_core_read_state(trip_id) VALUES(target.trip_id)
   ON CONFLICT (trip_id) DO NOTHING;
  ELSIF verdict<>'ALREADY_INITIALIZED' THEN
   RAISE EXCEPTION 'LEGACY_TRIP_STATE_INELIGIBLE: % %',target.trip_id,verdict;
  END IF;
 END LOOP;
END $bootstrap$;
