-- Disposable-only source candidate, not an authorized Hosted installation.
-- Root1 role helper and current Claim dispatcher must already exist.
BEGIN;
DO $patch$
DECLARE body text; anchor text; delta text;
BEGIN
 IF current_setting('otr.auth.organizer_fixture',true) IS DISTINCT FROM 'DISPOSABLE'
 THEN RAISE EXCEPTION 'AUTH_ORGANIZER_DISPOSABLE_FIXTURE_REQUIRED'; END IF;
 IF to_regprocedure('public.trip_core_membership_management_role(uuid,uuid)') IS NULL
 THEN RAISE EXCEPTION 'R03_ROLE_AUTHORITY_REQUIRED'; END IF;
 SELECT pg_get_functiondef('public.trip_member_claim_transaction(text,jsonb)'::regprocedure) INTO body;
 FOR anchor,delta IN SELECT * FROM (VALUES
 ($a$owner_id uuid; person$a$,$b$owner_id uuid; management_role text; manager boolean; person$b$),
 ($a$IF method='organizer' THEN RETURN to_jsonb(owner_id=actor);END IF;$a$,$b$management_role:=public.trip_core_membership_management_role(actor,trip);
 manager:=coalesce(management_role IN ('owner','organizer'),false);
 IF method='organizer' THEN RETURN to_jsonb(manager);END IF;$b$),
 ($a$d.target_account_id=actor AND d.approved_by=owner_id$a$,$b$d.target_account_id=actor AND d.approved_by=i.created_by$b$),
 ($a$IF owner_id<>actor OR payload->'target'$a$,$b$IF NOT manager OR payload->'target'$b$),
 ($a$(actor<>owner_id AND actor<>directed.target_account_id)$a$,$b$(NOT manager AND actor<>directed.target_account_id)$b$),
 ($a$payload->>'outcome'='ISSUED' AND actor=owner_id AND directed.status='PENDING'$a$,$b$payload->>'outcome'='ISSUED' AND manager AND directed.approved_by=actor AND invite_row.created_by=actor AND directed.status='PENDING'$b$),
 ($a$payload->>'outcome'='INVITE_REVOKED' AND actor=owner_id$a$,$b$payload->>'outcome'='INVITE_REVOKED' AND management_role='owner'$b$),
 ($a$IF owner_id<>actor THEN RAISE EXCEPTION 'MEMBER_REVOKE_DENIED'$a$,$b$IF management_role IS DISTINCT FROM 'owner' THEN RAISE EXCEPTION 'MEMBER_REVOKE_DENIED'$b$),
 ($a$directed.approved_by<>owner_id$a$,$b$directed.approved_by IS DISTINCT FROM invite_row.created_by$b$)
 ) AS changes(anchor,delta) LOOP
  IF (length(body)-length(replace(body,anchor,'')))/length(anchor)<>1
  THEN RAISE EXCEPTION 'AUTH_ORGANIZER_PREIMAGE_MISMATCH'; END IF;
  body:=replace(body,anchor,delta);
 END LOOP;
 EXECUTE body;
 SELECT pg_get_functiondef('public.trip_member_claim_read_state_allowed(uuid)'::regprocedure) INTO body;
 anchor:='d.approved_by=t.created_by';
 IF (length(body)-length(replace(body,anchor,'')))/length(anchor)<>1
 THEN RAISE EXCEPTION 'AUTH_ORGANIZER_PROOF_PREIMAGE_MISMATCH'; END IF;
 EXECUTE replace(body,anchor,'d.approved_by=i.created_by');
END $patch$;
COMMIT;
