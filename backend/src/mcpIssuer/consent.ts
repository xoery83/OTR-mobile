import { z } from "zod";
import {
  matchesConsentScopes,
  mcpConsentPolicyPinSchema,
  type McpConsentPolicyPin,
} from "../../../src/data/auth/mcpOAuthConsentContract";
import type { createManagedOAuthConsent } from "../auth/managedOAuthConsent";
import type { ManagedConsentQuery } from "../managedWriteAdmission";

const grantBinding = z.strictObject({
  issuer: z.url(),
  resource: z.url(),
  accountId: z.uuid(),
  clientId: z.uuid(),
  grantId: z.string().min(1).max(256),
});
const grantRow = z.object({
  ...grantBinding.shape,
  consentEvidenceId: z.uuid(),
  policyHash: z.string().regex(/^[a-f0-9]{64}$/),
  sessionId: z.uuid(),
  scope: z.string().max(256),
  expiresAt: z.number().int().positive(),
});
const consentRow = z.object({
  issuer: z.url(),
  accountId: z.uuid(),
  clientId: z.uuid(),
  sessionId: z.uuid(),
  policyId: z.string().min(1),
  policyVersion: z.string().min(1),
  policyHash: z.string().regex(/^[a-f0-9]{64}$/),
  evidenceId: z.uuid(),
  expiresAt: z.number().int().positive(),
});

export type McpIssuerGrantBinding = z.infer<typeof grantBinding>;
export type McpIssuerGrantRow = z.infer<typeof grantRow>;
export type McpIssuerConsentReadGrant = (
  binding: Readonly<McpIssuerGrantBinding>,
  signal: AbortSignal,
  transaction?: ManagedConsentQuery,
) => Promise<McpIssuerGrantRow | null>;

/** OIDC ownership is checked before reading the existing Auth-owned Consent decision. */
export function createMcpIssuerConsent(options: {
  issuer: string;
  pin: McpConsentPolicyPin;
  store: Pick<ReturnType<typeof createManagedOAuthConsent>, "readBinding">;
  readGrant: McpIssuerConsentReadGrant;
  now?: () => number;
}) {
  const { issuer, store, readGrant } = options;
  const pin = mcpConsentPolicyPinSchema.parse(options.pin);
  const now = options.now ?? Date.now;
  return {
    async verify(
      input: McpIssuerGrantBinding,
      signal: AbortSignal,
      transaction?: ManagedConsentQuery,
    ) {
      signal.throwIfAborted();
      const request = grantBinding.safeParse(input);
      if (
        !request.success ||
        request.data.issuer !== issuer ||
        request.data.resource !== pin.policy.resource
      )
        return null;
      const expected = Object.freeze(request.data);
      const found = await readGrant(expected, signal, transaction);
      signal.throwIfAborted();
      const grant = grantRow.safeParse(found);
      if (
        !grant.success ||
        Object.entries(expected).some(
          ([field, value]) => grant.data[field as keyof McpIssuerGrantBinding] !== value,
        ) ||
        grant.data.policyHash !== pin.policyHash ||
        !matchesConsentScopes(grant.data.scope, pin) ||
        grant.data.expiresAt <= now()
      )
        return null;

      const { accountId, clientId, sessionId, expiresAt } = grant.data;
      const raw = await store.readBinding(
        { issuer, accountId, clientId, sessionId, expiresAt },
        signal,
      );
      signal.throwIfAborted();
      const consent = consentRow.safeParse(raw);
      if (!consent.success) return null;
      const decision = consent.data;
      const effectiveExpiry = Math.min(expiresAt, decision.expiresAt);
      if (
        decision.issuer !== issuer ||
        decision.accountId !== accountId ||
        decision.clientId !== clientId ||
        decision.sessionId !== sessionId ||
        decision.policyId !== pin.policy.id ||
        decision.policyVersion !== pin.policy.version ||
        decision.policyHash !== pin.policyHash ||
        decision.evidenceId !== grant.data.consentEvidenceId ||
        effectiveExpiry <= now()
      )
        return null;

      if (transaction) {
        const locked = await transaction.query(
          "SELECT mcp_oauth_state.mcp_issuer_lock_write_consent($1,$2::uuid,$3,$4::uuid,$5::uuid,$6,$7,$8) AS allowed",
          [
            issuer,
            accountId,
            clientId,
            sessionId,
            decision.evidenceId,
            pin.policy.id,
            pin.policy.version,
            pin.policyHash,
          ],
        );
        signal.throwIfAborted();
        if (
          !z
            .array(z.object({ allowed: z.literal(true) }))
            .length(1)
            .safeParse(locked.rows).success
        )
          return null;
      }

      return {
        accountId,
        sessionId,
        evidenceId: decision.evidenceId,
        policyHash: decision.policyHash,
        expiresAt: effectiveExpiry,
        scopes: [...pin.policy.business_scopes],
      };
    },
  };
}
