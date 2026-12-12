import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const candidatePath = pathToFileURL(resolve(process.argv[2]));
const { createMcpIssuer, createMcpIssuerAuthority, createSupabaseMcpIdentity } =
  await import(candidatePath);
// This test uses the pinned provider's in-memory adapter. Persistence is tested
// separately by the PostgreSQL qualifications.
const { default: MemoryAdapter } = await import(
  new URL("./node_modules/oidc-provider/lib/adapters/memory_adapter.js", candidatePath)
);

const issuer = "https://127.0.0.1";
const resource = "https://mcp.example.invalid/mcp";
const authIssuer = "https://auth.example.invalid/auth/v1";
const accountId = randomUUID();
const clientId = randomUUID();
const peerClientId = randomUUID();
const peerClientSecret = randomBytes(32).toString("base64url");
const authSessionId = randomUUID();
const production = process.argv[3] === "--production-lifetimes";
const day = 24 * 60 * 60 * 1_000;
const identityLifetime = production ? 90 * day : 1_200_000;
const accessSeconds = production ? 900 : 300;
const jwk = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ format: "jwk" });
const rows = new Map();
const artifactStorage = new Map();
const systemNow = Date.now;
let closeAuthorityAfterMint = null;
let continuityAvailable = true;

class TransactionFixtureAdapter extends MemoryAdapter {
  constructor(model) {
    super(model, artifactStorage);
  }
  async upsert(id, payload, expiresIn) {
    await super.upsert(id, payload, expiresIn);
    if (this.model === "AccessToken" && closeAuthorityAfterMint !== null) {
      const now = closeAuthorityAfterMint;
      closeAuthorityAfterMint = null;
      Date.now = () => now;
    }
  }
}

async function transaction(run) {
  const snapshot = structuredClone(artifactStorage);
  try {
    return await run();
  } catch (error) {
    artifactStorage.clear();
    for (const [key, value] of snapshot) artifactStorage.set(key, value);
    throw error;
  }
}
const identity = createSupabaseMcpIdentity({
  issuer: authIssuer,
  publishableKey: "sb_publishable_fixture",
  maxLifetimeMs: identityLifetime,
  key: async () => { throw Error("No login token in this fixture"); },
  readContinuity: async () => continuityAvailable ? "ACTIVE" : "UNKNOWN",
});
const verifyActiveGrant = createMcpIssuerAuthority({
  read: async ({ grantId }) => rows.get(grantId) ?? null,
  checkIdentity: identity.check,
  verifyConsent: async ({ grantId }) => {
    const row = rows.get(grantId);
    return {
      accountId: row.accountId,
      sessionId: row.sessionId,
      evidenceId: row.consentEvidenceId,
      policyHash: row.policyHash,
      expiresAt: row.expiresAt,
      scopes: ["otr.trips.read"],
    };
  },
});
const provider = createMcpIssuer({
  issuer,
  resource,
  identityScopes: ["openid", "offline_access"],
  clients: [{
    client_id: clientId,
    client_name: "Isolated qualification",
    token_endpoint_auth_method: "none",
    redirect_uris: ["https://client.example.invalid/callback"],
  }, {
    client_id: peerClientId,
    client_name: "Independent confidential client",
    token_endpoint_auth_method: "client_secret_basic",
    client_secret: peerClientSecret,
    redirect_uris: ["https://peer-client.example.invalid/callback"],
  }],
  jwks: { keys: [{ ...jwk, kid: "qualification" }] },
  cookieKeys: [randomBytes(32).toString("hex")],
  adapter: {
    Adapter: TransactionFixtureAdapter,
    transaction,
    async completeCodeExchange() { assert.fail("Refresh cannot replace a Grant"); },
  },
  verifyBrowserAccount: async () => null,
  verifyActiveGrant,
  connectionLifetimeProfile: production ? "production" : "development",
});
const client = await provider.Client.find(clientId);
const peerClient = await provider.Client.find(peerClientId);

async function issue(authorityExpiry, selectedClient = client) {
  const clientId = selectedClient.clientId;
  const grant = new provider.Grant({ clientId, accountId });
  grant.addOIDCScope("openid offline_access");
  grant.addResourceScope(resource, "openid");
  const grantId = await grant.save();
  rows.set(grantId, {
    issuer, resource, clientId, accountId, grantId, authIssuer, authSessionId,
    sessionId: randomUUID(),
    consentEvidenceId: randomUUID(),
    policyHash: "a".repeat(64),
    authenticatedAt: authorityExpiry - identityLifetime,
    loginExpiresAt: authorityExpiry,
    identityExpiresAt: authorityExpiry,
    expiresAt: authorityExpiry,
  });
  return new provider.RefreshToken({
    client: selectedClient, accountId, grantId, resource,
    scope: "openid offline_access",
    gty: "authorization_code",
    ...(production ? { exp: Math.floor((Date.now() + 30 * day) / 1_000) } : {}),
  }).save();
}

