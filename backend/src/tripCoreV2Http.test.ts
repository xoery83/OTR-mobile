import { runSourcePdfTimings } from "./sourcePdfTiming";
import { publicationFixture } from "./__fixtures__/tripCoreV2CandidatePublication";
import { candidatePublicationRequestHash } from "../../src/domain/trip/tripCoreV2CandidatePublication";
import { createHash, randomUUID } from "node:crypto";
import { describe, it, expect, vi } from "vitest";
import { createDevBackendHandler, type DevBackendGateway } from "./app";
import { coreHttpBoundary, type CoreHttpConnection } from "./tripCoreV2Http";
import { coreClosedCapabilities } from "../../src/domain/trip/tripCoreV2Commands";
import { coreHashValue } from "../../src/domain/trip/tripCoreV2Read";
import { coreReceiptSchema } from "../../src/domain/trip/tripCoreV2Receipt";
import { coreDefaults, itinerary_reservationsSchema } from "../../src/domain/trip/tripCoreV2";
const actor = randomUUID(),
  trip = randomUUID(),
  operation = randomUUID();
const hash = async (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
const request = (path: string, body?: string, headers: Record<string, string> = {}) =>
  new Request(`http://local/v2/trips/${trip}/core/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { Authorization: "Bearer valid", ...headers },
    body,
  });
const command = () => {
  const id = randomUUID();
  return {
    contractVersion: 2,
    intentVersion: 2,
    operationId: operation,
    tripId: trip,
    command: "CREATE_SPARSE_FLIGHT",
    target: { kind: "ITEM", id },
    baseVector: [{ kind: "ITEM", id, revision: null }],
    admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
    payload: {
      flightNumberLiteral: "NZ5069",
      departureDate: "2026-12-14",
      ...coreDefaults("member"),
    },
  };
};
const handle = (read = true) =>
  createDevBackendHandler({
    gateway: {
      validateAccessToken: async (token: string) =>
        token === "valid" ? { id: actor, accountClass: "NORMAL_ACCOUNT" } : null,
      canReadTrip: async () => read,
    } as unknown as DevBackendGateway,
  });
describe("Core2 authenticated HTTP boundary, default CLOSED", () => {
  it("authenticates capabilities and keeps v2 commands/source/read unavailable", async () => {
    const h = handle();
    const result = await h(request("capabilities"));
    expect(result.status).toBe(200);
    expect(await result.json()).toMatchObject({
      contractVersion: 2,
      activationState: "CLOSED",
      enabledCommands: [],
    });
    expect(result.headers.get("cache-control")).toBe("private, no-store");
    expect((await h(request("commands", JSON.stringify(command())))).status).toBe(503);
    expect((await h(request("collection"))).status).toBe(503);
    expect((await h(request("source-plans/prepare", "{}"))).status).toBe(503);
  });
  it("rejects missing auth, denied Trip and unknown version", async () => {
    expect(
      (
        await handle()(
          request("capabilities", undefined, {
            Authorization: "Bearer denied",
          }),
        )
      ).status,
    ).toBe(401);
    expect((await handle(false)(request("capabilities"))).status).toBe(404);
    expect(
      (
        await handle()(
          request("capabilities", undefined, {
            "X-OTR-Core-Contract-Version": "1",
          }),
        )
      ).status,
    ).toBe(426);
  });
  it("returns426 for unknown Capture versions before the closed admission port", async () => {
    const h = handle();
    for (const path of ["source-plans/prepare", `source-plans/${randomUUID()}/finalize`])
      expect((await h(request(path, JSON.stringify({ captureVersion: 1 })))).status).toBe(
        426,
      );
  });
  it("rejects duplicate keys, oversized body, scope forgery and caller authority flags", async () => {
    const h = handle(),
      q = command();
    expect(
      (await h(request("commands", '{"contractVersion":2,"contractVersion":2}'))).status,
    ).toBe(400);
    expect((await h(request("commands", " ".repeat(32769)))).status).toBe(413);
    expect(
      (await h(request("commands", JSON.stringify({ ...q, tripId: randomUUID() }))))
        .status,
    ).toBe(404);
    expect(
      (await h(request("commands", JSON.stringify({ ...q, sourceAuthorized: true }))))
        .status,
    ).toBe(400);
    expect(
      (await h(request("commands", JSON.stringify({ ...q, contractVersion: 1 })))).status,
    ).toBe(426);
  });
  it.each([false, true])("allows exact redacted operation recovery after Trip revocation with Member Access mounted=%s", async (memberMounted) => {
    const memberReceipt = vi.fn(async () => null);
    const connection = {
      hash,
      ...(memberMounted ? {
        memberAccess: { readOperation: memberReceipt },
      } : {}),
      readOperation: async (a: string, t: string, o: string) => {
        expect([a, t, o]).toEqual([actor, trip, operation]);
        return {
          projection: "STATUS_ONLY" as const,
          domainReceiptId: randomUUID(),
          receiptSha256: "a".repeat(64),
          operationId: operation,
          outcome: "APPLIED" as const,
          targetRevision: null,
        };
      },
    } as CoreHttpConnection;
    const result = await coreHttpBoundary(
      request(`operations/${operation}`),
      actor,
      async () => false,
      connection,
    );
    expect(result.status).toBe(200);
    if (memberMounted) expect(memberReceipt).toHaveBeenCalledExactlyOnceWith(actor, trip, operation);
    expect(Object.keys(await result.json()).sort()).toEqual([
      "domainReceiptId",
      "operationId",
      "outcome",
      "projection",
      "receiptSha256",
      "targetRevision",
    ]);
  });
});

it("bounds the publication route and verifies owning response scope/hash/roster", async () => {
  const { request: publication } = await publicationFixture();
  for (const candidate of publication.candidates) {
    candidate.accountId = actor;
    candidate.tripId = trip;
  }
  const result = {
    publicationVersion: 2 as const,
    publicationId: publication.publicationId,
    accountId: actor,
    tripId: trip,
    sourceId: publication.sourceId,
    sourceRevision: publication.sourceRevision,
    runId: publication.runId,
    inputCatalogSha256: publication.inputCatalogSha256,
    requestSha256: await candidatePublicationRequestHash(publication, hash),
    candidates: publication.candidates.map((c) => ({
      candidateId: c.candidateId,
      candidateSha256: "a".repeat(64),
      status: "QUALIFIED" as const,
      errorCode: null,
    })),
  };
  let reply = result;
  const connection: CoreHttpConnection = {
    hash,
    commands: {
      withLockedCommand: async () => {
        throw new Error("UNUSED_COMMAND_PORT");
      },
    },
    readOperation: async () => null,
    publishSourceCandidates: async (owner: string, scope: string) => {
      expect(owner).toBe(actor);
      expect(scope).toBe(trip);
      return reply;
    },
  };
  const post = () =>
    coreHttpBoundary(
      request("source-candidates/publish", JSON.stringify(publication)),
      actor,
      async () => true,
      connection,
    );
  expect((await post()).status).toBe(200);
  reply = { ...result, accountId: randomUUID() };
  expect((await post()).status).toBe(503);
  reply = { ...result, requestSha256: "0".repeat(64) };
  expect((await post()).status).toBe(503);
  reply = { ...result, candidates: result.candidates.slice(0, 1) };
  expect((await post()).status).toBe(503);
  expect(
    (await handle()(request("source-candidates/publish", JSON.stringify(publication))))
      .status,
  ).toBe(503);
  expect(
    (
      await handle()(
        request(
          "source-candidates/publish",
          JSON.stringify({ ...publication, publicationVersion: 1 }),
        ),
      )
    ).status,
  ).toBe(426);
  publication.candidates[0].accountId = randomUUID();
  expect((await post()).status).toBe(404);
});

it("capabilities use only current authenticated actor and Trip, and default CLOSED without the owning producer", async () => {
  const capabilities = vi.fn(async () => ({
    ...coreClosedCapabilities,
    activationState: "ENABLED",
    enabledCommands: ["CREATE_ITEM"],
    enabledFamilies: ["P1", "P3"],
    enabledAdmissionModes: ["MANUAL"],
  }));
  const connection = {
    read: { capabilities },
    hash,
  } as unknown as CoreHttpConnection;
  const response = await coreHttpBoundary(
    request("capabilities"),
    actor,
    async () => true,
    connection,
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    activationState: "ENABLED",
    operationalCustodyAvailable: false,
  });
  expect(capabilities).toHaveBeenCalledExactlyOnceWith(actor, trip);
  expect(
    (
      await coreHttpBoundary(
        request("capabilities"),
        actor,
        async () => false,
        connection,
      )
    ).status,
  ).toBe(404);
  expect(capabilities).toHaveBeenCalledTimes(1);
  expect(
    (
      await coreHttpBoundary(
        new Request(
          `http://local/v2/trips/${trip}/core/capabilities?actor=${randomUUID()}`,
        ),
        actor,
        async () => true,
        connection,
      )
    ).status,
  ).toBe(400);
  expect(capabilities).toHaveBeenCalledTimes(1);
});
it("expired owning capability returns CLOSED without widening its available commands", async () => {
  const connection = {
    read: { capabilities: async () => coreClosedCapabilities },
    hash,
  } as unknown as CoreHttpConnection;
  const result = await coreHttpBoundary(
    request("capabilities"),
    actor,
    async () => true,
    connection,
  );
  expect(await result.json()).toEqual(coreClosedCapabilities);
});

