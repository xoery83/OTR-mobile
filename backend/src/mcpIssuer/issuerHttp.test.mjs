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
import { applyChatGptPortalDefaults, publicMcpResource } from "./publicBinding.mjs";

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
  const previous = process.env.OTR_MCP_ISSUER_OWNING_CONFIG_MODULE;
  process.env.OTR_MCP_ISSUER_OWNING_CONFIG_MODULE = file;
  t.after(async () => {
    if (previous === undefined) delete process.env.OTR_MCP_ISSUER_OWNING_CONFIG_MODULE;
    else process.env.OTR_MCP_ISSUER_OWNING_CONFIG_MODULE = previous;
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
  const previous = process.env.OTR_MCP_ISSUER_OWNING_CONFIG_MODULE;
  process.env.OTR_MCP_ISSUER_OWNING_CONFIG_MODULE = file;
  t.after(async () => {
    if (previous === undefined) delete process.env.OTR_MCP_ISSUER_OWNING_CONFIG_MODULE;
    else process.env.OTR_MCP_ISSUER_OWNING_CONFIG_MODULE = previous;
    await rm(directory, { recursive: true });
  });
  await writeFile(file, `export default async (api) => ({
    options: {
      authIssuer: 'https://identity.example.invalid/auth/v1', readiness: async () => true,
      resourcePorts: { expenseConnection: api.expenseConnection },
    },
    databases: { state: { database: 'isolated' }, authority: { database: 'isolated' } },
    supabaseGateway: {
      config: { url: 'https://identity.example.invalid', publishableKey: 'sb_publishable_fixture', secretKey: 'fixture' },
      pin: { approvedIsolatedAuthIssuer: 'https://identity.example.invalid/auth/v1' },
    },
    closeBusiness: api.closeBusiness,
  });`);
  const expenseConnection = {};
  const calls = [];
  let ready = true;
  const observesExpenseWriterPlacement = async () => true;
  const profileBootstrap = { ensure: async () => { assert.fail("not a browser login"); } };
  let tripReadReady = false;
  const api = {
    expenseConnection,
    createSupabaseMcpCandidateGateway: () => ({ tripReadReady: async () => tripReadReady }),
    createIsolatedAccountProfileBootstrapPort(config, pin) {
      assert.deepEqual(config, { url: "https://identity.example.invalid", publishableKey: "sb_publishable_fixture" });
      assert.equal(pin.approvedIsolatedAuthIssuer, "https://identity.example.invalid/auth/v1");
      return profileBootstrap;
    },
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
  assert.equal(mounted.options.profileBootstrap, profileBootstrap);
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

function requestOn(socket, path, host = "localhost") {
  socket.write("GET " + path + " HTTP/1.1\r\nHost: " + host + "\r\n\r\n");
}

function readThroughClose(socket) {
  let response = "";
  socket.setEncoding("utf8");
  socket.on("data", (chunk) => { response += chunk; });
  return once(socket, "close").then(() => response);
}

test("checks the public candidate against both mounted URLs before opening a listener", async (t) => {
  const endpoints = await listenerEndpoints(t);
  const issuer = "https://mcp-auth.xoery.art";
  const resource = "https://mcp.xoery.art/mcp";
  const candidate = {
    issuer, resource,
    issuerHttp(_request, response) { response.writeHead(204).end(); },
    resourceHttp() { return new Response(null, { status: 204 }); },
  };
  const issuerEndpoint = { ...endpoints.issuerEndpoint, url: issuer };
  const resourceEndpoint = { ...endpoints.resourceEndpoint, url: resource };

  for (const invalid of [
    { issuerEndpoint: { ...issuerEndpoint, url: "https://other-issuer.example.invalid" } },
    { issuerEndpoint: endpoints.issuerEndpoint },
    { issuerEndpoint: { ...issuerEndpoint, url: issuer + "/" } },
    { resourceEndpoint: endpoints.resourceEndpoint },
    { resourceEndpoint: { ...resourceEndpoint, url: resource + "?qa=true" } },
    { candidate: { ...candidate, issuer: "https://isolated-issuer.example.invalid",
      resource: "https://isolated-mcp.example.invalid/mcp" } },
  ]) {
    const probe = { candidate, issuerEndpoint, resourceEndpoint, ...invalid };
    // A mismatch must fail before Node constructs a TLS server.
    await assert.rejects(startMcpIssuerCandidateListeners({
      ...probe, issuerEndpoint: { ...probe.issuerEndpoint, tls: { key: "invalid test key" } },
    }), /public MCP listeners must match/);
  }
  const listeners = await startMcpIssuerCandidateListeners({ candidate, issuerEndpoint, resourceEndpoint });
  t.after(() => listeners.close());
  assert.equal(listeners.issuerAddress.address, "127.0.0.1");
  assert.equal(listeners.resourceAddress.address, "127.0.0.1");
  await listeners.close();
});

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

test("issuer records only the response status of an exact-host revocation POST", { timeout: 4500 }, async (t) => {
  const endpoints = await listenerEndpoints(t);
  const observations = [];
  const issuer = "https://localhost";
  const issuerHttp = createMcpIssuerHttp({
    provider: {
      issuer,
      callback: () => (request, response) => {
        request.resume();
        response.writeHead(200).end();
      },
    },
    enabled: () => true,
  });
  const listeners = await startMcpIssuerCandidateListeners({
    ...endpoints,
    candidate: { issuer, issuerHttp, resourceHttp: () => new Response(null) },
    observeRevocationResponse(status) { observations.push(status); },
  });
  t.after(() => listeners.close());

  async function send(method, target, host = "localhost") {
    const socket = connectTls({
      port: listeners.issuerAddress.port,
      host: "127.0.0.1",
      servername: "localhost",
      ca: endpoints.issuerEndpoint.tls.cert,
    });
    const reply = readThroughClose(socket);
    await once(socket, "secureConnect");
    const body = "token=qualification-value";
    socket.end(
      method + " " + target + " HTTP/1.1\r\nHost: " + host +
      "\r\nConnection: close\r\nContent-Type: application/x-www-form-urlencoded" +
      "\r\nContent-Length: " + body.length + "\r\n\r\n" + body,
    );
    return reply;
  }

  assert.match(await send("POST", "/token"), /200 OK/);
  assert.match(await send("GET", "/token/revocation"), /405 Method Not Allowed/);
  assert.match(await send("POST", "/token/revocation", "unexpected.example.invalid"), /400 Bad Request/);
  assert.deepEqual(observations, []);
  assert.match(await send("POST", "/token/revocation?fixture=redact"), /200 OK/);
  assert.deepEqual(observations, [200]);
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

test("colocated Native HTTPS dispatches only on its configured host and drains with the candidate", { timeout: 4500 }, async (t) => {
  const endpoints = await listenerEndpoints(t);
  const dispatch = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const listeners = await startMcpIssuerCandidateListeners({
    ...endpoints,
    nativeEndpoint: {
      ...endpoints.issuerEndpoint,
      url: "https://qa-app.example.invalid",
      async handle(request) {
        dispatch.resolve(request.url);
        await finish.promise;
        return new Response("native-complete", { headers: { "Cache-Control": "no-store" } });
      },
    },
    candidate: {
      issuer: "https://qa-issuer.example.invalid",
      issuerHttp() { assert.fail("App request must not reach the issuer"); },
      resourceHttp() { assert.fail("App request must not reach the resource"); },
    },
  });
  t.after(() => listeners.close());
  const connect = () => connectTls({
    port: listeners.nativeAddress.port, host: "127.0.0.1", servername: "localhost",
    ca: endpoints.issuerEndpoint.tls.cert,
  });
  const misplaced = connect();
  const misplacedReply = readThroughClose(misplaced);
  await once(misplaced, "secureConnect");
  misplaced.write("GET /health HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
  assert.match(await misplacedReply, /400 Bad Request/);

  const socket = connect();
  const output = readThroughClose(socket);
  await once(socket, "secureConnect");
  requestOn(socket, "/health", "qa-app.example.invalid");
  assert.equal(await dispatch.promise, "https://qa-app.example.invalid/health");
  const closing = listeners.close();
  finish.resolve();
  assert.match(await output, /200 OK[\s\S]*native-complete/);
  await closing;
});

test("packaged colocation rejects a protected or unapproved App origin before opening ports", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "otr-issuer-app-origin-"));
  const file = join(directory, "owner.mjs");
  const previous = process.env.OTR_MCP_ISSUER_OWNING_CONFIG_MODULE;
  process.env.OTR_MCP_ISSUER_OWNING_CONFIG_MODULE = file;
  t.after(async () => {
    if (previous === undefined) delete process.env.OTR_MCP_ISSUER_OWNING_CONFIG_MODULE;
    else process.env.OTR_MCP_ISSUER_OWNING_CONFIG_MODULE = previous;
    await rm(directory, { recursive: true });
  });
  await writeFile(file, `export default async (api) => ({
    options: {
      issuer: 'https://issuer.example.invalid',
      authIssuer: 'https://identity.example.invalid/auth/v1',
      readiness: async () => true,
    },
    resourceEndpoint: { url: 'https://mcp.example.invalid/mcp' },
    supabaseGateway: { pin: {
      approvedIsolatedAuthIssuer: 'https://identity.example.invalid/auth/v1',
      protectedSupabaseOrigins: ['https://other-protected.example.invalid'],
    } },
    nativeCompanion: { endpoint: { url: api.url }, approvedAppApiOrigin: api.approved },
  });`);
  const cases = [
    ["https://api-dev.xoery.art:8443", "https://api-dev.xoery.art:8443"],
    ["https://other-protected.example.invalid", "https://other-protected.example.invalid"],
    ["https://other-protected.example.invalid.", "https://other-protected.example.invalid."],
    ["https://app.example.invalid", "https://other.example.invalid"],
    ["https://identity.example.invalid", "https://identity.example.invalid"],
  ];
  for (const [url, approved] of cases) {
    await assert.rejects(() => createMountedCandidate({
      url, approved,
      protectedSupabaseHosts: () => ["api-dev.xoery.art", "other-protected.example.invalid"],
      createSupabaseMcpCandidateGateway() { assert.fail("unapproved origin opened a Gateway"); },
    }), /separately approved isolated App API origin/);
  }
});

test("a conflicting Native bind releases both preceding listeners", { timeout: 4500 }, async (t) => {
  const endpoints = await listenerEndpoints(t);
  const reserved = Array.from({ length: 3 }, () => createServer().listen(0, "127.0.0.1"));
  await Promise.all(reserved.map((server) => once(server, "listening")));
  const [issuerPort, resourcePort, nativePort] = reserved.map((server) => server.address().port);
  t.after(() => new Promise((resolve) => reserved[2].close(resolve)));
  await Promise.all(reserved.slice(0, 2).map((server) => new Promise((resolve) => server.close(resolve))));
  await assert.rejects(startMcpIssuerCandidateListeners({
    issuerEndpoint: { ...endpoints.issuerEndpoint, port: issuerPort },
    resourceEndpoint: { ...endpoints.resourceEndpoint, port: resourcePort },
    nativeEndpoint: { ...endpoints.issuerEndpoint, port: nativePort, url: "https://qa-app.example.invalid", handle() {} },
    candidate: { issuer: "https://qa-issuer.example.invalid", issuerHttp() {}, resourceHttp() {} },
  }), { code: "EADDRINUSE" });
  await Promise.all([issuerPort, resourcePort].map((port) =>
    assert.rejects(once(createConnection({ host: "127.0.0.1", port }), "connect"), { code: "ECONNREFUSED" })));
});

test("mounted isolated Consent uses only the pinned TTL and checks the database before starting", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "otr-issuer-consent-mount-"));
  const file = join(directory, "owner.mjs");
  const previous = process.env.OTR_MCP_ISSUER_OWNING_CONFIG_MODULE;
  process.env.OTR_MCP_ISSUER_OWNING_CONFIG_MODULE = file;
  t.after(async () => {
    if (previous === undefined) delete process.env.OTR_MCP_ISSUER_OWNING_CONFIG_MODULE;
    else process.env.OTR_MCP_ISSUER_OWNING_CONFIG_MODULE = previous;
    await rm(directory, { recursive: true });
  });
  await writeFile(file, "export default (api) => api.input()");
  const issuer = "https://issuer.example.invalid";
  const authIssuer = "https://identity.example.invalid/auth/v1";
  const db = { host: "isolated.example.invalid", port: 5432, database: "qa", password: "test-only" };
  const pin = { policyHash: "1".repeat(64), policy: { id: "candidate", version: "v1", grant_ttl_seconds: 150 } };
  const expiresAt = Date.now() + 100_000;
  let managedConsent = { database: db, expiresAt, policy: { grantTtlSeconds: 900 } };
  let existingStore;
  let ready = true;
  let opened = 0;
  let closed = 0;
  let adopted;
  const port = {
    async withLease(work) {
      return await work({
        async query(sql, args) {
          if (sql.includes("pg_policy")) {
            assert.deepEqual(args, [issuer, "otr_candidate_consent_gateway", "isolated_mcp_consent"]);
            return { rows: [{ ready }] };
          }
          return { rows: [] };
        },
      });
    },
    async close() { closed++; },
  };
  const api = {
    input: () => ({
      options: { issuer, authIssuer, pin, readiness: async () => true, consentStore: existingStore },
      databases: { state: db },
      supabaseGateway: { config: { url: new URL(authIssuer).origin, publishableKey: "sb_publishable_fixture" }, pin: { approvedIsolatedAuthIssuer: authIssuer } },
      managedConsent,
    }),
    createMcpCandidateConsentPgConnection(input) { assert.equal(input, db); opened++; return port; },
    createManagedOAuthConsent(connection, policy, options) {
      assert.equal(connection, port);
      assert.deepEqual(options, { issuer });
      adopted = policy();
      return { original: true };
    },
    createSupabaseMcpCandidateGateway: () => ({}),
    createIsolatedAccountProfileBootstrapPort: () => ({ ensure: async () => {} }),
    createMcpIssuerDeploymentPorts: () => ({ close: async () => {} }),
    assertMcpIssuerExpenseWriterReady: async () => {},
  };
  const mounted = await createMountedCandidate(api);
  assert.deepEqual(mounted.options.consentStore, { original: true });
  assert.deepEqual(adopted, {
    policyId: "candidate", policyVersion: "v1", policyHash: pin.policyHash, expiresAt, grantTtlSeconds: 150,
  });
  await mounted.closeDependencies();
  assert.equal(closed, 1);

  ready = false;
  await assert.rejects(() => createMountedCandidate(api), /MCP_CANDIDATE_CONSENT_STORE_NOT_READY/);
  assert.equal(closed, 2);

  for (const changed of [
    { database: { ...db, host: "other.example.invalid" }, expiresAt },
    { database: db, expiresAt: 0 },
  ]) {
    managedConsent = changed;
    await assert.rejects(() => createMountedCandidate(api), /pinned policy and isolated database endpoint/);
  }
  managedConsent = { database: db, expiresAt };
  existingStore = {};
  await assert.rejects(() => createMountedCandidate(api), /pinned policy and isolated database endpoint/);
  assert.equal(opened, 2);
});

