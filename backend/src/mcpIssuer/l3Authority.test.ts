import { expect, it, vi } from "vitest";
import { createMcpIssuerL3Authority } from "./l3Authority";
import { createMcpIssuerPgGrantBindings } from "./pgGrantBinding";

const issuer = "https://oauth.example.invalid";
const authIssuer = "https://login.example.invalid/auth/v1";
const resource = "https://mcp.example.invalid/mcp";
const accountId = "10000000-0000-4000-8000-000000000001";
const clientId = "20000000-0000-4000-8000-000000000002";
const sessionId = "30000000-0000-4000-8000-000000000003";
const evidenceId = "40000000-0000-4000-8000-000000000004";
const authSessionId = "50000000-0000-4000-8000-000000000005";
const policyHash = "a".repeat(64);
const expiresAt = 9000;
const policy = {
  id: "otr.beta",
  version: "risk-1.1",
  resource,
  permissions: ["otr.trip.delete"],
  business_scopes: ["otr.trips.read", "otr.trips.write"] as [
    "otr.trips.read",
    "otr.trips.write",
  ],
  allow_reuse: false,
  grant_ttl_seconds: 60,
};
type Options = Parameters<typeof createMcpIssuerL3Authority>[0];
const grant = {
  issuer,
  accountId,
  clientId,
  resource,
  sessionId,
  consentEvidenceId: evidenceId,
  policyHash,
  authIssuer,
  authSessionId,
  scope: "openid offline_access",
  authenticatedAt: 100,
  loginExpiresAt: 1000,
  identityExpiresAt: 10000,
  expiresAt,
};
const approved = {
  issuer,
  accountId,
  clientId,
  sessionId,
  evidenceId,
  policyHash,
  policyId: policy.id,
  policyVersion: policy.version,
  expiresAt,
};
const input = {
  accountId,
  clientId,
  resource,
  managedConsent: { evidenceId, sessionId, policyHash },
};
const signal = new AbortController().signal;

function fixture() {
  const readGrant = vi.fn<Options["readGrant"]>(async () => grant);
  const readConsent = vi.fn<Options["readConsent"]>(async () => approved);
  const checkIdentity = vi.fn<Options["checkIdentity"]>(async () => "ACTIVE");
  let now = 8000;
  const verify = createMcpIssuerL3Authority({
    issuer,
    authIssuer,
    pin: {
      contractVersion: 1,
      policy,
      policyHash,
      identityScopes: ["openid", "offline_access"],
    },
    clientIds: [clientId],
    readGrant,
    readConsent,
    checkIdentity,
    now: () => now,
  });
  return {
    verify,
    readGrant,
    readConsent,
    checkIdentity,
    advance: () => {
      now = expiresAt;
    },
  };
}

it("uses an exact live Grant, reviewed Consent and original Auth session", async () => {
  const f = fixture();
  expect(await f.verify(input, signal)).toBe(true);
  expect(f.readGrant).toHaveBeenCalledWith(
    {
      issuer,
      accountId,
      clientId,
      resource,
      sessionId,
      consentEvidenceId: evidenceId,
      policyHash,
    },
    undefined,
  );
  expect(f.readConsent).toHaveBeenCalledWith(
    { issuer, accountId, clientId, sessionId, expiresAt },
    signal,
  );
  expect(f.checkIdentity).toHaveBeenCalledWith(
    {
      authIssuer,
      authSessionId,
      accountId,
      authenticatedAt: 100,
      loginExpiresAt: 1000,
      expiresAt: 10000,
    },
    signal,
  );
});

it("rejects an unadmitted client, wrong resource or different policy before DB access", async () => {
  const f = fixture();
  expect(await f.verify({ ...input, clientId: sessionId }, signal)).toBe(false);
  expect(await f.verify({ ...input, resource: issuer + "/mcp" }, signal)).toBe(false);
  expect(
    await f.verify(
      {
        ...input,
        managedConsent: { ...input.managedConsent, policyHash: "b".repeat(64) },
      },
      signal,
    ),
  ).toBe(false);
  expect(f.readGrant).not.toHaveBeenCalled();
});

