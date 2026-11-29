-- Source candidate. Root2 must compose against the current R03 dispatcher preimage.
BEGIN;
DO $patch$
DECLARE body text; anchor text; delta text;
BEGIN
 IF current_setting('otr.auth.directed_issue_fixture',true) IS DISTINCT FROM 'DISPOSABLE'
 THEN RAISE EXCEPTION 'DIRECTED_ISSUE_DISPOSABLE_FIXTURE_REQUIRED'; END IF;
 SELECT pg_get_functiondef('public.trip_member_claim_transaction(text,jsonb)'::regprocedure) INTO body;
 IF strpos(body,$guard$IF NOT manager OR payload->'target'->>'kind' IS DISTINCT FROM 'REGISTERED_ACCOUNT'$guard$)=0
 THEN RAISE EXCEPTION 'DIRECTED_ISSUE_CURRENT_ROLE_REQUIRED'; END IF;
 anchor:=$anchor$  -- Previously linked Persons need the separate approved Reset/cutoff authority.$anchor$;
 delta:=$delta$  -- Previously linked Persons need the separate approved Reset/cutoff authority.
  IF NOT (payload ? 'expiresAt') THEN
   IF NOT FOUND OR (person.role IN ('group_member','guest')) IS NOT TRUE
   THEN RAISE EXCEPTION 'MEMBER_INVITE_DENIED' USING ERRCODE='42501'; END IF;
   -- Same recipient eligibility as the normal picker, evaluated for this exact Account.
   IF target_id=actor OR NOT EXISTS(
    SELECT 1 FROM public.journey_members mine
    JOIN public.journey_members other ON other.trip_id=mine.trip_id
    WHERE mine.user_id=actor AND mine.status='linked' AND other.user_id=target_id AND other.status='linked'
     AND NOT EXISTS(SELECT 1 FROM public.journey_removed_users r
      WHERE r.trip_id=mine.trip_id AND r.user_id IN (actor,target_id)))
   THEN RAISE EXCEPTION 'MEMBER_INVITE_TARGET_DENIED' USING ERRCODE='42501'; END IF;
   deadline:=clock_timestamp()+interval '24 hours';
  END IF;$delta$;
 IF (length(body)-length(replace(body,anchor,'')))/length(anchor)<>1
 THEN RAISE EXCEPTION 'DIRECTED_ISSUE_PREIMAGE_MISMATCH'; END IF;
 EXECUTE replace(body,anchor,delta);
END $patch$;
COMMIT;