it("logs only bounded schema codes and paths for a late Core validation failure", async () => {
  const { z } = await import("zod");
  const parsed = z.object({ receipt: z.object({ outcome: z.string() }) }).safeParse({
    receipt: { outcome: 123 },
  });
  if (parsed.success) throw Error("EXPECTED_SCHEMA_FAILURE");
  const log = vi.spyOn(console, "info").mockImplementation(() => undefined);
  try {
    const connection = {
      commands: {
        withLockedCommand: async () => {
          throw parsed.error;
        },
      },
      hash,
    } as unknown as CoreHttpConnection;
    const response = await coreHttpBoundary(
      request("commands", JSON.stringify(command())),
      actor,
      async () => true,
      connection,
    );
    expect(response?.status).toBe(400);
    expect(await response?.json()).toMatchObject({ error: { code: "INVALID_PAYLOAD" } });
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining('"event":"core_validation_failed"'),
    );
    const event = log.mock.calls
      .map(([v]) => JSON.parse(String(v)))
      .find((v) => v.event === "core_validation_failed");
    expect(event).toMatchObject({
      resource: "commands",
      method: "POST",
      cause: "SCHEMA",
      issues: [{ code: "invalid_type", path: ["receipt", "outcome"] }],
    });
    expect(JSON.stringify(event)).not.toContain("Bearer");
    expect(JSON.stringify(event)).not.toContain(actor);
    expect(JSON.stringify(event)).not.toContain(trip);
    expect(JSON.stringify(event)).not.toContain("123");
  } finally {
    log.mockRestore();
  }
});

