-- Installation candidate. The existing Core gateway is the only caller.
-- This function neither retains the bearer nor creates a claim-origin binding.
BEGIN;

CREATE FUNCTION public.trip_invitation_public_preview(target_trip uuid, target_invite uuid, presented_token text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $function$
DECLARE
  received record;
  now_at timestamptz := statement_timestamp();
  answer jsonb;
BEGIN
  IF session_user <> 'otr_trip_core_v2_gateway' OR target_trip IS NULL OR target_invite IS NULL
     OR presented_token IS NULL OR octet_length(presented_token) NOT BETWEEN 1 AND 4096
     OR NOT EXISTS (
       SELECT 1 FROM public.trip_claim_resolution_policy p
       WHERE p.singleton AND p.enabled AND p.trip_id IS NULL AND cardinality(p.actors)=0
         AND p.opens_at IS NULL AND p.closes_at IS NULL AND NOT p.provisional_read_enabled
     ) THEN RETURN NULL; END IF;

  SELECT i.*, s.status AS stable_status, s.effective_deadline, s.issue_operation_id AS stable_issue, purpose.issue_operation_id AS original_issue
  INTO received
  FROM public.journey_invites i
  JOIN public.trip_claim_general_invite_purposes purpose ON purpose.trip_id=i.trip_id
       AND purpose.invite_id=i.id AND purpose.issuer_account_id=i.created_by AND purpose.purpose='PERSON_CLAIM'
  JOIN public.trip_member_claim_receipts issued ON issued.operation_id=purpose.issue_operation_id
       AND issued.invite_id=i.id AND issued.trip_id=i.trip_id AND issued.actor_account_id=i.created_by
       AND issued.receipt_version=3 AND issued.outcome='GENERAL_INVITE_ISSUED'
  LEFT JOIN public.trip_claim_stable_invites s ON s.trip_id=i.trip_id AND s.invite_id=i.id
  WHERE i.id=target_invite AND i.trip_id=target_trip AND i.role='member' AND i.invited_email IS NULL
    AND extensions.digest(convert_to(i.token,'UTF8'),'sha256') =
        extensions.digest(convert_to(presented_token,'UTF8'),'sha256')
    AND issued.receipt_body->>'sourceFingerprint'=encode(extensions.digest(convert_to('otr-issued-general-source-v1'||chr(10)||jsonb_build_object(
      'tripId',target_trip,'inviteId',i.id,'issuer',i.created_by,'purpose',purpose.purpose,'role',i.role,'maxUses',i.max_uses,
      'expiresAt',to_char(i.expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      'tokenDigest',encode(extensions.digest(convert_to(i.token,'UTF8'),'sha256'),'hex')
    )::text,'UTF8'),'sha256'),'hex')
    AND NOT EXISTS (SELECT 1 FROM public.trip_directed_invite_targets d WHERE d.invite_id=i.id)
    AND public.trip_claim_resolution_resolver(i.created_by,target_trip)
    AND EXISTS (SELECT 1 FROM auth.users u WHERE u.id=i.created_by AND NOT u.is_anonymous
      AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<=now_at))
    AND EXISTS (SELECT 1 FROM public.trips t WHERE t.id=target_trip);
  IF NOT FOUND OR received.expires_at IS NULL OR NOT isfinite(received.expires_at)
     OR received.stable_status='CLOSED'
     OR (received.stable_issue IS NOT NULL AND received.stable_issue<>received.original_issue)
     THEN RETURN NULL; END IF;
  IF received.stable_status='EXPIRED' OR received.effective_deadline<=now_at
     OR received.expires_at<=now_at THEN RETURN '{"status":"EXPIRED"}'::jsonb; END IF;
  IF received.is_active IS DISTINCT FROM true OR received.used_count<0 OR
     (received.max_uses IS NOT NULL AND received.used_count>=received.max_uses) OR
     received.used_count<>(SELECT count(*) FROM public.trip_member_claim_receipts accepted
       WHERE accepted.trip_id=target_trip AND accepted.invite_id=target_invite
       AND accepted.receipt_version=2 AND accepted.outcome='LINKED')
     THEN RETURN NULL; END IF;

  SELECT jsonb_strip_nulls(jsonb_build_object(
    'status','VALID',
    'issuerName',left(nullif(btrim(p.display_name),''),150),
    'tripName',left(nullif(btrim(t.name),''),256),
    'destination',left(nullif(btrim(t.destination),''),256),
    'startDate',CASE WHEN isfinite(t.start_date) THEN to_char(t.start_date,'YYYY-MM-DD') END,
    'endDate',CASE WHEN isfinite(t.end_date) THEN to_char(t.end_date,'YYYY-MM-DD') END,
    'people',members.people, 'joined',members.joined))
  INTO answer FROM public.trips t
  LEFT JOIN public.profiles p ON p.id=received.created_by
  CROSS JOIN LATERAL (
    SELECT count(*) FILTER (WHERE m.status IN ('linked','unlinked')) AS people,
           count(*) FILTER (WHERE m.status='linked' AND m.user_id IS NOT NULL) AS joined
    FROM public.journey_members m WHERE m.trip_id=t.id
  ) members
  WHERE t.id=target_trip;
  RETURN answer;
END;
$function$;

REVOKE ALL ON FUNCTION public.trip_invitation_public_preview(uuid,uuid,text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.trip_invitation_public_preview(uuid,uuid,text)
  TO otr_trip_core_v2_gateway;

COMMIT;