test("only the pinned ChatGPT code request can select its registered resource and scopes", () => {
  const redirect = "https://chatgpt.com/connector/oauth/test-client";
  const registration = {
    client_id: "portal",
    token_endpoint_auth_method: "client_secret_basic",
    redirect_uris: [redirect],
  };
  const scopes = ["openid", "offline_access"];
  const input = {
    response_type: "code", client_id: "portal", redirect_uri: redirect,
    code_challenge: "a".repeat(43), code_challenge_method: "S256",
    state: "test-state", ui_locales: "zh-CN",
  };
  const accepted = new URLSearchParams(input);
  applyChatGptPortalDefaults(accepted, registration, "portal", scopes);
  assert.deepEqual(Object.fromEntries(accepted), {
    ...input, resource: publicMcpResource, scope: "openid offline_access",
  });

  function unchanged(params, client = registration, id = "portal", pin = scopes) {
    const before = params.toString();
    applyChatGptPortalDefaults(params, client, id, pin);
    assert.equal(params.toString(), before);
  }
  unchanged(new URLSearchParams(input), registration, "other");
  unchanged(new URLSearchParams(input), registration, "portal", [...scopes, "email"]);
  unchanged(new URLSearchParams(input), { ...registration, token_endpoint_auth_method: "none" });
  unchanged(new URLSearchParams(input), { ...registration, redirect_uris: [redirect, redirect] });
  const foreign = "https://chatgpt.com.example.invalid/connector/oauth/test-client";
  unchanged(new URLSearchParams({ ...input, redirect_uri: foreign }), {
    ...registration, redirect_uris: [foreign],
  });
  for (const change of [
    { client_id: "other" }, { redirect_uri: redirect + "/other" }, { response_type: "token" },
    { prompt: "none" }, { scope: "" }, { scope: "openid" }, { resource: publicMcpResource },
    { resource: "https://other.example.invalid/mcp" }, { state: "" },
    { code_challenge_method: "plain" }, { code_challenge: "malformed" },
  ]) unchanged(new URLSearchParams({ ...input, ...change }));
  for (const key of Object.keys(input)) {
    const params = new URLSearchParams(input);
    params.append(key, input[key]);
    unchanged(params);
    if (key !== "ui_locales") {
      params.delete(key);
      unchanged(params);
    }
  }
});
