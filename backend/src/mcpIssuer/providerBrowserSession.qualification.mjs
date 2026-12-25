import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const candidatePath = pathToFileURL(resolve(process.argv[2]));
const production = process.argv[3] === "--production-lifetimes";
const {
  betaCapabilities,
  createMcpIssuer,
  createMcpIssuerBrowserSession,
  createMcpIssuerCandidate,
} = await import(candidatePath);
const authOrigin = "https://auth.example.invalid";
const publicResource = "https://mcp.xoery.art/mcp";
const publicIssuer = "https://mcp-auth.xoery.art";
const isolatedResource = "https://resource.example.invalid/mcp";
const isolatedIssuer = "https://issuer.example.invalid";
function candidateInput(resource, issuer = resource === publicResource ? publicIssuer : isolatedIssuer) {
  return {
    issuer,
    enabled: () => false,
    readiness: async () => false,
    authIssuer: authOrigin + "/auth/v1",
    browserUi: { authOrigin, publishableKey: "sb_publishable_fixture", providers: [] },
    profileBootstrap: { ensure: async () => {} },
    pin: {
      contractVersion: 1,
      policyHash: "a".repeat(64),
      identityScopes: ["openid", "offline_access"],
      policy: {
        id: "public-booking-qualification",
        version: "1",
        resource,
        permissions: betaCapabilities.map(({ capabilityId }) => capabilityId),
        business_scopes: ["otr.trips.read", "otr.trips.write"],
        allow_reuse: false,
        grant_ttl_seconds: 600,
      },
    },
    resourcePorts: { dependencies: { coreConnection: { read: {} } } },
  };
}
for (const input of [
  candidateInput(publicResource, isolatedIssuer),
  candidateInput(publicResource, publicIssuer + "/"),
  candidateInput(isolatedResource, publicIssuer),
  candidateInput(isolatedResource, publicIssuer + "/"),
  candidateInput(isolatedResource, "https://mcp-auth.xoery.art."),
  candidateInput("https://mcp.xoery.art./mcp", isolatedIssuer),
  candidateInput(isolatedResource, "https://mcp.xoery.art"),
  candidateInput("https://mcp-auth.xoery.art/mcp", isolatedIssuer),
]) {
  assert.throws(
    () => createMcpIssuerCandidate(input),
    /public MCP resource and issuer must be configured together/,
  );
}
assert.throws(
  () => createMcpIssuerCandidate(candidateInput(publicResource)),
  /scoped Core Reader/,
);
const optedIn = candidateInput(publicResource);
optedIn.resourcePorts.dependencies.coreConnection.publicMcpRead = {
  collection: async () => { throw Error("unexpected read during startup"); },
  itemSnapshot: async () => { throw Error("unexpected read during startup"); },
};
// The supplied fixture has no browser assets, so assembly must still stop at its next gate.
assert.throws(() => createMcpIssuerCandidate(optedIn), /Invalid branded OAuth browser configuration/);
assert.throws(
  () => createMcpIssuerCandidate(candidateInput(isolatedResource)),
  /Invalid branded OAuth browser configuration/,
);
const { default: MemoryAdapter } = await import(
  new URL("./node_modules/oidc-provider/lib/adapters/memory_adapter.js", candidatePath)
);
const { default: Keygrip } = await import(
  new URL("./node_modules/keygrip/index.js", candidatePath)
);
const portal = production && process.argv[4] === "--portal";
const exchangeCase = process.argv[5] ?? "explicit";
assert.ok(["explicit", "omitted", "empty", "wrong", "duplicate", "no-callback", "other-client", "form-secret", "long-form"].includes(exchangeCase));
const resource = portal ? publicResource : isolatedResource;
const issuer = portal ? publicIssuer : "https://127.0.0.1";
const callback = "https://chatgpt.com/connector_platform_oauth_redirect";
const previousClientId = randomUUID();
const nextClientId = randomUUID();
const previousAccountId = randomUUID();
const nextAccountId = randomUUID();
const clientSecret = randomBytes(32).toString("base64url");
const verifier = randomBytes(32).toString("base64url");
const state = randomUUID();
const identityScopes = ["openid", "offline_access"];
const scope = identityScopes.join(" ");
let approvedGrantId;
const cookieKey = randomBytes(32).toString("hex");
const signingKey = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({
  format: "jwk",
});
let accountLookups = 0;
const seenNonSessionCookies = [];
const completedExchanges = [];
const store = {
  Adapter: MemoryAdapter,
  transaction: (callback) => callback(),
  lockInteraction: async () => true,
  lockConnectionGeneration: async () => "0",
  async completeCodeExchange(binding) {
    completedExchanges.push(binding);
  },
};
const provider = createMcpIssuer({
  issuer,
  resource,
  identityScopes,
  publicChatGptClientId: portal && exchangeCase !== "other-client" ? nextClientId : undefined,
  connectionLifetimeProfile: production ? "production" : "development",
  adapter: store,
  clients: [
    {
      client_id: previousClientId,
      token_endpoint_auth_method: "none",
      redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
    },
    {
      client_id: nextClientId,
      token_endpoint_auth_method: "client_secret_basic",
      client_secret: clientSecret,
      redirect_uris: [callback],
    },
  ],
  jwks: { keys: [{ ...signingKey, kid: "qualification" }] },
  cookieKeys: [cookieKey],
  async verifyBrowserAccount(_ctx, accountId) {
    accountLookups += 1;
    return accountId === nextAccountId ? { accountId } : null;
  },
  async verifyActiveGrant({ grantId, accountId, clientId }) {
    return grantId === approvedGrantId &&
      accountId === nextAccountId &&
      clientId === nextClientId
      ? { accountId, expiresAt: Date.now() + 60_000 }
      : null;
  },
});
provider.use(async (ctx, next) => {
  seenNonSessionCookies.push(ctx.req.headers.cookie?.includes("tripxo_fixture=retained"));
  await next();
});

