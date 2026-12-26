import { z } from "zod";
import {
  matchesConsentScopes,
  mcpConsentPolicyPinSchema,
  type McpConsentPolicyPin,
} from "../../../src/data/auth/mcpOAuthConsentContract";
import type { createManagedOAuthConsent } from "../auth/managedOAuthConsent";
import type { ManagedConsentQuery } from "../managedWriteAdmission";
import { McpIssuerIdentityUnavailable, type createSupabaseMcpIdentity } from "./identity";
import type { createMcpIssuerPgGrantBindings } from "./pgGrantBinding";

const hash = z.string().regex(/^[a-f0-9]{64}$/u);
const target = z.object({
  accountId: z.uuid(),
  clientId: z.uuid(),
  resource: z.url(),
  managedConsent: z.strictObject({
    evidenceId: z.uuid(),
    sessionId: z.uuid(),
    policyHash: hash,
  }),
});
const consentEvidence = z.object({
  issuer: z.url(),
  accountId: z.uuid(),
  clientId: z.uuid(),
  sessionId: z.uuid(),
  evidenceId: z.uuid(),
  policyId: z.string().min(1),
  policyVersion: z.string().min(1),
  policyHash: hash,
  expiresAt: z.number().int().positive(),
});

type AuthorityOptions = {
  issuer: string;
  authIssuer: string;
  pin: McpConsentPolicyPin;
  clientIds: readonly string[];
  readGrant: ReturnType<typeof createMcpIssuerPgGrantBindings>["readByConsent"];
  readConsent: ReturnType<typeof createManagedOAuthConsent>["readBinding"];
  checkIdentity: ReturnType<typeof createSupabaseMcpIdentity>["check"];
  now?: () => number;
};

export function createMcpIssuerL3Authority(options: AuthorityOptions) {
  const deadline = createLockedGrantDeadline(options);
  return async (...args: Parameters<typeof deadline>) => (await deadline(...args)) !== false;
}

export function createLockedGrantDeadline(options: AuthorityOptions) {
  const issuer = z.url().parse(options.issuer);
  const authIssuer = z.url().parse(options.authIssuer);
  if (issuer === authIssuer)
    throw new TypeError("MCP L3 issuer and identity issuer must differ");
  const pin = mcpConsentPolicyPinSchema.parse(options.pin);
  const clients = new Set(z.array(z.uuid()).min(1).parse(options.clientIds));
  const now = options.now ?? Date.now;

  // For DECIDE, the caller supplies the owning approval transaction so these locks
  // stay held through the first-party decision. READ can use a live snapshot.
  return async (
    input: unknown,
    signal: AbortSignal,
    transaction?: ManagedConsentQuery,
  ) => {
    signal.throwIfAborted();
    const approval = target.safeParse(input);
    if (!approval.success) return false;
    const { accountId, clientId, resource, managedConsent } = approval.data;
    if (
      !clients.has(clientId) ||
      resource !== pin.policy.resource ||
      managedConsent.policyHash !== pin.policyHash
    )
      return false;
    const { sessionId, evidenceId, policyHash } = managedConsent;
    const key = {
      issuer,
      accountId,
      clientId,
      resource,
      sessionId,
      consentEvidenceId: evidenceId,
      policyHash,
    };
    const grant = await options.readGrant(
      key,
      transaction && ((sql, args) => transaction.query(sql, args)),
    );
    signal.throwIfAborted();
    if (
      !grant ||
      Object.entries(key).some(
        ([key, expected]) => grant[key as keyof typeof grant] !== expected,
      ) ||
      grant.authIssuer !== authIssuer ||
      !matchesConsentScopes(grant.scope, pin) ||
      grant.expiresAt <= now()
    )
      return false;

    const details = consentEvidence.safeParse(
      await options.readConsent(
        { issuer, accountId, clientId, sessionId, expiresAt: grant.expiresAt },
        signal,
      ),
    );
    signal.throwIfAborted();
    if (!details.success) return false;
    const consent = details.data;
    if (
      consent.issuer !== issuer ||
      consent.accountId !== accountId ||
      consent.clientId !== clientId ||
      consent.sessionId !== sessionId ||
      consent.evidenceId !== evidenceId ||
      consent.policyHash !== policyHash ||
      consent.policyId !== pin.policy.id ||
      consent.policyVersion !== pin.policy.version ||
      consent.expiresAt <= now()
    )
      return false;

    if (transaction) {
      const locked = await transaction.query(
        "SELECT mcp_oauth_state.mcp_issuer_lock_write_consent($1,$2::uuid,$3,$4::uuid,$5::uuid,$6,$7,$8) AS allowed",
        [
          issuer,
          accountId,
          clientId,
          sessionId,
          evidenceId,
          pin.policy.id,
          pin.policy.version,
          policyHash,
        ],
      );
      signal.throwIfAborted();
      if (locked.rows.length !== 1 || locked.rows[0]?.allowed !== true) return false;
    }

    const status = await options.checkIdentity(
      {
        authIssuer,
        accountId,
        authSessionId: grant.authSessionId,
        authenticatedAt: grant.authenticatedAt,
        loginExpiresAt: grant.loginExpiresAt,
        expiresAt: grant.identityExpiresAt,
      },
      signal,
    );
    signal.throwIfAborted();
    if (status === "UNKNOWN") throw new McpIssuerIdentityUnavailable();
    const deadline = Math.min(grant.expiresAt, grant.identityExpiresAt, consent.expiresAt);
    return status === "ACTIVE" && deadline > now() ? deadline : false;
  };
}
