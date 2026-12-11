import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import createMountedCandidate from "../../../deploy/mcp-issuer-candidate/config.mjs";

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

test("mounted candidate checks identity and the approved Gateway pin before opening dependencies", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "otr-issuer-mounted-"));
  const file = join(directory, "owner.mjs");
  const key = "OTR_MCP_ISSUER_OWNING_CONFIG_MODULE";
  const previous = process.env[key];
  process.env[key] = file;
  t.after(async () => {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
    await rm(directory, { recursive: true });
  });
  await writeFile(file, `export default async () => ({
    options: { readiness: async () => true, authIssuer: 'https://identity.example.invalid/auth/v1' },
    supabaseGateway: { pin: { approvedIsolatedAuthIssuer: 'https://different.example.invalid/auth/v1' } }
  });`);
  let created = 0;
  await assert.rejects(
    () => createMountedCandidate({
      createSupabaseMcpCandidateGateway() { created++; },
      createMcpIssuerDeploymentPorts() { created++; },
    }),
    /identity and data Gateway must share the approved Supabase origin/,
  );
  assert.equal(created, 0);
});

test("mounted candidate preflights Expense once and closes owning resources on rejection", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "otr-issuer-expense-preflight-"));
  const file = join(directory, "owner.mjs");
  const key = "OTR_MCP_ISSUER_OWNING_CONFIG_MODULE";
  const previous = process.env[key];
  process.env[key] = file;
  t.after(async () => {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
    await rm(directory, { recursive: true });
  });
  await writeFile(file, `export default async (api) => ({
    options: {
      authIssuer: 'https://identity.example.invalid/auth/v1', readiness: async () => true,
      resourcePorts: { expenseConnection: api.expenseConnection },
    },
    databases: { state: { database: 'isolated' }, authority: { database: 'isolated' } },
    supabaseGateway: { pin: { approvedIsolatedAuthIssuer: 'https://identity.example.invalid/auth/v1' } },
    closeBusiness: api.closeBusiness,
  });`);
  const expenseConnection = {};
  const calls = [];
  let ready = true;
  const api = {
    expenseConnection,
    createSupabaseMcpCandidateGateway: () => ({}),
    createMcpIssuerDeploymentPorts: () => ({
      readiness: async () => true,
      close: async () => { calls.push("close-pools"); },
    }),
    closeBusiness: async () => { calls.push("close-business"); },
    async assertMcpIssuerExpenseWriterReady(connection, database) {
      assert.equal(connection, expenseConnection);
      assert.equal(database, "isolated");
      calls.push("probe");
      if (!ready) throw Error("MCP_CANDIDATE_EXPENSE_WRITER_NOT_READY");
    },
  };
  const mounted = await createMountedCandidate(api);
  assert.equal(await mounted.options.readiness(), true);
  assert.equal(await mounted.options.readiness(), true);
  assert.deepEqual(calls, ["probe"]);
  await mounted.closeDependencies();
  calls.length = 0;
  ready = false;
  await assert.rejects(() => createMountedCandidate(api), /MCP_CANDIDATE_EXPENSE_WRITER_NOT_READY/);
  assert.deepEqual(calls, ["probe", "close-pools", "close-business"]);
});
