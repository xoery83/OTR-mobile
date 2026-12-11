import assert from "node:assert/strict";
import test from "node:test";
import { createMcpIssuerHttp } from "./issuerHttp.mjs";

const issuer = "https://issuer.example.invalid";
const resume = issuer + "/auth/verified-interaction";
const path = "/oauth/interaction/current-interaction";

function request({ origin = issuer, accept, destination = resume } = {}) {
  let verified = false;
  const handler = createMcpIssuerHttp({
    provider: { issuer, callback: () => () => assert.fail("Unexpected provider dispatch") },
    enabled: () => true,
    readiness: async () => true,
    browser: {
      verifyPost: async () => {
        verified = true;
        return { claimedCsrf: "test-csrf", sessionCsrf: "test-csrf" };
      },
      finish: async () => destination,
    },
  });
  const result = {};
  return handler(
    {
      method: "POST",
      url: path,
      socket: { encrypted: true },
      headers: {
        host: new URL(issuer).host,
        origin,
        accept,
        "content-type": "application/x-www-form-urlencoded",
      },
    },
    {
      writeHead(status, headers) {
        Object.assign(result, { status, headers });
        return this;
      },
      end(body) {
        Object.assign(result, { body, verified });
      },
    },
  ).then(() => result);
}

test("browser POST returns a same-origin resume URL without following the registered callback as a form redirect", async () => {
  const result = await request({ accept: "application/json" });
  assert.equal(result.status, 200);
  assert.equal(result.headers["Cache-Control"], "no-store");
  assert.deepEqual(JSON.parse(result.body), { resume });

  const ordinary = await request();
  assert.equal(ordinary.status, 303);
  assert.equal(ordinary.headers.Location, resume);
});

test("browser POST rejects foreign and opaque origins and external resume URLs", async () => {
  for (const origin of ["null", "https://foreign.example.invalid"]) {
    const result = await request({ origin, accept: "application/json" });
    assert.equal(result.status, 403);
    assert.equal(result.verified, false);
  }

  const result = await request({
    accept: "application/json",
    destination: "https://client.example.invalid/auth",
  });
  assert.equal(result.status, 503);
  assert.equal(result.body, undefined);
});
