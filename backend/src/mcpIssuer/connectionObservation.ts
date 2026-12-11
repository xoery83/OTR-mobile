import { z } from "zod";
import type { McpConsentPolicyPin } from "../../../src/data/auth/mcpOAuthConsentContract";
import {
  createMcpIssuerConnections,
  type McpIssuerConnectionRead,
} from "./connectionReader";

const millis = z.number().int().positive();
const proofSchema = z.strictObject({
  accountId: z.uuid(),
  clientId: z.uuid(),
  resource: z.url(),
  sessionId: z.uuid(),
  evidenceId: z.uuid(),
  policyHash: z.string().regex(/^[a-f0-9]{64}$/),
  tokenId: z.string().min(1).max(512),
  expiresAt: millis,
});
const row = z.strictObject({
  scope: z.string().max(256),
  state: z.enum(["ACTIVE", "EXPIRED", "REVOKED"]),
  expiresAt: z.coerce.number().int().positive(),
  usableUntil: z.coerce.number().int().positive().nullable(),
});
export type McpIssuerObservedRead = Readonly<z.infer<typeof proofSchema>>;

export function createMcpIssuerConnectionObservations(options: {
  issuer: string;
  authIssuer: string;
  pin: McpConsentPolicyPin;
  clients: Readonly<{ chatgpt?: string; claude?: string }>;
  query: (
    sql: string,
    values: string[],
    signal: AbortSignal,
  ) => Promise<{ rows: unknown[] }>;
  accessTokenKey: (opaqueTokenId: string) => string;
}) {
  const { issuer, pin, query, accessTokenKey } = options;
  const authIssuer = z.url().parse(options.authIssuer);
  if (typeof query !== "function" || typeof accessTokenKey !== "function")
    throw new Error("MCP_CONNECTION_OBSERVATION_NOT_CONFIGURED");
  const clients = { ...options.clients };
  const read: McpIssuerConnectionRead = async ({ signal, ...wanted }) => {
    signal.throwIfAborted();
    const result = await query(
      'SELECT state, scope, "expiresAt"::text, "usableUntil"::text FROM mcp_oauth_state.mcp_issuer_connection_snapshot($1,$2,$3::uuid,$4,$5,$6,$7,$8)',
      [
        wanted.issuer,
        wanted.resource,
        wanted.accountId,
        wanted.clientId,
        pin.policy.id,
        pin.policy.version,
        wanted.policyHash,
        authIssuer,
      ],
      signal,
    );
    signal.throwIfAborted();
    if (result.rows.length === 0) return null;
    if (result.rows.length !== 1) throw Error("MCP_CONNECTION_SNAPSHOT_AMBIGUOUS");
    return { ...wanted, ...row.parse(result.rows[0]) };
  };
  const readConnections = createMcpIssuerConnections({ issuer, pin, clients, read });

  return {
    readConnections,
    async observe(input: McpIssuerObservedRead, signal: AbortSignal) {
      signal.throwIfAborted();
      const proof = proofSchema.parse(input);
      if (
        proof.expiresAt <= Date.now() ||
        proof.resource !== pin.policy.resource ||
        proof.policyHash !== pin.policyHash ||
        (proof.clientId !== clients.chatgpt && proof.clientId !== clients.claude)
      )
        return;
      const lookupKey = z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .parse(accessTokenKey(proof.tokenId));
      await query(
        `INSERT INTO mcp_oauth_state.grant_observations AS observed (issuer, grant_key, access_key, usable_until)
         SELECT b.issuer, b.grant_key, a.lookup_key, least(a.expires_at,
           to_timestamp(b.expires_at_ms::double precision / 1000),
           to_timestamp($9::double precision / 1000))
         FROM mcp_oauth_state.grant_bindings AS b
         JOIN mcp_oauth_state.artifacts AS g
           ON g.issuer = b.issuer AND g.model = 'Grant' AND g.lookup_key = b.grant_key
             AND g.revoked_at IS NULL AND g.expires_at > statement_timestamp()
         JOIN mcp_oauth_state.artifacts AS a
           ON a.issuer = b.issuer AND a.grant_key = b.grant_key AND a.model = 'AccessToken'
             AND a.lookup_key = $8 AND a.revoked_at IS NULL AND a.expires_at > statement_timestamp()
         WHERE b.issuer = $1 AND b.resource = $2 AND b.account_id = $3::uuid AND b.client_id = $4
           AND b.session_id = $5::uuid AND b.consent_evidence_id = $6::uuid AND b.policy_hash = $7
           AND least(b.expires_at_ms, $9::bigint) > extract(epoch FROM statement_timestamp()) * 1000
         ON CONFLICT (issuer, grant_key) DO UPDATE
           SET access_key = excluded.access_key, usable_until = excluded.usable_until
           WHERE observed.usable_until < excluded.usable_until`,
        [
          issuer,
          proof.resource,
          proof.accountId,
          proof.clientId,
          proof.sessionId,
          proof.evidenceId,
          proof.policyHash,
          lookupKey,
          String(proof.expiresAt),
        ],
        signal,
      );
    },
  };
}
