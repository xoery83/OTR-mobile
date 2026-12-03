-- Forward install after tripClaimStableInvite.sql. Keep delivery issuer-scoped.
BEGIN;
DO $patch$
DECLARE
  routine constant regprocedure := to_regprocedure('public.trip_claim_stable_invite_snapshot(uuid,uuid)');
  source text;
  old_anchor constant text := '    -- Never announce OPEN to another issuer or render a bearer from a receipt.';
  new_anchor constant text := $anchor$    IF NOT EXISTS (
      SELECT 1 FROM public.journey_invites i
      WHERE i.id=current_link.invite_id AND i.trip_id=trip AND i.created_by=actor
    ) THEN
      RETURN response||jsonb_build_object('managementOnly',true);
    END IF;
    -- The existing delivery predicate still owns issuer credential access.$anchor$;
BEGIN
  IF current_user<>'postgres' OR NOT EXISTS (
    SELECT 1 FROM pg_proc p WHERE p.oid=routine AND p.prosecdef
      AND p.proowner='postgres'::regrole AND p.proconfig @> ARRAY['search_path=pg_catalog']
  ) THEN RAISE EXCEPTION 'GENERAL_STABLE_INVITE_MANAGER_PREIMAGE'; END IF;
  source:=pg_get_functiondef(routine);
  IF length(source)-length(replace(source,old_anchor,''))<>length(old_anchor)
    OR strpos(source,'NOT public.trip_claim_resolution_resolver(actor,trip)')=0
    OR strpos(source,'delivery:=public.trip_claim_general_invite_delivery(actor,trip,current_link.issue_operation_id)')=0
  THEN RAISE EXCEPTION 'GENERAL_STABLE_INVITE_MANAGER_PREIMAGE'; END IF;
  EXECUTE replace(source,old_anchor,new_anchor);
END
$patch$;
COMMIT;
