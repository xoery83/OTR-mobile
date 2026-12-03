-- Only before any stable invitation has committed, under the existing writer fence.
BEGIN;
LOCK TABLE public.trip_claim_stable_invites IN ACCESS EXCLUSIVE MODE;
DO $rollback$
DECLARE target record; definition text; addition constant text :=
  ' AND public.trip_claim_stable_invite_live(trip,i.id)';
BEGIN
  IF current_user<>'postgres' OR EXISTS (SELECT 1 FROM public.trip_claim_stable_invites)
  THEN RAISE EXCEPTION 'GENERAL_STABLE_INVITE_FORWARD_REPAIR_REQUIRED'; END IF;
  FOR target IN SELECT * FROM (VALUES
    ('public.trip_claim_general_invite_delivery(uuid,uuid,uuid)'),
    ('public.trip_claim_general_origin_fact(uuid,uuid,uuid)')
  ) AS targets(signature)
  LOOP
    definition:=pg_get_functiondef(target.signature::regprocedure);
    IF length(definition)-length(replace(definition,addition,''))<>length(addition)
    THEN RAISE EXCEPTION 'GENERAL_STABLE_INVITE_ROLLBACK_POSTIMAGE: %', target.signature; END IF;
    EXECUTE replace(definition,addition,'');
  END LOOP;
END
$rollback$;

DROP TRIGGER trip_claim_stable_invite_trip_dates ON public.trips;
DROP TRIGGER trip_claim_stable_invite_deactivated ON public.journey_invites;
DROP FUNCTION public.trip_claim_stable_invite_mutate(uuid,uuid,uuid,text,uuid,integer);
DROP FUNCTION public.trip_claim_stable_invite_snapshot(uuid,uuid);
DROP FUNCTION public.trip_claim_stable_invite_trip_dates();
DROP FUNCTION public.trip_claim_stable_invite_deactivated();
DROP FUNCTION public.trip_claim_stable_invite_live(uuid,uuid);
DROP FUNCTION public.trip_claim_stable_invite_deadline(date);
DROP TABLE public.trip_claim_stable_invites;
COMMIT;
