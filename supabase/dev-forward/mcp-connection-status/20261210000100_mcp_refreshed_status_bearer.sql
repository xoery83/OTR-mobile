-- Candidate only. Preserve access to the existing approval columns while isolating the new proof.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '10s';
LOCK TABLE public.otr_mcp_managed_consents IN ACCESS EXCLUSIVE MODE;

DO $preflight$
DECLARE
  consent_table regclass := 'public.otr_mcp_managed_consents'::regclass;
  gateway oid := 'otr_trip_core_v2_gateway'::regrole;
  columns text[] := ARRAY[
    'id', 'session_key', 'secret_hash', 'oauth_session', 'native_snapshot',
    'policy', 'state', 'created_at', 'challenge_expires_at', 'consent_expires_at',
    'decided_at', 'revoked_at'
  ];
  column_list text := array_to_string(columns, ', ');
BEGIN
  IF current_user <> 'postgres'
    OR NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_class
      WHERE oid = consent_table AND relowner = 'postgres'::regrole AND relrowsecurity
    )
    OR pg_catalog.has_table_privilege('otr_trip_core_v2_gateway', 'auth.sessions', 'SELECT')
    OR NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_proc
      WHERE oid = pg_catalog.to_regprocedure(
        'public.mcp_managed_connection_is_current(uuid,uuid,text,text,timestamptz)'
      )
      AND pg_catalog.pg_get_userbyid(proowner) = 'postgres'
      AND prosecdef
    )
  THEN
    RAISE EXCEPTION 'Managed connection status baseline is unavailable or not owned by postgres';
  END IF;
  IF (SELECT array_agg(attname::text ORDER BY attnum)
      FROM pg_catalog.pg_attribute WHERE attrelid = consent_table AND attnum > 0 AND NOT attisdropped)
      IS DISTINCT FROM columns
    OR EXISTS (
      SELECT 1 FROM pg_catalog.pg_attribute
      WHERE attrelid = consent_table AND attnum > 0 AND NOT attisdropped AND attacl IS NOT NULL
    )
    OR (SELECT array_agg(a.privilege_type ORDER BY a.privilege_type)
        FROM pg_catalog.pg_class c CROSS JOIN LATERAL pg_catalog.aclexplode(c.relacl) a
        WHERE c.oid = consent_table AND a.grantee <> c.relowner)
        IS DISTINCT FROM ARRAY['INSERT', 'SELECT', 'UPDATE']
    OR EXISTS (
      SELECT 1 FROM pg_catalog.pg_class c CROSS JOIN LATERAL pg_catalog.aclexplode(c.relacl) a
      WHERE c.oid = consent_table AND a.grantee <> c.relowner
        AND (a.grantee <> gateway OR a.grantor <> c.relowner OR a.is_grantable)
    )
  THEN
    RAISE EXCEPTION 'Managed Consent shape or gateway privileges drifted from the reviewed baseline';
  END IF;

  -- Table-level REVOKE also removes matching column grants.
  REVOKE SELECT, INSERT, UPDATE ON public.otr_mcp_managed_consents FROM otr_trip_core_v2_gateway;
  EXECUTE format(
    'GRANT SELECT (%1$s), INSERT (%1$s), UPDATE (%1$s) ON %2$s TO otr_trip_core_v2_gateway',
    column_list, consent_table
  );
  IF pg_catalog.has_table_privilege(gateway, consent_table, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES')
  THEN
    RAISE EXCEPTION 'Unexpected inherited table-wide gateway privilege';
  END IF;
END;
$preflight$;

ALTER TABLE public.otr_mcp_managed_consents
  ADD COLUMN status_bearer_expires_ms bigint CHECK (status_bearer_expires_ms > 0);

-- This function receives only the owning gateway's already verified bearer expiry.
CREATE FUNCTION public.mcp_managed_observe_status_bearer(
  p_evidence uuid, p_actor uuid, p_client uuid, p_session uuid,
  p_issuer text, p_policy_hash text, p_expires_ms bigint
) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
BEGIN
  IF session_user <> 'otr_trip_core_v2_gateway'
    OR p_expires_ms IS NULL
    OR p_expires_ms <= extract(epoch FROM clock_timestamp()) * 1000
    OR p_expires_ms > 9007199254740991
  THEN
    RETURN;
  END IF;

  -- A repeated bearer should leave before contending on the session lock.
  IF NOT EXISTS (
    SELECT 1 FROM public.otr_mcp_managed_consents AS consent
    WHERE consent.id = p_evidence
      AND p_expires_ms > greatest(
        (consent.oauth_session->>'expiresAt')::bigint,
        consent.status_bearer_expires_ms
      )
  ) THEN
    RETURN;
  END IF;

  -- Take the existing session lock before the approval row, as revoke and renewal do.
  PERFORM 1 FROM public.otr_mcp_managed_consents
    WHERE session_key = p_actor::text || ':' || p_session::text
      AND state = 'SESSION_OPEN'
    FOR SHARE NOWAIT;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  UPDATE public.otr_mcp_managed_consents AS consent
  SET status_bearer_expires_ms = p_expires_ms
  WHERE consent.id = p_evidence
    AND consent.oauth_session->>'issuer' = p_issuer
    AND consent.oauth_session->>'accountId' = p_actor::text
    AND consent.oauth_session->>'clientId' = p_client::text
    AND consent.oauth_session->>'sessionId' = p_session::text
    AND consent.policy->>'policyHash' = p_policy_hash
    AND consent.state = 'APPROVED'
    AND consent.decided_at IS NOT NULL
    AND consent.consent_expires_at > clock_timestamp()
    AND p_expires_ms > extract(epoch FROM clock_timestamp()) * 1000
    AND p_expires_ms > greatest(
      (consent.oauth_session->>'expiresAt')::bigint,
      consent.status_bearer_expires_ms
    )
    AND EXISTS (
      SELECT 1 FROM auth.sessions AS session
      WHERE session.id = p_session AND session.user_id = p_actor
        AND session.oauth_client_id = p_client
        AND (session.not_after IS NULL OR session.not_after > clock_timestamp())
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.otr_mcp_managed_consents AS revoked
      WHERE revoked.session_key = p_actor::text || ':' || p_session::text
        AND revoked.state = 'REVOKED'
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.mcp_managed_observe_status_bearer(uuid,uuid,uuid,uuid,text,text,bigint)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.mcp_managed_observe_status_bearer(uuid,uuid,uuid,uuid,text,text,bigint)
  TO otr_trip_core_v2_gateway;

-- Expose a scoped boolean to the existing verified Managed gateway only.
CREATE OR REPLACE FUNCTION public.mcp_managed_connection_is_current(
  p_actor uuid, p_client uuid, p_issuer text, p_policy_hash text, p_granted_at timestamptz
) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
  SELECT session_user = 'otr_trip_core_v2_gateway' AND EXISTS (
    SELECT 1
    FROM public.otr_mcp_managed_consents AS consent
    JOIN auth.sessions AS session ON session.id = (consent.oauth_session->>'sessionId')::uuid
      AND session.user_id = p_actor AND session.oauth_client_id = p_client
    WHERE consent.oauth_session->>'issuer' = p_issuer
      AND consent.oauth_session->>'accountId' = p_actor::text
      AND consent.oauth_session->>'clientId' = p_client::text
      AND consent.policy->>'policyHash' = p_policy_hash
      AND consent.state = 'APPROVED'
      AND consent.decided_at >= p_granted_at
      AND p_granted_at <= statement_timestamp()
      AND consent.consent_expires_at > statement_timestamp()
      AND greatest((consent.oauth_session->>'expiresAt')::bigint, consent.status_bearer_expires_ms)
            > extract(epoch FROM statement_timestamp()) * 1000
      AND (session.not_after IS NULL OR session.not_after > statement_timestamp())
      AND NOT EXISTS (
        SELECT 1 FROM auth.sessions AS other_session
        WHERE other_session.user_id = p_actor
          AND other_session.oauth_client_id = p_client
          AND other_session.id <> session.id
          AND (other_session.not_after IS NULL OR other_session.not_after > statement_timestamp())
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.otr_mcp_managed_consents AS revoked
        WHERE revoked.session_key = p_actor::text || ':' || session.id::text
          AND revoked.state = 'REVOKED'
      )
  );
$function$;

REVOKE ALL ON FUNCTION public.mcp_managed_connection_is_current(uuid,uuid,text,text,timestamptz)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.mcp_managed_connection_is_current(uuid,uuid,text,text,timestamptz)
  TO otr_trip_core_v2_gateway;

COMMIT;