it("keeps the original validation response if diagnostic logging fails", async () => {
  const log = vi.spyOn(console, "info").mockImplementation(() => {
    throw Error("logger unavailable");
  });
  try {
    const response = await coreHttpBoundary(
      request("commands", "{}"),
      actor,
      async () => true,
    );
    expect(response?.status).toBe(400);
    expect(await response?.json()).toMatchObject({ error: { code: "INVALID_PAYLOAD" } });
  } finally {
    log.mockRestore();
  }
});

it("does not put arbitrary schema path keys or error messages into diagnostics", async () => {
  const { z } = await import("zod");
  const error = new z.ZodError([
    {
      code: "custom",
      path: ["payload", "private@example.com", "PassportAB12345"],
      message: "SENSITIVE_VALUE_NEVER_LOG",
    },
  ]);
  const log = vi.spyOn(console, "info").mockImplementation(() => undefined);
  try {
    const response = await coreHttpBoundary(
      request("commands", JSON.stringify(command())),
      actor,
      async () => true,
      {
        hash,
        commands: {
          withLockedCommand: async () => {
            throw error;
          },
        },
      } as unknown as CoreHttpConnection,
    );
    expect(response?.status).toBe(400);
    const text = JSON.stringify(log.mock.calls);
    expect(text).toContain("[field]");
    expect(text).not.toContain("private@example.com");
    expect(text).not.toContain("PassportAB12345");
    expect(text).not.toContain("SENSITIVE_VALUE_NEVER_LOG");
  } finally {
    log.mockRestore();
  }
});

it("passes only one validated operation to capabilities after Trip access", async () => {
  const operation = randomUUID(),
    capabilities = vi.fn(async () => coreClosedCapabilities);
  const connection = { read: { capabilities }, hash } as unknown as CoreHttpConnection;
  const get = (query: string, allowed = true) =>
    coreHttpBoundary(
      request("capabilities" + query),
      actor,
      async () => allowed,
      connection,
    );
  expect((await get("?operationId=" + operation)).status).toBe(200);
  expect(capabilities).toHaveBeenCalledExactlyOnceWith(actor, trip, operation);
  for (const query of [
    "?operationId=bad",
    "?operationId=" + operation + "&operationId=" + operation,
    "?operationId=" + operation + "&actor=" + actor,
  ])
    expect((await get(query)).status).toBe(400);
  expect((await get("?operationId=" + operation, false)).status).toBe(404);
  expect(capabilities).toHaveBeenCalledTimes(1);
});

