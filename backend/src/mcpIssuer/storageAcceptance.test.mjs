import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { assertStorageCredentialIsolation } from "./storageAcceptance.mjs";
import { withIsolatedStorageApi } from "./storageRuntime.mjs";

const owner = { accountId: randomUUID(), accessToken: randomUUID() };
const other = { accountId: randomUUID(), accessToken: randomUUID() };
const mcp = { accessToken: randomUUID(), refreshToken: randomUUID(), idToken: randomUUID() };

function fixtureResponse(failAt = "") {
  const data = new Map();
  return async (url, { headers, method, body, redirect }) => {
    assert.equal(redirect, "error");
    const token = headers.get("authorization");
    const path = new URL(url).pathname.split("/");
    const object = path.at(-1);
    if (token === "Bearer " + owner.accessToken) {
      if (method === "POST") {
        data.set(object, body);
        return new Response(null, { status: 200 });
      }
      if (data.has(object)) return new Response(data.get(object));
      return Response.json({ statusCode: "404", code: "NoSuchKey" }, { status: 400 });
    }
    const injected = method === "POST" && object === failAt;
    if (injected) data.set(object, body);
    return Response.json({ statusCode: "403", code: "AccessDenied" }, { status: 400 });
  };
}

const input = { origin: "http://127.0.0.1:5101", owner, other, mcp };

test("the harness requires exact loopback and independent credentials", async () => {
  await assert.rejects(assertStorageCredentialIsolation({
    ...input, origin: "https://external.invalid", fetchResponse: assert.fail,
  }), /LOOPBACK_REQUIRED/);
  await assert.rejects(assertStorageCredentialIsolation({
    ...input, other: { ...other, accessToken: owner.accessToken }, fetchResponse: assert.fail,
  }), /DISTINCT_CREDENTIALS_REQUIRED/);
});

test("the harness demands positives, typed denials and owner readback", async () => {
  const cases = await assertStorageCredentialIsolation({ ...input, fetchResponse: fixtureResponse() });
  assert.equal(cases.length, 15);
  assert.equal(cases.at(-1).label, "owner_unchanged");
  assert(!JSON.stringify(cases).includes(owner.accessToken));
  await assert.rejects(assertStorageCredentialIsolation({
    ...input, fetchResponse: fixtureResponse("mcp_access"),
  }), /mcp_access_no_object/);
});

test("runtime rejects non-candidate DB without starting a process", async () => {
  await assert.rejects(withIsolatedStorageApi({
    node26: "/nonexistent/node", sourceRoot: "/nonexistent/storage",
    databaseUrl: "postgresql://postgres:temp@127.0.0.1:5012/postgres",
    authJwtSecret: "11".repeat(32), port: 5101,
  }, assert.fail), /DISPOSABLE_LOOPBACK_CONFIG_REQUIRED/);
});
