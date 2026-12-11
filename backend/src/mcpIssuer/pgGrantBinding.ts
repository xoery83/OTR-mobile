import type { QueryResultRow } from "pg";

const table = "mcp_oauth_state.grant_bindings";
const artifacts = "mcp_oauth_state.artifacts";
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const hash = /^[a-f0-9]{64}$/u;
const scopeNames = new Set(["openid", "offline_access", "email"]);
export type McpIssuerGrantKey = {
  grantId: string;
  resource: string;
  accountId: string;
  clientId: string;
};
export type McpIssuerConsentGrantKey = Omit<McpIssuerGrantKey, "grantId"> & {
  issuer: string;
  sessionId: string;
  consentEvidenceId: string;
  policyHash: string;
};
export type McpIssuerGrantBindingInput = McpIssuerGrantKey & {
  sessionId: string;
  authIssuer: string;
  authSessionId: string;
  consentEvidenceId: string;
  policyHash: string;
  scope: string;
  authenticatedAt: number;
  loginExpiresAt: number;
  identityExpiresAt: number;
  expiresAt: number;
};
export type McpIssuerGrantBinding = Readonly<
  McpIssuerGrantBindingInput & { issuer: string }
>;
export type McpIssuerGrantQuery = (
  sql: string,
  parameters: unknown[],
) => Promise<{ rows: unknown[] }>;
type Rows = Omit<
  McpIssuerGrantBindingInput,
  "grantId" | "authenticatedAt" | "loginExpiresAt" | "identityExpiresAt" | "expiresAt"
> & {
  issuer: string;
  authenticatedAt: string;
  loginExpiresAt: string;
  identityExpiresAt: string;
  expiresAt: string;
};
export type McpIssuerConsentGrant = Omit<McpIssuerGrantBinding, "grantId">;
const columns = `b.issuer, b.resource, b.account_id AS "accountId", b.client_id AS "clientId",
  b.session_id AS "sessionId", b.auth_issuer AS "authIssuer", b.auth_session_id AS "authSessionId",
  b.consent_evidence_id AS "consentEvidenceId", b.policy_hash AS "policyHash", b.scope,
  b.authenticated_at_ms::text AS "authenticatedAt", b.login_expires_at_ms::text AS "loginExpiresAt",
  b.identity_expires_at_ms::text AS "identityExpiresAt",
  b.expires_at_ms::text AS "expiresAt"`;
type Query = <T extends QueryResultRow>(
  sql: string,
  values: unknown[],
) => Promise<{
  rows: T[];
  rowCount: number | null;
}>;

