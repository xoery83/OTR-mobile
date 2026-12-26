import assert from "node:assert/strict";
import test from "node:test";
import { generateKeyPairSync } from "node:crypto";
import { checkCandidateIngress, checkSharedDevIngress } from "./check-ingress.mjs";

const config = {
  issuer: "https://issuer.example.invalid",
  resource: "https://mcp.example.invalid/mcp",
  appApi: "https://api.example.invalid",
  protectedOrigins: ["https://production.example.invalid"],
};
const metadata = "https://mcp.example.invalid/.well-known/oauth-protected-resource/mcp";
const discovery = config.issuer + "/.well-known/oauth-authorization-server";
const headers = { "Cache-Control": "private, no-store" };
const { publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const publicJwk = { ...publicKey.export({ format: "jwk" }), kid: "public" };
const responseFor = {
  [config.issuer + "/healthz"]: () => new Response(null, { status: 204, headers }),
  [discovery]: () => Response.json({
    issuer: config.issuer, authorization_endpoint: config.issuer + "/auth",
    token_endpoint: config.issuer + "/token", revocation_endpoint: config.issuer + "/token/revocation",
    jwks_uri: config.issuer + "/jwks", authorization_response_iss_parameter_supported: true,
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"], scopes_supported: ["openid", "offline_access"],
  }),
  [config.issuer + "/jwks"]: () => Response.json({ keys: [publicJwk] }),
  [metadata]: () => Response.json({
    resource: config.resource, authorization_servers: [config.issuer],
    scopes_supported: ["openid"], bearer_methods_supported: ["header"],
  }, { headers }),
  [config.resource]: () => new Response(null, {
    status: 401, headers: { ...headers, "WWW-Authenticate": 'Bearer resource_metadata="' + metadata + '", scope="openid"' },
  }),
  "https://mcp.example.invalid/mcp/connections": () => new Response(null, { status: 401, headers }),
  "https://api.example.invalid/mcp/connections": () => new Response(null, { status: 401, headers }),
};
const disabled = () => new Response(null, { status: 503, headers });

test("enabled probes fixed unsigned routes and rejects unauthenticated revoke at both ingress points", async () => {
  const requests = [];
  const result = await checkCandidateIngress(config, "enabled", async (url, options) => {
    assert.equal(options.credentials, "omit");
    assert.equal(options.redirect, "error");
    assert(options.signal instanceof AbortSignal);
    if (options.method === "POST") {
      assert.match(url, /\/mcp\/connections$/);
      assert.deepEqual(options.headers, { "Content-Type": "application/json" });
      assert.deepEqual(JSON.parse(options.body), { provider: "claude" });
    } else {
      assert.equal(options.method, "GET");
      assert.equal(options.headers, undefined);
      assert.equal(options.body, undefined);
    }
    requests.push([options.method, url]);
    return responseFor[url]();
  });
  const expected = Object.keys(responseFor).flatMap((url) =>
    url.endsWith("/mcp/connections") ? [["GET", url], ["POST", url]] : [["GET", url]],
  );
  assert.deepEqual(requests, expected);
  assert.equal(result.checks.length, 9);
  await assert.rejects(checkCandidateIngress(config, "enabled", (url, options) =>
    options.method === "POST" && url.startsWith(config.appApi)
      ? new Response(null, { status: 405, headers })
      : responseFor[url](),
  ), /app_native_revoke_authentication: Unexpected HTTP status 405/);
});

test("disabled requires closed non-cacheable routes and rejects leaked bodies", async () => {
  assert.equal((await checkCandidateIngress(config, "disabled", disabled)).checks.length, 8);
  await assert.rejects(
    checkCandidateIngress(config, "disabled", () => new Response("redacted fixture", { status: 503, headers })),
    /issuer_health: Invalid contract response/,
  );
  await assert.rejects(
    checkCandidateIngress(config, "disabled", () => new Response(null, { status: 503 })),
    /issuer_health: Invalid contract response/,
  );
});

test("refuses protected hosts and inexact targets before starting a request", async () => {
  for (const bad of [
    { issuer: "https://api-dev.xoery.art." },
    { resource: "https://production.example.invalid:443/mcp" },
    { resource: "https://production.example.invalid:8443/mcp" },
    { appApi: "https://tuqigdxrvrerfewsxqgm.supabase.co" },
    { resource: config.resource + "?debug=true" },
    { appApi: "https://user:password@api.example.invalid" },
    { protectedOrigins: [] },
  ]) {
    let calls = 0;
    await assert.rejects(checkCandidateIngress({ ...config, ...bad }, "enabled", () => { calls++; }));
    assert.equal(calls, 0);
  }
});

test("rejects discovery drift, a large response, private JWKS and incorrect protected-resource advertisements", async () => {
  for (const [url, create] of [
    [config.issuer + "/healthz", () => new Response(null, { status: 204 })],
    [discovery, () => Response.json({ issuer: "https://wrong.example.invalid" })],
    [discovery, () => new Response("x".repeat(65537))],
    [config.issuer + "/jwks", () => Response.json({ keys: [{ ...publicJwk, d: "fixture" }] })],
    [config.issuer + "/jwks", () => Response.json({ keys: [{ kty: "RSA", kid: "incomplete" }] })],
    [metadata, () => Response.json({ resource: config.resource, authorization_servers: ["https://wrong.example.invalid"] }, { headers })],
    [metadata, async () => Response.json(await responseFor[metadata]().json())],
    [config.resource, () => new Response(null, { status: 401, headers })],
    [config.appApi + "/mcp/connections", () => new Response(null, { status: 404, headers })],
  ]) {
    await assert.rejects(checkCandidateIngress(config, "enabled", async (target) =>
      await (target === url ? create : responseFor[target])(),
    ));
  }
});

const dev = {
  ...config,
  issuer: "https://mcp-issuer-dev.xoery.art",
  resource: "https://api-dev.xoery.art/mcp",
  appApi: "https://api-dev.xoery.art",
  privateFileConsent: true,
};
const consent = dev.resource + "/file-consent";

test("attachment opt-in refuses non-DEV, public and ambiguous probes before sending", async () => {
  let calls = 0;
  const send = () => { calls++; return disabled(); };
  await assert.rejects(checkCandidateIngress({ ...config, privateFileConsent: true }, "disabled", send));
  for (const override of [
    { issuer: config.issuer }, { resource: "https://mcp.xoery.art/mcp" },
    { resource: config.resource }, { privateFileConsent: "true" },
  ]) {
    await assert.rejects(checkSharedDevIngress({ ...dev, ...override }, "disabled", send));
  }
  assert.equal(calls, 0);
});

test("attachment checks require exact, empty non-cacheable denies without credentials", async () => {
  for (const mode of ["enabled", "disabled"]) {
    const requests = [];
    const status = mode === "enabled" ? 401 : 503;
    const send = async (url, options) => {
      if (url === consent) {
        requests.push(options.method);
        assert.equal(options.credentials, "omit");
        assert.equal(options.redirect, "error");
        assert.deepEqual(options.headers, options.method === "GET" ? undefined : { "Content-Type": "application/json" });
        assert.equal(options.body, options.method === "GET" ? undefined : "{}");
        return new Response(null, { status, headers });
      }
      if (mode === "disabled") return disabled();
      const replace = (text) => text.replaceAll(dev.issuer, config.issuer).replaceAll(dev.appApi, "https://mcp.example.invalid");
      const reply = responseFor[replace(url)]();
      if (reply.status === 204) return reply;
      const adapt = (text) => text.replaceAll(config.issuer, dev.issuer).replaceAll("https://mcp.example.invalid", dev.appApi);
      return new Response(adapt(await reply.text()) || null, {
        status: reply.status, headers: JSON.parse(adapt(JSON.stringify(Object.fromEntries(reply.headers)))),
      });
    };
    const report = await checkSharedDevIngress(dev, mode, send);
    assert.deepEqual(requests, ["GET", "POST"]);
    assert.equal(report.checks.filter((name) => name.startsWith("private_file_")).length, 2);
    for (const wrong of [
      () => new Response(null, { status: 404, headers }),
      () => new Response(null, { status: status === 401 ? 503 : 401, headers }),
      () => new Response(null, { status }),
      () => new Response("sensitive fixture", { status, headers }),
    ]) {
      await assert.rejects(checkSharedDevIngress(dev, mode, (url, options) =>
        url === consent && options.method === "POST" ? wrong() : send(url, options)),
      /^Error: private_file_decision_authentication: (Invalid contract response|Unexpected HTTP status [0-9]+)\.$/);
    }
  }
});
