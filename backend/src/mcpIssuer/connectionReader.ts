import { z } from "zod";
import { createRequestBoundary } from "../../../src/data/api/requestBoundary";
import {
  mcpConnectionsSchema,
  type mcpConnectionStatus,
} from "../../../src/data/auth/mcpConnectionStatus";
import {
  matchesConsentScopes,
  mcpConsentPolicyPinSchema,
  type McpConsentPolicyPin,
} from "../../../src/data/auth/mcpOAuthConsentContract";

type Provider = "chatgpt" | "claude";
type Status = z.infer<typeof mcpConnectionStatus>;

const connectionScope = z.strictObject({
  issuer: z.url(),
  resource: z.url(),
  accountId: z.uuid(),
  clientId: z.uuid(),
  policyHash: z.string().regex(/^[a-f0-9]{64}$/),
});

const evidence = connectionScope.extend({
  scope: z.string().max(256),
  state: z.enum(["ACTIVE", "REVOKED", "EXPIRED"]),
  expiresAt: z.number().int().positive(),
  usableUntil: z.number().int().positive().nullable(),
});

export type McpIssuerConnectionQuery = z.infer<typeof connectionScope>;
export type McpIssuerConnectionEvidence = z.infer<typeof evidence>;
export type McpIssuerConnectionRead = (
  query: Readonly<McpIssuerConnectionQuery & { signal: AbortSignal }>,
) => Promise<McpIssuerConnectionEvidence | null>;

/**
 * The owning port reads the current grant, Consent and usability from one
 * consistent snapshot. It returns null only for authoritative absence and
 * rejects ambiguous, incomplete or unavailable snapshots. usableUntil is the
 * expiry of verified usability of this exact grant, not just a token's expiry.
 */
export function createMcpIssuerConnections(options: {
  issuer: string;
  pin: McpConsentPolicyPin;
  clients: Readonly<Partial<Record<Provider, string>>>;
  read: McpIssuerConnectionRead;
  now?: () => number;
}) {
  const issuer = connectionScope.shape.issuer.parse(options.issuer);
  const pin = mcpConsentPolicyPinSchema.parse(options.pin);
  const { chatgpt, claude } = z
    .strictObject({ chatgpt: z.uuid().optional(), claude: z.uuid().optional() })
    .parse(options.clients);
  if (chatgpt && chatgpt === claude) throw new Error("DUPLICATE_MCP_CONNECTION_CLIENT");
  const read = options.read;
  const now = options.now ?? Date.now;

  return async (accountId: string, signal: AbortSignal) => {
    connectionScope.shape.accountId.parse(accountId);
    signal.throwIfAborted();
    const boundary = createRequestBoundary(10000, signal);
    const lookup = async (clientId: string | undefined) => {
      if (!clientId) return "UNAVAILABLE" as const;
      const scope = {
        issuer,
        resource: pin.policy.resource,
        accountId,
        clientId,
        policyHash: pin.policyHash,
      };
      try {
        const row = await boundary.run(() =>
          read(Object.freeze({ ...scope, signal: boundary.signal })),
        );
        if (row === null) return "NOT_CONNECTED" as const;
        const parsed = evidence.safeParse(row);
        if (
          !parsed.success ||
          parsed.data.issuer !== scope.issuer ||
          parsed.data.resource !== scope.resource ||
          parsed.data.accountId !== scope.accountId ||
          parsed.data.clientId !== scope.clientId ||
          parsed.data.policyHash !== scope.policyHash ||
          !matchesConsentScopes(parsed.data.scope, pin)
        )
          return "UNKNOWN" as const;

        return parsed.data;
      } catch {
        return "UNKNOWN" as const;
      }
    };
    const project = (
      row: Awaited<ReturnType<typeof lookup>>,
      current: number,
    ): Status => {
      if (typeof row === "string") return row;
      if (row.state === "REVOKED") return "REVOKED";
      if (row.state === "EXPIRED" || row.expiresAt <= current) return "EXPIRED";
      return row.usableUntil !== null &&
        row.usableUntil <= row.expiresAt &&
        row.usableUntil > current
        ? "CONNECTED"
        : "UNKNOWN";
    };
    try {
      const [chatgptProof, claudeProof] = await Promise.all([
        lookup(chatgpt),
        lookup(claude),
      ]);
      signal.throwIfAborted();
      const current = now();
      return mcpConnectionsSchema.parse({
        accountId,
        providers: {
          chatgpt: project(chatgptProof, current),
          claude: project(claudeProof, current),
        },
      });
    } finally {
      boundary.close();
    }
  };
}
