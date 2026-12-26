import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { request as httpRequest, type RequestListener, type Server } from "node:http";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { BackendDependencies, DevBackendGateway } from "./app";
import { createCorePgHttpConnection } from "./tripCoreV2PgHttpConnection";

const fixtures = vi.hoisted(() => ({
  servers: [] as Server[],
  validateAccessToken: vi.fn(),
  canReadTrip: vi.fn(),
  createGateway: vi.fn(),
  scannerCreate: vi.fn(),
  scannerStart: vi.fn(),
  scannerStop: vi.fn(),
  mcpRuntime: vi.fn(),
}));
vi.mock("./mcpQaRuntime", () => ({ loadMcpQaRuntime: fixtures.mcpRuntime }));
vi.mock("./supabaseGateway", () => ({
  createSupabaseDevGateway: fixtures.createGateway,
}));
vi.mock("./tripPublicationCatalogRuntime", () => ({
  loadDevPublicationCatalog: () => null,
}));
vi.mock("./flightLiveHost", () => ({
  initializeDevFlightLiveHost: async () => ({ status: "CLOSED" }),
}));
vi.mock("./rateDemandScanner", () => ({
  createRateDemandScanner: (scan: unknown, log: unknown) => {
    fixtures.scannerCreate(scan, log);
    return { start: fixtures.scannerStart, stop: fixtures.scannerStop, wake: vi.fn() };
  },
}));
vi.mock("node:http", async () => {
  const actual = await vi.importActual<typeof import("node:http")>("node:http");
  return {
    ...actual,
    createServer: vi.fn((listener: RequestListener) => {
      const server = actual.createServer(listener);
      const listen = server.listen.bind(server);
      // Only this synthetic test replaces the configured bind with ephemeral loopback.
      vi.spyOn(server, "listen").mockImplementation((...args: unknown[]) =>
        listen(0, "127.0.0.1", args.at(-1) as () => void),
      );
      fixtures.servers.push(server);
      return server;
    }),
  };
});
const actor = randomUUID();
const input = {
  operationId: randomUUID(),
  tripId: randomUUID(),
  name: "Synthetic startup trip",
  destination: null,
  startDate: null,
  endDate: null,
};
const accepted = {
  ...input,
  actorAccountId: actor,
  ownerPersonId: randomUUID(),
  coreEpoch: randomUUID(),
  coreRevision: 1,
  coreAccessRevision: 1,
};
beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.stubEnv("OTR_DEV_SUPABASE_URL", "https://tuqigdxrvrerfewsxqgm.supabase.co");
  vi.stubEnv("OTR_DEV_SUPABASE_PUBLISHABLE_KEY", "FAKE_PUBLIC");
  vi.stubEnv("OTR_DEV_SUPABASE_SECRET_KEY", "FAKE_BACKEND");
  vi.stubEnv("OTR_DEV_BACKEND_NETWORK_MODE", "bridge");
  vi.stubEnv("OTR_DEV_BACKEND_BIND_ADDRESS", undefined);
  vi.stubEnv("OTR_DEV_BACKEND_PORT", "8787");
  vi.stubEnv("OTR_DEV_MCP_CURRENCY_RECOVERY", undefined);
  vi.stubEnv("OTR_DEV_BACKEND_ATTACHMENT_STANDBY", undefined);
  fixtures.validateAccessToken.mockImplementation(async (token: string) =>
    token === "valid" ? { id: actor, accountClass: "NORMAL_ACCOUNT" as const } : null,
  );
  fixtures.canReadTrip.mockResolvedValue(true);
  fixtures.mcpRuntime.mockResolvedValue(undefined);
  fixtures.createGateway.mockReturnValue({
    validateAccessToken: fixtures.validateAccessToken,
    canReadTrip: fixtures.canReadTrip,
  } as unknown as DevBackendGateway);
});
afterEach(async () => {
  for (const server of fixtures.servers.splice(0))
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
async function address(server: Server) {
  if (!server.listening) await once(server, "listening");
  const bound = server.address();
  if (!bound || typeof bound === "string") throw new Error("TEST_LOOPBACK_UNAVAILABLE");
  return `http://127.0.0.1:${bound.port}`;
}
async function chunked(url: string, method: string, parts: string[], rawPath?: string, headers?: Record<string, string>) {
  return new Promise<number>((resolve, reject) => {
    const request = httpRequest(
      url,
      { method, ...(rawPath ? { path: rawPath } : {}), headers: { ...headers, "Transfer-Encoding": "chunked" } },
      (response) => {
        response.resume();
        response.once("end", () => resolve(response.statusCode!));
      },
    );
    request.on("error", reject);
    for (const part of parts) request.write(part);
    request.end();
  });
}

it("rejects a retained PNG GET carrying a body before Auth or Core", async () => {
  const { startDevBackend } = await import("./serverStartup");
  const base = await address(startDevBackend());
  const path = `/v2/import-batches/${randomUUID()}/interpretations/${randomUUID()}?tripId=${input.tripId}&retainedOriginal=1`;
  expect(await chunked(base + path, "GET", ["unexpected"])).toBe(400);
  expect(fixtures.validateAccessToken).not.toHaveBeenCalled();
});

it("serves public invitation links through the DEV host without buffering request bodies", async () => {
  const { startDevBackend } = await import("./serverStartup");
  const base = await address(startDevBackend());
  const paths = ["/trip-invitations/link", "/j", "/.well-known/apple-app-site-association"];
  const headers = { Host: "api-dev.xoery.art" };
  const requestLanding = (url: string, method: string) => new Promise<{
    status: number | undefined; cacheControl: string | undefined; text: string;
  }>((resolve, reject) => {
    const request = httpRequest(url, { headers, method }, async response => {
      try {
        response.setEncoding("utf8");
        let text = "";
        for await (const chunk of response) text += chunk;
        resolve({ status: response.statusCode, cacheControl: response.headers["cache-control"], text });
      } catch (error) { reject(error); }
    });
    request.on("error", reject);
    request.end();
  });
  for (const path of paths) {
    const url = base + path;
    const response = await requestLanding(url, "GET");
    expect(response.status).toBe(200);
    expect(response.cacheControl).toContain("no-store");
    expect(response.text).toContain(path !== "/.well-known/apple-app-site-association" ? "Copy invitation link" : "art.xoery.otr");
    expect(await requestLanding(url, "HEAD")).toMatchObject({ status: 200, text: "" });
    expect((await requestLanding(url, "POST")).status).toBe(405);
    expect(await chunked(url, "GET", ["unexpected"], undefined, headers)).toBe(400);
    expect(await chunked(url, "POST", ["unexpected"], undefined, headers)).toBe(400);
    expect((await fetch(url)).status).toBe(404);
  }
  expect(fixtures.validateAccessToken).not.toHaveBeenCalled();
});

it("forwards the managed MCP failure stage to the same HTTP request log", async () => {
  const port: NonNullable<BackendDependencies["mcpHttp"]> = async (_request, onUnavailable) => {
    onUnavailable?.("issuer");
    return Response.json({ error: { code: "MCP_REQUEST_UNAVAILABLE" } }, { status: 503 });
  };
  fixtures.mcpRuntime.mockResolvedValue(port);
  const { startDevBackend } = await import("./serverStartup");
  const base = await address(startDevBackend());

  const response = await fetch(base + "/mcp");
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: { code: "MCP_REQUEST_UNAVAILABLE" } });
  const requestId = response.headers.get("X-Request-Id");
  expect(requestId).toMatch(/^[0-9a-f-]{36}$/);
  expect(vi.mocked(console.info).mock.calls
    .map(([message]) => message)
    .filter((message): message is string => typeof message === "string" && message.startsWith("{"))
    .map((message) => JSON.parse(message))).toContainEqual(expect.objectContaining({
      event: "request", requestId, route: "/mcp", method: "GET", status: 503, mcpFailureStage: "issuer",
    }));
});
it("bounds anonymous chunked MCP before buffering/SDK and forbids bodies on public GET surfaces", async () => {
  const port = vi.fn(async () => new Response("unit"));
  fixtures.mcpRuntime.mockResolvedValue(port);
  const { startDevBackend } = await import("./serverStartup");
  const base = await address(startDevBackend());
  expect(
    await chunked(base + "/mcp", "POST", ["x".repeat(8192), "x".repeat(8192), "x"]),
  ).toBe(413);
  for (const path of [
    "/mcp",
    "/.well-known/oauth-protected-resource/mcp",
    "/oauth/consent",
    "/oauth/consent/config",
    "/oauth/consent/app.js",
  ])
    expect(await chunked(base + path, "GET", ["x"])).toBe(413);
  expect(port).not.toHaveBeenCalled();
  expect(fixtures.validateAccessToken).not.toHaveBeenCalled();
  expect(await chunked(base + "/mcp", "POST", ["{}"])).toBe(200);
  expect(port).toHaveBeenCalledOnce();
});
const post = (url: string, body: unknown = input, token = "valid") =>
  fetch(`${url}/v2/trips`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Idempotency-Key": input.operationId,
      "X-OTR-Actor-Account-Id": randomUUID(),
    },
    body: JSON.stringify(body),
  });

