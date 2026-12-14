-- Undo the dormant installation after verifying the direct Sydney database target.
-- If activated, stop the candidate and disable its login before considering removal.
-- Preserve any public Consent rows. Runtime rollback uses the separate ingress stop.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL row_security = off;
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
  gateway oid := to_regrole('otr_public_beta_consent_gateway');
  issuer text := 'https://mcp-auth.xoery.art';
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE oid = gateway
        AND NOT (rolcanlogin OR rolinherit OR rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls))
     OR EXISTS (SELECT FROM pg_stat_activity WHERE usesysid = gateway)
     OR EXISTS (SELECT FROM pg_auth_members WHERE member = gateway
          OR (roleid = gateway AND NOT (
            member = current_user::regrole::oid AND admin_option AND NOT inherit_option AND NOT set_option)))
     -- PostgreSQL 17 grants its non-superuser creator a non-inheriting ADMIN edge.
     OR (SELECT count(*) FROM pg_auth_members WHERE roleid = gateway) <>
          (SELECT CASE WHEN rolsuper THEN 0 ELSE 1 END FROM pg_roles WHERE rolname = current_user)
     OR NOT EXISTS (SELECT FROM pg_policy WHERE polrelid = consent
        AND polname = 'sydney_public_beta_mcp_consent' AND polcmd = '*' AND polpermissive
        AND polroles = ARRAY[gateway]
        AND pg_get_expr(polqual, consent) = format('((oauth_session ->> %L::text) = %L::text)', 'issuer', issuer)
        AND pg_get_expr(polwithcheck, consent) = pg_get_expr(polqual, consent))
     OR EXISTS (SELECT FROM public.otr_mcp_managed_consents WHERE oauth_session->>'issuer' = issuer)
  THEN RAISE EXCEPTION 'MCP_SYDNEY_PUBLIC_CONSENT_UNINSTALL_HOLD'; END IF;
END
$baseline$;

DROP POLICY sydney_public_beta_mcp_consent ON public.otr_mcp_managed_consents;
REVOKE INSERT (id, session_key, secret_hash, oauth_session, native_snapshot, policy, state,
               challenge_expires_at, consent_expires_at),
       UPDATE (state, decided_at, revoked_at, consent_expires_at)
ON public.otr_mcp_managed_consents FROM otr_public_beta_consent_gateway;
REVOKE SELECT ON public.otr_mcp_managed_consents FROM otr_public_beta_consent_gateway;
REVOKE USAGE ON SCHEMA public FROM otr_public_beta_consent_gateway;
DROP ROLE otr_public_beta_consent_gateway;

COMMIT;
