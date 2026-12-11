-- Dormant MCP issuer state. Provision the dedicated login and its membership separately.
CREATE ROLE otr_mcp_oauth_state NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
CREATE SCHEMA mcp_oauth_state;
REVOKE ALL ON SCHEMA mcp_oauth_state FROM PUBLIC;
GRANT USAGE ON SCHEMA mcp_oauth_state TO otr_mcp_oauth_state;

CREATE TABLE mcp_oauth_state.artifacts (
  issuer text NOT NULL,
  model text NOT NULL,
  lookup_key text NOT NULL,
  grant_key text,
  uid_key text,
  user_code_key text,
  key_id text NOT NULL,
  ciphertext bytea NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  revoked_at timestamptz,
  PRIMARY KEY (issuer, model, lookup_key)
);
CREATE INDEX mcp_oauth_artifacts_grant
  ON mcp_oauth_state.artifacts (issuer, grant_key)
  WHERE grant_key IS NOT NULL;
CREATE UNIQUE INDEX mcp_oauth_artifacts_uid
  ON mcp_oauth_state.artifacts (issuer, model, uid_key)
  WHERE uid_key IS NOT NULL;
CREATE UNIQUE INDEX mcp_oauth_artifacts_user_code
  ON mcp_oauth_state.artifacts (issuer, model, user_code_key)
  WHERE user_code_key IS NOT NULL;
CREATE INDEX mcp_oauth_artifacts_expiry
  ON mcp_oauth_state.artifacts (issuer, expires_at);

ALTER TABLE mcp_oauth_state.artifacts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON mcp_oauth_state.artifacts FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON mcp_oauth_state.artifacts TO otr_mcp_oauth_state;
CREATE POLICY mcp_oauth_backend_state ON mcp_oauth_state.artifacts
  FOR ALL TO otr_mcp_oauth_state USING (true) WITH CHECK (true);

-- Protocol linkage to an existing Auth-owned Consent evidence row. No business scopes are stored.
CREATE TABLE mcp_oauth_state.grant_bindings (
  issuer text NOT NULL,
  grant_model text GENERATED ALWAYS AS ('Grant'::text) STORED,
  grant_key text NOT NULL,
  account_id uuid NOT NULL,
  client_id text NOT NULL,
  resource text NOT NULL,
  session_id uuid NOT NULL,
  auth_issuer text NOT NULL,
  auth_session_id uuid NOT NULL,
  consent_evidence_id uuid NOT NULL,
  policy_hash text NOT NULL,
  scope text NOT NULL,
  authenticated_at_ms bigint NOT NULL,
  login_expires_at_ms bigint NOT NULL,
  identity_expires_at_ms bigint NOT NULL,
  expires_at_ms bigint NOT NULL,
  CHECK (login_expires_at_ms > authenticated_at_ms AND expires_at_ms > authenticated_at_ms
    AND expires_at_ms <= identity_expires_at_ms),
  PRIMARY KEY (issuer, grant_key),
  UNIQUE (issuer, session_id),
  FOREIGN KEY (issuer, grant_model, grant_key)
    REFERENCES mcp_oauth_state.artifacts (issuer, model, lookup_key) ON DELETE CASCADE
);
ALTER TABLE mcp_oauth_state.grant_bindings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON mcp_oauth_state.grant_bindings FROM PUBLIC;
GRANT SELECT, INSERT ON mcp_oauth_state.grant_bindings TO otr_mcp_oauth_state;
CREATE POLICY mcp_oauth_backend_binding_read ON mcp_oauth_state.grant_bindings
  FOR SELECT TO otr_mcp_oauth_state USING (true);
CREATE POLICY mcp_oauth_backend_binding_insert ON mcp_oauth_state.grant_bindings
  FOR INSERT TO otr_mcp_oauth_state WITH CHECK (true);