it("passes the owning member claim port through the real startup handler", async () => {
  const { startDevBackend } = await import("./serverStartup");
  const atomic = vi.fn(async () => {
    throw new Error("SYNTHETIC_OWNING_FAILURE");
  });
  const memberClaimPort = { atomic } as unknown as NonNullable<
    BackendDependencies["memberClaimPort"]
  >;
  const command = {
    kind: "CLAIM_PERSON",
    operationId: randomUUID(),
    tripId: randomUUID(),
    personId: randomUUID(),
    inviteId: randomUUID(),
    explicitConsent: true,
  };
  const url = await address(startDevBackend({ memberClaimPort }));
  const response = await fetch(`${url}/v2/trips/${command.tripId}/member-claim-operations`, {
    method: "POST",
    headers: {
      Authorization: "Bearer valid",
      "Idempotency-Key": command.operationId,
    },
    body: JSON.stringify(command),
  });
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ status: "UNAVAILABLE" });
  expect(atomic).toHaveBeenCalledOnce();
});
it.each(["acquire", "result"])(
  "bounds Universal original %s before buffering or authentication",
  async (resource) => {
    const { startDevBackend } = await import("./serverStartup");
    const url = await address(startDevBackend());
    const response = await fetch(
      `${url}/v2/trips/${input.tripId}/universal-source-originals/${resource}`,
      {
        method: "POST",
        body: "x".repeat(2097153),
      },
    );
    expect(response.status).toBe(413);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await response.json()).toMatchObject({
      error: { code: "INVALID_SOURCE_COMMAND" },
    });
    expect(fixtures.validateAccessToken).not.toHaveBeenCalled();
  },
);
it("importing the startup factory performs no startup IO", async () => {
  await import("./serverStartup");
  expect(fixtures.servers).toHaveLength(0);
  expect(fixtures.createGateway).not.toHaveBeenCalled();
});
it.each(["people", `person-create-operations/${randomUUID()}`])(
  "bounds Person %s before authentication and keeps it closed by default",
  async (resource) => {
    const { startDevBackend } = await import("./serverStartup");
    const url = await address(startDevBackend());
    const response = await fetch(`${url}/v2/trips/${input.tripId}/${resource}`, {
      method: "POST",
      body: "x".repeat(8193),
    });
    expect(response.status).toBe(413);
    expect(fixtures.validateAccessToken).not.toHaveBeenCalled();
    const unauthenticated = await fetch(`${url}/v2/trips/${input.tripId}/${resource}`);
    expect(unauthenticated.status).toBe(401);
    const closed = await fetch(`${url}/v2/trips/${input.tripId}/${resource}`, {
      headers: { Authorization: "Bearer valid" },
    });
    expect(closed.status).toBe(503);
  },
);
it("normal no-options startup keeps optional ports CLOSED and health unchanged", async () => {
  const { startDevBackend } = await import("./serverStartup");
  const url = await address(startDevBackend());
  const trip = await post(url);
  expect(trip.status).toBe(503);
  expect((await trip.json()).error.code).toBe("TRIP_CREATE_CLOSED");
  const headers = { Authorization: "Bearer valid" };
  const metadata = await fetch(`${url}/v2/trips/${input.tripId}/metadata`, {
    method: "POST",
    headers,
  });
  expect(metadata.status).toBe(503);
  expect((await metadata.json()).error.code).toBe("TRIP_METADATA_CLOSED");
  const capabilities = await fetch(`${url}/v2/trips/${input.tripId}/core/capabilities`, {
    headers,
  });
  expect(await capabilities.json()).toMatchObject({ activationState: "CLOSED" });
  expect(
    (await fetch(`${url}/v2/trips/${input.tripId}/core/collection`, { headers })).status,
  ).toBe(503);
  const health = await fetch(`${url}/health`);
  expect(health.headers.get("X-OTR-MCP-Currency-Recovery")).toBeNull();
  expect(await health.json()).toEqual({
    status: "ok",
    environment: "development",
  });
});
it("only advertises a recent successful recovery sweep on the opted-in Native backend", async () => {
  vi.stubEnv("OTR_DEV_MCP_CURRENCY_RECOVERY", "1");
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  const { startDevBackend } = await import("./serverStartup");
  const url = await address(startDevBackend());
  expect(fixtures.createGateway).toHaveBeenCalledWith(expect.objectContaining({
    recoverMcpJourneyCurrencyFollowup: true,
  }));
  expect(fixtures.scannerStart).toHaveBeenCalledOnce();
  const reportSweep = fixtures.scannerCreate.mock.calls[0][1] as (event: unknown) => void;
  const health = () => fetch(`${url}/health`);
  expect((await health()).headers.get("X-OTR-MCP-Currency-Recovery")).toBeNull();
  reportSweep({ journeyCurrencyFollowupWork: 0, failureClass: null });
  const ready = await health();
  expect(ready.headers.get("X-OTR-MCP-Currency-Recovery")).toBe("ready");
  expect(ready.headers.get("Cache-Control")).toBe("no-store");
  expect(await ready.json()).toEqual({ status: "ok", environment: "development" });
  clock.mockReturnValue(now + 360_000);
  expect((await health()).headers.get("X-OTR-MCP-Currency-Recovery")).toBeNull();
  reportSweep({ journeyCurrencyFollowupWork: 1, failureClass: null });
  expect((await health()).headers.get("X-OTR-MCP-Currency-Recovery")).toBe("ready");
  reportSweep({ failureClass: "Error" });
  expect((await health()).headers.get("X-OTR-MCP-Currency-Recovery")).toBeNull();
});

