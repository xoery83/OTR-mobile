-- Run against the independently approved empty Consumer QA database on the postgres role.
-- Set the exact QA issuer with an operator-supplied session setting.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15s';

DO $scope$
DECLARE
  approved_issuer text := current_setting('otr.mcp_candidate.approved_issuer', true);
BEGIN
  IF current_user <> 'postgres'
     OR current_setting('otr.mcp_candidate.install_scope', true) IS DISTINCT FROM 'ISOLATED_CONSUMER_QA'
     OR approved_issuer IS NULL
     OR approved_issuer !~ '^https://[A-Za-z0-9][A-Za-z0-9.-]*(:[0-9]{1,5})?$'
     OR regexp_replace(lower(substring(approved_issuer from '^https://([^:]+)')), '\.$', '')
        IN ('api-dev.xoery.art', 'tuqigdxrvrerfewsxqgm.supabase.co')
     OR EXISTS (SELECT 1 FROM auth.users)
     OR EXISTS (SELECT 1 FROM public.trips)
     OR NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'mcp_oauth_state')
     OR to_regclass('public.otr_mcp_managed_consents') IS NOT NULL
     OR to_regrole('otr_candidate_consent_gateway') IS NOT NULL
  THEN
    RAISE EXCEPTION 'MCP_ISOLATED_CONSENT_PRECONDITION';
  END IF;
END
$scope$;

CREATE ROLE otr_candidate_consent_gateway
  NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION CONNECTION LIMIT 1;

CREATE TABLE public.otr_mcp_managed_consents (
  id uuid PRIMARY KEY,
  session_key text UNIQUE,
  secret_hash text NOT NULL CHECK (secret_hash ~ '^[a-f0-9]{64}$'),
  oauth_session jsonb NOT NULL CHECK (jsonb_typeof(oauth_session) = 'object'),
  native_snapshot jsonb NOT NULL CHECK (jsonb_typeof(native_snapshot) = 'object'),
  policy jsonb NOT NULL CHECK (jsonb_typeof(policy) = 'object'),
  state text NOT NULL CHECK (state IN ('SESSION_OPEN','PENDING','APPROVED','DENIED','EXPIRED','REVOKED')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  challenge_expires_at timestamptz NOT NULL,
  consent_expires_at timestamptz NOT NULL,
  decided_at timestamptz,
  revoked_at timestamptz
);

ALTER TABLE public.otr_mcp_managed_consents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.otr_mcp_managed_consents FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SCHEMA public TO otr_candidate_consent_gateway;
GRANT SELECT ON public.otr_mcp_managed_consents TO otr_candidate_consent_gateway;
GRANT INSERT (id, session_key, secret_hash, oauth_session, native_snapshot, policy, state,
              challenge_expires_at, consent_expires_at),
      UPDATE (state, decided_at, revoked_at, consent_expires_at)
ON public.otr_mcp_managed_consents TO otr_candidate_consent_gateway;

DO $policy$
BEGIN
  EXECUTE format(
    'CREATE POLICY isolated_mcp_consent ON public.otr_mcp_managed_consents TO otr_candidate_consent_gateway
         USING (oauth_session->>''issuer'' = %1$L)
    WITH CHECK (oauth_session->>''issuer'' = %1$L)',
    current_setting('otr.mcp_candidate.approved_issuer')
  );
END
$policy$;

COMMIT;
