BEGIN;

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

COMMIT;
