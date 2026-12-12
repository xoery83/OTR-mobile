-- Apply only alongside an independently approved Shared DEV provisioning operation.
-- Connect to the pinned direct target and set otr.mcp_candidate.approved_issuer
-- to the approved target issuer in the same session. Provision the scoped role
-- separately. Existing Hosted policies and Consent rows stay in place.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15s';

DO $scope$
DECLARE
  issuer text := current_setting('otr.mcp_candidate.approved_issuer', true);
  candidate oid := to_regrole('otr_candidate_consent_gateway');
BEGIN
  IF current_user <> 'postgres' OR current_database() <> 'postgres'
     OR current_setting('otr.mcp_candidate.install_scope', true) IS DISTINCT FROM 'SHARED_DEV'
     OR issuer IS NULL OR issuer !~ '^https://[a-z0-9][a-z0-9.-]*[a-z0-9]$'
     OR issuer IN ('https://api-dev.xoery.art', 'https://tuqigdxrvrerfewsxqgm.supabase.co')
     OR candidate IS NULL
     OR NOT EXISTS (SELECT FROM pg_roles WHERE oid = candidate
            AND NOT (rolsuper OR rolinherit OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication))
     OR EXISTS (SELECT FROM pg_auth_members WHERE member = candidate)
     OR NOT EXISTS (SELECT FROM pg_class WHERE oid = to_regclass('public.otr_mcp_managed_consents')
            AND relowner = 'postgres'::regrole AND relrowsecurity)
     OR EXISTS (
       SELECT FROM pg_attribute
        WHERE attrelid = to_regclass('public.otr_mcp_managed_consents')
          AND attnum > 0 AND NOT attisdropped
          AND attname NOT IN ('id','session_key','secret_hash','oauth_session','native_snapshot',
                              'policy','state','challenge_expires_at','consent_expires_at')
          AND has_column_privilege(candidate, attrelid, attnum, 'INSERT')
     )
     OR EXISTS (
       SELECT FROM pg_policy WHERE polrelid = to_regclass('public.otr_mcp_managed_consents')
           AND (polname = 'shared_dev_mcp_candidate_consent' OR polroles && ARRAY[0::oid,candidate])
     )
  THEN
    RAISE EXCEPTION 'MCP_SHARED_DEV_CONSENT_PRECONDITION';
  END IF;

  EXECUTE format(
    'CREATE POLICY shared_dev_mcp_candidate_consent ON public.otr_mcp_managed_consents
       TO otr_candidate_consent_gateway USING (oauth_session->>''issuer'' = %1$L)
       WITH CHECK (oauth_session->>''issuer'' = %1$L)',
    issuer
  );
END
$scope$;

GRANT USAGE ON SCHEMA public TO otr_candidate_consent_gateway;
GRANT SELECT ON public.otr_mcp_managed_consents TO otr_candidate_consent_gateway;
GRANT INSERT (id, session_key, secret_hash, oauth_session, native_snapshot, policy, state,
              challenge_expires_at, consent_expires_at),
      UPDATE (state, decided_at, revoked_at, consent_expires_at)
ON public.otr_mcp_managed_consents TO otr_candidate_consent_gateway;

COMMIT;
