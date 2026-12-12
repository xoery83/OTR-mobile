BEGIN;

CREATE TABLE mcp_oauth_state.connection_revocations (
  issuer text NOT NULL,
  account_id uuid NOT NULL,
  client_id text NOT NULL,
  resource text NOT NULL,
  generation bigint NOT NULL CHECK (generation > 0),
  revoked_at timestamptz NOT NULL,
  PRIMARY KEY (issuer, account_id, client_id, resource)
);
ALTER TABLE mcp_oauth_state.connection_revocations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON mcp_oauth_state.connection_revocations FROM PUBLIC;
GRANT SELECT ON mcp_oauth_state.connection_revocations TO otr_mcp_oauth_state;
CREATE POLICY mcp_connection_revocation_read ON mcp_oauth_state.connection_revocations
  FOR SELECT TO otr_mcp_oauth_state USING (true);

-- This runs on the issuer state transaction. The ordinary Auth session remains untouched.
CREATE FUNCTION mcp_oauth_state.mcp_revoke_connection(
  p_issuer text, p_account uuid, p_client text, p_resource text, p_policy_hash text
) RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE
  revoked_on timestamptz;
  affected_session uuid;
BEGIN
  -- Same tuple and ordering as the code exchange and browser approval.
  PERFORM pg_advisory_xact_lock(hashtextextended(
    jsonb_build_array('mcp-code-exchange', p_issuer, p_account, p_client, p_resource)::text, 0));
  revoked_on := clock_timestamp();

  INSERT INTO mcp_oauth_state.connection_revocations AS stored
    (issuer, account_id, client_id, resource, generation, revoked_at)
  VALUES (p_issuer, p_account, p_client, p_resource, 1, revoked_on)
  ON CONFLICT (issuer, account_id, client_id, resource) DO UPDATE
    SET generation = stored.generation + 1, revoked_at = EXCLUDED.revoked_at;

  -- Serialize with refresh, grant revocation, and owning business writers before changing Consent.
  PERFORM g.lookup_key FROM mcp_oauth_state.artifacts AS g
  JOIN mcp_oauth_state.grant_bindings AS b
    ON g.issuer = b.issuer AND g.model = 'Grant' AND g.lookup_key = b.grant_key
  WHERE b.issuer = p_issuer AND b.account_id = p_account AND b.client_id = p_client
    AND b.resource = p_resource
  ORDER BY g.lookup_key FOR UPDATE OF g;

  UPDATE mcp_oauth_state.artifacts AS g SET revoked_at = revoked_on
  FROM mcp_oauth_state.grant_bindings AS b
  WHERE b.issuer = p_issuer AND b.account_id = p_account AND b.client_id = p_client
    AND b.resource = p_resource AND g.issuer = b.issuer AND g.model = 'Grant'
    AND g.lookup_key = b.grant_key AND g.revoked_at IS NULL;

  DELETE FROM mcp_oauth_state.artifacts AS child USING mcp_oauth_state.grant_bindings AS b
  WHERE b.issuer = p_issuer AND b.account_id = p_account AND b.client_id = p_client
    AND b.resource = p_resource AND child.issuer = b.issuer AND child.grant_key = b.grant_key;

  -- A known Grant is the resource proof for any prior policy. An unbound challenge
  -- can use only the current pinned resource's policy and exact native snapshot.
  FOR affected_session IN
    SELECT DISTINCT (c.oauth_session->>'sessionId')::uuid
    FROM public.otr_mcp_managed_consents AS c
    WHERE c.state IN ('PENDING','APPROVED')
      AND c.oauth_session->>'issuer' = p_issuer
      AND c.oauth_session->>'accountId' = p_account::text
      AND c.oauth_session->>'clientId' = p_client
      AND pg_input_is_valid(c.oauth_session->>'sessionId', 'uuid')
      AND c.native_snapshot = jsonb_build_object('issuer', p_issuer, 'accountId', p_account,
        'clientId', p_client, 'sessionId', c.oauth_session->>'sessionId')
      AND (
        EXISTS (SELECT 1 FROM mcp_oauth_state.grant_bindings AS b
          WHERE b.issuer = p_issuer AND b.account_id = p_account AND b.client_id = p_client
            AND b.resource = p_resource AND b.session_id::text = c.oauth_session->>'sessionId'
            AND b.consent_evidence_id = c.id AND b.policy_hash = c.policy->>'policyHash')
        OR (c.policy->>'policyHash' = p_policy_hash AND NOT EXISTS (
          SELECT 1 FROM mcp_oauth_state.grant_bindings AS b
          WHERE b.issuer = p_issuer AND b.session_id::text = c.oauth_session->>'sessionId'))
      )
    ORDER BY 1
  LOOP
    -- Match the owning Auth order (session sentinel before decision row).
    UPDATE public.otr_mcp_managed_consents AS c
    SET state = 'REVOKED', decided_at = coalesce(c.decided_at, revoked_on), revoked_at = revoked_on
    WHERE c.session_key = p_account::text || ':' || affected_session::text
      AND c.oauth_session = jsonb_build_object('issuer', p_issuer, 'accountId', p_account,
        'sessionId', affected_session) AND c.state = 'SESSION_OPEN';

    UPDATE public.otr_mcp_managed_consents AS c
    SET state = 'REVOKED', decided_at = coalesce(c.decided_at, revoked_on), revoked_at = revoked_on
    WHERE c.oauth_session->>'issuer' = p_issuer
      AND c.oauth_session->>'accountId' = p_account::text
      AND c.oauth_session->>'clientId' = p_client
      AND c.oauth_session->>'sessionId' = affected_session::text
      AND c.native_snapshot = jsonb_build_object('issuer', p_issuer, 'accountId', p_account,
        'clientId', p_client, 'sessionId', affected_session)
      AND c.state IN ('PENDING','APPROVED')
      AND (c.policy->>'policyHash' = p_policy_hash OR EXISTS (
        SELECT 1 FROM mcp_oauth_state.grant_bindings AS b
        WHERE b.issuer = p_issuer AND b.account_id = p_account AND b.client_id = p_client
          AND b.resource = p_resource AND b.session_id = affected_session
          AND b.consent_evidence_id = c.id AND b.policy_hash = c.policy->>'policyHash'));
  END LOOP;
END;
$function$;

REVOKE ALL ON FUNCTION mcp_oauth_state.mcp_revoke_connection(text,uuid,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION mcp_oauth_state.mcp_revoke_connection(text,uuid,text,text,text)
  TO otr_mcp_oauth_state;

COMMIT;
