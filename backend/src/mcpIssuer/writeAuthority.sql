-- Candidate only. Install after the OAuth state migration and existing writer and approval identities.
BEGIN;

CREATE FUNCTION mcp_oauth_state.mcp_issuer_lock_write_binding(
  p_issuer text, p_grant_key text, p_actor uuid, p_client text, p_resource text,
  p_session uuid, p_auth_issuer text, p_auth_session uuid, p_evidence uuid, p_policy_hash text,
  p_scope text, p_authenticated_at bigint, p_login_expires_at bigint,
  p_identity_expires_at bigint, p_expires_at bigint
) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
BEGIN
  IF session_user NOT IN ('otr_trip_core_v2_gateway', 'otr_trip_metadata_gateway', 'otr_trip_create_gateway', 'otr_mcp_operation_approval_gateway', 'otr_mcp_expense_writer_gateway') THEN
    RETURN false;
  END IF;

  -- Coordinate with the issuer's revocation update through the owning transaction.
  PERFORM 1
    FROM mcp_oauth_state.grant_bindings AS b
    JOIN mcp_oauth_state.artifacts AS g
      ON g.issuer = b.issuer AND g.model = b.grant_model AND g.lookup_key = b.grant_key
   WHERE b.issuer = p_issuer AND b.grant_key = p_grant_key AND b.account_id = p_actor
     AND b.client_id = p_client AND b.resource = p_resource AND b.session_id = p_session
     AND b.auth_issuer = p_auth_issuer AND b.auth_session_id = p_auth_session
     AND b.consent_evidence_id = p_evidence AND b.policy_hash = p_policy_hash
     AND b.scope = p_scope AND b.authenticated_at_ms = p_authenticated_at
     AND b.login_expires_at_ms = p_login_expires_at AND b.identity_expires_at_ms = p_identity_expires_at
     AND b.expires_at_ms = p_expires_at AND b.expires_at_ms > extract(epoch FROM clock_timestamp()) * 1000
     AND g.revoked_at IS NULL AND g.expires_at > clock_timestamp()
   FOR SHARE OF g;
  RETURN FOUND;
END;
$function$;

REVOKE ALL ON FUNCTION mcp_oauth_state.mcp_issuer_lock_write_binding(
  text,text,uuid,text,text,uuid,text,uuid,uuid,text,text,bigint,bigint,bigint,bigint) FROM PUBLIC;
GRANT USAGE ON SCHEMA mcp_oauth_state TO otr_trip_core_v2_gateway, otr_trip_metadata_gateway, otr_trip_create_gateway, otr_mcp_operation_approval_gateway;
GRANT EXECUTE ON FUNCTION mcp_oauth_state.mcp_issuer_lock_write_binding(
  text,text,uuid,text,text,uuid,text,uuid,uuid,text,text,bigint,bigint,bigint,bigint)
TO otr_trip_core_v2_gateway, otr_trip_metadata_gateway, otr_trip_create_gateway, otr_mcp_operation_approval_gateway;

-- Used by the owning writer transaction after the OAuth Grant lock.
CREATE FUNCTION mcp_oauth_state.mcp_issuer_lock_write_consent(
  p_issuer text, p_account uuid, p_client text, p_session uuid, p_evidence uuid,
  p_policy_id text, p_policy_version text, p_policy_hash text
)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
BEGIN
  IF session_user NOT IN ('otr_trip_core_v2_gateway', 'otr_trip_metadata_gateway', 'otr_trip_create_gateway', 'otr_mcp_operation_approval_gateway', 'otr_mcp_expense_writer_gateway') THEN
    RETURN false;
  END IF;

  PERFORM c.id FROM public.otr_mcp_managed_consents AS c
  WHERE c.session_key = p_account::text || ':' || p_session::text
    AND c.oauth_session->>'issuer' = p_issuer AND c.state = 'SESSION_OPEN'
  FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;

  PERFORM c.id FROM public.otr_mcp_managed_consents AS c
  WHERE c.id = p_evidence
    AND c.oauth_session->>'issuer' = p_issuer
    AND c.oauth_session->>'accountId' = p_account::text
    AND c.oauth_session->>'clientId' = p_client
    AND c.oauth_session->>'sessionId' = p_session::text
    AND c.native_snapshot = jsonb_build_object(
      'issuer', p_issuer, 'accountId', p_account, 'clientId', p_client, 'sessionId', p_session)
    AND c.policy->>'policyId' = p_policy_id
    AND c.policy->>'policyVersion' = p_policy_version
    AND c.policy->>'policyHash' = p_policy_hash
    AND c.state = 'APPROVED' AND c.decided_at <= clock_timestamp()
    AND c.consent_expires_at > clock_timestamp()
  FOR SHARE;
  RETURN FOUND;
END;
$function$;

REVOKE ALL ON FUNCTION mcp_oauth_state.mcp_issuer_lock_write_consent(
  text,uuid,text,uuid,uuid,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION mcp_oauth_state.mcp_issuer_lock_write_consent(
  text,uuid,text,uuid,uuid,text,text,text)
TO otr_trip_core_v2_gateway, otr_trip_metadata_gateway, otr_trip_create_gateway, otr_mcp_operation_approval_gateway;

COMMIT;