it("signals a queued Core collection read when its HTTP client disconnects", async () => {
  const { startDevBackend } = await import("./serverStartup");
  let reached!: () => void, canceled!: () => void;
  const waiting = new Promise<void>(resolve => { reached = resolve; });
  const disconnected = new Promise<void>(resolve => { canceled = resolve; });
  const withLease = vi.fn(async (_work: unknown, options?: { signal?: AbortSignal }) => {
    reached();
    const signal = options?.signal;
    if (!signal) throw new Error("Expected the client signal");
    await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
    canceled();
    throw signal.reason;
  });
  const coreConnection = createCorePgHttpConnection({ withLease }, async bytes =>
    createHash("sha256").update(bytes).digest("hex"),
  );
  const url = await address(startDevBackend({ coreConnection }));
  const controller = new AbortController();
  const response = fetch(`${url}/v2/trips/${input.tripId}/core/collection`, {
    headers: { Authorization: "Bearer valid" },
    signal: controller.signal,
  });
  await waiting;
  controller.abort();
  await Promise.all([
    expect(response).rejects.toMatchObject({ name: "AbortError" }),
    disconnected,
  ]);
  expect(withLease).toHaveBeenCalledOnce();
});

it("explicit supplied ports reach existing HTTP boundaries with one authenticated actor", async () => {
  const { startDevBackend } = await import("./serverStartup");
  const tripCreatePort = {
    create: vi.fn(async () => accepted),
    receipt: vi.fn(async () => accepted),
  };
  const withLease = vi.fn(async () => {
    throw new Error("UNPROVISIONED_SYNTHETIC_CONNECTION");
  });
  const coreConnection = createCorePgHttpConnection({ withLease }, async (bytes) =>
    createHash("sha256").update(bytes).digest("hex"),
  );
  const supplied = {
    tripCreatePort,
    coreConnection,
    gateway: { validateAccessToken: vi.fn(async () => ({ id: randomUUID() })) },
  };
  const url = await address(startDevBackend(supplied));
  expect(withLease).not.toHaveBeenCalled();
  expect((await post(url)).status).toBe(201);
  expect(tripCreatePort.create).toHaveBeenCalledWith(actor, input);
  expect(fixtures.validateAccessToken).toHaveBeenCalledTimes(1);
  expect(supplied.gateway.validateAccessToken).not.toHaveBeenCalled();
  const receipt = await fetch(`${url}/v2/trip-create-operations/${input.operationId}`, {
    headers: { Authorization: "Bearer valid" },
  });
  expect(await receipt.json()).toEqual(accepted);
  expect(tripCreatePort.receipt).toHaveBeenCalledWith(actor, input.operationId);
  expect((await post(url, input, "invalid")).status).toBe(401);
  expect((await post(url, { ...input, actorAccountId: randomUUID() })).status).toBe(400);
  const forgedQuery = await fetch(`${url}/v2/trips?actorAccountId=${randomUUID()}`, {
    method: "POST",
    headers: { Authorization: "Bearer valid", "Idempotency-Key": input.operationId },
    body: JSON.stringify(input),
  });
  expect(forgedQuery.status).toBe(400);
  expect(tripCreatePort.create).toHaveBeenCalledTimes(1);
  const closed = await fetch(`${url}/v2/trips/${input.tripId}/core/collection`, {
    headers: { Authorization: "Bearer valid" },
  });
  expect(closed.status).toBe(503);
  expect(withLease).toHaveBeenCalledOnce();
  expect((await closed.json()).error.code).not.toMatch(/UNPROVISIONED/);
});

