-- Uses the existing private approval journal. This installation gives the
-- approval gateway no authority to execute a Ledger currency change.
BEGIN;

CREATE FUNCTION public.mcp_managed_l3_trip_currency_approval(
  p_action text, p_actor uuid, p_id uuid DEFAULT NULL, p_context jsonb DEFAULT NULL,
  p_decision boolean DEFAULT NULL, p_session uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $currency_approval$
DECLARE
  approval public.mcp_operation_approval_contexts%rowtype;
  decision public.mcp_operation_approval_decisions%rowtype;
  trip public.trips%rowtype;
  original public.ledger_idempotency_keys%rowtype;
  approved_resource CONSTANT text := 'https://mcp.xoery.art/mcp';
  requested jsonb;
  preview jsonb;
  impact jsonb;
  completed boolean;
  state text;
  context_operation uuid;
  settings_revision bigint;
  payload_hash text;
BEGIN
  IF session_user <> 'otr_mcp_operation_approval_gateway'
     OR current_setting('otr.mcp_beta.risk_enabled', true) IS DISTINCT FROM 'on'
     OR current_setting('otr.mcp_beta.resource', true) IS DISTINCT FROM approved_resource
     OR p_actor IS NULL
     OR p_action IS NULL OR p_action NOT IN ('PREPARE', 'CHECK', 'READ', 'DECIDE')
  THEN
    RAISE EXCEPTION 'OPERATION_APPROVAL_CLOSED' USING ERRCODE = '42501';
  END IF;

  IF p_action IN ('PREPARE', 'CHECK') THEN
    IF jsonb_typeof(p_context) IS DISTINCT FROM 'object'
       OR p_context - ARRAY['accountId','clientId','resource','operationIds','digest','managedConsent','call'] <> '{}'::jsonb
       OR p_context->>'accountId' IS DISTINCT FROM p_actor::text
       OR p_context->>'resource' IS DISTINCT FROM approved_resource
       OR p_context->>'clientId' IS NULL
       OR COALESCE(p_context->>'digest', '') !~ '^[a-f0-9]{64}$'
       OR p_context#>>'{call,capabilityId}' IS DISTINCT FROM 'otr.trip.currency.update'
       OR p_context#>>'{call,toolName}' IS DISTINCT FROM 'update_trip_currency'
       OR p_context#>>'{call,pathParams,tripId}' IS NULL
       OR jsonb_typeof(p_context->'operationIds') IS DISTINCT FROM 'array'
    THEN
      RAISE EXCEPTION 'OPERATION_APPROVAL_CONTEXT' USING ERRCODE = '42501';
    END IF;
    IF jsonb_array_length(p_context->'operationIds') <> 1
       OR p_context#>>'{operationIds,0}' IS NULL
    THEN
      RAISE EXCEPTION 'OPERATION_APPROVAL_CONTEXT' USING ERRCODE = '42501';
    END IF;
    context_operation := (p_context#>>'{operationIds,0}')::uuid;
    PERFORM public.mcp_assert_managed_consent(p_actor, (p_context->>'clientId')::uuid, p_context->'managedConsent');
    PERFORM pg_advisory_xact_lock(hashtextextended(context_operation::text, 19));
    SELECT * INTO approval FROM public.mcp_operation_approval_contexts
      WHERE operation_id = context_operation AND actor_id = p_actor
        AND mcp_operation_approval_contexts.resource = approved_resource
        AND context#>>'{call,capabilityId}' = 'otr.trip.currency.update'
      ORDER BY created_at DESC, id DESC LIMIT 1 FOR SHARE;
    IF FOUND AND approval.context - 'currencyChange' IS DISTINCT FROM p_context THEN
      RAISE EXCEPTION 'OPERATION_APPROVAL_BINDING_CHANGED' USING ERRCODE = '23505';
    END IF;
    IF approval.id IS NULL THEN
      approval.actor_id := p_actor;
      approval.client_id := (p_context->>'clientId')::uuid;
      approval.resource := approved_resource;
      approval.trip_id := (p_context#>>'{call,pathParams,tripId}')::uuid;
      approval.operation_id := context_operation;
      approval.digest := p_context->>'digest';
      approval.context := p_context;
    END IF;
  ELSE
    IF p_id IS NULL OR p_session IS NULL THEN
      RAISE EXCEPTION 'OPERATION_APPROVAL_NORMAL_SESSION_REQUIRED' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO approval FROM public.mcp_operation_approval_contexts
      WHERE id = p_id AND actor_id = p_actor AND mcp_operation_approval_contexts.resource = approved_resource
        AND context#>>'{call,capabilityId}' = 'otr.trip.currency.update';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'OPERATION_APPROVAL_NOT_FOUND' USING ERRCODE = 'P0002';
    END IF;
    PERFORM public.mcp_assert_managed_consent(p_actor, approval.client_id, approval.context->'managedConsent');
    IF p_action = 'DECIDE' THEN
      PERFORM pg_advisory_xact_lock(hashtextextended(approval.operation_id::text, 19));
      IF EXISTS (
        SELECT 1 FROM public.mcp_operation_approval_contexts newer
          WHERE newer.operation_id = approval.operation_id AND newer.actor_id = p_actor
            AND newer.resource = approved_resource
            AND newer.context#>>'{call,capabilityId}' = 'otr.trip.currency.update'
            AND (newer.created_at, newer.id) > (approval.created_at, approval.id)
      ) THEN
        RAISE EXCEPTION 'OPERATION_APPROVAL_EXPIRED_OR_COMPLETED' USING ERRCODE = '55000';
      END IF;
    END IF;
  END IF;

  requested := approval.context#>'{call,request}';
  IF jsonb_typeof(requested) IS DISTINCT FROM 'object'
    OR requested - ARRAY['baseSettingsRevision','proposedCurrency','previewDigest'] <> '{}'::jsonb
    OR jsonb_typeof(requested->'baseSettingsRevision') IS DISTINCT FROM 'number'
    OR COALESCE(requested->>'baseSettingsRevision', '') !~ '^[1-9][0-9]{0,15}$'
    OR COALESCE(requested->>'proposedCurrency', '') !~ '^[A-Z]{3}$'
    OR COALESCE(requested->>'previewDigest', '') !~ '^[a-f0-9]{64}$'
  THEN
    RAISE EXCEPTION 'OPERATION_APPROVAL_CONTEXT' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO trip FROM public.trips WHERE id = approval.trip_id FOR SHARE;
  IF NOT FOUND OR trip.lifecycle_state IS DISTINCT FROM 'ACTIVE' THEN
    RAISE EXCEPTION 'OPERATION_APPROVAL_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.journey_members m
    WHERE m.trip_id = approval.trip_id AND m.user_id = p_actor
      AND m.status = 'linked' AND m.role = 'owner' FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'OPERATION_APPROVAL_FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  SELECT revision INTO settings_revision FROM public.ledger_settings
    WHERE journey_id = approval.trip_id FOR SHARE;
  SELECT * INTO original FROM public.ledger_idempotency_keys
    WHERE actor_user_id = p_actor AND journey_id = approval.trip_id
      AND command_type = 'CHANGE_JOURNEY_CURRENCY' AND idempotency_key = approval.operation_id::text;
  completed := FOUND;
  impact := approval.context->'currencyChange';
  IF completed THEN
    -- The owning Writer derives this exact hash from the original request.
    payload_hash := encode(sha256(convert_to(format('%s:%s:%s:%s',
      requested->>'proposedCurrency', requested->>'baseSettingsRevision',
      requested->>'previewDigest', approval.operation_id), 'UTF8')), 'hex');
    IF original.payload_hash IS DISTINCT FROM payload_hash
       OR original.response_status IS DISTINCT FROM 200 OR original.completed_at IS NULL
    THEN
      RAISE EXCEPTION 'OPERATION_APPROVAL_BINDING_CHANGED' USING ERRCODE = '23505';
    END IF;
    IF approval.id IS NULL OR impact IS NULL THEN
      RAISE EXCEPTION 'OPERATION_APPROVAL_NOT_FOUND' USING ERRCODE = 'P0002';
    END IF;
  ELSE
    IF settings_revision IS DISTINCT FROM (requested->>'baseSettingsRevision')::bigint THEN
      RAISE EXCEPTION 'OPERATION_APPROVAL_STALE_REVISION' USING ERRCODE = 'PT409';
    END IF;
    preview := public.ledger_preview_journey_currency(p_actor, approval.trip_id, requested->>'proposedCurrency');
    IF preview->>'previewDigest' IS DISTINCT FROM requested->>'previewDigest'
       OR preview->>'currentCurrency' IS NOT DISTINCT FROM requested->>'proposedCurrency'
       OR (preview->>'openSettlementCount')::integer IS DISTINCT FROM 0
       OR (preview->>'finalizedSettlementCount')::integer IS DISTINCT FROM 0
       OR (preview->>'conflictCount')::integer IS DISTINCT FROM 0
    THEN
      RAISE EXCEPTION 'OPERATION_APPROVAL_STALE_REVISION' USING ERRCODE = 'PT409';
    END IF;
    preview := jsonb_build_object(
      'currentCurrency', preview->'currentCurrency',
      'proposedCurrency', preview->'proposedCurrency',
      'settingsRevision', preview->'settingsRevision',
      'affectedExpenses', preview->'affectedExpenses',
      'expectedUnresolvedCount', preview->'expectedUnresolvedCount'
    );
    IF approval.id IS NOT NULL AND impact IS DISTINCT FROM preview THEN
      RAISE EXCEPTION 'OPERATION_APPROVAL_STALE_REVISION' USING ERRCODE = 'PT409';
    END IF;
    impact := preview;
  END IF;

  IF approval.id IS NOT NULL THEN
    SELECT * INTO decision FROM public.mcp_operation_approval_decisions WHERE approval_id = approval.id;
  END IF;
  IF p_action = 'PREPARE' AND NOT completed AND decision.decision IS DISTINCT FROM false
     AND (approval.id IS NULL
          OR (decision.approval_id IS NULL AND approval.expires_at <= clock_timestamp())
          OR (decision.decision AND decision.expires_at <= clock_timestamp()))
  THEN
    INSERT INTO public.mcp_operation_approval_contexts
      (actor_id,client_id,resource,trip_id,operation_id,digest,context)
    VALUES
      (approval.actor_id,approval.client_id,approval.resource,approval.trip_id,
       approval.operation_id,approval.digest,approval.context || jsonb_build_object('currencyChange', impact))
    RETURNING * INTO approval;
    decision := NULL;
  END IF;

  IF p_action = 'DECIDE' THEN
    IF completed OR p_decision IS NULL OR approval.expires_at <= clock_timestamp()
       OR (decision.approval_id IS NOT NULL AND decision.expires_at <= clock_timestamp())
    THEN
      RAISE EXCEPTION 'OPERATION_APPROVAL_EXPIRED_OR_COMPLETED' USING ERRCODE = '55000';
    END IF;
    INSERT INTO public.mcp_operation_approval_decisions (approval_id,actor_id,normal_session_id,decision)
      VALUES (approval.id,p_actor,p_session,p_decision) ON CONFLICT (approval_id) DO NOTHING;
    SELECT * INTO decision FROM public.mcp_operation_approval_decisions WHERE approval_id = approval.id;
    IF decision.decision IS DISTINCT FROM p_decision OR decision.normal_session_id IS DISTINCT FROM p_session THEN
      RAISE EXCEPTION 'OPERATION_APPROVAL_DECISION_FINAL' USING ERRCODE = '23505';
    END IF;
  END IF;
  state := CASE
    WHEN approval.id IS NULL THEN 'MISSING'
    WHEN NOT decision.decision THEN 'DECLINED'
    WHEN decision.decision AND decision.expires_at > clock_timestamp() THEN 'APPROVED'
    WHEN decision.approval_id IS NOT NULL OR approval.expires_at <= clock_timestamp() THEN 'EXPIRED'
    ELSE 'PENDING' END;
  RETURN jsonb_build_object(
    'kind','TRIP_CURRENCY','targetName',trip.name,'currencyChange',impact,'id',approval.id,'state',state,
    'accountId',approval.actor_id,'clientId',approval.client_id,'clientName','OTR MCP',
    'managedConsent',approval.context->'managedConsent','resource',approval.resource,
    'tripId',approval.trip_id,'operationId',approval.operation_id,'digest',approval.digest,
    'call',approval.context->'call','completed',completed,
    'expiresAt',CASE WHEN decision.decision THEN decision.expires_at ELSE approval.expires_at END,
    'decisionAt',decision.decided_at,'normalSessionId',decision.normal_session_id
  );
END;
$currency_approval$;
REVOKE ALL ON FUNCTION public.mcp_managed_l3_trip_currency_approval(text,uuid,uuid,jsonb,boolean,uuid)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.mcp_managed_l3_trip_currency_approval(text,uuid,uuid,jsonb,boolean,uuid)
  TO otr_mcp_operation_approval_gateway;

COMMIT;
