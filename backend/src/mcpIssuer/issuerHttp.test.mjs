import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { createConnection, createServer } from "node:net";
import { connect as connectTls } from "node:tls";
import createMountedCandidate from "../../../deploy/mcp-issuer-candidate/config.mjs";

import { startMcpIssuerCandidateListeners } from "./listener.mjs";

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
  const observesExpenseWriterPlacement = async () => true;
  let tripReadReady = false;
  const api = {
    expenseConnection,
    createSupabaseMcpCandidateGateway: () => ({ tripReadReady: async () => tripReadReady }),
    createMcpIssuerDeploymentPorts: () => ({
      readiness: async () => true,
      observesExpenseWriterPlacement,
      close: async () => { calls.push("close-pools"); },
    }),
    closeBusiness: async () => { calls.push("close-business"); },
    async assertMcpIssuerExpenseWriterReady(connection, database, observesPlacement) {
      assert.equal(connection, expenseConnection);
      assert.equal(database, "isolated");
      assert.equal(observesPlacement, observesExpenseWriterPlacement);
      calls.push("probe");
      if (!ready) throw Error("MCP_CANDIDATE_EXPENSE_WRITER_NOT_READY");
    },
  };
  const mounted = await createMountedCandidate(api);
  assert.equal(await mounted.options.readiness(), false);
  tripReadReady = true;
  assert.equal(await mounted.options.readiness(), true);
  assert.deepEqual(calls, ["probe"]);
  await mounted.closeDependencies();
  calls.length = 0;
  ready = false;
  await assert.rejects(() => createMountedCandidate(api), /MCP_CANDIDATE_EXPENSE_WRITER_NOT_READY/);
  assert.deepEqual(calls, ["probe", "close-pools", "close-business"]);
});

async function listenerEndpoints(t) {
  const directory = await mkdtemp(join(tmpdir(), "otr-issuer-tls-"));
  t.after(() => rm(directory, { recursive: true }));
  execFileSync("openssl", [
    "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
    "-subj", "/CN=localhost", "-keyout", join(directory, "key.pem"),
    "-out", join(directory, "cert.pem"),
  ], { stdio: "ignore" });
  const [key, cert] = await Promise.all([
    readFile(join(directory, "key.pem")),
    readFile(join(directory, "cert.pem")),
  ]);
  const endpoint = { port: 0, bindHost: "127.0.0.1", tls: { key, cert } };
  return { issuerEndpoint: endpoint, resourceEndpoint: { ...endpoint, url: "https://localhost/mcp" } };
}

function requestOn(socket, path) {
  socket.write("GET " + path + " HTTP/1.1\r\nHost: localhost\r\n\r\n");
}

function readThroughClose(socket) {
  let response = "";
  socket.setEncoding("utf8");
  socket.on("data", (chunk) => { response += chunk; });
  return once(socket, "close").then(() => response);
}

test("planned listener shutdown preserves accepted HTTPS traffic and refuses new work", { timeout: 4500 }, async (t) => {
  const endpoints = await listenerEndpoints(t);
  const acceptedIssuer = Promise.withResolvers();
  const acceptedResource = Promise.withResolvers();
  const complete = Promise.withResolvers();
  let issuerDispatches = 0;
  const listeners = await startMcpIssuerCandidateListeners({
    ...endpoints,
    candidate: {
      async issuerHttp(request, response) {
        issuerDispatches++;
        acceptedIssuer.resolve(request.socket);
        await complete.promise;
        response.writeHead(200).end("issuer-complete");
      },
      async resourceHttp(request) {
        acceptedResource.resolve();
        await complete.promise;
        assert.equal(request.signal.aborted, false);
        return new Response("resource-complete");
      },
    },
  });
  t.after(() => listeners.close());
  const open = (port) => connectTls({ port, host: "127.0.0.1", servername: "localhost", ca: endpoints.issuerEndpoint.tls.cert });
  const issuerSocket = open(listeners.issuerAddress.port);
  const resourceSocket = open(listeners.resourceAddress.port);
  const issuerReply = readThroughClose(issuerSocket);
  const resourceReply = readThroughClose(resourceSocket);
  await Promise.all([once(issuerSocket, "secureConnect"), once(resourceSocket, "secureConnect")]);
  requestOn(issuerSocket, "/auth");
  requestOn(resourceSocket, "/mcp");
  const [issuerPeer] = await Promise.all([acceptedIssuer.promise, acceptedResource.promise]);

  const closing = listeners.close();
  assert.equal(listeners.close(), closing);
  const lateSocket = createConnection({ host: "127.0.0.1", port: listeners.issuerAddress.port });
  await assert.rejects(once(lateSocket, "connect"), { code: "ECONNREFUSED" });
  const lateRequest = once(issuerPeer, "data");
  requestOn(issuerSocket, "/auth");
  await lateRequest;
  complete.resolve();
  const [issuerText, resourceText] = await Promise.all([issuerReply, resourceReply, closing]);
  assert.match(issuerText, /200 OK[\s\S]*issuer-complete/);
  assert.match(resourceText, /200 OK[\s\S]*resource-complete/);
  assert.match(issuerText, /503 Service Unavailable/);
  assert.equal(issuerDispatches, 1);
});

test("listener shutdown deadline closes an incomplete TLS handshake and aborts active resource requests", { timeout: 4500 }, async (t) => {
  const endpoints = await listenerEndpoints(t);
  const accepted = Promise.withResolvers();
  const aborted = Promise.withResolvers();
  const reply = Promise.withResolvers();
  const listeners = await startMcpIssuerCandidateListeners({
    ...endpoints,
    drainTimeoutMs: 70,
    candidate: {
      issuerHttp() { assert.fail("Incomplete TLS handshakes must never reach HTTP"); },
      async resourceHttp(request) {
        request.signal.addEventListener("abort", aborted.resolve, { once: true });
        accepted.resolve();
        return reply.promise;
      },
    },
  });
  t.after(() => listeners.close());
  const raw = createConnection({ host: "127.0.0.1", port: listeners.issuerAddress.port });
  const rawClosed = once(raw, "close");
  const resource = connectTls({ port: listeners.resourceAddress.port, host: "127.0.0.1", servername: "localhost", ca: endpoints.issuerEndpoint.tls.cert });
  const resourceClosed = once(resource, "close");
  await Promise.all([once(raw, "connect"), once(resource, "secureConnect")]);
  requestOn(resource, "/mcp");
  await accepted.promise;

  await Promise.all([listeners.close(), rawClosed, resourceClosed, aborted.promise]);
  reply.resolve(new Response());
});

test("a conflicting resource bind releases the already opened issuer listener", { timeout: 4500 }, async (t) => {
  const endpoints = await listenerEndpoints(t);
  const issuer = createServer().listen(0, "127.0.0.1");
  const occupied = createServer().listen(0, "127.0.0.1");
  await Promise.all([once(issuer, "listening"), once(occupied, "listening")]);
  t.after(() => new Promise((resolve) => occupied.close(resolve)));
  const issuerPort = issuer.address().port;
  await new Promise((resolve) => issuer.close(resolve));
  await assert.rejects(startMcpIssuerCandidateListeners({
    issuerEndpoint: { ...endpoints.issuerEndpoint, port: issuerPort },
    resourceEndpoint: { ...endpoints.resourceEndpoint, port: occupied.address().port },
    candidate: { issuerHttp() {}, resourceHttp() {} },
  }), { code: "EADDRINUSE" });
  const connection = createConnection({ host: "127.0.0.1", port: issuerPort });
  await assert.rejects(once(connection, "connect"), { code: "ECONNREFUSED" });
});