it("supplied Document reader reaches only the existing authenticated original boundary", async () => {
  const { startDevBackend } = await import("./serverStartup");
  const read = vi.fn(async () => ({ status: "UNAVAILABLE" as const }));
  const url = await address(startDevBackend({ documentOriginalReader: { read } }));
  fixtures.canReadTrip.mockResolvedValue(true);
  const id = randomUUID();
  const response = await fetch(
    `${url}/v2/trips/${input.tripId}/documents/${id}/original`,
    {
      headers: {
        Authorization: "Bearer valid",
        "X-OTR-Content-Version": "1",
        "If-Match": '"' + "a".repeat(64) + '"',
      },
    },
  );
  expect(response.status).toBe(404);
  expect(read).toHaveBeenCalledExactlyOnceWith(actor, {
    actorAccountId: actor,
    tripId: input.tripId,
    documentId: id,
    contentVersion: 1,
    sha256: "a".repeat(64),
  });
});

it.each([
  ["stage", 1048576],
  ["status", 8192],
] as const)(
  "bounds Adoption %s before buffering or authentication",
  async (resource, maximum) => {
    const { startDevBackend } = await import("./serverStartup");
    const url = await address(startDevBackend());
    const response = await fetch(`${url}/v1/auth/guest-adoptions/${resource}`, {
      method: "POST",
      body: "x".repeat(maximum + 1),
    });
    expect(response.status).toBe(413);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(fixtures.validateAccessToken).not.toHaveBeenCalled();
    const closed = await fetch(`${url}/v1/auth/guest-adoptions/status`, {
      method: "POST",
      headers: { Authorization: "Bearer valid" },
      body: "{}",
    });
    expect(closed.status).toBe(503);
  },
);

