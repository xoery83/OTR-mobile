-- Body of the existing postgres-owned verifier. Hosted never supplies a selector.
-- Transaction-local selection comes only from the mounted candidate configuration.
DECLARE
  v_session uuid;
  v_evidence uuid;
  selector jsonb := nullif(current_setting('otr.mcp_candidate.selector', true), '')::jsonb;
  binding mcp_oauth_state.grant_bindings%ROWTYPE;
BEGIN
  IF session_user NOT IN ('otr_mcp_operation_approval_gateway','otr_trip_metadata_gateway')
    OR p_actor IS NULL OR p_client IS NULL OR jsonb_typeof(p_evidence) IS DISTINCT FROM 'object'
    OR p_evidence->>'policyHash' IS NULL OR p_evidence->>'policyHash' !~ '^[a-f0-9]{64}$'
    OR p_evidence - ARRAY['evidenceId','sessionId','policyHash'] <> '{}'::jsonb THEN
    RAISE EXCEPTION 'MANAGED_CONSENT_REQUIRED' USING ERRCODE='42501';
  END IF;
  v_session := (p_evidence->>'sessionId')::uuid;
  v_evidence := (p_evidence->>'evidenceId')::uuid;

  IF selector IS NULL THEN
    PERFORM 1 FROM public.otr_mcp_managed_consents
      WHERE session_key=p_actor::text||':'||v_session::text
        AND NOT (oauth_session ? 'issuer') AND state='SESSION_OPEN' FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'MANAGED_CONSENT_SESSION_CLOSED' USING ERRCODE='42501';
    END IF;
    PERFORM 1 FROM public.otr_mcp_managed_consents
      WHERE id=v_evidence AND state='APPROVED' AND consent_expires_at>clock_timestamp()
        AND oauth_session->>'issuer'='https://tuqigdxrvrerfewsxqgm.supabase.co/auth/v1'
        AND oauth_session->>'accountId'=p_actor::text AND oauth_session->>'clientId'=p_client::text
        AND oauth_session->>'sessionId'=v_session::text AND policy->>'policyHash'=p_evidence->>'policyHash'
      FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'MANAGED_CONSENT_REQUIRED' USING ERRCODE='42501';
    END IF;
    RETURN;
  END IF;

  -- A caller-settable GUC is never evidence of authority. Require a unique
  -- issuer/session binding and independently lock both authorities on this lease.
  SELECT b.* INTO binding FROM mcp_oauth_state.grant_bindings AS b
    WHERE b.issuer='https://mcp-issuer-dev.xoery.art' AND b.issuer=selector->>'issuer'
      AND b.resource='https://api-dev.xoery.art/mcp'
      AND b.auth_issuer='https://tuqigdxrvrerfewsxqgm.supabase.co/auth/v1'
      AND b.account_id=p_actor AND b.client_id=p_client::text
      AND jsonb_typeof(selector->'clients')='array' AND (selector->'clients') ? b.client_id
      AND b.session_id=v_session AND b.consent_evidence_id=v_evidence
      AND b.policy_hash=p_evidence->>'policyHash' AND b.policy_hash=selector->>'policyHash';
  IF NOT FOUND OR mcp_oauth_state.mcp_issuer_lock_write_binding(
      binding.issuer,binding.grant_key,p_actor,binding.client_id,binding.resource,
      v_session,binding.auth_issuer,binding.auth_session_id,v_evidence,binding.policy_hash,
      binding.scope,binding.authenticated_at_ms,binding.login_expires_at_ms,
      binding.identity_expires_at_ms,binding.expires_at_ms) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'MANAGED_CONSENT_REQUIRED' USING ERRCODE='42501';
  END IF;
  IF mcp_oauth_state.mcp_issuer_lock_write_consent(
      binding.issuer,p_actor,binding.client_id,v_session,v_evidence,
      selector->>'policyId',selector->>'policyVersion',binding.policy_hash) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'MANAGED_CONSENT_REQUIRED' USING ERRCODE='42501';
  END IF;
END
