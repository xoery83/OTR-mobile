-- Independently verify the direct Sydney database target before running this transaction.
-- Set otr.mcp_candidate.install_scope to SYDNEY_PUBLIC_BETA_CONSENT for this session.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL row_security = off;
SET LOCAL createrole_self_grant = '';
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '10s';

DO $scope$
BEGIN
  IF current_user <> 'postgres' OR session_user <> current_user OR current_database() <> 'postgres'
     OR current_setting('server_version_num')::int / 10000 <> 17 OR pg_is_in_recovery()
     OR current_setting('otr.mcp_candidate.install_scope', true) IS DISTINCT FROM 'SYDNEY_PUBLIC_BETA_CONSENT'
     OR NOT pg_try_advisory_xact_lock(hashtextextended('otr.mcp.shared-dev.install', 0))
  THEN RAISE EXCEPTION 'MCP_SYDNEY_PUBLIC_CONSENT_TARGET'; END IF;
END
$scope$;

LOCK TABLE public.otr_mcp_managed_consents IN ACCESS EXCLUSIVE MODE NOWAIT;

DO $baseline$
DECLARE
  consent regclass := 'public.otr_mcp_managed_consents'::regclass;
BEGIN
  IF to_regrole('otr_public_beta_consent_gateway') IS NOT NULL
     OR NOT EXISTS (SELECT FROM pg_class
       WHERE oid = consent AND relowner = 'postgres'::regrole AND relrowsecurity)
     OR EXISTS (SELECT FROM pg_policy WHERE polrelid = consent
       AND (polname = 'sydney_public_beta_mcp_consent' OR 0::oid = ANY(polroles)))
     OR NOT EXISTS (SELECT FROM pg_policy WHERE polrelid = consent
       AND polname = 'shared_dev_mcp_hosted_only' AND NOT polpermissive)
     OR NOT EXISTS (SELECT FROM pg_policy WHERE polrelid = consent
       AND polname = 'shared_dev_mcp_candidate_consent' AND polcmd = '*' AND polpermissive
       AND polroles = ARRAY['otr_candidate_consent_gateway'::regrole::oid])
     OR EXISTS (SELECT FROM public.otr_mcp_managed_consents
       WHERE oauth_session->>'issuer' = 'https://mcp-auth.xoery.art')
  THEN RAISE EXCEPTION 'MCP_SYDNEY_PUBLIC_CONSENT_BASELINE'; END IF;
END
$baseline$;

CREATE ROLE otr_public_beta_consent_gateway
  NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;

GRANT USAGE ON SCHEMA public TO otr_public_beta_consent_gateway;
GRANT SELECT ON public.otr_mcp_managed_consents TO otr_public_beta_consent_gateway;
GRANT INSERT (id, session_key, secret_hash, oauth_session, native_snapshot, policy, state,
              challenge_expires_at, consent_expires_at),
      UPDATE (state, decided_at, revoked_at, consent_expires_at)
ON public.otr_mcp_managed_consents TO otr_public_beta_consent_gateway;

CREATE POLICY sydney_public_beta_mcp_consent ON public.otr_mcp_managed_consents
  FOR ALL TO otr_public_beta_consent_gateway
  USING (oauth_session->>'issuer' = 'https://mcp-auth.xoery.art')
  WITH CHECK (oauth_session->>'issuer' = 'https://mcp-auth.xoery.art');

COMMIT;
