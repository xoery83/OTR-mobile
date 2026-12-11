import { randomUUID } from "node:crypto";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterEach, expect, it, vi } from "vitest";
import { createManagedDevConfiguredHost } from "./managedDevBeta";
import { betaCapabilities } from "./beta";
import {
  managedDevBetaIssuer as issuer,
  managedDevBetaResource as resource,
} from "./betaOAuth";
import type { BackendDependencies } from "../backend/src/app";
import type { ManagedNativeConsent } from "./managedNativeConsent";
import { mcpConnectionsPath } from "../src/data/auth/mcpConnectionStatus";

afterEach(() => vi.unstubAllGlobals());
async function fixture(
  overrides: {
    jwks?: () => Promise<Response>;
    userinfo?: unknown;
    profile?: unknown;
    denial?: number;
    issuerRevoked?: () => boolean;
    badSignature?: boolean;
    anonymousProfile?: boolean;
    challengeUsesAnotherClient?: boolean;
    challengeUsesUnlistedClient?: boolean;
    standardRegistration?: boolean;
    tokenClient?: "second" | "unknown";
    noAdmission?: boolean;
    audience?: string | string[];
    connectionClients?: boolean | "mismatch" | "mixed";
    verifiedConnection?: boolean;
    originalBearerExpiresAt?: number;
    observeConnectionBearer?: ManagedNativeConsent["observeConnectionBearer"];
    grants?: unknown;
  } = {},
) {
  const accountId = randomUUID(),
    clientId = randomUUID(),
    sessionId = randomUUID(),
    otherClientId = randomUUID();
  const unlistedClientId = randomUUID();
  const tokenClientId = overrides.tokenClient === "second" ? otherClientId :
    overrides.tokenClient === "unknown" ? unlistedClientId : clientId;
  const keys = await generateKeyPair("ES256"),
    jwk = await exportJWK(keys.publicKey);
  const signingKey = overrides.badSignature
    ? (await generateKeyPair("ES256")).privateKey
    : keys.privateKey;
  const token = await new SignJWT({
    client_id: tokenClientId,
    session_id: sessionId,
    role: "authenticated",
    is_anonymous: false,
    scope: "openid",
  })
    .setIssuer(issuer)
    .setAudience(overrides.audience ?? resource)
    .setSubject(accountId)
    .setIssuedAt()
    .setExpirationTime("1m")
    .setProtectedHeader({ alg: "ES256", typ: "JWT" })
    .sign(signingKey);
  const firstPartyToken = await new SignJWT({
    session_id: randomUUID(),
    role: "authenticated",
    is_anonymous: false,
  })
    .setIssuer(issuer)
    .setAudience("authenticated")
    .setSubject(accountId)
    .setIssuedAt()
    .setExpirationTime("1m")
    .setProtectedHeader({ alg: "ES256", typ: "JWT" })
    .sign(keys.privateKey);
  const challengeId = randomUUID();
  const policy = {
    contractVersion: 1,
    policy: {
      id: "otr.beta",
      version: "unit",
      resource,
      permissions: betaCapabilities.map((c) => c.capabilityId),
      business_scopes: ["otr.trips.read", "otr.trips.write"],
      allow_reuse: false,
      grant_ttl_seconds: 600,
    },
    policyHash: "a".repeat(64),
    identityScopes: ["openid", "offline_access"],
  };
  const consent: ManagedNativeConsent = {
    version: "managed-api-v1",
    observeConnectionBearer: overrides.observeConnectionBearer,
    ...(overrides.verifiedConnection !== undefined && {
      isConnectionCurrent: vi.fn(async () => overrides.verifiedConnection!),
    }),
    getOrCreateChallenge: vi.fn(),
    inspectById: vi.fn(async () => ({
      id: challengeId,
      accountId,
      clientId: overrides.challengeUsesUnlistedClient ? unlistedClientId :
        overrides.challengeUsesAnotherClient ? randomUUID() : tokenClientId,
      state: "PENDING",
      expiresAt: Date.now() + 60000,
      policy: {
        policyId: policy.policy.id,
        policyVersion: policy.policy.version,
        policyHash: policy.policyHash,
      },
    })),
    decideById: vi.fn(),
    readBinding: vi.fn(async () => ({
      issuer,
      accountId,
      clientId: tokenClientId,
      sessionId,
      evidenceId: randomUUID(),
      originalBearerExpiresAt: overrides.originalBearerExpiresAt,
      policyId: policy.policy.id,
      policyVersion: policy.policy.version,
      policyHash: policy.policyHash,
      expiresAt: Date.now() + 60000,
    })),
  };
  const provider = vi.fn<typeof fetch>(async (url, init) => {
    if (String(url).endsWith("/.well-known/jwks.json"))
      return overrides.jwks ? overrides.jwks() : Response.json({ keys: [jwk] });
    if (overrides.denial) return new Response(null, { status: overrides.denial });
    if (String(url) === issuer + "/user/oauth/grants") {
      expect(new Headers(init?.headers).get("Authorization")).toBe(`Bearer ${firstPartyToken}`);
      if ("grants" in overrides) return Response.json(overrides.grants);
      const clients = overrides.issuerRevoked?.() ? [otherClientId] : [clientId, otherClientId];
      if (overrides.challengeUsesUnlistedClient) clients.push(unlistedClientId);
      return Response.json(clients.map((id) => ({
        client: { id, name: "Registered test client" },
        scopes: ["openid"],
        granted_at: new Date().toISOString(),
      })));
    }
    if (String(url) === issuer + "/oauth/userinfo") {
      expect(new Headers(init?.headers).get("Authorization")).toBe(`Bearer ${token}`);
      if (overrides.issuerRevoked?.())
        return Response.json({ error_code: "session_not_found" }, { status: 403 });
      return Response.json(
        "userinfo" in overrides ? overrides.userinfo : { sub: accountId },
      );
    }
    if (String(url) === issuer + "/user")
      return Response.json(
        "profile" in overrides
          ? overrides.profile
          : { id: accountId, is_anonymous: overrides.anonymousProfile ?? false },
      );
    throw Error("UNEXPECTED_TEST_TARGET");
  });
  vi.stubGlobal("fetch", provider);
  const build = vi.fn();
  const host = createManagedDevConfiguredHost(
    JSON.stringify({
      expiresAt: null,
      managedDev: {
        accountId,
        ...(overrides.noAdmission ? {} : overrides.standardRegistration ? {
          clients: [
            { clientId, redirectUri: "https://chatgpt.com/connector/oauth/unit" },
            { clientId: otherClientId, redirectUri: "https://claude.ai/api/mcp/auth_callback" },
          ],
        } : {
          clientId, redirectUri: "https://chatgpt.com/connector/oauth/unit",
        }),
      },
      consentPolicy: policy,
      ...(overrides.connectionClients ? {
        connectionClients: {
          chatgpt: overrides.connectionClients === "mismatch" ? otherClientId : clientId,
          ...(overrides.connectionClients === "mixed" && { claude: otherClientId }),
        },
      } : {}),
    }),
    "sb_publishable_synthetic_managed_dev_test_only",
    {
      gateway: {
        validateAccessToken: vi.fn(async () => ({
          id: accountId,
          accountClass: "NORMAL_ACCOUNT",
        })),
      },
    } as unknown as BackendDependencies,
    build,
    new Uint8Array([4]),
    consent,
  );
  const request = (
    method = "tools/list",
    params?: { name: string } | { _meta: Record<string, unknown> },
  ) =>
    new Request(resource, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method,
        ...(method === "tools/call"
          ? { params: { name: "get_otr_operating_guide", arguments: {}, ...params } }
          : params ? { params } : {}),
      }),
    });
  const consentRequest = (action = "decide") =>
    new Request(new URL("/oauth/consent", resource), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${firstPartyToken}`,
        "Content-Type": "application/json",
        Origin: new URL(resource).origin,
      },
      body: JSON.stringify({
        action,
        id: challengeId,
        ...(action === "decide" ? { allow: true } : {}),
      }),
    });
  const statusRequest = ({ oauth = false, query = "" } = {}) =>
    new Request(new URL(mcpConnectionsPath + query, resource), {
      headers: { Authorization: `Bearer ${oauth ? token : firstPartyToken}` },
    });
  return { host, request, consentRequest, provider, consent, build, statusRequest, accountId, clientId, otherClientId };
}
it.each([429, 500, 503])(
  "formal configured host reports JWKS %s as unavailable",
  async (status) => {
    const f = await fixture({ jwks: async () => new Response(null, { status }) });
    const response = await f.host(f.request());
    expect(response?.status).toBe(503);
    expect(response?.headers.has("WWW-Authenticate")).toBe(false);
    expect(f.provider).toHaveBeenCalledTimes(1);
    expect(f.consent.readBinding).not.toHaveBeenCalled();
    expect(f.build).not.toHaveBeenCalled();
  },
);
it.each(["network", "timeout", "invalid-json", "invalid-jwks"])(
  "formal configured host distinguishes JWKS %s from rejection",
  async (kind) => {
    const f = await fixture({
      jwks: async () => {
        if (kind === "network") throw new TypeError("private synthetic failure");
        if (kind === "timeout")
          throw new DOMException("synthetic timeout", "TimeoutError");
        return kind === "invalid-json"
          ? new Response("not-json")
          : Response.json({ keys: "invalid" });
      },
    });
    const response = await f.host(f.request());
    expect(response?.status).toBe(503);
    expect(await response?.text()).not.toContain("private");
    expect(f.consent.readBinding).not.toHaveBeenCalled();
    expect(f.build).not.toHaveBeenCalled();
  },
);
it.each([{ userinfo: {} }, { userinfo: null }, { profile: {} }, { profile: null }])(
  "formal configured host rejects malformed successful issuer JSON as unavailable: %j",
  async (overrides) => {
    const f = await fixture(overrides);
    expect((await f.host(f.request()))?.status).toBe(503);
    expect(f.consent.readBinding).not.toHaveBeenCalled();
    expect(f.build).not.toHaveBeenCalled();
  },
);
it.each([401, 403])(
  "formal configured host preserves explicit issuer %s denial",
  async (denial) => {
    const f = await fixture({ denial });
    expect((await f.host(f.request()))?.status).toBe(401);
    expect(f.consent.readBinding).not.toHaveBeenCalled();
    expect(f.build).not.toHaveBeenCalled();
  },
);
it("challenges a missing credential without reporting an invalid token", async () => {
  const f = await fixture();
  const request = f.request();
  request.headers.delete("Authorization");
  const response = await f.host(request);
  expect(response?.status).toBe(401);
  expect(response?.headers.get("WWW-Authenticate")).toBe(
    `Bearer resource_metadata="${new URL("/.well-known/oauth-protected-resource/mcp", resource)}", scope="openid"`,
  );
  expect(f.provider).not.toHaveBeenCalled();
});

it("formal configured host preserves signature rejection", async () => {
  const f = await fixture({ badSignature: true });
  const response = await f.host(f.request());
  expect(response?.status).toBe(401);
  expect(response?.headers.get("WWW-Authenticate")).toContain('error="invalid_token"');
  expect(f.provider).toHaveBeenCalledTimes(1);
  expect(f.consent.readBinding).not.toHaveBeenCalled();
});
it("formal configured host still discovers tools through valid issuer and private Consent", async () => {
  const f = await fixture();
  const response = await f.host(f.request());
  expect(response?.status).toBe(200);
  expect(await response?.text()).toContain("get_trip");
  expect(f.consent.readBinding).toHaveBeenCalledTimes(1);
  expect(f.build).not.toHaveBeenCalled();
});

it("observes authenticated tool requests without recording unknown tool names or identities", async () => {
  const f = await fixture();
  const log = vi.spyOn(console, "info").mockImplementation(() => {});
  try {
    expect((await f.host(f.request()))?.status).toBe(200);
    expect((await f.host(f.request("tools/list", { _meta: { arbitrary: "not-logged" } })))?.status).toBe(200);
    expect((await f.host(f.request("tools/call")))?.status).toBe(200);
    await f.host(f.request("tools/call", { name: "untrusted-tool-name" }));
    const invalid = await fixture({ badSignature: true });
    expect((await invalid.host(invalid.request("tools/call")))?.status).toBe(401);
    expect(log.mock.calls.map(([line]) => JSON.parse(line))).toEqual([
      { event: "mcp_managed_rpc", method: "tools/list", status: 200, durationMs: expect.any(Number) },
      { event: "mcp_managed_rpc", method: "tools/list", status: 200, durationMs: expect.any(Number) },
      {
        event: "mcp_managed_rpc",
        method: "tools/call",
        tool: "get_otr_operating_guide",
        status: 200,
        durationMs: expect.any(Number),
      },
    ]);
  } finally {
    log.mockRestore();
  }
});

it.each([
  { userinfo: { sub: randomUUID() } },
  { profile: { id: randomUUID(), is_anonymous: false } },
])("formal configured host preserves foreign account denial: %j", async (overrides) => {
  const f = await fixture(overrides);
  expect((await f.host(f.request()))?.status).toBe(401);
  expect(f.consent.readBinding).not.toHaveBeenCalled();
  expect(f.build).not.toHaveBeenCalled();
});

it.each([429, 500, 503])(
  "configured Host Consent POST preserves issuer %s as 503 without deciding",
  async (denial) => {
    const f = await fixture({ denial });
    const response = await f.host(f.consentRequest());
    expect(response?.status).toBe(503);
    expect(await response?.json()).toEqual({ error: "OTR_CONSENT_UNAVAILABLE" });
    expect(f.consent.inspectById).not.toHaveBeenCalled();
    expect(f.consent.decideById).not.toHaveBeenCalled();
    expect(f.build).not.toHaveBeenCalled();
  },
);
it.each([401, 403])(
  "configured Host Consent POST retains issuer %s denial without deciding",
  async (denial) => {
    const f = await fixture({ denial });
    expect((await f.host(f.consentRequest()))?.status).toBe(403);
    expect(f.consent.decideById).not.toHaveBeenCalled();
    expect(f.build).not.toHaveBeenCalled();
  },
);
it("configured Host uses the issuer client name on the standard registration consent path", async () => {
  const f = await fixture({ standardRegistration: true });
  const config = await f.host(new Request(new URL("/oauth/consent/config", resource)));
  expect(await config?.json()).toMatchObject({ managedDev: { accountId: expect.any(String) } });
  const inspect = await f.host(f.consentRequest("inspect"));
  expect(inspect?.status).toBe(200);
  const disclosure = await inspect?.json();
  expect(disclosure).toMatchObject({ clientName: "Registered test client", identityScopes: ["openid"] });
  expect(disclosure).not.toHaveProperty("clientId");
  expect(f.consent.inspectById).toHaveBeenCalledTimes(1);
  expect(f.consent.decideById).not.toHaveBeenCalled();
});
it("rejects a consent challenge when the active issuer grant belongs to a different client", async () => {
  const f = await fixture({ challengeUsesAnotherClient: true });
  expect((await f.host(f.consentRequest("inspect")))?.status).toBe(403);
  expect((await f.host(f.consentRequest("decide")))?.status).toBe(403);
  expect(f.consent.decideById).not.toHaveBeenCalled();
});
it("configured Host rejects an explicitly anonymous well-formed issuer profile as 401", async () => {
  const f = await fixture({ anonymousProfile: true });
  expect((await f.host(f.request()))?.status).toBe(401);
  expect(f.consent.readBinding).not.toHaveBeenCalled();
  expect(f.build).not.toHaveBeenCalled();
});

it.each([false, true])(
  "resource-bound tokens reach normal consent with standard registration=%s",
  async (standardRegistration) => {
    // Random client IDs and stubbed issuer grants exercise the path without a vendor allowlist.
    const f = await fixture({ standardRegistration });
    vi.mocked(f.consent.readBinding).mockResolvedValue(null);
    vi.mocked(f.consent.getOrCreateChallenge).mockResolvedValue({
      id: randomUUID(), expiresAt: Date.now() + 30000,
    });
    const response = await f.host(f.request("tools/call"));
    expect(response?.status).toBe(200);
    const reply = await response!.json();
    expect(reply.result?.isError).toBe(true);
    expect(reply.result?.content?.[0]?.text).toContain("OTR_CONSENT_REQUIRED");
    expect(f.consent.readBinding).toHaveBeenCalledOnce();
    expect(f.consent.getOrCreateChallenge).toHaveBeenCalledOnce();
    expect(f.consent.decideById).not.toHaveBeenCalled();
    expect(f.build).not.toHaveBeenCalled();
  },
);

it("requires explicit admission in the configured host", async () => {
  await expect(fixture({ noAdmission: true })).rejects.toThrow("MANAGED_DEV_BETA_CONFIG_NOT_APPROVED");
});

it("rejects a provider status mapping that points at a different provider callback", async () => {
  await expect(fixture({ standardRegistration: true, connectionClients: "mismatch" }))
    .rejects.toThrow("MANAGED_DEV_MCP_CONNECTION_CLIENT_MISMATCH");
});

it("admits the second configured client with the same audience and Consent checks", async () => {
  const f = await fixture({ standardRegistration: true, tokenClient: "second" });
  expect((await f.host(f.request()))?.status).toBe(200);
  expect(f.consent.readBinding).toHaveBeenCalledWith(
    expect.objectContaining({ clientId: f.otherClientId }), expect.any(AbortSignal), undefined,
  );
  expect((await f.host(f.consentRequest("inspect")))?.status).toBe(200);
});

it("rejects an unlisted client before identity, consent or tools", async () => {
  const f = await fixture({ standardRegistration: true, tokenClient: "unknown" });
  expect((await f.host(f.request()))?.status).toBe(401);
  expect(f.provider.mock.calls.some(([url]) => String(url).endsWith("/oauth/userinfo"))).toBe(false);
  expect(f.consent.readBinding).not.toHaveBeenCalled();
  expect(f.build).not.toHaveBeenCalled();
});

it("does not approve an unlisted client even when the issuer has a current grant", async () => {
  const f = await fixture({ standardRegistration: true, challengeUsesUnlistedClient: true });
  expect((await f.host(f.consentRequest("inspect")))?.status).toBe(403);
  expect((await f.host(f.consentRequest("decide")))?.status).toBe(403);
  expect(f.consent.decideById).not.toHaveBeenCalled();
});

it.each([false, true])(
  "ordinary issuer audience remains rejected with standard registration=%s",
  async (standardRegistration) => {
    const f = await fixture({ standardRegistration, audience: "authenticated" });
    expect((await f.host(f.request()))?.status).toBe(401);
    expect(f.consent.readBinding).not.toHaveBeenCalled();
    expect(f.consent.getOrCreateChallenge).not.toHaveBeenCalled();
    expect(f.build).not.toHaveBeenCalled();
  },
);

it.each([
  "https://another-resource.invalid/mcp",
  ["authenticated", resource],
])("records the current exact managed audience boundary: %j", async (audience) => {
  // The upstream multi-audience proposal needs an explicit issuer/reader contract decision.
  const f = await fixture({ standardRegistration: true, audience });
  expect((await f.host(f.request()))?.status).toBe(401);
  expect(f.consent.readBinding).not.toHaveBeenCalled();
  expect(f.build).not.toHaveBeenCalled();
});

it("uses only the signed-in first-party Account and does not treat a historical grant as connected", async () => {
  const f = await fixture({ connectionClients: true });
  const response = await f.host(f.statusRequest());
  expect(response?.headers.get("cache-control")).toBe("private, no-store");
  expect(await response?.json()).toEqual({
    accountId: f.accountId,
    providers: { chatgpt: "UNKNOWN", claude: "UNAVAILABLE" },
  });
  expect(f.build).not.toHaveBeenCalled();
  expect(f.consent.readBinding).not.toHaveBeenCalled();
  expect((await f.host(f.statusRequest({ oauth: true })))?.status).toBe(401);
  expect((await f.host(f.statusRequest({ query: "?accountId=other" })))?.status).toBe(400);
});

it("distinguishes exact grant absence from an invalid or unconfigured provider response", async () => {
  const absent = await fixture({ connectionClients: true, grants: [] });
  expect(await (await absent.host(absent.statusRequest()))?.json()).toMatchObject({
    providers: { chatgpt: "NOT_CONNECTED", claude: "UNAVAILABLE" },
  });
  const invalid = await fixture({ connectionClients: true, grants: {} });
  expect((await invalid.host(invalid.statusRequest()))?.status).toBe(503);
  const unconfigured = await fixture();
  expect(await (await unconfigured.host(unconfigured.statusRequest()))?.json()).toMatchObject({
    providers: { chatgpt: "UNAVAILABLE", claude: "UNAVAILABLE" },
  });
  expect(unconfigured.provider.mock.calls.some(([url]) => String(url).endsWith("/user/oauth/grants"))).toBe(false);
});

it.each([true, false])("requires the exact owning session proof (%s) to label a configured provider connected", async (current) => {
  const f = await fixture({ connectionClients: true, verifiedConnection: current });
  const response = await f.host(f.statusRequest());
  expect(await response?.json()).toEqual({
    accountId: f.accountId,
    providers: { chatgpt: current ? "CONNECTED" : "UNKNOWN", claude: "UNAVAILABLE" },
  });
  expect(f.consent.isConnectionCurrent).toHaveBeenCalledExactlyOnceWith(
    f.accountId, f.clientId, expect.any(String), expect.any(AbortSignal),
  );
  expect(f.build).not.toHaveBeenCalled();
});

it("rejects the same MCP bearer after issuer revocation and clears Native Connected", async () => {
  let revoked = false;
  const f = await fixture({
    connectionClients: true,
    verifiedConnection: true,
    issuerRevoked: () => revoked,
  });
  const call = () => f.request("tools/call", { name: "get_otr_account_context" });
  const authorized = await f.host(call());
  expect(authorized?.status).toBe(200);
  expect(await authorized?.text()).toContain(f.accountId);
  expect(await (await f.host(f.statusRequest()))?.json()).toMatchObject({
    providers: { chatgpt: "CONNECTED" },
  });

  // Keep the business approval fixture in place while the issuer removes the grant and session.
  revoked = true;
  const oldBearer = await f.host(call());
  expect(oldBearer?.status).toBe(401);
  expect(oldBearer?.headers.get("WWW-Authenticate")).toBe(
    `Bearer resource_metadata="${new URL("/.well-known/oauth-protected-resource/mcp", resource)}", scope="openid", error="invalid_token"`,
  );
  expect(await oldBearer?.json()).toEqual({ error: { code: "AUTH_REQUIRED" } });

  const status = await f.host(f.statusRequest());
  expect(status?.status).toBe(200);
  expect(status?.headers.get("cache-control")).toBe("private, no-store");
  expect(await status?.json()).toMatchObject({
    providers: { chatgpt: "NOT_CONNECTED" },
  });
  expect(f.consent.isConnectionCurrent).toHaveBeenCalledTimes(1);
  expect(f.consent.readBinding).toHaveBeenCalledTimes(1);
  expect(f.consent.getOrCreateChallenge).not.toHaveBeenCalled();
  expect(f.build).not.toHaveBeenCalled();
});

it("does not read grants or exact session proof for a provider outside the host client pin", async () => {
  const f = await fixture({ connectionClients: "mismatch", verifiedConnection: true });
  expect(await (await f.host(f.statusRequest()))?.json()).toEqual({
    accountId: f.accountId,
    providers: { chatgpt: "UNAVAILABLE", claude: "UNAVAILABLE" },
  });
  expect(f.provider.mock.calls.some(([url]) => String(url).endsWith("/user/oauth/grants"))).toBe(false);
  expect(f.consent.isConnectionCurrent).not.toHaveBeenCalled();
});

it.each([false, true])("scopes a mixed provider map to a pinned client when standard registration=%s", async (standardRegistration) => {
  const f = await fixture({ connectionClients: "mixed", verifiedConnection: true, standardRegistration });
  expect(await (await f.host(f.statusRequest()))?.json()).toEqual({
    accountId: f.accountId,
    providers: { chatgpt: "CONNECTED", claude: standardRegistration ? "CONNECTED" : "UNAVAILABLE" },
  });
  expect(vi.mocked(f.consent.isConnectionCurrent!).mock.calls.map(([, id]) => id)).toEqual(
    standardRegistration ? [f.clientId, f.otherClientId] : [f.clientId],
  );
});

it.each(["newer", "same-or-older-expiry", "other-client", "observation-failed", "issuer-rejected"] as const)(
  "records status evidence only after successful configured-client authorization (%s)",
  async (kind) => {
    const observe = vi.fn(async () => {
      if (kind === "observation-failed") throw Error("synthetic unavailable");
    });
    const f = await fixture({
      connectionClients: kind === "other-client" ? "mismatch" : true,
      originalBearerExpiresAt: kind === "same-or-older-expiry" ? Date.now() + 120_000 : Date.now() - 60_000,
      observeConnectionBearer: observe,
      ...(kind === "issuer-rejected" && { issuerRevoked: () => true }),
    });

    expect((await f.host(f.request()))?.status).toBe(kind === "issuer-rejected" ? 401 : 200);
    if (kind === "newer" || kind === "observation-failed") {
      expect(observe).toHaveBeenCalledTimes(1);
      expect(observe).toHaveBeenCalledWith(
        expect.objectContaining({ accountId: f.accountId, clientId: f.clientId }),
        expect.any(String),
        expect.any(AbortSignal),
      );
    } else expect(observe).not.toHaveBeenCalled();
  },
);