it.each([
  {
    message: "CORE_CONNECTION_TIMEOUT",
    category: "CORE_CONNECTION_TIMEOUT",
    brokenLog: false,
  },
  {
    message: "P1_SOURCE_EVIDENCE_INVALID",
    category: "P1_SOURCE_EVIDENCE_INVALID",
    brokenLog: false,
  },
  {
    message: "PRIVATE_ORIGINAL_AND_TOKEN_NEVER_LOG",
    category: "FAILED",
    brokenLog: false,
  },
  {
    message: "CORE_CONNECTION_TIMEOUT",
    category: "CORE_CONNECTION_TIMEOUT",
    brokenLog: true,
  },
])(
  "keeps publication failures bounded and preserves the response: $category / $brokenLog",
  async ({ message, category, brokenLog }) => {
    const log = vi.spyOn(console, "info").mockImplementation(() => {
      if (brokenLog) throw Error("logger unavailable");
    });
    try {
      const response = await coreHttpBoundary(
        request(
          "universal-p1-candidates",
          JSON.stringify({
            captureVersion: 2,
            sourceId: randomUUID(),
            batchId: randomUUID(),
            taskId: randomUUID(),
            token: "i1",
            requestSha256: "a".repeat(64),
          }),
        ),
        actor,
        async () => true,
        {
          hash,
          publishUniversalP1: async () => {
            throw Error(message);
          },
        } as unknown as CoreHttpConnection,
      );
      expect(response?.status).toBe(503);
      expect(await response?.json()).toMatchObject({
        error: { code: "CORE_EXECUTION_UNAVAILABLE" },
      });
      expect(log).toHaveBeenCalled();
      if (!brokenLog) {
        const event = JSON.parse(String(log.mock.calls[0][0]));
        expect(event).toEqual({ event: "core_source_publication_failed", category });
        expect(JSON.stringify(log.mock.calls)).not.toContain(
          "PRIVATE_ORIGINAL_AND_TOKEN_NEVER_LOG",
        );
        expect(JSON.stringify(event)).not.toContain(actor);
        expect(JSON.stringify(event)).not.toContain(trip);
      }
    } finally {
      log.mockRestore();
    }
  },
);

it.each([
  ["capabilities", "CAPABILITIES", "CORE_CONNECTION_BUSY", "OTHER", false],
  ["commands", "COMMAND", "CORE_CONNECTION_BUSY", "OTHER", false],
  ["commands", "COMMAND", "timeout expired", "OTHER", false],
  ["commands", "COMMAND", "Connection terminated due to connection timeout", "OTHER", false],
  [`operations/${operation}`, "RECEIPT", "PRIVATE_SQL_TOKEN", "53300", false],
  ["capabilities", "CAPABILITIES", "PRIVATE_SQL_TOKEN", "PRIVATE_CODE", false],
  [`operations/${operation}`, "RECEIPT", "CORE_CONNECTION_BUSY", "OTHER", true],
])(
  "bounds normal Core failure diagnostics: %s / %s / %s / %s / %s",
  async (path, resource, message, driverCode, brokenLog) => {
    const log = vi.spyOn(console, "info").mockImplementation(() => {
      if (brokenLog) throw Error("logger unavailable");
    });
    try {
      const fail = async () => {
        throw Object.assign(Error(message as string), { code: driverCode });
      };
      const response = await coreHttpBoundary(
        request(
          path as string,
          path === "commands" ? JSON.stringify(command()) : undefined,
        ),
        actor,
        async () => true,
        {
          hash,
          read: { capabilities: fail },
          readOperation: fail,
          commands: { withLockedCommand: fail },
        } as unknown as CoreHttpConnection,
      );
      expect(response?.status).toBe(503);
      expect(await response?.json()).toMatchObject({
        error: { code: "CORE_EXECUTION_UNAVAILABLE" },
      });
      expect(log).toHaveBeenCalledOnce();
      if (!brokenLog) {
        expect(JSON.parse(String(log.mock.calls[0][0]))).toEqual({
          event: "core_execution_failed",
          resource,
          category: message === "CORE_CONNECTION_BUSY"
            ? message
            : ["timeout expired", "Connection terminated due to connection timeout"].includes(message as string)
              ? "CONNECT_TIMEOUT"
              : "OTHER",
          driverCode: driverCode === "53300" ? "53300" : "OTHER",
        });
        for (const privateValue of [
          actor,
          trip,
          operation,
          "PRIVATE_SQL_TOKEN",
          "PRIVATE_CODE",
        ])
          expect(JSON.stringify(log.mock.calls)).not.toContain(privateValue);
      }
    } finally {
      log.mockRestore();
    }
  },
);