export function createMcpIssuerPgGrantBindings(options: {
  issuer: string;
  grantKey: (grantId: string) => string;
  query: Query;
  transactionOpen: () => boolean;
  lockGrant: (grantKey: string) => Promise<boolean>;
  resourceForGrant: (
    grantId: string,
    resource: string,
    accountId: string,
    clientId: string,
  ) => Promise<boolean>;
}) {
  const { issuer, grantKey, query } = options;
  async function read(key: McpIssuerGrantKey, writeQuery?: McpIssuerGrantQuery) {
    if (!key.grantId || !uuid.test(key.accountId) || !key.clientId || !key.resource)
      return null;
    const result = await query<Rows>(
      `SELECT ${columns} FROM ${table} b
        JOIN ${artifacts} g ON g.issuer = b.issuer AND g.model = b.grant_model AND g.lookup_key = b.grant_key
        WHERE b.issuer = $1 AND b.grant_key = $2 AND b.account_id = $3::uuid
          AND b.client_id = $4 AND b.resource = $5
          AND g.revoked_at IS NULL AND g.expires_at > clock_timestamp()
          AND b.expires_at_ms > extract(epoch FROM clock_timestamp()) * 1000`,
      [issuer, grantKey(key.grantId), key.accountId, key.clientId, key.resource],
    );
    const row = result.rows[0];
    if (!row) return null;
    if (writeQuery && !(await lockWriteBinding(row, grantKey(key.grantId), writeQuery)))
      return null;
    return Object.freeze({ ...decodeRow(row), grantId: key.grantId });
  }

  function decodeRow(row: Rows): McpIssuerConsentGrant {
    return Object.freeze({
      ...row,
      authenticatedAt: Number(row.authenticatedAt),
      loginExpiresAt: Number(row.loginExpiresAt),
      identityExpiresAt: Number(row.identityExpiresAt),
      expiresAt: Number(row.expiresAt),
    });
  }

  async function lockWriteBinding(
    row: Rows,
    lookupKey: string,
    writeQuery: McpIssuerGrantQuery,
  ) {
    const { rows } = await writeQuery(
      `SELECT mcp_oauth_state.mcp_issuer_lock_write_binding(
        $1,$2,$3::uuid,$4,$5,$6::uuid,$7,$8::uuid,$9::uuid,$10,$11,
        $12::bigint,$13::bigint,$14::bigint,$15::bigint
      ) AS current`,
      [
        row.issuer,
        lookupKey,
        row.accountId,
        row.clientId,
        row.resource,
        row.sessionId,
        row.authIssuer,
        row.authSessionId,
        row.consentEvidenceId,
        row.policyHash,
        row.scope,
        row.authenticatedAt,
        row.loginExpiresAt,
        row.identityExpiresAt,
        row.expiresAt,
      ],
    );
    return (
      rows.length === 1 &&
      (rows[0] as { current?: unknown } | undefined)?.current === true
    );
  }

  async function readByConsent(
    key: McpIssuerConsentGrantKey,
    writeQuery?: McpIssuerGrantQuery,
  ): Promise<McpIssuerConsentGrant | null> {
    if (
      key.issuer !== issuer ||
      ![key.accountId, key.clientId, key.sessionId, key.consentEvidenceId].every((id) =>
        uuid.test(id),
      ) ||
      !key.resource ||
      !hash.test(key.policyHash)
    )
      return null;

    // A verified immutable protocol link may be read without an original bearer or plaintext Grant ID.
    const result = await query<Rows & { lookupKey: string }>(
      `SELECT ${columns}, b.grant_key AS "lookupKey" FROM ${table} b
        JOIN ${artifacts} g ON g.issuer = b.issuer AND g.model = b.grant_model AND g.lookup_key = b.grant_key
        WHERE b.issuer = $1 AND b.account_id = $2::uuid AND b.client_id = $3 AND b.resource = $4
          AND b.session_id = $5::uuid AND b.consent_evidence_id = $6::uuid AND b.policy_hash = $7
          AND g.revoked_at IS NULL AND g.expires_at > clock_timestamp()
          AND b.expires_at_ms > extract(epoch FROM clock_timestamp()) * 1000 LIMIT 2`,
      [
        key.issuer,
        key.accountId,
        key.clientId,
        key.resource,
        key.sessionId,
        key.consentEvidenceId,
        key.policyHash,
      ],
    );
    if (result.rows.length !== 1) return null;
    const { lookupKey, ...row } = result.rows[0];
    if (!hash.test(lookupKey)) return null;
    if (writeQuery && !(await lockWriteBinding(row, lookupKey, writeQuery))) return null;
    return decodeRow(row);
  }
  async function bind(input: McpIssuerGrantBindingInput) {
    if (!options.transactionOpen())
      throw Error("MCP_ISSUER_BINDING_TRANSACTION_REQUIRED");
    const scopes = input.scope.split(" ");
    if (
      !input.grantId ||
      !input.authIssuer ||
      !input.clientId ||
      !input.resource ||
      ![
        input.accountId,
        input.sessionId,
        input.authSessionId,
        input.consentEvidenceId,
      ].every((x) => uuid.test(x)) ||
      !hash.test(input.policyHash) ||
      !scopes.includes("openid") ||
      new Set(scopes).size !== scopes.length ||
      scopes.some((scope) => !scopeNames.has(scope)) ||
      ![
        input.authenticatedAt,
        input.loginExpiresAt,
        input.identityExpiresAt,
        input.expiresAt,
      ].every(Number.isSafeInteger) ||
      input.authenticatedAt <= 0 ||
      input.loginExpiresAt <= input.authenticatedAt ||
      input.identityExpiresAt <= input.authenticatedAt ||
      input.expiresAt <= Date.now() ||
      input.expiresAt <= input.authenticatedAt ||
      input.expiresAt > input.identityExpiresAt
    ) {
      throw Error("MCP_ISSUER_BINDING_INVALID");
    }
    const lookup = grantKey(input.grantId);
    if (
      !(await options.lockGrant(lookup)) ||
      !(await options.resourceForGrant(
        input.grantId,
        input.resource,
        input.accountId,
        input.clientId,
      ))
    ) {
      throw Error("MCP_ISSUER_BINDING_GRANT_MISMATCH");
    }
    await query(
      `INSERT INTO ${table} (issuer, grant_key, account_id, client_id, resource, session_id,
         auth_issuer, auth_session_id, consent_evidence_id, policy_hash, scope, authenticated_at_ms,
         login_expires_at_ms, identity_expires_at_ms, expires_at_ms)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       ON CONFLICT (issuer, grant_key) DO NOTHING`,
      [
        issuer,
        lookup,
        input.accountId,
        input.clientId,
        input.resource,
        input.sessionId,
        input.authIssuer,
        input.authSessionId,
        input.consentEvidenceId,
        input.policyHash,
        input.scope,
        input.authenticatedAt,
        input.loginExpiresAt,
        input.identityExpiresAt,
        input.expiresAt,
      ],
    );
    const stored = await read(input);
    if (
      !stored ||
      (Object.keys(input) as (keyof McpIssuerGrantBindingInput)[]).some(
        (key) => stored[key] !== input[key],
      )
    ) {
      throw Error("MCP_ISSUER_BINDING_IMMUTABLE");
    }
    return stored;
  }
  return { bind, read, readByConsent };
}
