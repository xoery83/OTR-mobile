import { createHash, randomBytes } from "node:crypto";
import type { AuthenticatedUser } from "../app";
import {
  createMcpBetaAccountBinding,
  type BetaPrincipalVerifier,
} from "../mcpBetaAccountBinding";
import type { ManagedConsentQuery } from "../managedWriteAdmission";
import type { OAuthGrant } from "../../../mcp/oauth";
import type { McpAuthorization } from "../../../mcp/server";
import type { McpIssuerObservedRead } from "./connectionObservation";

type Authorization = {
  accountId: string;
  clientId: string;
  resource: string;
  tokenId: string;
  expiresAt: number;
  authority: {
    accountId: string;
    sessionId: string;
    evidenceId: string;
    policyHash: string;
    expiresAt: number;
    scopes: readonly string[];
  };
};

function projectGrant(result: Authorization): OAuthGrant {
  const { authority, tokenId, ...subject } = result;
  return {
    ...subject,
    tokenId: createHash("sha256").update(tokenId).digest("hex"),
    expiresAt: Math.min(result.expiresAt, authority.expiresAt),
    sessionId: authority.sessionId,
    scopes: authority.scopes,
    managedConsent: {
      sessionId: authority.sessionId,
      evidenceId: authority.evidenceId,
      policyHash: authority.policyHash,
    },
  };
}

export function createMcpIssuerAuthorization({
  verify,
  binding,
  observe,
}: {
  verify: (
    request: Request,
    consentQuery?: ManagedConsentQuery,
  ) => Promise<Authorization | null>;
  observe?: (proof: McpIssuerObservedRead, signal: AbortSignal) => Promise<void>;
  binding: (
    verify: BetaPrincipalVerifier,
  ) => ReturnType<typeof createMcpBetaAccountBinding>;
}) {
  const observed = new WeakMap<McpAuthorization, McpIssuerObservedRead>();
  const authorize = async (request: Request) => {
    const authorized = await verify(request);
    if (
      !authorized ||
      authorized.accountId !== authorized.authority.accountId ||
      !authorized.authority.scopes.includes("otr.trips.read")
    )
      return null;

    const grant = projectGrant(authorized);
    const internalEvidence = randomBytes(32).toString("base64url");
    const bind = binding(
      async (
        expected,
        signal,
        evidence,
        transaction,
      ): Promise<AuthenticatedUser | null> => {
        if (evidence.accessToken !== internalEvidence) return null;
        const next = await verify(
          new Request(request.url, { headers: request.headers, signal }),
          transaction,
        );
        if (!next || next.accountId !== next.authority.accountId) return null;
        const actual = projectGrant(next);
        if (
          actual.accountId !== expected.accountId ||
          actual.clientId !== expected.clientId ||
          actual.resource !== expected.resource ||
          actual.tokenId !== expected.tokenId ||
          actual.expiresAt !== expected.expiresAt ||
          actual.sessionId !== expected.sessionId ||
          actual.managedConsent?.policyHash !== expected.managedConsent?.policyHash ||
          actual.managedConsent?.evidenceId !== expected.managedConsent?.evidenceId ||
          actual.scopes.join(" ") !== expected.scopes.join(" ")
        )
          return null;
        return { id: actual.accountId, accountClass: "NORMAL_ACCOUNT" };
      },
    );

    const backend = await bind(grant, request.signal, { accessToken: internalEvidence });
    const authorization = { ...grant, ...backend };
    if (observe && grant.managedConsent) {
      observed.set(authorization, {
        accountId: grant.accountId,
        clientId: grant.clientId,
        resource: grant.resource,
        sessionId: grant.sessionId,
        policyHash: grant.managedConsent.policyHash,
        evidenceId: grant.managedConsent.evidenceId,
        tokenId: authorized.tokenId,
        expiresAt: grant.expiresAt,
      });
    }
    return authorization;
  };
  return Object.assign(authorize, {
    async observeSuccessfulRead(authorization: McpAuthorization, signal: AbortSignal) {
      const proof = observed.get(authorization);
      if (proof) await observe?.(proof, signal);
    },
  });
}
