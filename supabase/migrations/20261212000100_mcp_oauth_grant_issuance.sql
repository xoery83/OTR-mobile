BEGIN;

ALTER TABLE mcp_oauth_state.artifacts ADD COLUMN issued_at timestamptz;
ALTER TABLE mcp_oauth_state.artifacts ADD CONSTRAINT mcp_oauth_issuance_grant_only
  CHECK (issued_at IS NULL OR model = 'Grant');

CREATE INDEX mcp_oauth_grant_bindings_connection
  ON mcp_oauth_state.grant_bindings (issuer, account_id, client_id, resource);

COMMIT;
