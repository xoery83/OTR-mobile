-- Add the sender reader to the existing function without changing its OID, owner or ACL.
BEGIN;
DO $patch$
DECLARE
 body text;
 expected text := current_setting('otr.auth.directed_outgoing_preimage_sha256',true);
 anchor text := $anchor$ ELSIF method='invitation' THEN$anchor$;
 addition text := $addition$
 ELSIF method='outgoing' THEN
   DECLARE management_role text; observed_at timestamptz;
   BEGIN
     PERFORM set_config('otr.core.actor',actor::text,true),set_config('otr.core.trip',object_id::text,true);
     -- Match the owning member-claim transaction's Trip-before-actor lock order.
     IF public.trip_member_claim_transaction('lock','{}'::jsonb) IS DISTINCT FROM 'true'::jsonb THEN RETURN NULL; END IF;
     management_role := public.trip_core_membership_management_role(actor,object_id);
     IF (management_role IN ('owner','organizer')) IS NOT TRUE THEN RETURN NULL; END IF;
     identity_scope := public.trip_core_lock_actor_scope(actor,object_id);
     IF identity_scope->>'active' IS DISTINCT FROM 'true' THEN RETURN NULL; END IF;
     observed_at := clock_timestamp();
     SELECT jsonb_agg(jsonb_build_object('inviteId',q.invite_id,'personId',q.person_id,
       'status',q.status,'expiresAt',q.expires_at,'canCancel',q.can_cancel)
       ORDER BY q.expires_at DESC,q.invite_id) INTO result
     FROM (
       SELECT t.invite_id,t.person_id,i.expires_at,
         CASE WHEN t.status='PENDING' AND i.expires_at<=observed_at THEN 'EXPIRED' ELSE t.status END AS status,
         (management_role='owner' AND t.status='PENDING' AND coalesce(i.expires_at>observed_at,false)
           AND i.is_active IS FALSE AND p.status='unlinked' AND p.user_id IS NULL AND p.linked_at IS NULL) AS can_cancel
       FROM public.trip_directed_invite_targets t
       JOIN public.journey_invites i ON i.id=t.invite_id AND i.trip_id=t.trip_id AND i.created_by=t.approved_by
       JOIN public.journey_members p ON p.id=t.person_id AND p.trip_id=t.trip_id
       WHERE t.trip_id=object_id AND (management_role='owner' OR t.approved_by=actor)
       ORDER BY i.expires_at DESC,t.invite_id LIMIT 101
     ) q;
     IF jsonb_array_length(coalesce(result,'[]'::jsonb))>100
     THEN RAISE EXCEPTION 'DIRECTED_READER_PAGINATION_REQUIRED' USING ERRCODE='54000'; END IF;
     RETURN jsonb_build_object('version',1,'accountId',actor,'tripId',object_id,
       'observedAt',observed_at,'invitations',coalesce(result,'[]'::jsonb));
   END;
$addition$;
BEGIN
 body := pg_get_functiondef('public.trip_directed_invite_read(text,uuid,uuid)'::regprocedure);
 IF expected IS NULL OR encode(sha256(convert_to(body,'UTF8')),'hex') IS DISTINCT FROM expected
   OR (length(body)-length(replace(body,anchor,'')))/length(anchor)<>1
   OR strpos(body,$mode$method='outgoing'$mode$)<>0
   OR to_regprocedure('public.trip_core_membership_management_role(uuid,uuid)') IS NULL
 THEN RAISE EXCEPTION 'DIRECTED_OUTGOING_PREIMAGE_MISMATCH'; END IF;
 EXECUTE replace(body,anchor,addition || anchor);
END $patch$;
COMMIT;
