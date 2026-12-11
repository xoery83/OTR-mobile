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
    'decided_at', 'revoked_at', 'status_bearer_expires_ms'
  ];
BEGIN
  IF current_user <> 'postgres'
    OR NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_class c WHERE c.oid = consent_table
        AND c.relowner = 'postgres'::regrole AND c.relrowsecurity
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.aclexplode(c.relacl) a WHERE a.grantee <> c.relowner)
    )
    OR (SELECT array_agg(attname::text ORDER BY attnum)
        FROM pg_catalog.pg_attribute WHERE attrelid = consent_table AND attnum > 0 AND NOT attisdropped)
        IS DISTINCT FROM columns
    OR EXISTS (
      SELECT 1 FROM pg_catalog.pg_attribute a
      WHERE a.attrelid = consent_table AND a.attnum > 0 AND NOT a.attisdropped
        AND CASE WHEN a.attname = 'status_bearer_expires_ms' THEN a.attacl IS NOT NULL
          ELSE (SELECT array_agg(p.privilege_type ORDER BY p.privilege_type)
                FROM pg_catalog.aclexplode(a.attacl) p
                WHERE p.grantee = gateway AND p.grantor = 'postgres'::regrole AND NOT p.is_grantable)
                IS DISTINCT FROM ARRAY['INSERT', 'SELECT', 'UPDATE']
            OR (SELECT count(*) FROM pg_catalog.aclexplode(a.attacl)) <> 3
        END
    )
  THEN
    RAISE EXCEPTION 'Managed Consent proof rollback ACL drifted from the reviewed migration';
  END IF;
END;
$preflight$;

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
      AND pg_catalog.to_timestamp((consent.oauth_session->>'expiresAt')::double precision / 1000)
            > statement_timestamp()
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

DROP FUNCTION public.mcp_managed_observe_status_bearer(uuid,uuid,uuid,uuid,text,text,bigint);
ALTER TABLE public.otr_mcp_managed_consents DROP COLUMN status_bearer_expires_ms;
DO $restore$
DECLARE
  column_list text;
BEGIN
  SELECT string_agg(quote_ident(attname), ', ' ORDER BY attnum) INTO column_list
  FROM pg_catalog.pg_attribute
  WHERE attrelid = 'public.otr_mcp_managed_consents'::regclass
    AND attnum > 0 AND NOT attisdropped;
  EXECUTE format(
    'REVOKE SELECT (%1$s), INSERT (%1$s), UPDATE (%1$s) ON public.otr_mcp_managed_consents
       FROM otr_trip_core_v2_gateway',
    column_list
  );
  GRANT SELECT, INSERT, UPDATE ON public.otr_mcp_managed_consents TO otr_trip_core_v2_gateway;
END;
$restore$;

COMMIT;