it("forwards Enrichment availability through startup after normal Auth", async () => {
  const { startDevBackend } = await import("./serverStartup");
  const available = vi.fn(async () => true);
  const enrich = vi.fn();
  const url = `${await address(startDevBackend({
    flightEnrichmentEnabled: true,
    flightEnrichmentService: { enrich },
    flightEnrichmentAvailable: available,
  }))}/v1/trips/${input.tripId}/flight-enrichment/capabilities`;
  const get = (token: string) => fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(await (await get("valid")).json()).toMatchObject({ enabled: true });
  expect(available).toHaveBeenCalledTimes(1);
  available.mockResolvedValue(false);
  expect(await (await get("valid")).json()).toMatchObject({ enabled: false });
  expect((await get("invalid")).status).toBe(401);
  expect(available).toHaveBeenCalledTimes(2);
  expect(enrich).not.toHaveBeenCalled();
});
it("bounds unauthenticated Enrichment bodies before buffering and Auth", async () => {
  const { startDevBackend } = await import("./serverStartup");
  const server = startDevBackend();
  const response = await fetch(
    `${await address(server)}/v1/trips/${input.tripId}/flight-enrichment`,
    { method: "POST", body: "x".repeat(8193) },
  );
  expect(response.status).toBe(413);
  expect(fixtures.validateAccessToken).not.toHaveBeenCalled();
});

