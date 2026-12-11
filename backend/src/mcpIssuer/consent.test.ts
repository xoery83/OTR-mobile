import { describe, expect, it, vi } from "vitest";
import type { McpConsentPolicyPin } from "../../../src/data/auth/mcpOAuthConsentContract";
import {
  createMcpIssuerConsent,
  type McpIssuerGrantBinding,
  type McpIssuerGrantRow,
} from "./consent";

const accountId = "11111111-1111-4111-8111-111111111111";
const clientId = "22222222-2222-4222-8222-222222222222";
const sessionId = "33333333-3333-4333-8333-333333333333";
const evidenceId = "44444444-4444-4444-8444-444444444444";
const alternateId = "55555555-5555-4555-8555-555555555555";
const issuer = "https://auth.example.invalid";
const resource = "https://api.example.invalid/mcp";
const now = 1000;
const signal = new AbortController().signal;
const pin: McpConsentPolicyPin = {
  contractVersion: 1,
  policyHash: "a".repeat(64),
  identityScopes: ["openid", "offline_access"],
  policy: {
    id: "mcp",
    version: "1",
    resource,
    permissions: ["otr.read"],
    business_scopes: ["otr.trips.read", "otr.trips.write"],
    allow_reuse: false,
    grant_ttl_seconds: 600,
  },
};
const query = { issuer, resource, accountId, clientId, grantId: "opaque-issuer-grant" };
const grant = {
  ...query,
  sessionId,
  scope: "openid offline_access",
  expiresAt: now + 600,
  policyHash: pin.policyHash,
  consentEvidenceId: evidenceId,
};
const decision = {
  issuer,
  accountId,
  clientId,
  sessionId,
  evidenceId,
  policyHash: pin.policyHash,
  policyId: pin.policy.id,
  policyVersion: pin.policy.version,
  expiresAt: now + 100,
};
function setup(
  grantRow: McpIssuerGrantRow | null = grant,
  decisionRow = decision as unknown,
) {
  const readGrant = vi.fn(async () => grantRow);
  const readBinding = vi.fn(async () => decisionRow as typeof decision | null);
  const consent = createMcpIssuerConsent({
    issuer,
    pin,
    readGrant,
    store: { readBinding },
    now: () => now,
  });
  return { ...consent, readGrant, readBinding };
}

describe("issuer handoff to existing Consent", () => {
  it("uses an exact durable linkage and current decision to authorize existing scopes", async () => {
    const fixture = setup();
    const tx = { query: vi.fn(async () => ({ rows: [{ allowed: true }] })) };
    expect(await fixture.verify(query, signal, tx)).toEqual({
      accountId,
      sessionId,
      evidenceId,
      policyHash: pin.policyHash,
      expiresAt: decision.expiresAt,
      scopes: pin.policy.business_scopes,
    });
    expect(fixture.readGrant).toHaveBeenCalledWith(query, signal, tx);
    expect(fixture.readBinding).toHaveBeenCalledWith(
      { issuer, accountId, clientId, sessionId, expiresAt: grant.expiresAt },
      signal,
    );
    expect(tx.query).toHaveBeenCalledWith(
      expect.stringContaining("mcp_issuer_lock_write_consent"),
      [
        issuer,
        accountId,
        clientId,
        sessionId,
        evidenceId,
        pin.policy.id,
        pin.policy.version,
        pin.policyHash,
      ],
    );
  });

  it("withholds a write when the exact Consent is withdrawn before its transaction lock", async () => {
    const tx = { query: vi.fn(async () => ({ rows: [{ allowed: false }] })) };
    expect(await setup().verify(query, signal, tx)).toBeNull();
  });

  it.each([
    { accountId: alternateId },
    { clientId: alternateId },
    { resource: "https://api.example.invalid/wrong" },
    { issuer: "https://old.example.invalid" },
    { grantId: "wrong" },
    { scope: "openid email offline_access" },
    { expiresAt: now },
    { policyHash: "b".repeat(64) },
  ])("rejects grant linkage mismatches %j before business lookup", async (override) => {
    const fixture = setup({ ...grant, ...override });
    expect(await fixture.verify(query, signal)).toBeNull();
    expect(fixture.readBinding).not.toHaveBeenCalled();
  });

  it.each([
    { accountId: alternateId },
    { sessionId: alternateId },
    { clientId: alternateId },
    { issuer: "https://old.example.invalid" },
    { evidenceId: alternateId },
    { policyId: "old" },
    { policyVersion: "old" },
    { policyHash: "b".repeat(64) },
    { expiresAt: now },
  ])("rejects incompatible business evidence %j", async (override) => {
    expect(
      await setup(grant, { ...decision, ...override }).verify(query, signal),
    ).toBeNull();
  });

  it.each([null, {}])(
    "does not infer approval when Consent is absent or revoked %j",
    async (state) => {
      expect(await setup(grant, state).verify(query, signal)).toBeNull();
    },
  );

  it("never reads business state for an unexpected issuer or resource", async () => {
    const fixture = setup();
    const alternate: McpIssuerGrantBinding = {
      ...query,
      issuer: "https://old.example.invalid",
    };
    expect(await fixture.verify(alternate, signal)).toBeNull();
    expect(
      await fixture.verify(
        { ...query, resource: "https://old.example.invalid/mcp" },
        signal,
      ),
    ).toBeNull();
    expect(fixture.readGrant).not.toHaveBeenCalled();
  });

  it("distinguishes an unavailable Consent service from an authoritative rejection", async () => {
    const fixture = setup();
    fixture.readBinding.mockRejectedValueOnce(new Error("database unavailable"));
    await expect(fixture.verify(query, signal)).rejects.toThrow("database unavailable");
  });
});