it("does not advertise authored Flight commands to older clients without explicit parser support", async () => {
  const produced = {
    ...coreClosedCapabilities,
    activationState: "ENABLED",
    enabledCommands: ["CREATE_ITEM", "SET_AUTHORED_FLIGHT_DETAILS"],
    enabledFamilies: ["P1", "P2"],
    enabledAdmissionModes: ["MANUAL"],
  };
  const connection = {
    read: { capabilities: async () => produced },
    hash,
  } as unknown as CoreHttpConnection;
  for (const support of [undefined, "true", "1"]) {
    const response = await coreHttpBoundary(
      request(
        "capabilities",
        undefined,
        support ? { "X-OTR-Core-Authored-Flight": support } : {},
      ),
      actor,
      async () => true,
      connection,
    );
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result.enabledCommands).toEqual(
      support === "1" ? produced.enabledCommands : ["CREATE_ITEM"],
    );
    expect(response.headers.get("vary")).toContain("X-OTR-Core-Authored-Flight");
  }
  expect(produced.enabledCommands).toContain("SET_AUTHORED_FLIGHT_DETAILS");
});

it.each([false, true])(
  "keeps Source Plan failure diagnostics bounded (broken logger: %s)",
  async (brokenLog) => {
    const log = vi.spyOn(console, "info").mockImplementation(() => {
      if (brokenLog) throw Error("logger unavailable");
    });
    try {
      const response = await coreHttpBoundary(
        request("source-plans/prepare", JSON.stringify({ captureVersion: 2 })),
        actor,
        async () => {
          throw Error("CORE_CONNECTION_TIMEOUT");
        },
      );
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({
        error: { code: "CORE_EXECUTION_UNAVAILABLE" },
      });
      if (!brokenLog)
        expect(JSON.parse(String(log.mock.calls[0][0]))).toEqual({
          event: "core_source_prepare_failed",
          category: "CORE_CONNECTION_TIMEOUT",
        });
    } finally {
      log.mockRestore();
    }
  },
);

it("negotiates finite IMPORT only with a compatible client, without binding a QA release", async () => {
  const produced = {
    ...coreClosedCapabilities,
    activationState: "ENABLED",
    enabledCommands: ["CREATE_ITEM"],
    enabledFamilies: ["P1"],
    enabledAdmissionModes: ["MANUAL", "IMPORT"],
  };
  const connection = {
    read: { capabilities: async () => produced },
    hash,
  } as unknown as CoreHttpConnection;
  for (const support of [undefined, "true", "1"]) {
    const response = await coreHttpBoundary(
      request("capabilities", undefined, support ? { "X-OTR-Core-Import": support } : {}),
      actor,
      async () => true,
      connection,
    );
    expect(response.status).toBe(200);
    expect((await response.json()).enabledAdmissionModes).toEqual(
      support === "1" ? ["MANUAL", "IMPORT"] : ["MANUAL"],
    );
  }
});

it("correlates a bounded busy lease without exposing extra error properties", async () => {
  const requestId = randomUUID(), holderRequestId = randomUUID();
  const log = vi.spyOn(console, "info").mockImplementation(() => {});
  try {
    const fail = async () => { throw Object.assign(Error("CORE_CONNECTION_BUSY"), { coreLeaseDiagnostic: { waitMs: 15000, waiterCount: 32, holderAgeMs: 12000, holderPhase: "SQL", holderRequestId, holderAction: "core-command", token: "PRIVATE_DIAGNOSTIC" } }); };
    const result = await runSourcePdfTimings(requestId, "core-capabilities", () => coreHttpBoundary(request("capabilities"), actor, async () => true, { hash, read: { capabilities: fail } } as unknown as CoreHttpConnection));
    expect(result?.status).toBe(503);
    const event = log.mock.calls.map(([line]) => JSON.parse(String(line))).find(e => e.event === "core_execution_failed");
    expect(event).toMatchObject({ requestId, resource: "CAPABILITIES", lease: { holderRequestId, holderAction: "core-command", holderPhase: "SQL", waitMs: 15000, waiterCount: 32 } });
    expect(JSON.stringify(log.mock.calls)).not.toContain("PRIVATE_DIAGNOSTIC");
    expect(JSON.stringify(log.mock.calls)).not.toContain(actor);
  } finally { log.mockRestore(); }
});