it("bounds normalized Enrichment paths before buffering or Auth", async () => {
  const { startDevBackend } = await import("./serverStartup");
  const base = await address(startDevBackend());
  expect(
    await chunked(base, "POST", ["x".repeat(8193)], `/v1/ignored/../trips/${input.tripId}/flight-enrichment`),
  ).toBe(413);
  expect(fixtures.validateAccessToken).not.toHaveBeenCalled();
});

it.each([
  ["POST", "/claim-requests/preview", 8193, 413],
  ["POST", "/claim-request-operations", 8193, 413],
  ["POST", "/general-invite-operations", 8193, 413],
  ["GET", "/claim-requests", 1, 400],
  ["POST", "/claim-origins/verify", 0, 503],
])("bounds Auth composition ingress without a socket: %s %s", async (method, suffix, size, status) => {
  const { createServer } = await import("node:http");
  let listener!: RequestListener;
  const server = { on: vi.fn(), listen: vi.fn() };
  vi.mocked(createServer).mockImplementationOnce(((callback: RequestListener) => {
    listener = callback;
    return server;
  }) as unknown as typeof createServer);
  const { startDevBackend } = await import("./serverStartup");
  startDevBackend();
  const incoming = {
    url: `/v2/trips/${randomUUID()}${suffix}`, method,
    headers: { authorization: "Bearer valid" },
    async *[Symbol.asyncIterator]() { if (size) yield Buffer.alloc(size); },
  } as unknown as Parameters<RequestListener>[0];
  const outgoing = { on: vi.fn(), off: vi.fn(), setHeader: vi.fn(), end: vi.fn(), statusCode: 0 };
  await listener(incoming, outgoing as unknown as Parameters<RequestListener>[1]);
  expect(outgoing.statusCode).toBe(status);
  expect(outgoing.setHeader).toHaveBeenCalledWith(size ? "Cache-Control" : "cache-control", "private, no-store");
  if (size) expect(fixtures.validateAccessToken).not.toHaveBeenCalled();
  else expect(fixtures.validateAccessToken).toHaveBeenCalledOnce();
});