const expired = await issue(Date.now() - 10_000);
const currentExpiry = Date.now() + (accessSeconds + 300) * 1_000;
const current = await issue(currentExpiry);
const nearExpiry = Date.now() + 60_000;
const near = await issue(nearExpiry);
const lateExpiry = Date.now() + 60_000;
const late = await issue(lateExpiry);
const interrupted = await issue(Date.now() + 60_000);
const server = createServer(provider.callback());
await new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(0, "127.0.0.1", resolve);
});

try {
  const origin = "http://127.0.0.1:" + server.address().port;
  for (const path of [
    "/.well-known/oauth-authorization-server",
    "/.well-known/openid-configuration",
  ]) {
    const response = await fetch(origin + path);
    assert.equal(response.status, 200);
    const metadata = await response.json();
    assert.equal(new URL(metadata.revocation_endpoint).pathname, "/token/revocation");
    assert.ok(metadata.revocation_endpoint_auth_methods_supported.includes("none"));
    assert.ok(metadata.revocation_endpoint_auth_methods_supported.includes("client_secret_basic"));
    assert.deepEqual(
      metadata.revocation_endpoint_auth_methods_supported,
      metadata.token_endpoint_auth_methods_supported,
    );
    assert.deepEqual(
      metadata.revocation_endpoint_auth_signing_alg_values_supported,
      metadata.token_endpoint_auth_signing_alg_values_supported,
    );
  }
  const peerAuthorization = "Basic " + Buffer.from(
    peerClientId + ":" + peerClientSecret,
  ).toString("base64");

  async function refresh(refreshToken, requestedResource, authorization) {
    const response = await fetch(origin + "/token", {
      method: "POST",
      headers: authorization ? { authorization } : {},
      body: new URLSearchParams({
        grant_type: "refresh_token",
        ...(authorization ? {} : { client_id: clientId }),
        refresh_token: refreshToken,
        ...(requestedResource === undefined ? {} : { resource: requestedResource }),
      }),
    });
    return { status: response.status, body: await response.json() };
  }

  async function revoke(token, authorization) {
    const response = await fetch(origin + "/token/revocation", {
      method: "POST",
      headers: authorization ? { authorization } : {},
      body: new URLSearchParams({
        ...(authorization ? {} : { client_id: clientId }),
        token,
        token_type_hint: "refresh_token",
      }),
    });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "");
  }

  assert.equal((await provider.RefreshToken.find(expired))?.isExpired, false);
  const denied = await refresh(expired);
  assert.equal(denied.status, 400);
  assert.equal(denied.body.error, "invalid_grant");
  assert.equal("access_token" in denied.body, false);
  assert.equal("refresh_token" in denied.body, false);
  const retainedExpired = await provider.RefreshToken.find(expired);
  assert.ok(retainedExpired);
  assert.equal(Boolean(retainedExpired.consumed), false);

  const accepted = await refresh(current);
  assert.equal(accepted.status, 200);
  assert.equal(typeof accepted.body.refresh_token, "string");
  assert.notEqual(accepted.body.refresh_token, current);
  assert.equal(Boolean((await provider.RefreshToken.find(current))?.consumed), true);
  const access = await provider.AccessToken.find(accepted.body.access_token);
  assert.equal(access.aud, resource);
  assert.equal(access.clientId, clientId);
  assert.equal(access.accountId, accountId);
  assert.equal(accepted.body.expires_in, accessSeconds);
  assert.ok(access.exp * 1_000 < currentExpiry);

  const shortened = await refresh(near);
  assert.equal(shortened.status, 200);
  assert.ok(shortened.body.expires_in > 0 && shortened.body.expires_in <= 60);
  const shortenedAccess = await provider.AccessToken.find(shortened.body.access_token);
  assert.ok(shortenedAccess.exp * 1_000 <= nearExpiry);

  continuityAvailable = false;
  const unavailable = await refresh(interrupted);
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.body.error, "temporarily_unavailable");
  assert.equal("access_token" in unavailable.body, false);
  assert.equal("refresh_token" in unavailable.body, false);
  assert.equal(Boolean((await provider.RefreshToken.find(interrupted))?.consumed), false);
  continuityAvailable = true;
  const recovered = await refresh(interrupted);
  assert.equal(recovered.status, 200);
  assert.equal(typeof recovered.body.refresh_token, "string");
  assert.notEqual(recovered.body.refresh_token, interrupted);
  const lateGrant = (await provider.RefreshToken.find(late)).grantId;
  closeAuthorityAfterMint = lateExpiry + 1_000;
  try {
    const tooLate = await refresh(late);
    assert.equal(closeAuthorityAfterMint, null);
    assert.equal(tooLate.status, 503);
    assert.equal(tooLate.body.error, "temporarily_unavailable");
    assert.equal("access_token" in tooLate.body, false);
    assert.equal("refresh_token" in tooLate.body, false);
    assert.equal(Boolean((await provider.RefreshToken.find(late))?.consumed), false);
    const currentArtifacts = [...artifactStorage].filter(
      ([key, value]) => /^(AccessToken|RefreshToken):/.test(key) && value.grantId === lateGrant,
    );
    assert.equal(currentArtifacts.length, 1);
    assert.match(currentArtifacts[0][0], /^RefreshToken:/);
  } finally {
    Date.now = systemNow;
  }

  // Advance beyond the access token and provider clock tolerance.
  Date.now = () => systemNow() + (accessSeconds + 16) * 1_000;
  try {
    assert.equal(await provider.AccessToken.find(accepted.body.access_token), undefined);
    const wrongResource = await refresh(
      accepted.body.refresh_token,
      "https://another-resource.example.invalid/mcp",
    );
    assert.equal(wrongResource.status, 400);
    assert.equal(wrongResource.body.error, "invalid_target");
    assert.equal(Boolean((await provider.RefreshToken.find(accepted.body.refresh_token))?.consumed), false);

    const renewed = await refresh(accepted.body.refresh_token);
    assert.equal(renewed.status, 200);
    assert.equal(Boolean((await provider.RefreshToken.find(accepted.body.refresh_token))?.consumed), true);
    const successor = await provider.AccessToken.find(renewed.body.access_token);
    assert.equal(successor.aud, resource);
    assert.equal(successor.grantId, access.grantId);
    assert.ok(successor.exp * 1_000 <= currentExpiry);
  } finally {
    Date.now = systemNow;
  }
  console.log("MCP issuer short access lifetime, refresh window, Resource inheritance and continuity recovery passed");

  if (production) {
    const started = systemNow();
    const absolute = started + 90 * day;
    const original = await issue(absolute);
    const idle = await issue(absolute);
    try {
      // A successful refresh before 30 days replaces the inactivity window.
      Date.now = () => started + 29 * day;
      const first = await refresh(original);
      assert.equal(first.status, 200);
      assert.equal(first.body.expires_in, 900);
      assert.ok(Math.abs((await provider.RefreshToken.find(first.body.refresh_token)).exp * 1_000 -
        (started + 59 * day)) < 1_000);

      Date.now = () => started + 31 * day;
      assert.equal((await refresh(idle)).body.error, "invalid_grant");

      Date.now = () => started + 58 * day;
      const second = await refresh(first.body.refresh_token);
      assert.equal(second.status, 200);
      Date.now = () => started + 87 * day;
      const third = await refresh(second.body.refresh_token);
      assert.equal(third.status, 200);
      assert.ok((await provider.RefreshToken.find(third.body.refresh_token)).exp * 1_000 <= absolute);
      Date.now = () => absolute + 60_000;
      assert.equal((await refresh(third.body.refresh_token)).body.error, "invalid_grant");
    } finally {
      Date.now = systemNow;
    }
    console.log("Production access, refresh inactivity and original 90-day bound passed");
  }

  // Distinct clients use the same account and resource. The irreversible
  // effect must be verified through state and refresh, since RFC 7009 also
  // returns 200 for a token the authenticated client cannot revoke.
  const publicTokens = await refresh(await issue(Date.now() + 600_000));
  const peerTokens = await refresh(
    await issue(Date.now() + 600_000, peerClient),
    undefined,
    peerAuthorization,
  );
  assert.equal(publicTokens.status, 200);
  assert.equal(peerTokens.status, 200);
  const publicAccess = await provider.AccessToken.find(publicTokens.body.access_token);
  const peerAccess = await provider.AccessToken.find(peerTokens.body.access_token);
  assert.equal(publicAccess.accountId, peerAccess.accountId);
  assert.equal(publicAccess.aud, peerAccess.aud);
  assert.notEqual(publicAccess.grantId, peerAccess.grantId);

  await revoke(publicTokens.body.refresh_token, peerAuthorization);
  assert.ok(await provider.RefreshToken.find(publicTokens.body.refresh_token));
  assert.ok(await provider.AccessToken.find(publicTokens.body.access_token));
  await revoke(peerTokens.body.refresh_token);
  assert.ok(await provider.RefreshToken.find(peerTokens.body.refresh_token));
  assert.ok(await provider.AccessToken.find(peerTokens.body.access_token));

  await revoke(publicTokens.body.refresh_token);
  await revoke(publicTokens.body.refresh_token);
  assert.equal(await provider.Grant.find(publicAccess.grantId), undefined);
  assert.equal(await provider.AccessToken.find(publicTokens.body.access_token), undefined);
  assert.equal(await provider.RefreshToken.find(publicTokens.body.refresh_token), undefined);
  const revokedRefresh = await refresh(publicTokens.body.refresh_token);
  assert.equal(revokedRefresh.status, 400);
  assert.equal(revokedRefresh.body.error, "invalid_grant");
  assert.ok(await provider.Grant.find(peerAccess.grantId));
  assert.ok(await provider.AccessToken.find(peerTokens.body.access_token));
  const retainedPeer = await refresh(peerTokens.body.refresh_token, undefined, peerAuthorization);
  assert.equal(retainedPeer.status, 200);
  assert.equal((await provider.AccessToken.find(retainedPeer.body.access_token)).grantId, peerAccess.grantId);
  console.log("MCP issuer RFC 7009 revocation, repeated requests and same-account client isolation passed");
} finally {
  await new Promise(resolve => server.close(resolve));
}