const priorGrant = new provider.Grant({
  accountId: previousAccountId,
  clientId: previousClientId,
});
priorGrant.addOIDCScope("openid offline_access");
priorGrant.addResourceScope(resource, "openid");
const priorGrantId = await priorGrant.save();
const priorSession = new provider.Session({
  accountId: previousAccountId,
  loginTs: Math.floor(Date.now() / 1000),
  authorizations: { [previousClientId]: { grantId: priorGrantId } },
});
await priorSession.save(600);
const sessionName = provider.cookieName("session");
const session = `${sessionName}=${priorSession.id}`;
const cookie = `tripxo_fixture=retained; ${session}; ${sessionName}.sig=${new Keygrip([cookieKey]).sign(session)}`;

// Only the fixture's interaction handler substitutes deterministic identity and Consent.
// Authorization, browser resume, callback and exchange still use the packaged provider.
const providerHttp = provider.callback();
const brandedBrowser = createMcpIssuerBrowserSession({
  issuer,
  pin: {
    contractVersion: 1,
    policyHash: "a".repeat(64),
    identityScopes,
    policy: {
      id: "mcp",
      version: "qualification",
      resource,
      permissions: ["otr.read"],
      business_scopes: ["otr.trips.read", "otr.trips.write"],
      allow_reuse: false,
      grant_ttl_seconds: 600,
    },
  },
  clients: { [nextClientId]: { name: "ChatGPT", redirects: [callback] } },
  identity: {},
  consent: {},
  profileBootstrap: {},
  login: async () => null,
  render: (view) => view.kind,
})
  .bindStore(store)
  .attach({ provider, approve: async () => null });