it("bounds chunked AI POSTs on the real HTTP mount before Provider dispatch", async () => {
  vi.stubEnv("OTR_DEV_AI_FORM_PROVIDER_ENABLED", "1");
  vi.stubEnv("OTR_DEV_DEEPSEEK_API_KEY", "fixture-only");
  fixtures.createGateway.mockReturnValue({
    validateAccessToken: fixtures.validateAccessToken,
    canWriteTrip: vi.fn(async () => true),
  } as unknown as DevBackendGateway);
  const providerFetch = vi.spyOn(globalThis, "fetch");
  const { startDevBackend } = await import("./serverStartup");
  const base = await address(startDevBackend());
  const response = await new Promise<{
    status: number;
    body: { error: { code: string; execution: string } };
  }>((resolve, reject) => {
    const request = httpRequest(
      `${base}/v2/trips/${input.tripId}/flight-enrichment`,
      {
        method: "POST",
        headers: {
          Authorization: "Bearer valid",
          "Content-Type": "application/json",
          "Transfer-Encoding": "chunked",
        },
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () =>
          resolve({ status: response.statusCode!, body: JSON.parse(Buffer.concat(chunks).toString()) }),
        );
        response.on("error", reject);
      },
    );
    request.on("error", reject);
    request.write("x".repeat(8192));
    request.end("x");
  });
  expect(response).toEqual({
    status: 413,
    body: { error: { code: "REQUEST_TOO_LARGE", execution: "NOT_STARTED" } },
  });
  expect(providerFetch).not.toHaveBeenCalled();
});
it("keeps the incumbent port fixed and requires a qualified loopback standby", async () => {
  const { startDevBackend } = await import("./serverStartup");
  vi.stubEnv("OTR_DEV_BACKEND_NETWORK_MODE", "host");
  vi.stubEnv("OTR_DEV_BACKEND_BIND_ADDRESS", "127.0.0.1");
  vi.stubEnv("OTR_DEV_BACKEND_PORT", "8788");
  expect(() => startDevBackend()).toThrow("DEV host mode requires port 8787");
  vi.stubEnv("OTR_DEV_BACKEND_NETWORK_MODE", "bridge");
  vi.stubEnv("OTR_DEV_BACKEND_BIND_ADDRESS", undefined);
  expect(() => startDevBackend()).toThrow("Port 8788 is reserved");
  vi.stubEnv("OTR_DEV_BACKEND_NETWORK_MODE", "host");
  vi.stubEnv("OTR_DEV_BACKEND_BIND_ADDRESS", "127.0.0.1");
  vi.stubEnv("OTR_DEV_BACKEND_ATTACHMENT_STANDBY", "1");
  expect(() => startDevBackend()).toThrow("ATTACHMENT_STANDBY_RUNTIME_UNAVAILABLE");
  vi.stubEnv("OTR_DEV_BACKEND_BIND_ADDRESS", "0.0.0.0");
  expect(() => startDevBackend()).toThrow("Expected exact 127.0.0.1");
  vi.stubEnv("OTR_DEV_BACKEND_BIND_ADDRESS", "127.0.0.1");
  vi.stubEnv("OTR_DEV_SUPABASE_URL", "https://other.invalid");
  expect(() => startDevBackend()).toThrow("Attachment standby requires Shared DEV");
  expect(fixtures.servers).toHaveLength(0);
  expect(fixtures.createGateway).not.toHaveBeenCalled();
});

it("serves pilot attachment paths on loopback without starting other lanes", async () => {
  const { startDevBackend } = await import("./serverStartup");
  vi.stubEnv("OTR_DEV_BACKEND_NETWORK_MODE", "host");
  vi.stubEnv("OTR_DEV_BACKEND_BIND_ADDRESS", "127.0.0.1");
  vi.stubEnv("OTR_DEV_BACKEND_PORT", "8788");
  vi.stubEnv("OTR_DEV_BACKEND_ATTACHMENT_STANDBY", "1");
  const trip = randomUUID();
  const op = randomUUID();
  const documentUploads = vi.fn(async () => new Response(null, { status: 204 }));
  const server = startDevBackend({
    attachmentStandbyTrips: [trip],
    coreConnection: createCorePgHttpConnection(
      { withLease: vi.fn() },
      async () => "a".repeat(64),
    ),
    documentUploads,
    documentOriginalReader: { read: vi.fn(async () => ({ status: "UNAVAILABLE" as const })) },
  });
  const base = await address(server);
  expect(server.listen).toHaveBeenCalledWith(8788, "127.0.0.1", expect.any(Function));
  expect(fixtures.scannerCreate).not.toHaveBeenCalled();
  expect(fixtures.mcpRuntime).not.toHaveBeenCalled();
  expect((await fetch(base + "/health")).status).toBe(200);
  const auth = { headers: { Authorization: "Bearer valid" } };
  for (const path of [
    "/mcp",
    "/v2/trips/" + randomUUID() + "/document-uploads/" + op,
    "/v2/trips/" + trip + "/core/commands",
  ]) {
    const denied = await fetch(base + path, auth);
    expect(denied.status).toBe(404);
    expect(denied.headers.get("cache-control")).toContain("no-store");
  }
  expect(await chunked(base, "GET", ["x"], "/health")).toBe(400);
  expect(documentUploads).not.toHaveBeenCalled();
  expect(fixtures.validateAccessToken).not.toHaveBeenCalled();
  const path = "/v2/trips/" + trip + "/document-uploads/" + op;
  expect((await fetch(base + path, { headers: { ...auth.headers, Host: "api-dev.xoery.art" } })).status).toBe(204);
  expect(documentUploads).toHaveBeenCalledWith(expect.objectContaining({ url: "http://127.0.0.1" + path }), actor);
});
