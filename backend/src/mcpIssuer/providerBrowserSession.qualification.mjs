import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const candidatePath = pathToFileURL(resolve(process.argv[2]));
const { createMcpIssuer } = await import(candidatePath);
const { default: MemoryAdapter } = await import(
  new URL("./node_modules/oidc-provider/lib/adapters/memory_adapter.js", candidatePath)
);
const { default: Keygrip } = await import(
  new URL("./node_modules/keygrip/index.js", candidatePath)
);
const resource = "https://resource.example.invalid/mcp";
const callback = "https://chatgpt.com/connector_platform_oauth_redirect";
const previousClientId = randomUUID();
const nextClientId = randomUUID();
const previousAccountId = randomUUID();
const cookieKey = randomBytes(32).toString("hex");
const signingKey = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({
  format: "jwk",
});
let accountLookups = 0;
const seenNonSessionCookies = [];
const provider = createMcpIssuer({
  issuer: "https://127.0.0.1",
  resource,
  adapter: { Adapter: MemoryAdapter, transaction: (callback) => callback() },
  clients: [
    {
      client_id: previousClientId,
      token_endpoint_auth_method: "none",
      redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
    },
    {
      client_id: nextClientId,
      token_endpoint_auth_method: "client_secret_basic",
      client_secret: randomBytes(32).toString("base64url"),
      redirect_uris: [callback],
    },
  ],
  jwks: { keys: [{ ...signingKey, kid: "qualification" }] },
  cookieKeys: [cookieKey],
  async verifyBrowserAccount() {
    accountLookups += 1;
    return null;
  },
  verifyActiveGrant: async () => null,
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

const server = createServer(provider.callback());
await new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(0, "127.0.0.1", resolve);
});
try {
  const start = (redirect) => {
    const url = new URL("http://127.0.0.1:" + server.address().port + "/auth");
    url.search = new URLSearchParams({
      response_type: "code",
      client_id: nextClientId,
      redirect_uri: redirect,
      resource,
      scope: "openid email offline_access",
      code_challenge: createHash("sha256").update(randomBytes(32)).digest("base64url"),
      code_challenge_method: "S256",
      state: randomUUID(),
      ui_locales: "zh-CN",
    });
    return fetch(url, { headers: { Cookie: cookie }, redirect: "manual" });
  };

  const invalid = await start("https://chatgpt.com/wrong-callback");
  assert.equal(invalid.status, 400);
  assert.deepEqual(invalid.headers.getSetCookie(), []);
  await invalid.body?.cancel();

  const accepted = await start(callback);
  assert.equal(accepted.status, 303);
  const location = accepted.headers.get("location");
  assert.match(location, /^\/oauth\/interaction\/[A-Za-z0-9_-]+$/);
  const interactionId = location.split("/").at(-1);
  const interaction = await provider.Interaction.find(interactionId);
  assert.equal(interaction.prompt.name, "login");
  assert.equal(interaction.session?.accountId, undefined);
  assert.equal(interaction.params.client_id, nextClientId);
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
  assert.deepEqual(seenNonSessionCookies, [true, true]);
  assert.equal(accountLookups, 0);
  assert.equal(
    (await provider.Session.find(priorSession.id)).accountId,
    previousAccountId,
  );
  assert.equal((await provider.Grant.find(priorGrantId)).clientId, previousClientId);
  await accepted.body?.cancel();
  console.log(
    "PASS stale browser Session isolates the fresh Client login and retains prior Client authorization",
  );
} finally {
  await new Promise((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
}