const server = createServer((req, res) => {
  if (req.method === "GET" && req.url.startsWith("/oauth/interaction/")) {
    brandedBrowser.render(req, res).catch(() => res.writeHead(500).end());
    return;
  }
  if (req.method !== "POST" || req.url !== "/qualification/interaction") {
    providerHttp(req, res);
    return;
  }
  completeFixtureInteraction(req, res).catch((error) => {
    res.writeHead(500).end(error.message);
  });
});
async function completeFixtureInteraction(req, res) {
  const details = await provider.interactionDetails(req, res);
  assert.equal(details.params.client_id, nextClientId);
  let result;
  if (details.prompt.name === "login") {
    result = { login: { accountId: nextAccountId, remember: false } };
  } else {
    assert.equal(details.prompt.name, "consent");
    assert.equal(details.session.accountId, nextAccountId);
    const grant = new provider.Grant({
      clientId: nextClientId,
      accountId: nextAccountId,
    });
    grant.addOIDCScope(scope);
    grant.addResourceScope(resource, "openid");
    approvedGrantId = await grant.save();
    result = { consent: { grantId: approvedGrantId } };
  }
  const resume = await provider.interactionResult(req, res, result, {
    mergeWithLastSubmission: false,
  });
  res.writeHead(303, { Location: resume }).end();
}
await new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(0, "127.0.0.1", resolve);
});
try {
  for (const path of [
    "/.well-known/oauth-authorization-server",
    "/.well-known/openid-configuration",
  ]) {
    const discovery = await fetch("http://127.0.0.1:" + server.address().port + path);
    assert.equal(discovery.status, 200);
    const payload = await discovery.json();
    assert.deepEqual(payload.scopes_supported.sort(), [...identityScopes].sort());
  }
  seenNonSessionCookies.length = 0;
  const start = (redirect, prompt, omitPair = false) => {
    const url = new URL("http://127.0.0.1:" + server.address().port + "/auth");
    url.search = new URLSearchParams({
      response_type: "code",
      client_id: nextClientId,
      redirect_uri: redirect,
      ...(omitPair ? {} : { resource, scope }),
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      state,
      ui_locales: "zh-CN",
    });
    if (prompt) url.searchParams.set("prompt", prompt);
    return fetch(url, { headers: { Cookie: cookie }, redirect: "manual" });
  };

  const invalid = await start("https://chatgpt.com/wrong-callback");
  assert.equal(invalid.status, 400);
  assert.deepEqual(invalid.headers.getSetCookie(), []);
  await invalid.body?.cancel();

  const silent = await start(callback, "none");
  const silentCallback = new URL(silent.headers.get("location"));
  assert.equal(silent.status, 303);
  assert.equal(silentCallback.origin + silentCallback.pathname, callback);
  assert.equal(silentCallback.searchParams.get("error"), "login_required");
  assert.deepEqual(silent.headers.getSetCookie(), []);
  await silent.body?.cancel();

  const omitted = await start(callback, portal ? "none" : undefined, true);
  assert.equal(omitted.status, 303);
  const rejected = new URL(omitted.headers.get("location"));
  assert.equal(rejected.origin + rejected.pathname, callback);
  assert.equal(rejected.searchParams.get("error"), "invalid_target");
  await omitted.body?.cancel();
  assert.equal(seenNonSessionCookies.pop(), true);

  const accepted = await start(callback, undefined, portal && exchangeCase !== "other-client");
  assert.equal(accepted.status, 303);
  const location = accepted.headers.get("location");
  assert.match(location, /^\/oauth\/interaction\/[A-Za-z0-9_-]+$/);
  const interactionId = location.split("/").at(-1);
  const interaction = await provider.Interaction.find(interactionId);
  assert.equal(interaction.prompt.name, "login");
  assert.equal(interaction.session?.accountId, undefined);
  assert.equal(interaction.params.client_id, nextClientId);
  assert.equal(interaction.params.prompt, "consent");
  assert.equal(interaction.params.scope, scope);
  assert.equal(interaction.params.resource, resource);
  const setCookies = accepted.headers.getSetCookie();
  assert.ok(
    setCookies.some(
      (value) => value.startsWith(sessionName + "=;") && /expires=/i.test(value),
    ),
  );
  assert.ok(
    setCookies.some(
      (value) => value.startsWith(sessionName + ".sig=") && /expires=/i.test(value),
    ),
  );
  assert.ok(
    setCookies.some((value) => value.startsWith(provider.cookieName("resume") + "=")),
  );
  assert.deepEqual(seenNonSessionCookies, [true, true, true]);
  assert.equal(accountLookups, 0);
  assert.equal(
    (await provider.Session.find(priorSession.id)).accountId,
    previousAccountId,
  );
  assert.equal((await provider.Grant.find(priorGrantId)).clientId, previousClientId);
  await accepted.body?.cancel();

  const jar = new Map(cookie.split("; ").map((pair) => pair.split("=", 2)));
  const storeCookies = (response) => {
    for (const header of response.headers.getSetCookie()) {
      const [pair] = header.split(";");
      const [name, value] = pair.split("=", 2);
      if (!value || /expires=Thu, 01 Jan 1970/i.test(header)) jar.delete(name);
      else jar.set(name, value);
    }
  };
  storeCookies(accepted);
  assert.equal(jar.has(sessionName), false);
  assert.equal(jar.has(sessionName + ".sig"), false);
  const request = async (path, method = "GET") => {
    const headers = {
      Cookie: Array.from(jar, ([name, value]) => name + "=" + value).join("; "),
    };
    const response = await fetch("http://127.0.0.1:" + server.address().port + path, {
      method,
      headers,
      redirect: "manual",
    });
    storeCookies(response);
    const location = response.headers.get("location");
    if (response.status !== 303)
      throw Error("Expected OAuth redirect, got HTTP " + response.status);
    await response.body?.cancel();
    return new URL(location, provider.issuer);
  };

  const branded = await fetch("http://127.0.0.1:" + server.address().port + location, {
    headers: {
      Cookie: Array.from(jar, ([name, value]) => name + "=" + value).join("; "),
    },
  });
  assert.equal(branded.status, 200);
  assert.equal(await branded.text(), "LOGIN");
  storeCookies(branded);

  const loginResume = await request("/qualification/interaction", "POST");
  assert.match(loginResume.pathname, /^\/auth\/[A-Za-z0-9_-]+$/);
  const consent = await request(loginResume.pathname);
  assert.match(consent.pathname, /^\/oauth\/interaction\/[A-Za-z0-9_-]+$/);
  const consentResume = await request("/qualification/interaction", "POST");
  assert.match(consentResume.pathname, /^\/auth\/[A-Za-z0-9_-]+$/);
  const authorized = await request(consentResume.pathname);
  assert.equal(authorized.origin + authorized.pathname, callback);
  assert.equal(authorized.searchParams.get("state"), state);
  assert.equal(authorized.searchParams.get("iss"), provider.issuer);
  assert.ok(authorized.searchParams.get("code"));

  const exchangeCode = (codeVerifier) => {
    const body = new URLSearchParams({
      grant_type: "authorization_code",
      code: authorized.searchParams.get("code"),
      code_verifier: codeVerifier,
    });
    if (exchangeCase !== "no-callback") body.set("redirect_uri", callback);
    if (exchangeCase === "explicit" || exchangeCase === "duplicate") body.set("resource", resource);
    if (exchangeCase === "duplicate") body.append("resource", resource);
    if (exchangeCase === "wrong") body.set("resource", "https://other.example.invalid/mcp");
    if (exchangeCase === "empty") body.set("resource", "");
    if (exchangeCase === "form-secret") {
      body.set("client_id", nextClientId);
      body.set("client_secret", clientSecret);
    }
    if (exchangeCase === "long-form") {
      for (let i = 0; i < 1_000; i++) body.append("pad", "x");
      body.append("resource", "https://other.example.invalid/mcp");
    }
    return fetch("http://127.0.0.1:" + server.address().port + "/token", {
      method: "POST",
      headers: exchangeCase === "form-secret" ? {} : {
        Authorization:
          "Basic " + Buffer.from(nextClientId + ":" + clientSecret).toString("base64"),
      },
      body,
    });
  };
  assert.deepEqual(completedExchanges, []);
  const wrongPKCE = await exchangeCode(randomBytes(32).toString("base64url"));
  assert.equal(wrongPKCE.status, 400);
  assert.equal((await wrongPKCE.json()).error, "invalid_grant");
  assert.deepEqual(completedExchanges, []);
  const exchange = await exchangeCode(verifier);
  if (exchangeCase !== "explicit" && !(portal && exchangeCase === "omitted")) {
    assert.equal(exchange.status, 400);
    const denied = await exchange.json();
    assert.equal(denied.error, "invalid_target");
    assert.equal(denied.access_token, undefined);
    assert.equal(denied.refresh_token, undefined);
    assert.deepEqual(completedExchanges, []);
    console.log("PASS rejected code exchange", exchangeCase, denied.error);
  } else {
    assert.equal(exchange.status, 200);
    assert.deepEqual(completedExchanges, [{
      grantId: approvedGrantId, accountId: nextAccountId, clientId: nextClientId, resource,
    }]);
    const issued = await exchange.json();
    const access = await provider.AccessToken.find(issued.access_token);
    assert.equal(access.accountId, nextAccountId);
    assert.equal(access.clientId, nextClientId);
    assert.equal(access.aud, resource);
    assert.ok(issued.expires_in > 0 && issued.expires_in <= 60);
    if (production) {
      const refresh = await provider.RefreshToken.find(issued.refresh_token);
      assert.equal(refresh.grantId, approvedGrantId);
      assert.ok((refresh.exp - Math.floor(Date.now() / 1_000)) > 0);
      assert.ok(refresh.exp - Math.floor(Date.now() / 1_000) <= 60);
    }
  }
  assert.equal((await provider.Grant.find(priorGrantId)).clientId, previousClientId);
  assert.equal(
    (await provider.Session.find(priorSession.id)).accountId,
    previousAccountId,
  );
  console.log(
    "PASS stale browser Session isolates the fresh Client login and retains prior Client authorization",
  );
} finally {
  await new Promise((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
}
