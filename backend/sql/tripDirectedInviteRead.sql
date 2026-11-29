-- Uninstalled candidate. No EXEC grant or runtime enablement is included.
-- A qualified installer must pin the existing Claim/core functions and table shapes.
BEGIN;
DO $$ BEGIN
 IF current_setting('otr.auth.directed_reader_install',true) IS DISTINCT FROM
   'REVIEWED_DIRECTED_READER_CANDIDATE_20261114'
 THEN RAISE EXCEPTION 'DIRECTED_READER_INSTALL_CLOSED'; END IF;
 IF to_regprocedure('public.trip_directed_invite_read(text,uuid,uuid)') IS NOT NULL
 THEN RAISE EXCEPTION 'DIRECTED_READER_EXPECTED_ABSENT'; END IF;
END $$;
CREATE FUNCTION public.trip_directed_invite_read(method text,actor uuid,object_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE d record; result jsonb; identity_scope jsonb;
BEGIN
 IF session_user <> 'otr_trip_core_v2_gateway' OR actor IS NULL
 THEN RAISE EXCEPTION 'DIRECTED_READER_PRINCIPAL_REQUIRED' USING ERRCODE='42501'; END IF;
 IF (method='incoming' AND object_id IS NOT NULL)
   OR (method IS DISTINCT FROM 'incoming' AND object_id IS NULL)
 THEN RAISE EXCEPTION 'DIRECTED_READER_OBJECT_INVALID' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM auth.users u WHERE u.id=actor AND u.is_anonymous IS FALSE
   AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<=statement_timestamp()))
 THEN RAISE EXCEPTION 'DIRECTED_READER_NORMAL_ACCOUNT_REQUIRED' USING ERRCODE='42501'; END IF;
 IF method='incoming' THEN
   SELECT jsonb_agg(jsonb_build_object('tripId',q.trip_id,'inviteId',q.invite_id) ORDER BY q.invite_id)
   INTO result FROM (
     SELECT t.trip_id,t.invite_id
     FROM public.trip_directed_invite_targets t
     JOIN public.journey_invites i ON i.id=t.invite_id AND i.trip_id=t.trip_id AND i.created_by=t.approved_by
     JOIN public.trips tr ON tr.id=t.trip_id
     JOIN public.journey_members p ON p.id=t.person_id AND p.trip_id=t.trip_id
     WHERE t.target_account_id=actor AND t.status='PENDING' AND i.expires_at>statement_timestamp()
       AND p.status='unlinked' AND p.user_id IS NULL AND p.linked_at IS NULL
       AND NOT EXISTS(SELECT 1 FROM public.journey_removed_users r
         WHERE r.trip_id=t.trip_id AND r.user_id=actor)
     ORDER BY t.invite_id LIMIT 101
   ) q;
   IF jsonb_array_length(coalesce(result,'[]'::jsonb))>100
   THEN RAISE EXCEPTION 'DIRECTED_READER_PAGINATION_REQUIRED' USING ERRCODE='54000'; END IF;
   RETURN jsonb_build_object('version',1,'accountId',actor,'invitations',coalesce(result,'[]'::jsonb));
 ELSIF method='recipients' THEN
   PERFORM set_config('otr.core.actor',actor::text,true),set_config('otr.core.trip',object_id::text,true);
   -- Match Claim's lock order: Trip FOR UPDATE before Core actor scope.
   IF public.trip_member_claim_transaction('organizer','{}'::jsonb) IS DISTINCT FROM 'true'::jsonb
   THEN RETURN NULL; END IF;
   identity_scope:=public.trip_core_lock_actor_scope(actor,object_id);
   IF identity_scope->>'active' IS DISTINCT FROM 'true' THEN RETURN NULL; END IF;
   -- Same current shared roster only; no profile directory or removed relationship.
   SELECT jsonb_agg(jsonb_build_object('accountId',q.user_id,'displayName',q.display_name) ORDER BY q.user_id)
   INTO result FROM (
     SELECT DISTINCT ON (other.user_id) other.user_id,other.display_name
     FROM public.journey_members mine
     JOIN public.journey_members other ON other.trip_id=mine.trip_id
     JOIN auth.users u ON u.id=other.user_id
     WHERE mine.user_id=actor AND mine.status='linked' AND other.status='linked'
       AND other.user_id<>actor AND u.is_anonymous IS FALSE AND u.deleted_at IS NULL
       AND (u.banned_until IS NULL OR u.banned_until<=statement_timestamp())
       AND NOT EXISTS(SELECT 1 FROM public.journey_removed_users r
         WHERE r.trip_id=mine.trip_id AND r.user_id IN (actor,other.user_id))
       AND NOT EXISTS(SELECT 1 FROM public.journey_removed_users r
         WHERE r.trip_id=object_id AND r.user_id=other.user_id)
       AND NOT EXISTS(SELECT 1 FROM public.journey_members existing
         WHERE existing.trip_id=object_id AND existing.user_id=other.user_id AND existing.status='linked')
     ORDER BY other.user_id,mine.trip_id,other.id
   ) q;
   IF jsonb_array_length(coalesce(result,'[]'::jsonb))>100
   THEN RAISE EXCEPTION 'DIRECTED_READER_PAGINATION_REQUIRED' USING ERRCODE='54000'; END IF;
   RETURN jsonb_build_object('version',1,'accountId',actor,'tripId',object_id,'recipients',coalesce(result,'[]'::jsonb));
 ELSIF method='invitation' THEN
   SELECT t.trip_id,t.person_id,t.status,i.expires_at,tr.name AS trip_name,p.display_name
   INTO d FROM public.trip_directed_invite_targets t
   JOIN public.journey_invites i ON i.id=t.invite_id AND i.trip_id=t.trip_id AND i.created_by=t.approved_by
   JOIN public.trips tr ON tr.id=t.trip_id
   JOIN public.journey_members p ON p.id=t.person_id AND p.trip_id=t.trip_id
   WHERE t.invite_id=object_id AND t.target_account_id=actor
     AND NOT EXISTS(SELECT 1 FROM public.journey_removed_users r WHERE r.trip_id=t.trip_id AND r.user_id=actor);
   IF NOT FOUND THEN RETURN NULL; END IF;
   RETURN jsonb_build_object('version',1,'accountId',actor,'invitation',jsonb_build_object(
     'inviteId',object_id,'tripId',d.trip_id,'personId',d.person_id,
     'tripName',d.trip_name,'personName',d.display_name,
     'status',CASE WHEN d.status='PENDING' AND d.expires_at<=statement_timestamp() THEN 'EXPIRED' ELSE d.status END,
     'expiresAt',d.expires_at));
 END IF;
 RAISE EXCEPTION 'DIRECTED_READER_METHOD_INVALID' USING ERRCODE='22023';
END $$;
REVOKE ALL ON FUNCTION public.trip_directed_invite_read(text,uuid,uuid)
 FROM PUBLIC,anon,authenticated,service_role,otr_trip_core_v2_gateway;
COMMIT;
