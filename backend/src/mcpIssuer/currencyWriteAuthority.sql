-- Candidate only. Install after the private approval journal and issuer write locks.
BEGIN;

-- The existing audit row is the recovery point if the candidate stops after commit.
ALTER TABLE public.ledger_journey_currency_changes
  ADD COLUMN mcp_followup_pending boolean NOT NULL DEFAULT false;
CREATE INDEX ledger_journey_currency_changes_mcp_followup
  ON public.ledger_journey_currency_changes (id) WHERE mcp_followup_pending;
CREATE FUNCTION public.ledger_acknowledge_mcp_currency_followup(p_change uuid, p_current_owner uuid)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $currency_followup$
BEGIN
  -- The worker uses the currently linked owner for the existing FX and Review ACLs.
  PERFORM 1 FROM public.ledger_journey_currency_changes c
    JOIN public.journey_members m ON m.trip_id = c.journey_id
    WHERE c.id = p_change AND m.user_id = p_current_owner
      AND m.status = 'linked' AND m.role = 'owner' FOR SHARE OF m;
  IF NOT FOUND THEN RETURN 'OWNER_CHANGED'; END IF;

  UPDATE public.ledger_journey_currency_changes SET mcp_followup_pending = false
    WHERE id = p_change AND mcp_followup_pending;
  IF FOUND THEN RETURN 'ACKNOWLEDGED'; END IF;
  IF EXISTS (SELECT 1 FROM public.ledger_journey_currency_changes
    WHERE id = p_change AND NOT mcp_followup_pending) THEN
    RETURN 'ALREADY_ACKNOWLEDGED';
  END IF;
  RETURN 'MISSING';
END;
$currency_followup$;
REVOKE ALL ON FUNCTION public.ledger_acknowledge_mcp_currency_followup(uuid,uuid)
  FROM PUBLIC,anon,authenticated,otr_mcp_expense_writer_gateway,otr_mcp_operation_approval_gateway;
GRANT EXECUTE ON FUNCTION public.ledger_acknowledge_mcp_currency_followup(uuid,uuid) TO service_role;

