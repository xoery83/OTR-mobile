-- Auth-owned candidate. Apply after issuer state, observation, existing managed Consent and identity authority.
CREATE FUNCTION mcp_oauth_state.mcp_issuer_connection_snapshot(
  p_issuer text, p_resource text, p_account uuid, p_client text,
  p_policy_id text, p_policy_version text, p_policy_hash text, p_auth_issuer text
)
RETURNS TABLE (state text, scope text, "expiresAt" bigint, "usableUntil" bigint)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
  WITH states AS (
    SELECT
      CASE
        WHEN b.auth_issuer IS DISTINCT FROM p_auth_issuer OR b.policy_hash IS DISTINCT FROM p_policy_hash THEN 'UNKNOWN'
        WHEN g.revoked_at IS NOT NULL OR sentinel.state = 'REVOKED'
          OR consent.state = 'REVOKED' OR i.status IN ('DISABLED', 'REVOKED') THEN 'REVOKED'
        WHEN i.status = 'EXPIRED' OR g.expires_at <= statement_timestamp()
          OR b.expires_at_ms <= extract(epoch FROM statement_timestamp()) * 1000
          OR consent.state = 'EXPIRED' OR consent.consent_expires_at <= statement_timestamp()
          THEN 'EXPIRED'
        WHEN i.status = 'ACTIVE' AND sentinel.state = 'SESSION_OPEN' AND consent.state = 'APPROVED'
          AND consent.decided_at IS NOT NULL AND consent.decided_at <= statement_timestamp()
          AND consent.native_snapshot = jsonb_build_object(
            'issuer', b.issuer, 'accountId', b.account_id, 'clientId', b.client_id, 'sessionId', b.session_id
          )
          AND consent.policy->>'policyId' = p_policy_id
          AND consent.policy->>'policyVersion' = p_policy_version
          AND consent.policy->>'policyHash' = p_policy_hash THEN 'ACTIVE'
        ELSE 'UNKNOWN'
      END AS state,
      b.scope,
      least(b.expires_at_ms, floor(extract(epoch FROM g.expires_at) * 1000)::bigint,
        floor(extract(epoch FROM consent.consent_expires_at) * 1000)::bigint) AS expires_at,
      CASE WHEN a.lookup_key IS NOT NULL THEN
        floor(extract(epoch FROM least(a.expires_at, o.usable_until)) * 1000)::bigint
      END AS usable_until,
      b.authenticated_at_ms, b.policy_hash
    FROM mcp_oauth_state.grant_bindings AS b
    JOIN mcp_oauth_state.artifacts AS g
      ON g.issuer = b.issuer AND g.model = 'Grant' AND g.lookup_key = b.grant_key
    CROSS JOIN LATERAL (
      SELECT mcp_oauth_state.mcp_issuer_identity_is_current(b.account_id, b.auth_session_id) AS status
    ) AS i
    LEFT JOIN public.otr_mcp_managed_consents AS sentinel
      ON sentinel.session_key = b.account_id::text || ':' || b.session_id::text
      AND sentinel.oauth_session->>'issuer' = b.issuer
    LEFT JOIN public.otr_mcp_managed_consents AS consent
      ON consent.id = b.consent_evidence_id AND consent.oauth_session->>'issuer' = b.issuer
      AND consent.oauth_session->>'accountId' = b.account_id::text
      AND consent.oauth_session->>'clientId' = b.client_id
      AND consent.oauth_session->>'sessionId' = b.session_id::text
    LEFT JOIN mcp_oauth_state.grant_observations AS o
      ON o.issuer = b.issuer AND o.grant_key = b.grant_key
    LEFT JOIN mcp_oauth_state.artifacts AS a
      ON a.issuer = o.issuer AND a.lookup_key = o.access_key AND a.model = 'AccessToken'
      AND a.grant_key = b.grant_key AND a.revoked_at IS NULL
      AND a.expires_at > statement_timestamp() AND o.usable_until > statement_timestamp()
    WHERE b.issuer = p_issuer AND b.resource = p_resource
      AND b.account_id = p_account AND b.client_id = p_client
  ),
  eligible AS (
    SELECT x.* FROM states x
    WHERE x.policy_hash = p_policy_hash
      OR NOT EXISTS (SELECT 1 FROM states y WHERE y.policy_hash = p_policy_hash)
  ),
  connected AS (
    SELECT x.* FROM eligible AS x
    WHERE x.state = 'ACTIVE'
      AND least(x.expires_at, x.usable_until) > extract(epoch FROM statement_timestamp()) * 1000
      AND x.usable_until IS NOT NULL
    ORDER BY least(x.expires_at, x.usable_until) DESC, x.authenticated_at_ms DESC, x.scope
    LIMIT 1
  ),
  contenders AS (
    SELECT c.* FROM connected AS c
    UNION ALL
    SELECT x.*
    FROM eligible AS x
    WHERE x.state IN ('ACTIVE', 'UNKNOWN')
      AND NOT EXISTS (SELECT 1 FROM connected)
    UNION ALL
    SELECT x.*
    FROM eligible AS x
    WHERE x.state IN ('REVOKED', 'EXPIRED')
      AND NOT EXISTS (SELECT 1 FROM connected)
      AND NOT EXISTS (SELECT 1 FROM eligible AS y WHERE y.state IN ('ACTIVE', 'UNKNOWN'))
      AND x.authenticated_at_ms = (SELECT max(y.authenticated_at_ms) FROM eligible AS y)
  )
  SELECT c.state, c.scope, c.expires_at,
    CASE WHEN c.state = 'ACTIVE' AND c.usable_until IS NOT NULL
      THEN least(c.expires_at, c.usable_until)
    END
  FROM contenders c
  LIMIT 2;
$function$;
REVOKE ALL ON FUNCTION mcp_oauth_state.mcp_issuer_connection_snapshot(text,text,uuid,text,text,text,text,text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION mcp_oauth_state.mcp_issuer_connection_snapshot(text,text,uuid,text,text,text,text,text)
  TO otr_mcp_oauth_state;