it("rejects stale and mismatched authority from either Grant or Consent", async () => {
  const f = fixture();
  f.readGrant
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ ...grant, authIssuer: issuer })
    .mockResolvedValueOnce({ ...grant, consentEvidenceId: sessionId })
    .mockResolvedValueOnce({ ...grant, scope: "openid" });
  for (let i = 0; i < 4; i++) expect(await f.verify(input, signal)).toBe(false);
  f.readConsent
    .mockResolvedValueOnce({ ...approved, evidenceId: authSessionId })
    .mockResolvedValueOnce({ ...approved, policyVersion: "old" });
  expect(await f.verify(input, signal)).toBe(false);
  expect(await f.verify(input, signal)).toBe(false);
  f.advance();
  expect(await f.verify(input, signal)).toBe(false);
  expect(f.checkIdentity).not.toHaveBeenCalled();
});

it("checks the exact Consent lock on the owning DECIDE transaction", async () => {
  const f = fixture();
  const query = vi.fn(async () => ({ rows: [{ allowed: true }] }));
  expect(await f.verify(input, signal, { query })).toBe(true);
  expect(f.readGrant.mock.calls[0][1]).toBeTypeOf("function");
  expect(query).toHaveBeenCalledWith(
    expect.stringContaining("mcp_issuer_lock_write_consent"),
    [
      issuer,
      accountId,
      clientId,
      sessionId,
      evidenceId,
      policy.id,
      policy.version,
      policyHash,
    ],
  );
  query.mockResolvedValueOnce({ rows: [{ allowed: false }] });
  expect(await f.verify(input, signal, { query })).toBe(false);
  expect(f.checkIdentity).toHaveBeenCalledTimes(1);
});

it("fails closed after Auth revocation and distinguishes an outage", async () => {
  const f = fixture();
  f.checkIdentity.mockResolvedValueOnce("REVOKED").mockResolvedValueOnce("UNKNOWN");
  expect(await f.verify(input, signal)).toBe(false);
  await expect(f.verify(input, signal)).rejects.toThrow(
    "MCP_ISSUER_IDENTITY_UNAVAILABLE",
  );
});

it("matches the active Grant through immutable linkage and locks it on the owning writer connection", async () => {
  type PgOptions = Parameters<typeof createMcpIssuerPgGrantBindings>[0];
  const query = vi.fn(async () => {
    const row = {
      ...grant,
      lookupKey: "b".repeat(64),
      authenticatedAt: "100",
      loginExpiresAt: "1000",
      identityExpiresAt: "10000",
      expiresAt: "9000",
    };
    return { rows: [row], rowCount: 1 };
  });
  const store = createMcpIssuerPgGrantBindings({
    issuer,
    query: query as PgOptions["query"],
    grantKey: () => {
      throw Error("unexpected raw Grant use");
    },
    transactionOpen: () => false,
    lockGrant: async () => false,
    resourceForGrant: async () => false,
  });
  const lock = vi.fn(async () => ({ rows: [{ current: true }] }));
  const key = {
    issuer,
    accountId,
    clientId,
    resource,
    sessionId,
    consentEvidenceId: evidenceId,
    policyHash,
  };
  expect(await store.readByConsent(key, lock)).toEqual(grant);
  expect(query).toHaveBeenCalledWith(expect.stringContaining("g.revoked_at IS NULL"), [
    issuer,
    accountId,
    clientId,
    resource,
    sessionId,
    evidenceId,
    policyHash,
  ]);
  expect(lock).toHaveBeenCalledWith(
    expect.stringContaining("mcp_issuer_lock_write_binding"),
    [
      issuer,
      "b".repeat(64),
      accountId,
      clientId,
      resource,
      sessionId,
      authIssuer,
      authSessionId,
      evidenceId,
      policyHash,
      "openid offline_access",
      "100",
      "1000",
      "10000",
      "9000",
    ],
  );
  lock.mockResolvedValueOnce({ rows: [{ current: false }] });
  expect(await store.readByConsent(key, lock)).toBeNull();
  expect(await store.readByConsent({ ...key, issuer: authIssuer }, lock)).toBeNull();
  expect(query).toHaveBeenCalledTimes(2);
});