CREATE FUNCTION mcp_oauth_state.mcp_issuer_commit_approved_journey_currency(
  p_session uuid, p_actor uuid, p_client uuid, p_trip uuid, p_operation uuid, p_request jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $currency_writer$
DECLARE
  expected_issuer CONSTANT text := 'https://mcp-auth.xoery.art';
  expected_resource CONSTANT text := 'https://mcp.xoery.art/mcp';
  binding mcp_oauth_state.grant_bindings%rowtype;
  policy jsonb;
  approval public.mcp_operation_approval_contexts%rowtype;
  receipt jsonb;
BEGIN
  IF session_user <> 'otr_mcp_expense_writer_gateway'
     OR current_setting('otr.mcp_beta.risk_enabled', true) IS DISTINCT FROM 'on'
     OR current_setting('otr.mcp_beta.resource', true) IS DISTINCT FROM expected_resource
     OR p_operation IS NULL OR jsonb_typeof(p_request) IS DISTINCT FROM 'object'
  THEN
    RAISE EXCEPTION 'OPERATION_APPROVAL_CLOSED' USING ERRCODE = '42501';
  END IF;
  IF NOT COALESCE(has_function_privilege('service_role', to_regprocedure(
        'public.ledger_acknowledge_mcp_currency_followup(uuid,uuid)'), 'EXECUTE'), false)
     OR NOT COALESCE(has_function_privilege('service_role', to_regprocedure(
        'public.reconcile_ledger_deterministic_review(uuid,jsonb,jsonb,jsonb)'), 'EXECUTE'), false)
     OR NOT has_column_privilege('service_role', 'public.ledger_journey_currency_changes',
        'mcp_followup_pending', 'SELECT')
  THEN
    RAISE EXCEPTION 'MCP_CURRENCY_FOLLOWUP_NOT_READY' USING ERRCODE = '55000';
  END IF;


  SELECT b.* INTO binding FROM mcp_oauth_state.grant_bindings b
    WHERE b.issuer = expected_issuer AND b.session_id = p_session AND b.account_id = p_actor
      AND b.client_id = p_client::text AND b.resource = expected_resource;
  IF NOT FOUND OR NOT mcp_oauth_state.mcp_issuer_lock_write_binding(
    expected_issuer, binding.grant_key, p_actor, p_client::text, expected_resource,
    binding.session_id, binding.auth_issuer, binding.auth_session_id, binding.consent_evidence_id,
    binding.policy_hash, binding.scope, binding.authenticated_at_ms, binding.login_expires_at_ms,
    binding.identity_expires_at_ms, binding.expires_at_ms
  ) THEN
    RAISE EXCEPTION 'OPERATION_APPROVAL_GRANT_CLOSED' USING ERRCODE = '42501';
  END IF;
  SELECT c.policy INTO policy FROM public.otr_mcp_managed_consents c WHERE c.id = binding.consent_evidence_id;
  IF NOT FOUND OR NOT mcp_oauth_state.mcp_issuer_lock_write_consent(
    expected_issuer, p_actor, p_client::text, binding.session_id, binding.consent_evidence_id,
    policy->>'policyId', policy->>'policyVersion', binding.policy_hash
  ) THEN
    RAISE EXCEPTION 'OPERATION_APPROVAL_CONSENT_CLOSED' USING ERRCODE = '42501';
  END IF;

  -- Coordinate with PREPARE and DECIDE before the owning Ledger commit.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_operation::text, 19));
  SELECT a.* INTO approval FROM public.mcp_operation_approval_contexts a
    WHERE a.operation_id = p_operation AND a.actor_id = p_actor AND a.resource = expected_resource
      AND a.context#>>'{call,capabilityId}' = 'otr.trip.currency.update'
    ORDER BY a.created_at DESC, a.id DESC LIMIT 1 FOR SHARE;
  IF NOT FOUND OR approval.actor_id IS DISTINCT FROM p_actor
     OR approval.client_id IS DISTINCT FROM p_client
     OR approval.resource IS DISTINCT FROM expected_resource
     OR approval.trip_id IS DISTINCT FROM p_trip
     OR approval.context#>'{call,request}' IS DISTINCT FROM p_request
     OR approval.context->'managedConsent' IS DISTINCT FROM jsonb_build_object(
       'evidenceId', binding.consent_evidence_id, 'sessionId', binding.session_id, 'policyHash', binding.policy_hash
     )
  THEN
    RAISE EXCEPTION 'OPERATION_APPROVAL_BINDING_CHANGED' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.trips t WHERE t.id = p_trip AND t.lifecycle_state = 'ACTIVE' FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'OPERATION_APPROVAL_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.journey_members m
    WHERE m.trip_id = p_trip AND m.user_id = p_actor AND m.status = 'linked' AND m.role = 'owner' FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'OPERATION_APPROVAL_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  -- Do not admit an expired decision after waiting on an unrelated Ledger writer.
  PERFORM 1 FROM public.ledger_settings s WHERE s.journey_id = p_trip FOR UPDATE;
  PERFORM 1 FROM public.mcp_operation_approval_decisions d
    WHERE d.approval_id = approval.id AND d.actor_id = p_actor
      AND d.decision AND d.expires_at > clock_timestamp();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'OPERATION_APPROVAL_NOT_APPROVED' USING ERRCODE = '42501';
  END IF;

  receipt := public.ledger_commit_journey_currency(
    p_actor, p_trip, p_request->>'proposedCurrency', (p_request->>'baseSettingsRevision')::bigint,
    p_request->>'previewDigest', p_operation::text
  );
  IF (receipt->>'idempotentReplay')::boolean IS DISTINCT FROM true THEN
    UPDATE public.ledger_journey_currency_changes
      SET mcp_followup_pending = true
      WHERE id = (receipt->>'changeId')::uuid AND journey_id = p_trip;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'MCP_CURRENCY_FOLLOWUP_AUDIT_MISSING';
    END IF;
  END IF;
  RETURN receipt;
END;
$currency_writer$;
REVOKE ALL ON FUNCTION mcp_oauth_state.mcp_issuer_commit_approved_journey_currency(uuid,uuid,uuid,uuid,uuid,jsonb)
  FROM PUBLIC,anon,authenticated,service_role,otr_mcp_operation_approval_gateway;
GRANT EXECUTE ON FUNCTION mcp_oauth_state.mcp_issuer_commit_approved_journey_currency(uuid,uuid,uuid,uuid,uuid,jsonb)
  TO otr_mcp_expense_writer_gateway;

COMMIT;
