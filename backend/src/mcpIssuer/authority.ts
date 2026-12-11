import type { McpIssuerGrantBinding, McpIssuerGrantRow } from "./consent";
import {
  McpIssuerIdentityUnavailable,
  type McpIssuerIdentityBinding,
  type McpIssuerIdentityStatus,
} from "./identity";
import type { ManagedConsentQuery } from "../managedWriteAdmission";

export type IssuerAuthorityRow = McpIssuerGrantRow & {
  authIssuer: string;
  authSessionId: string;
  authenticatedAt: number;
  loginExpiresAt: number;
  identityExpiresAt: number;
};

type ActiveConsent = {
  accountId: string;
  sessionId: string;
  expiresAt: number;
  policyHash: string;
  evidenceId: string;
  scopes: readonly string[];
};

export function createMcpIssuerAuthority(options: {
  read: (
    binding: McpIssuerGrantBinding,
    signal: AbortSignal,
    query?: ManagedConsentQuery,
  ) => Promise<IssuerAuthorityRow | null>;
  verifyConsent: (
    binding: McpIssuerGrantBinding,
    signal: AbortSignal,
    query?: ManagedConsentQuery,
  ) => Promise<ActiveConsent | null>;
  checkIdentity: (
    identity: McpIssuerIdentityBinding,
    signal: AbortSignal,
  ) => Promise<McpIssuerIdentityStatus>;
  now?: () => number;
}) {
  const now = options.now ?? Date.now;
  return async (
    binding: McpIssuerGrantBinding,
    signal: AbortSignal,
    transaction?: ManagedConsentQuery,
  ): Promise<ActiveConsent | null> => {
    const row = await options.read(binding, signal, transaction);
    if (
      !row ||
      row.issuer !== binding.issuer ||
      row.clientId !== binding.clientId ||
      row.accountId !== binding.accountId ||
      row.resource !== binding.resource ||
      row.grantId !== binding.grantId ||
      row.expiresAt <= now()
    )
      return null;

    const status = await options.checkIdentity(
      {
        authIssuer: row.authIssuer,
        authSessionId: row.authSessionId,
        accountId: row.accountId,
        authenticatedAt: row.authenticatedAt,
        loginExpiresAt: row.loginExpiresAt,
        expiresAt: row.identityExpiresAt,
      },
      signal,
    );
    if (status === "UNKNOWN") throw new McpIssuerIdentityUnavailable();
    if (status !== "ACTIVE") return null;

    const consent = await options.verifyConsent(binding, signal, transaction);
    if (
      !consent ||
      consent.accountId !== row.accountId ||
      consent.sessionId !== row.sessionId ||
      consent.policyHash !== row.policyHash ||
      consent.evidenceId !== row.consentEvidenceId
    )
      return null;
    const expiresAt = Math.min(consent.expiresAt, row.expiresAt, row.identityExpiresAt);
    signal.throwIfAborted();
    return expiresAt > now() ? { ...consent, expiresAt } : null;
  };
}
