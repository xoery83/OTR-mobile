import { generateKeyPair, SignJWT, type JWTPayload } from "jose";
import { describe, expect, it, vi } from "vitest";
import { createMcpIssuerContinuityRead, createSupabaseMcpIdentity } from "./identity";
import { createMcpIssuerResourceHost } from "./resourceHost";

const issuer = "https://auth.example.invalid/auth/v1";
const accountId = "53924c92-e104-4b90-bc4c-cb21fce5a935";
const otherAccount = "505b9765-84a0-4fa2-b37a-a231bb31065f";
const authSessionId = "1107607b-61db-452a-b04c-d148327943f2";
const startTime = Date.UTC(2026, 11, 1);
const signal = new AbortController().signal;

async function fixture() {
  const { privateKey, publicKey } = await generateKeyPair("ES256");
  let now = startTime;
  const token = (extra: JWTPayload = {}) =>
    new SignJWT({
      iss: issuer,
      sub: accountId,
      aud: "authenticated",
      session_id: authSessionId,
      role: "authenticated",
      is_anonymous: false,
      iat: startTime / 1000,
      exp: startTime / 1000 + 60,
      ...extra,
    })
      .setProtectedHeader({ alg: "ES256", typ: "JWT" })
      .sign(privateKey);
  const request = vi.fn<typeof fetch>(async () =>
    Response.json({ id: accountId, is_anonymous: false }),
  );
  const readContinuity = vi.fn<
    Parameters<typeof createSupabaseMcpIdentity>[0]["readContinuity"]
  >(async () => "ACTIVE");
  const key = vi.fn(async () => publicKey);
  const identity = createSupabaseMcpIdentity({
    issuer,
    key,
    publishableKey: "sb_publishable_local_fixture",
    readContinuity,
    request,
    now: () => now,
    maxLifetimeMs: 120_000,
  });
  return {
    identity,
    token,
    key,
    request,
    readContinuity,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe("MCP issuer Supabase identity continuity", () => {
  it("checks both ChatGPT connections and reconciles a partial Native revoke without resending it", async () => {
    const f = await fixture();
    const resource = "https://resource.example.invalid/mcp";
    const devChatGpt = "595cdee9-4693-4f97-9528-02439793ff01";
    const devClaude = "47d09408-cb7b-4666-8d0d-ce78379974b2";
    let localState: "CONNECTED" | "REVOKED" = "CONNECTED";
    const revoke = vi.fn(async (_account: string, clientId: string) => {
      if (clientId === devChatGpt) localState = "REVOKED";
    });
    const formalConnection = vi.fn(async ({ method }: { method: "GET" | "POST" }) => ({
      accountId,
      providers: { chatgpt: method === "GET" ? "CONNECTED" : "REVOKED", claude: "UNAVAILABLE" },
    }));
    const host = createMcpIssuerResourceHost({
      issuer: "https://issuer.example.invalid",
      resource,
      identity: f.identity,
      authorizer: Object.assign(vi.fn(), { observeSuccessfulRead: vi.fn() }),
      operationApproval: { prepare: vi.fn(), check: vi.fn() },
      riskAdmission: vi.fn(),
      enabled: () => true,
      readConnections: async (accountId) => ({
        accountId, providers: { chatgpt: localState, claude: "CONNECTED" },
      }),
      connectionRevocation: { clients: { chatgpt: devChatGpt, claude: devClaude }, revoke },
      publicChatGptConnection: formalConnection,
    });
    const bearer = await f.token();
    const call = (provider?: "chatgpt" | "claude", token = bearer) =>
      host(new Request(resource + "/connections", {
        method: provider ? "POST" : "GET",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        ...(provider && { body: JSON.stringify({ provider }) }),
      }));

    expect((await call("chatgpt", "opaque-token"))?.status).toBe(401);
    expect(formalConnection).not.toHaveBeenCalled();
    expect(revoke).not.toHaveBeenCalled();
    expect(await (await call())?.json()).toEqual({
      accountId, providers: { chatgpt: "CONNECTED", claude: "CONNECTED" },
    });

    formalConnection.mockRejectedValueOnce(Error("reply lost"));
    expect((await call("chatgpt"))?.status).toBe(503);
    expect(revoke).toHaveBeenCalledExactlyOnceWith(accountId, devChatGpt, expect.any(AbortSignal));
    expect(formalConnection).toHaveBeenLastCalledWith({ bearer, method: "POST", signal: expect.any(AbortSignal) });
    expect(await (await call())?.json()).toEqual({
      accountId, providers: { chatgpt: "CONNECTED", claude: "CONNECTED" },
    });
    expect(formalConnection.mock.calls.filter(([input]) => input.method === "POST")).toHaveLength(1);
    expect(revoke).toHaveBeenCalledTimes(1);

    formalConnection.mockResolvedValueOnce({
      accountId: otherAccount, providers: { chatgpt: "CONNECTED", claude: "UNAVAILABLE" },
    });
    expect(await (await call())?.json()).toEqual({
      accountId, providers: { chatgpt: "UNKNOWN", claude: "CONNECTED" },
    });

    expect(await (await call("chatgpt"))?.json()).toEqual({
      accountId,
      providers: { chatgpt: "REVOKED", claude: "CONNECTED" },
      revocableProviders: ["chatgpt", "claude"],
    });
    expect((await call("claude"))?.status).toBe(200);
    expect(revoke).toHaveBeenLastCalledWith(accountId, devClaude, expect.any(AbortSignal));
    expect(formalConnection.mock.calls.filter(([input]) => input.method === "POST")).toHaveLength(2);
  });

  it("revokes only the registered provider of the verified first-party Account", async () => {
    const f = await fixture();
    const resource = "https://resource.example.invalid/mcp";
    const clientId = "595cdee9-4693-4f97-9528-02439793ff01";
    const revoke = vi.fn(async () => {});
    const readConnections = vi.fn(async (account: string) => ({
      accountId: account,
      providers: { chatgpt: "REVOKED", claude: "UNAVAILABLE" } as const,
    }));
    const host = createMcpIssuerResourceHost({
      issuer: "https://issuer.example.invalid",
      resource,
      identity: f.identity,
      authorizer: Object.assign(vi.fn(), { observeSuccessfulRead: vi.fn() }),
      operationApproval: { prepare: vi.fn(), check: vi.fn() },
      riskAdmission: vi.fn(),
      enabled: () => true,
      readConnections,
      connectionRevocation: { clients: { chatgpt: clientId }, revoke },
    });
    const firstParty = await f.token();
    const post = (body: unknown, token?: string, query = "", contentType = "application/json") =>
      host(new Request(resource + "/connections" + query, {
        method: "POST",
        body: JSON.stringify(body),
        headers: { "Content-Type": contentType, ...(token && { Authorization: "Bearer " + token }) },
      }));
    expect((await post({ provider: "chatgpt" }))?.status).toBe(401);
    expect((await post({ provider: "chatgpt" }, "opaque-mcp-access-token"))?.status).toBe(401);
    expect((await post({ provider: "google" }, firstParty))?.status).toBe(400);
    expect((await post({ provider: "claude" }, firstParty))?.status).toBe(400);
    expect((await post({ provider: "chatgpt", accountId: otherAccount }, firstParty))?.status).toBe(400);
    expect((await post({ provider: "chatgpt" }, firstParty, "", "application/jsonp"))?.status).toBe(415);
    expect(await post({ provider: "chatgpt" }, firstParty, "?provider=claude")).toBeNull();
    expect(revoke).not.toHaveBeenCalled();
    expect(readConnections).not.toHaveBeenCalled();

    revoke.mockRejectedValueOnce(Error("transaction rolled back"));
    expect((await post({ provider: "chatgpt" }, firstParty))?.status).toBe(503);
    expect(readConnections).not.toHaveBeenCalled();
    const response = await post({ provider: "chatgpt" }, firstParty, "", "Application/JSON; charset=utf-8");
    expect(response?.status).toBe(200);
    expect(response?.headers.get("Cache-Control")).toBe("private, no-store");
    expect(revoke).toHaveBeenLastCalledWith(accountId, clientId, expect.any(AbortSignal));
    expect(await response?.json()).toEqual({
      accountId,
      providers: { chatgpt: "REVOKED", claude: "UNAVAILABLE" },
      revocableProviders: ["chatgpt"],
    });
    readConnections.mockRejectedValueOnce(Object.assign(Error("readback unavailable"), { status: 401 }));
    expect((await post({ provider: "chatgpt" }, firstParty))?.status).toBe(503);
    expect(revoke).toHaveBeenCalledTimes(3);
    const read = (capabilities?: string) => host(new Request(resource + "/connections", {
      headers: {
        Authorization: "Bearer " + firstParty,
        ...(capabilities && { "X-Trip-XO-MCP-Connection-Capabilities": capabilities }),
      },
    }));
    const legacy = { accountId, providers: { chatgpt: "REVOKED", claude: "UNAVAILABLE" } };
    expect(await (await read())?.json()).toEqual(legacy);
    expect(await (await read("2"))?.json()).toEqual(legacy);
    expect(await (await read("1"))?.json()).toEqual({ ...legacy, revocableProviders: ["chatgpt"] });
  });

  it("rejects MCP credentials at the Native Reader before reaching Supabase", async () => {
    const f = await fixture();
    const resource = "https://resource.example.invalid/mcp";
    const readConnections = vi.fn(async (account: string) => ({
      accountId: account,
      providers: { chatgpt: "NOT_CONNECTED", claude: "UNKNOWN" } as const,
    }));
    const host = createMcpIssuerResourceHost({
      issuer: "https://issuer.example.invalid",
      resource,
      identity: f.identity,
      authorizer: Object.assign(vi.fn(), { observeSuccessfulRead: vi.fn() }),
      operationApproval: { prepare: vi.fn(), check: vi.fn() },
      riskAdmission: vi.fn(),
      enabled: () => true,
      readConnections,
    });
    const read = (token: string) => host(new Request(resource + "/connections", {
      headers: { Authorization: "Bearer " + token },
    }));
    expect((await read("opaque-mcp-access-token"))?.status).toBe(401);
    const { privateKey } = await generateKeyPair("ES256");
    const mcpIdToken = await new SignJWT({})
      .setIssuer("https://issuer.example.invalid")
      .setAudience("claude-client")
      .setSubject(accountId)
      .setIssuedAt(startTime / 1000)
      .setExpirationTime(startTime / 1000 + 60)
      .setProtectedHeader({ alg: "ES256", typ: "JWT", kid: "mcp-signing-key" })
      .sign(privateKey);
    expect((await read(mcpIdToken))?.status).toBe(401);
    expect(f.key).not.toHaveBeenCalled();
    expect(f.request).not.toHaveBeenCalled();
    expect(readConnections).not.toHaveBeenCalled();
    const reply = await read(await f.token());
    expect(reply?.status).toBe(200);
    expect(await reply?.json()).toEqual({
      accountId,
      providers: { chatgpt: "NOT_CONNECTED", claude: "UNKNOWN" },
    });
    expect(f.request).toHaveBeenCalledTimes(1);
    expect(readConnections).toHaveBeenCalledWith(accountId, expect.any(AbortSignal));
  });

  it("binds the verified first-party session without persisting its token", async () => {
    const f = await fixture();
    const bearer = await f.token();
    const result = await f.identity.bindLogin(bearer, signal);
    expect(result).toEqual({
      authIssuer: issuer,
      accountId,
      authSessionId,
      authenticatedAt: startTime,
      loginExpiresAt: startTime + 60_000,
      expiresAt: startTime + 120_000,
    });
    expect(f.request).toHaveBeenCalledWith(
      new URL(issuer + "/user"),
      expect.objectContaining({
        redirect: "error",
        headers: {
          apikey: "sb_publishable_local_fixture",
          authorization: "Bearer " + bearer,
        },
      }),
    );
    expect(f.readContinuity).toHaveBeenCalledWith(
      { authIssuer: issuer, accountId, authSessionId },
      expect.any(AbortSignal),
    );
    f.advance(61_000);
    expect(await f.identity.check(result!, signal)).toBe("ACTIVE");
    expect(await f.identity.bindLogin(bearer, signal)).toBeNull();
    expect(f.request).toHaveBeenCalledTimes(1);
    f.advance(60_000);
    expect(await f.identity.check(result!, signal)).toBe("EXPIRED");
    expect(f.readContinuity).toHaveBeenCalledTimes(2);
  });

  it.each([
    { aud: ["authenticated", "https://mcp.example.invalid/mcp"] },
    { client_id: "non-first-party-client" },
    { scope: "openid" },
    { is_anonymous: true },
    { session_id: "not-a-session" },
    { iss: "https://other.example.invalid/auth/v1" },
  ])(
    "rejects a signed token outside the exact first-party contract (%j)",
    async (claims) => {
      const f = await fixture();
      expect(await f.identity.bindLogin(await f.token(claims), signal)).toBeNull();
      expect(f.request).not.toHaveBeenCalled();
    },
  );

  it("does not bind a mismatched or banned live account", async () => {
    const f = await fixture();
    const bearer = await f.token();
    f.request.mockResolvedValueOnce(
      Response.json({ id: otherAccount, is_anonymous: false }),
    );
    expect(await f.identity.bindLogin(bearer, signal)).toBeNull();
    f.request.mockResolvedValueOnce(
      Response.json({
        id: accountId,
        is_anonymous: false,
        banned_until: new Date(startTime + 86_400_000).toISOString(),
      }),
    );
    expect(await f.identity.bindLogin(bearer, signal)).toBeNull();
    expect(f.readContinuity).not.toHaveBeenCalled();
  });

  it("separates authoritative revoke and deactivation from unavailability", async () => {
    const f = await fixture();
    const bearer = await f.token();
    const result = await f.identity.bindLogin(bearer, signal);
    expect(result).not.toBeNull();
    f.readContinuity.mockResolvedValueOnce("REVOKED").mockResolvedValueOnce("DISABLED");
    expect(await f.identity.check(result!, signal)).toBe("REVOKED");
    expect(await f.identity.check(result!, signal)).toBe("DISABLED");
    f.readContinuity.mockRejectedValue(new Error("database connection detail"));
    expect(await f.identity.check(result!, signal)).toBe("UNKNOWN");
    await expect(f.identity.bindLogin(bearer, signal)).rejects.toThrow(
      "MCP_ISSUER_IDENTITY_UNAVAILABLE",
    );
    expect(
      await f.identity.check({ ...result!, expiresAt: startTime + 500_000 }, signal),
    ).toBe("UNKNOWN");
    expect(
      await f.identity.check(
        { ...result!, authIssuer: "https://other.example.invalid/auth/v1" },
        signal,
      ),
    ).toBe("UNKNOWN");
  });

  it("distinguishes expired or rejected login proof from Auth outages", async () => {
    const f = await fixture();
    const bearer = await f.token();
    f.request.mockResolvedValueOnce(new Response(null, { status: 401 }));
    expect(await f.identity.bindLogin(bearer, signal)).toBeNull();
    f.request.mockRejectedValueOnce(new Error("unexpected upstream response"));
    await expect(f.identity.bindLogin(bearer, signal)).rejects.toThrow(
      "MCP_ISSUER_IDENTITY_UNAVAILABLE",
    );
  });

  it("accepts only a single known result from the private Auth SQL function", async () => {
    const query = vi.fn(async () => ({ rows: [{ status: "ACTIVE" }] }));
    const read = createMcpIssuerContinuityRead({ authIssuer: issuer, query });
    const scope = { authIssuer: issuer, accountId, authSessionId };
    expect(await read(scope, signal)).toBe("ACTIVE");
    expect(query).toHaveBeenCalledWith(
      "SELECT mcp_oauth_state.mcp_issuer_identity_is_current($1::uuid, $2::uuid) AS status",
      [accountId, authSessionId],
      signal,
    );
    query.mockResolvedValueOnce({ rows: [{ status: "unexpected" }] });
    expect(await read(scope, signal)).toBe("UNKNOWN");
    expect(await read({ ...scope, accountId: "invalid" }, signal)).toBe("UNKNOWN");
    expect(query).toHaveBeenCalledTimes(2);
  });
});

it("isolates Shared DEV first-party attachment decisions from MCP and public sessions", async () => {
  const f = await fixture();
  const clientId = "595cdee9-4693-4f97-9528-02439793ff01";
  const resource = "https://api-dev.xoery.art/mcp";
  const firstParty = vi.fn(async () => new Response(null, { status: 204 }));
  const options = {
    resource,
    issuer: "https://mcp-issuer-dev.xoery.art",
    identity: f.identity,
    authorizer: Object.assign(vi.fn(), { observeSuccessfulRead: vi.fn() }),
    operationApproval: { prepare: vi.fn(), check: vi.fn() },
    riskAdmission: vi.fn(),
    enabled: () => true,
    readConnections: vi.fn(),
    connectionRevocation: { clients: { chatgpt: clientId }, revoke: vi.fn() },
    privateFiles: {
      audience: { accountId, clientId },
      firstParty,
      readDecision: vi.fn(),
      tools: { stage: vi.fn(), save: vi.fn(), status: vi.fn() },
    },
  };
  expect(() =>
    createMcpIssuerResourceHost({ ...options, resource: "https://mcp.xoery.art/mcp" }),
  ).toThrow("PRIVATE_FILES_CLOSED");
  expect(() =>
    createMcpIssuerResourceHost({ ...options, connectionRevocation: undefined }),
  ).toThrow("PRIVATE_FILES_CLOSED");
  const handler = createMcpIssuerResourceHost(options);
  const request = (token: string, origin?: string) =>
    new Request(resource + "/file-consent", {
      headers: { Authorization: "Bearer " + token, ...(origin && { Origin: origin }) },
    });
  const token = await f.token();
  expect(
    await createMcpIssuerResourceHost({ ...options, privateFiles: undefined })(
      request(token),
    ),
  ).toBeNull();
  const disabled = createMcpIssuerResourceHost({ ...options, enabled: () => false });
  for (const method of ["GET", "POST"]) {
    for (const authorization of [undefined, "Basic malformed", "Bearer invalid token"]) {
      const makeRequest = () =>
        new Request(resource + "/file-consent", {
          method,
          headers: authorization ? { Authorization: authorization } : {},
          ...(method === "POST" && { body: "{}" }),
        });
      for (const [endpoint, status] of [
        [disabled, 503],
        [handler, 401],
      ] as const) {
        const res = await endpoint(makeRequest());
        expect(res?.status).toBe(status);
        expect(res?.headers.get("Cache-Control")).toContain("no-store");
        expect(await res?.text()).toBe("");
      }
    }
  }
  const outage = createMcpIssuerResourceHost({
    ...options,
    identity: {
      bindLogin: async () => {
        throw Error("identity offline");
      },
    },
  });
  expect((await outage(request(token)))?.status).toBe(503);
  const uncertain = createMcpIssuerResourceHost({
    ...options,
    privateFiles: {
      ...options.privateFiles,
      firstParty: async () => {
        throw Object.assign(Error("late response"), { status: 401 });
      },
    },
  });
  expect(
    (
      await uncertain(
        new Request(resource + "/file-consent", {
          method: "POST",
          headers: { Authorization: "Bearer " + token },
          body: "{}",
        }),
      )
    )?.status,
  ).toBe(503);
  expect((await handler(request("opaque-session")))?.status).toBe(401);
  expect((await handler(request(await f.token({ client_id: clientId }))))?.status).toBe(
    401,
  );
  expect((await handler(request(token, "https://example.invalid")))?.status).toBe(403);
  expect(firstParty).not.toHaveBeenCalled();
  expect((await handler(request(token)))?.status).toBe(204);
  expect(firstParty).toHaveBeenCalledWith(expect.any(Request), {
    accountId,
    clientIds: [clientId],
    loginExpiresAt: startTime + 60000,
  });
  f.advance(61000);
  expect((await handler(request(token)))?.status).toBe(401);
  expect(firstParty).toHaveBeenCalledTimes(1);
});
