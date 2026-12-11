import assert from "node:assert/strict";
import { test } from "node:test";
import { createMcpIssuerBearerVerifier } from "./bearer.mjs";

const issuer = "https://issuer.example.invalid";
const resource = "https://resource.example.invalid/mcp";
const accountId = "a";
const clientId = "client";
const grantId = "grant";
const now = 60_000;
const exact = {
  jti: "opaque_reference_value",
  accountId,
  clientId,
  grantId,
  aud: resource,
  scope: "openid",
  isValid: true,
  exp: 90,
};

function setup(changes, authority, grantChanges) {
  const token = { ...exact, ...changes };
  const grant = {
    accountId,
    clientId,
    isValid: true,
    resources: { [resource]: "openid" },
    getResourceScope: () => "openid",
    ...grantChanges,
  };
  const provider = {
    issuer,
    AccessToken: { find: async (value) => (value === exact.jti ? token : null) },
    Grant: { find: async (value) => (value === grantId ? grant : null) },
  };
  return createMcpIssuerBearerVerifier({
    issuer,
    resource,
    provider,
    now: () => now,
    verifyActiveGrant: authority ?? (async () => ({ accountId, expiresAt: 80_000 })),
  });
}

const request = (authorization = "Bearer " + exact.jti) =>
  new Request(resource, { headers: { authorization } });

test("uses requester cancellation and the same writer transaction for exact authority", async () => {
  const incoming = request();
  const tx = {};
  const verify = setup({}, async (binding, signal, transaction) => {
    assert.deepEqual(binding, { issuer, resource, accountId, clientId, grantId });
    assert.equal(signal, incoming.signal);
    assert.equal(transaction, tx);
    return { accountId, expiresAt: 80_000 };
  });
  const proof = await verify(incoming, tx);
  assert.equal(proof.expiresAt, 80_000);
});

test("rejects other audiences, token classes, bound senders and expired grant evidence", async () => {
  for (const mismatch of [
    { aud: [resource] },
    { aud: "https://ordinary.example.invalid" },
    { scope: "openid email" },
    { isSenderConstrained: () => true },
    { jkt: "sender-constrained" },
    { "x5t#S256": "sender-constrained" },
    { exp: 30 },
    { clientId: "another-client" },
  ])
    assert.equal(await setup(mismatch)(request()), null);

  assert.equal(await setup()(request("Bearer a.b.c")), null);
  assert.equal(
    await setup({}, undefined, { resources: { [resource]: "openid", other: "openid" } })(
      request(),
    ),
    null,
  );
  assert.equal(await setup({}, async () => null)(request()), null);
  assert.equal(
    await setup({}, async () => ({ accountId, expiresAt: now }))(request()),
    null,
  );
});
