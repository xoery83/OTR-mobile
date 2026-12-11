-- Server-owned positive status evidence. No identity, scope, or Consent decision is duplicated.
CREATE TABLE mcp_oauth_state.grant_observations (
  issuer text NOT NULL,
  grant_key text NOT NULL,
  access_model text GENERATED ALWAYS AS ('AccessToken'::text) STORED,
  access_key text NOT NULL,
  usable_until timestamptz NOT NULL,
  PRIMARY KEY (issuer, grant_key),
  FOREIGN KEY (issuer, grant_key)
    REFERENCES mcp_oauth_state.grant_bindings (issuer, grant_key) ON DELETE CASCADE,
  FOREIGN KEY (issuer, access_model, access_key)
    REFERENCES mcp_oauth_state.artifacts (issuer, model, lookup_key) ON DELETE CASCADE
);
CREATE INDEX mcp_oauth_grant_binding_connection
  ON mcp_oauth_state.grant_bindings (issuer, account_id, client_id, resource);
ALTER TABLE mcp_oauth_state.grant_observations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON mcp_oauth_state.grant_observations FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON mcp_oauth_state.grant_observations TO otr_mcp_oauth_state;
CREATE POLICY mcp_oauth_backend_observation ON mcp_oauth_state.grant_observations
  FOR ALL TO otr_mcp_oauth_state USING (true) WITH CHECK (true);
