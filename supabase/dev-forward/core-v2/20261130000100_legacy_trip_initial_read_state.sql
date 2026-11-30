-- Run in an explicit READ COMMITTED transaction. BEGIN READ ONLY prints the plan.
-- For maintenance, bind that plan hash with SET LOCAL otr.core.legacy_read_state_plan_sha256.
DO $bootstrap$
DECLARE
 verify_only boolean := current_setting('transaction_read_only')::boolean;
 expected_hash text := current_setting('otr.core.legacy_read_state_plan_sha256', true);
 eligible uuid[];
 plan_hash text;
 owner_unqualified bigint;
 history_present bigint;
 deleted_trips bigint;
 pass integer;
BEGIN
 IF session_user <> 'postgres' OR current_user <> 'postgres' THEN
  RAISE EXCEPTION 'LEGACY_TRIP_STATE_MAINTENANCE_REQUIRED' USING ERRCODE='42501';
 END IF;
 IF NOT verify_only AND (expected_hash IS NULL OR expected_hash !~ '^[0-9a-f]{64}$'
  OR current_setting('transaction_isolation')<>'read committed') THEN
  RAISE EXCEPTION 'LEGACY_TRIP_STATE_PREFLIGHT_REQUIRED';
 END IF;

 FOR pass IN 1 .. CASE WHEN verify_only THEN 1 ELSE 2 END LOOP
  WITH candidates AS (
   SELECT t.id,m.user_id AS owner_id,
    CASE
     WHEN t.lifecycle_state='DELETED' THEN 'TRIP_DELETED'
     WHEN EXISTS(SELECT 1 FROM public.trip_create_receipts r WHERE r.trip_id=t.id)
       OR EXISTS(SELECT 1 FROM public.trip_core_command_receipts r WHERE r.trip_id=t.id)
       OR EXISTS(SELECT 1 FROM public.trip_person_create_receipts r WHERE r.trip_id=t.id)
       OR EXISTS(SELECT 1 FROM public.trip_member_claim_receipts r
        WHERE r.trip_id=t.id AND r.outcome IN ('LINKED','ALREADY_LINKED')) THEN 'FORMAL_HISTORY_PRESENT'
     WHEN public.trip_core_membership_management_role(m.user_id,t.id) IS DISTINCT FROM 'owner' THEN 'OWNER_NOT_QUALIFIED'
     ELSE 'FIRST_STATE_ELIGIBLE'
    END AS verdict
   FROM public.trips t
   LEFT JOIN LATERAL (
    SELECT j.user_id FROM public.journey_members j
    WHERE j.trip_id=t.id AND j.status='linked' AND j.role='owner'
    ORDER BY j.user_id LIMIT 1
   ) m ON true
   WHERE NOT EXISTS(SELECT 1 FROM public.trip_core_read_state s WHERE s.trip_id=t.id)
  )
  SELECT coalesce(array_agg(id ORDER BY id) FILTER (WHERE verdict='FIRST_STATE_ELIGIBLE'),'{}'::uuid[]),
   encode(sha256(convert_to(coalesce(jsonb_agg(jsonb_build_array(id,owner_id) ORDER BY id)
    FILTER (WHERE verdict='FIRST_STATE_ELIGIBLE'),'[]'::jsonb)::text,'UTF8')),'hex'),
   count(*) FILTER (WHERE verdict='OWNER_NOT_QUALIFIED'),
   count(*) FILTER (WHERE verdict='FORMAL_HISTORY_PRESENT'),
   count(*) FILTER (WHERE verdict='TRIP_DELETED')
  INTO eligible,plan_hash,owner_unqualified,history_present,deleted_trips FROM candidates;

  IF verify_only THEN
   RAISE NOTICE 'LEGACY_TRIP_STATE_PLAN % eligible=% owner_unqualified=% formal_history=% deleted=%',
    plan_hash,cardinality(eligible),owner_unqualified,history_present,deleted_trips;
   RETURN;
  END IF;
  IF plan_hash IS DISTINCT FROM expected_hash THEN
   RAISE EXCEPTION 'LEGACY_TRIP_STATE_PLAN_CHANGED';
  END IF;
  IF pass=1 THEN
   -- Use the existing Trip-first lock order. Recompute under a fresh snapshot after waiting.
   PERFORM t.id FROM public.trips t WHERE t.id=ANY(eligible) ORDER BY t.id FOR UPDATE;
  END IF;
 END LOOP;

 -- Only the normal first-state defaults. A concurrent first insert keeps its epoch and revisions.
 INSERT INTO public.trip_core_read_state(trip_id) SELECT unnest(eligible)
 ON CONFLICT (trip_id) DO NOTHING;
END $bootstrap$;