it.each([
  ["collection", "CORE_CONNECTION_BUSY", 503, "CORE_CONNECTION_BUSY"],
  ["collection", "CORE_CONNECTION_TIMEOUT", 503, "CORE_EXECUTION_UNAVAILABLE"],
  ["collection", "CORE_CAPABILITY_CLOSED", 503, "CORE_CAPABILITY_CLOSED"],
  ["collection", "NOT_VISIBLE", 404, "NOT_VISIBLE"],
  ["capabilities", "CORE_CONNECTION_BUSY", 503, "CORE_EXECUTION_UNAVAILABLE"],
] as const)("exposes only the exact busy collection outcome (%s, %s)", async (
  path, cause, status, code,
) => {
  const read = vi.fn(async () => {
    throw Object.assign(Error(cause), { scope: "PRIVATE_DB_DETAILS" });
  });
  const response = await coreHttpBoundary(request(path), actor, async () => true, {
    hash, read: { collection: read, capabilities: read },
  } as unknown as CoreHttpConnection);
  expect(response?.status).toBe(status);
  expect(await response?.json()).toEqual({ error: { code, message: code } });
  expect(read).toHaveBeenCalledOnce();
});

it("does not admit a denied Trip to the collection reader", async () => {
  const collection = vi.fn();
  const response = await coreHttpBoundary(request("collection"), actor, async () => false, {
    hash, read: { collection },
  } as unknown as CoreHttpConnection);
  expect(response?.status).toBe(404);
  expect(collection).not.toHaveBeenCalled();
});

it.each([null, "confirmation_code", "contact", "supplier_observation"] as const)("uses public status projection for a Core receipt with a nonpublic booking field %s", async (nonpublicField) => {
  const booking = itinerary_reservationsSchema.parse({
    ...Object.fromEntries(Object.keys(itinerary_reservationsSchema.shape).map((key) => [key, null])),
    id: randomUUID(),
    trip_id: trip,
    owner_account_id: actor,
    revision: 1,
    visibility: "PRIVATE",
    created_at: "2026-12-13T00:00:00Z",
    updated_at: "2026-12-13T00:00:00Z",
    field_state: {},
    business_contract_version: 2,
    title: "Synthetic booking",
    commercial_status: "ACTIVE",
    ...(nonpublicField ? { [nonpublicField]: "SYNTH-BOOKING-VALUE" } : {}),
  });
  const value = {
    receiptVersion: 2,
    commandVersion: 2,
    intentVersion: 2,
    actorAccountId: actor,
    tripId: trip,
    operationId: operation,
    command: "CREATE_BOOKING",
    intentSha256: "a".repeat(64),
    targetVector: [{ kind: "BOOKING", id: booking.id, baseRevision: null, committedRevision: 1 }],
    outcome: "APPLIED",
    result: {
      created: [{ kind: "BOOKING", id: booking.id }],
      changed: [],
      retiredEdges: [],
      replacement: null,
      custodyGrantId: null,
    },
    errorCode: null,
    committedAt: booking.created_at,
    audit: {
      before: [],
      after: [{ kind: "BOOKING", id: booking.id, revision: 1, facts: booking }],
      evidenceRefs: [],
      authorizationRefs: [],
    },
  };
  const receiptSha256 = await coreHashValue("otr-trip-core-receipt-v2", value, hash);
  const stored = coreReceiptSchema.parse({ ...value, receiptSha256 });
  const native = { projection: "FULL", domainReceiptId: randomUUID(), receipt: stored } as const;
  const db: CoreHttpConnection = {
    hash,
    commands: { withLockedCommand: async () => { throw Error("Unexpected writer"); } },
    readOperation: async () => native,
  };
  const read = async (publicMcpProjection?: true) => {
    const response = await coreHttpBoundary(
      request(`operations/${operation}`),
      actor,
      async () => true,
      { ...db, publicMcpProjection },
    );
    expect(response.status).toBe(200);
    return response.json();
  };
  expect(await read()).toEqual(native);
  expect(await read(true)).toEqual(nonpublicField ? {
    projection: "STATUS_ONLY",
    domainReceiptId: native.domainReceiptId,
    receiptSha256,
    operationId: operation,
    outcome: "APPLIED",
    targetRevision: null,
  } : native);
  expect(stored.audit.after[0].facts).toEqual(booking);
});
