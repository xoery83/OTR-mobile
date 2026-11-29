import { randomUUID } from "node:crypto";
import { errors, generateKeyPair, SignJWT } from "jose";
import { expect, it, vi } from "vitest";
import { createOAuthAuthorizer } from "./oauth";
import { createBetaPrincipalVerifier } from "./betaOAuth";
import { createBetaMcpHandler } from "./beta";

const issuer = "https://auth.example.invalid/auth/v1";
const resource = "https://mcp.example.invalid/mcp";

async function fixture(provider: typeof fetch, keyFailure?: Error) {
  const keys = await generateKeyPair("ES256");
  const accountId = randomUUID(),
    clientId = randomUUID();
  const token = await new SignJWT({
    sub: accountId,
    client_id: clientId,
    session_id: randomUUID(),
    role: "authenticated",
    otr_scopes: ["otr.trips.read"],
  })
    .setIssuer(issuer)
    .setAudience(resource)
    .setIssuedAt()
    .setExpirationTime("1m")
    .setProtectedHeader({ alg: "ES256", typ: "at+jwt" })
    .sign(keys.privateKey);
  const verify = createBetaPrincipalVerifier(issuer, "synthetic-public-key", provider);
  const bind = vi.fn(async () => ({ read: async () => Response.json({}) }));
  const inactive = vi.fn();
  const authorize = createOAuthAuthorizer({
    issuer,
    resource,
    key: keyFailure
      ? async () => {
          throw keyFailure;
        }
      : keys.publicKey,
    isGrantActive: async (grant, signal, evidence) =>
      !!(await verify(grant, signal, evidence)),
    bindBackend: bind,
    onInactiveGrant: inactive,
  });
  const handle = createBetaMcpHandler({ resource, authorize });
  const request = () =>
    new Request(resource, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
  return { handle, request, bind, inactive, accountId, clientId };
}

it.each([401, 403])(
  "keeps explicit issuer denial %s as AUTH_REQUIRED without binding business ports",
  async (status) => {
    const f = await fixture(async () => new Response(null, { status }));
    const response = await f.handle(f.request());
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: { code: "AUTH_REQUIRED" } });
    expect(f.bind).not.toHaveBeenCalled();
  },
);

it.each([429, 500, 503])(
  "keeps issuer %s availability failures out of credential rejection",
  async (status) => {
    const f = await fixture(async () => new Response("private diagnostic", { status }));
    const response = await f.handle(f.request());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: { code: "MCP_REQUEST_UNAVAILABLE" } });
    expect(response.headers.has("WWW-Authenticate")).toBe(false);
    expect(f.bind).not.toHaveBeenCalled();
    expect(f.inactive).not.toHaveBeenCalled();
  },
);

it("keeps network failure out of credential rejection and does not retry", async () => {
  const provider = vi.fn<typeof fetch>(async () => {
    throw new TypeError("private network detail");
  });
  const f = await fixture(provider);
  const response = await f.handle(f.request());
  expect(response.status).toBe(503);
  expect(await response.text()).not.toContain("private");
  expect(provider).toHaveBeenCalledTimes(1);
  expect(f.bind).not.toHaveBeenCalled();
  expect(f.inactive).not.toHaveBeenCalled();
});

it("keeps a bounded, abort-ignoring issuer timeout unavailable with no retry or business call", async () => {
  const provider = vi.fn<typeof fetch>(() => new Promise(() => {}));
  const f = await fixture(provider);
  vi.useFakeTimers();
  try {
    const result = f.handle(f.request());
    await vi.waitUntil(() => provider.mock.calls.length === 1);
    await vi.advanceTimersByTimeAsync(10001);
    const response = await result;
    expect(response.status).toBe(503);
    expect(f.bind).not.toHaveBeenCalled();
    expect(f.inactive).not.toHaveBeenCalled();
    expect(provider).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

it.each([new errors.JWKSTimeout(), new TypeError("private JWKS network failure")])(
  "does not label key lookup failure as invalid credentials: %s",
  async (failure) => {
    const provider = vi.fn<typeof fetch>();
    const f = await fixture(provider, failure);
    const response = await f.handle(f.request());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: { code: "MCP_REQUEST_UNAVAILABLE" } });
    expect(response.headers.has("WWW-Authenticate")).toBe(false);
    expect(provider).not.toHaveBeenCalled();
    expect(f.bind).not.toHaveBeenCalled();
  },
);

it("does not bind business ports when live grants cannot be read after a valid user read", async () => {
  let f: Awaited<ReturnType<typeof fixture>>;
  const provider = vi.fn<typeof fetch>(async (url) =>
    String(url).endsWith("/user")
      ? Response.json({ id: f.accountId, is_anonymous: false })
      : new Response(null, { status: 503 }),
  );
  f = await fixture(provider);
  expect((await f.handle(f.request())).status).toBe(503);
  expect(provider).toHaveBeenCalledTimes(2);
  expect(f.bind).not.toHaveBeenCalled();
  expect(f.inactive).not.toHaveBeenCalled();
});

it("allows a later independent discovery read after recovery without auto-retry or a new identity", async () => {
  let f: Awaited<ReturnType<typeof fixture>>;
  const provider = vi.fn<typeof fetch>(async (url) =>
    String(url).endsWith("/user")
      ? Response.json({ id: f.accountId, is_anonymous: false })
      : Response.json([
          {
            client: { id: f.clientId },
            scopes: ["openid"],
            granted_at: new Date(Date.now() - 1000).toISOString(),
          },
        ]),
  );
  provider.mockResolvedValueOnce(new Response(null, { status: 503 }));
  f = await fixture(provider);
  expect((await f.handle(f.request())).status).toBe(503);
  expect(provider).toHaveBeenCalledTimes(1);
  const response = await f.handle(f.request());
  expect(response.status).toBe(200);
  await response.text();
  expect(provider).toHaveBeenCalledTimes(3);
  expect(f.bind).toHaveBeenCalledTimes(1);
  expect(f.inactive).not.toHaveBeenCalled();
  await f.handle.close();
});
