import { buildCoreActorCollection } from "../backend/src/tripCoreV2Collection";
import { buildTripItemSnapshot } from "../backend/src/tripItemsRead";
import { tripCreateBoundary } from "../backend/src/tripCreate";
import { tripMetadataV2Boundary } from "../backend/src/tripMetadataV2";
import { tripBetaCapabilitiesBoundary } from "../backend/src/tripBetaCapabilities";
import { coreHttpBoundary, type CoreHttpConnection } from "../backend/src/tripCoreV2Http";
import type { CoreCommandTransaction } from "../backend/src/tripCoreV2Commands";
import { coreReceiptStatus } from "../backend/src/tripCoreV2Commands";
import { applyCoreCommand, emptyCoreGraph } from "../src/domain/trip/tripCoreV2Mutation";
import { validateCoreReceipt, type CoreReceiptProjection } from "../src/domain/trip/tripCoreV2Receipt";
import { prepareCreate } from "./mutation";
import type { Pool } from "pg";
import { createMcpIssuerPgAdapter } from "../backend/src/mcpIssuer/pgAdapter";
import { coreTableSchemas } from "../src/domain/trip/tripCoreV2";
import { coreHashValue, makeCoreReadCollection, validateCoreReadCollection } from "../src/domain/trip/tripCoreV2Read";
import { readFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import manifest from "../docs/mcp/beta-layer1/SERVER_API_MANIFEST.json";
import { tripDiscoveryBoundary } from "../backend/src/tripDiscovery";
import { tripLifecycleBoundary } from "../backend/src/tripLifecycle";
import type { TripLifecycleReceipt } from "../src/domain/trip/tripLifecycleContract";
import { projectTripRoster } from "../backend/src/tripPeopleRead";
import { publicMcpResource } from "../backend/src/mcpPublicPaymentProjection";
import {
  betaCapabilities,
  betaRequest,
  createBetaMcpHandler,
  type BetaBackend,
} from "./beta";
import type { McpAuthorization } from "./server";
const resource = "https://layer3.example.invalid/mcp";
const artifact = JSON.parse(
  readFileSync(
    new URL("../docs/mcp/beta-layer1/TRIP_METADATA_HTTP_PG.json", import.meta.url),
    "utf8",
  ),
);
const create = artifact.requests.find(
  (r: any) => r.method === "POST" && r.path === "/v2/trips" && r.status === 201,
);
const call = {
  capabilityId: "otr.trip.create",
  toolName: "create_trip",
  pathParams: {},
  query: {},
  request: create.request,
};
function fixture(
  riskBasedWrites = false,
  resourceUrl = resource,
  overrides: Pick<Parameters<typeof createBetaMcpHandler>[0], "attachmentTools" | "fileAudience" | "publicCoreAccountReference" | "evidence" | "preserveCompletedWriteReceipt"> = {},
) {
  const backend = vi.fn<BetaBackend>(async () =>
    Response.json(create.response, { status: 201 }),
  );
  const confirm = vi.fn(async () => true);
  const auth: McpAuthorization = {
    accountId: randomUUID(),
    clientId: "synthetic-client",
    resource: resourceUrl,
    scopes: ["otr.trips.read", "otr.trips.write"],
    expiresAt: Date.now() + 60000,
    read: async () => Response.json({}),
    betaBackend: backend,
  };
  const handle = createBetaMcpHandler({ resource: resourceUrl, authorize: async () => auth, confirm, riskBasedWrites, ...overrides });
  const rpc = async (method: string, params?: unknown) => {
    const response = await handle(
      new Request(resourceUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      }),
    );
    expect(response.status).toBe(200);
    const wire = await response.text();
    return JSON.parse(
      response.headers.get("Content-Type")?.includes("text/event-stream")
        ? wire
            .split("\n")
            .find((line) => line.startsWith("data:"))!
            .slice(5)
        : wire,
    );
  };
  const tool = async (name: string, args: unknown) =>
    (await rpc("tools/call", { name, arguments: args })).result;
  return { backend, confirm, auth, rpc, tool, handle };
}

it("identifies invalid P2 create inputs in the read-only preview helper without dispatching", async () => {
  const { tool, backend, confirm } = fixture(true);
  const tripId = randomUUID();
  const valid = (operationId: string) => {
    const id = randomUUID();
    return {
      capabilityId: "otr.p2.create",
      toolName: "create_trip_item",
      pathParams: { tripId },
      query: {},
      request: {
        contractVersion: 2,
        intentVersion: 2,
        operationId,
        tripId,
        command: "CREATE_SPARSE_FLIGHT",
        target: { kind: "ITEM", id },
        baseVector: [{ kind: "ITEM", id, revision: null }],
        admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
        payload: {
          flightNumberLiteral: "QA220",
          departureDate: "2026-12-26",
          participation: { mode: "WHOLE_GROUP", people: [], selfPersonId: null },
          acl: { visibility: "GROUP", people: [] },
        },
      },
    };
  };
  const invalid = [
    { field: "request.command", input: valid(randomUUID()) },
    { field: "request.payload.departureDate", input: valid(randomUUID()) },
    { field: "request.payload.participation.mode", input: valid(randomUUID()) },
  ];
  const rejectedLiteral = "K22_UNSUPPORTED_INPUT";
  invalid[0].input.request.command = rejectedLiteral;
  Reflect.deleteProperty(invalid[1].input.request.payload, "departureDate");
  invalid[2].input.request.payload.participation.mode = rejectedLiteral;
  for (const { field, input } of invalid) {
    const args = { call: input, idempotencyKey: input.request.operationId };
    const preview = await tool("preview_otr_write", args);
    expect(preview.structuredContent).toMatchObject({
      outcome: "REJECTED",
      error: { code: "INVALID_OR_UNAVAILABLE_CALL", field, guidance: expect.any(String) },
    });
    expect(JSON.stringify(preview.structuredContent)).not.toContain(rejectedLiteral);
    expect(preview.structuredContent).not.toHaveProperty("previewDigest");
  }
  const idempotencyKey = randomUUID();
  const accepted = await tool("preview_otr_write", { call: valid(idempotencyKey), idempotencyKey });
  expect(accepted.structuredContent).toMatchObject({ outcome: "PREVIEW", previewDigest: expect.stringMatching(/^[a-f0-9]{64}$/) });
  expect(backend).not.toHaveBeenCalled();
  expect(confirm).not.toHaveBeenCalled();
});

it.each([
  ["otr.settlement.preview", "settlement_preview", "/settlements/preview",
    { throughTimestamp: "2026-10-31T10:59:59Z" }],
  ["otr.trip.currency.preview", "preview_trip_currency", "/ledger/journey-currency/preview-readonly",
    { proposedCurrency: "NZD" }],
  ["otr.fx.lookup", "fx_lookup", "/ledger/rate-lookup",
    { baseCurrency: "AUD", quoteCurrency: "NZD", requestedDate: "2026-10-31" }],
] as const)("dispatches read-only %s with its POST body under risk mode", async (
  capabilityId, toolName, suffix, request,
) => {
  const f = fixture(true);
  f.auth.scopes = ["otr.trips.read"];
  const tripId = randomUUID();
  f.backend.mockResolvedValueOnce(Response.json(
    { error: { code: "TRIP_READ_FORBIDDEN" } },
    { status: 403 },
  ));
  const response = await f.tool(toolName, {
    call: { capabilityId, toolName, pathParams: { tripId }, query: {}, request },
  });
  expect(f.backend).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    method: "POST",
    path: "/v2/trips/" + tripId + suffix,
    body: request,
  }), expect.any(AbortSignal));
  expect(f.confirm).not.toHaveBeenCalled();
  expect(response.structuredContent).toMatchObject({
    outcome: "REJECTED",
    httpStatus: 403,
    error: { error: { code: "TRIP_READ_FORBIDDEN" } },
  });
});

it.each([resource, publicMcpResource])("advertises and retains the bounded FX dispatch for %s", async (url) => {
  const forPublic = url === publicMcpResource;
  const f = fixture(true, url);
  f.auth.scopes = ["otr.trips.read"];
  const tripId = randomUUID();
  const tools = (await f.rpc("tools/list")).result.tools;
  const lookup = tools.find(({ name }: { name: string }) => name === "fx_lookup");
  expect(lookup.annotations).toMatchObject({
    readOnlyHint: !forPublic, destructiveHint: false, idempotentHint: !forPublic, openWorldHint: forPublic,
  });
  expect(lookup.description.includes("Trip.XO rate cache")).toBe(forPublic);
  expect(tools.find(({ name }: { name: string }) => name === "fx_snapshots").annotations)
    .toMatchObject({ readOnlyHint: true, openWorldHint: false });
  const request = { baseCurrency: "AUD", quoteCurrency: "NZD", requestedDate: "2026-10-31" };
  f.backend.mockResolvedValueOnce(Response.json({ error: { code: "TRIP_READ_FORBIDDEN" } }, { status: 403 }));
  const result = await f.tool("fx_lookup", {
    call: { capabilityId: "otr.fx.lookup", toolName: "fx_lookup", pathParams: { tripId }, query: {}, request },
  });
  expect(result.structuredContent).toMatchObject({ outcome: "REJECTED", httpStatus: 403 });
  expect(f.backend).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    method: "POST", path: "/v2/trips/" + tripId + "/ledger/rate-lookup", body: request,
  }), expect.any(AbortSignal));
  expect(f.confirm).not.toHaveBeenCalled();
});

it("returns settlement name provenance through the existing read-only capability", async () => {
  const f = fixture(true);
  f.auth.scopes = ["otr.trips.read"];
  const tripId = randomUUID();
  const throughTimestamp = "2026-10-31T10:59:59Z";
  const body = {
    state: "PREVIEW_READY",
    journeyId: tripId,
    throughTimestamp,
    sourceAsOf: throughTimestamp,
    sourceFingerprintPolicy: "SETTLEMENT_SOURCE_V1",
    sourceFingerprint: "a".repeat(64),
    inputDigest: "b".repeat(64),
    settlementCurrency: "NZD",
    settlementScale: 2,
    algorithmVersion: "ledger-settlement-greedy-v1",
    settingsRevision: 1,
    memberNames: [{
      source: "ACCOUNT_PROFILE", memberId: randomUUID(), displayName: "Synthetic Profile Name",
    }],
    members: [],
    inputs: [],
    blockers: [],
    exclusions: [],
    balances: [],
    transfers: [],
    confirmedSettlement: null,
    confirmationDiff: [],
  };
  f.backend.mockResolvedValueOnce(Response.json(body));
  const response = await f.tool("settlement_preview", {
    call: {
      capabilityId: "otr.settlement.preview",
      toolName: "settlement_preview",
      pathParams: { tripId },
      query: {},
      request: { throughTimestamp },
    },
  });
  expect(response.structuredContent).toMatchObject({ result: body });
  expect(f.confirm).not.toHaveBeenCalled();
});

it("passes the default Trip List through the authenticated discovery contract", async () => {
  const f = fixture();
  const trip = {
    id: randomUUID(),
    name: "QA Trip",
    destination: null,
    startDate: null,
    endDate: null,
    createdAt: null,
    lifecycleState: "ACTIVE",
    metadataRevision: 4,
  };
  const page = { trips: [trip], nextCursor: null };
  const discoverTrips = vi.fn(async () => page);
  f.backend.mockImplementation(({ path, method }) =>
    tripDiscoveryBoundary(
      new Request(new URL(path, resource), { method }),
      f.auth.accountId,
      { discoverTrips },
    ),
  );
  const response = await f.tool("list_trips", {
    call: {
      capabilityId: "otr.trip.list",
      toolName: "list_trips",
      pathParams: {},
      query: {},
      request: {},
    },
  });
  expect(response.structuredContent).toMatchObject({
    outcome: "SERVER_RESPONSE",
    httpStatus: 200,
    result: page,
  });
  expect(discoverTrips).toHaveBeenCalledWith(f.auth.accountId, null, 20, "ACTIVE", expect.any(AbortSignal));
});

it("reports overwrite, access loss and removal on public tools without changing admission or private hints", async () => {
  const publicServer = fixture(true, publicMcpResource);
  const privateServer = fixture(true, resource);
  const tools = (await publicServer.rpc("tools/list")).result.tools;
  const original = (await privateServer.rpc("tools/list")).result.tools;
  const changed = [
    "update_trip", "update_trip_currency", "update_trip_item", "set_trip_item_visibility",
    "set_trip_item_participation", "expense_update", "expense_valuation", "expense_resolve",
    "expense_unlink",
  ];
  const destructive = [
    ...changed, "archive_trip", "delete_trip", "hide_trip_item", "delete_trip_item", "expense_delete",
  ];
  expect(tools.filter((t: any) => t.annotations.destructiveHint).map((t: any) => t.name).sort())
    .toEqual(destructive.sort());
  expect(original.filter((t: any) => t.annotations.destructiveHint).map((t: any) => t.name).sort())
    .toEqual(["archive_trip", "delete_trip", "delete_trip_item", "expense_delete", "hide_trip_item"]);
  const writeTools = new Set(betaCapabilities.filter((c) => c.effect === "WRITE").map((c) => c.toolName));
  for (const name of writeTools) {
    const tool = tools.find((t: any) => t.name === name);
    expect(tool._meta.authorizationRisks).toHaveLength(tool._meta.capabilityIds.length);
    const prior = original.find((t: any) => t.name === tool.name);
    expect(tool._meta.authorizationRisks).toEqual(prior._meta.authorizationRisks);
    expect(tool._meta.capabilityIds).toEqual(prior._meta.capabilityIds);
    expect(tool.annotations).toEqual({ ...prior.annotations, destructiveHint: destructive.includes(tool.name) });
  }
  const descriptions = new Map<string, string>(tools.map((t: any) => [t.name, t.description]));
  for (const [name, effect] of [
    ["create_trip", "owner membership"], ["update_trip", "ordered destinations"],
    ["archive_trip", "suspending"], ["unarchive_trip", "archived trip"],
    ["delete_trip", "Trip.XO approval"], ["update_trip_currency", "Finalized settlements"],
    ["create_trip_item", "P1–P6"], ["update_trip_item", "overwrite"],
    ["hide_trip_item", "linked booking"], ["set_trip_item_visibility", "revoke existing access"],
    ["expense_resolve", "confirm deletion"],
  ]) {
    expect(descriptions.get(name)).toContain(effect);
    expect(descriptions.get(name)).toContain("PREVIEW");
    expect(descriptions.get(name)).toContain("APPLY");
  }
  expect(publicServer.backend).not.toHaveBeenCalled();
  expect(publicServer.confirm).not.toHaveBeenCalled();
});

it.each([resource, publicMcpResource])("discovers 59 tools and 103 frozen capabilities with concrete schemas for %s", async (url) => {
  const f = fixture(true, url);
  const listed = await f.rpc("tools/list");
  const tools = listed.result.tools;
  expect(tools).toHaveLength(59);
  expect(new Set(tools.map((tool: { name: string }) => tool.name)).size).toBe(59);
  const ids = tools.flatMap((t: any) => t._meta?.capabilityIds ?? []);
  expect(ids.sort()).toEqual(betaCapabilities.map((c) => c.capabilityId).sort());
  expect(new Set(ids).size).toBe(103);
  expect(manifest.capabilities).toHaveLength(103);
  const mappings = new Map(manifest.capabilities.map((entry) => [entry.capabilityId, entry]));
  for (const capability of betaCapabilities) {
    expect(mappings.get(capability.capabilityId)).toMatchObject({
      method: capability.method, path: capability.path, toolName: capability.toolName,
    });
  }
  for (const t of tools) {
    expect(t.inputSchema.type).toBe("object");
    expect(t.annotations).toMatchObject({
      readOnlyHint: expect.any(Boolean),
      destructiveHint: expect.any(Boolean),
      openWorldHint: expect.any(Boolean),
    });
    if (t.annotations.readOnlyHint) expect(t.annotations.destructiveHint).toBe(false);
  }
  const legacyFixture = fixture();
  const legacy = (await legacyFixture.rpc("tools/list")).result.tools;
  const legacyList = legacy.find(({ name }: { name: string }) => name === "list_trip_items");
  expect(legacyList.inputSchema.properties.call.anyOf[0].properties.query.properties)
    .toHaveProperty("includeDeleted");
  for (const section of ["OPERATING", "FIELDS", "CAPABILITIES", "ALL"]) {
    const g = await f.tool("get_otr_operating_guide", { section });
    expect(g.isError).not.toBe(true);
    expect(g.structuredContent.text.length).toBeGreaterThan(100);
  }
  const raw = await legacyFixture.tool("get_otr_operating_guide", { section: "ALL" });
  expect(raw.structuredContent.text).toBe(
    readFileSync(new URL("../docs/mcp/beta-layer2/GUIDE.md", import.meta.url), "utf8"),
  );
  const unsupported = tools.filter((t: any) =>
    /settlement|personal_payment|personal_review/.test(t.name),
  );
  expect(unsupported.every((t: any) => t.annotations.readOnlyHint === true)).toBe(true);
  expect(f.backend).not.toHaveBeenCalled();
});
it("publishes the owning list and search queries for all six live item families", async () => {
  const f = fixture(true);
  f.auth.scopes = ["otr.trips.read"];
  const { result: { tools } } = await f.rpc("tools/list");
  const tripId = randomUUID();

  for (const [toolName, action] of [
    ["list_trip_items", "list"],
    ["search_trip_items", "search"],
  ] as const) {
    const tool = tools.find(({ name }: { name: string }) => name === toolName);
    const variants = tool.inputSchema.properties.call.anyOf;
    expect(variants).toHaveLength(6);

    for (const [index, family] of ["P1", "P2", "P3", "P4", "P5", "P6"].entries()) {
      const capabilityId = `otr.${family.toLowerCase()}.${action}`;
      const queryProperties = variants[index].properties.query.properties;
      expect(variants[index].properties.capabilityId.const).toBe(capabilityId);
      expect(queryProperties.family.const).toBe(family);
      expect(queryProperties).not.toHaveProperty("includeDeleted");
      expect(queryProperties.includeHidden.type).toBe("boolean");
      expect(Object.hasOwn(queryProperties, "query")).toBe(action === "search");

      const call = {
        capabilityId,
        toolName,
        pathParams: { tripId },
        query: { family, ...(action === "search" ? { query: "QA" } : {}) },
        request: {},
      };
      const page = {
        version: "otr.items.read/1",
        tripId,
        family,
        items: [],
        snapshot: "a".repeat(64),
        nextCursor: null,
      };
      f.backend.mockResolvedValueOnce(Response.json(page));
      const response = await f.tool(toolName, { call });
      expect(response.structuredContent).toMatchObject({
        outcome: "SERVER_RESPONSE",
        result: page,
      });
    }
  }

  expect(f.backend).toHaveBeenCalledTimes(12);
  expect(f.confirm).not.toHaveBeenCalled();
});

it("binds Preview and trusted confirmation to the exact downstream request/account/client/resource", async () => {
  const f = fixture();
  const args = { call, idempotencyKey: create.request.operationId };
  const p = await f.tool("create_trip", args);
  expect(p.structuredContent.outcome).toBe("PREVIEW");
  expect(f.backend).not.toHaveBeenCalled();
  const digest = p.structuredContent.previewDigest;
  const missing = await f.tool("create_trip", { ...args, mode: "APPLY" });
  expect(missing.structuredContent.outcome).toBe("NEEDS_CONFIRMATION");
  const changed = await f.tool("create_trip", {
    ...args,
    call: { ...call, request: { ...create.request, name: "Changed" } },
    mode: "APPLY",
    previewDigest: digest,
  });
  expect(changed.isError).toBe(true);
  expect(f.backend).not.toHaveBeenCalled();
  const applied = await f.tool("create_trip", {
    ...args,
    mode: "APPLY",
    previewDigest: digest,
  });
  expect(applied.structuredContent).toMatchObject({
    outcome: "SERVER_RESPONSE",
    result: create.response,
  });
  expect(f.confirm).toHaveBeenCalledWith(
    expect.objectContaining({
      accountId: f.auth.accountId,
      clientId: f.auth.clientId,
      resource,
      digest,
      operationIds: [create.request.operationId],
    }),
    expect.any(AbortSignal),
  );
  expect(f.backend.mock.calls[0][0]).toEqual(
    betaRequest(call, create.request.operationId),
  );
});
it("rejects declined confirmation, future references and mismatched operation identity without dispatch", async () => {
  const f = fixture(),
    args = { call, idempotencyKey: create.request.operationId };
  const p = await f.tool("create_trip", args);
  f.confirm.mockResolvedValue(false);
  const declined = await f.tool("create_trip", {
    ...args,
    mode: "APPLY",
    previewDigest: p.structuredContent.previewDigest,
  });
  expect(declined.structuredContent.error.code).toBe("USER_DECLINED");
  const reference = await f.tool("create_trip", {
    ...args,
    call: {
      ...call,
      request: {
        ...create.request,
        tripId: { $result: { stepId: "future", pointer: "/tripId" } },
      },
    },
  });
  expect(reference.isError).toBe(true);
  expect(() => betaRequest(call, randomUUID())).toThrow("OPERATION_IDENTITY_MISMATCH");
  expect(f.backend).not.toHaveBeenCalled();
});
it("preserves UNKNOWN recovery identity after response loss and token expiry, including repeats", async () => {
  const f = fixture(),
    args = { call, idempotencyKey: create.request.operationId };
  const p = await f.tool("create_trip", args);
  f.backend.mockRejectedValueOnce(Error("RESPONSE_LOST"));
  const input = {
    ...args,
    mode: "APPLY",
    previewDigest: p.structuredContent.previewDigest,
  };
  const unknown = await f.tool("create_trip", input);
  expect(unknown.structuredContent).toMatchObject({
    outcome: "UNKNOWN",
    recovery: { call, idempotencyKey: create.request.operationId },
  });
  await f.tool("create_trip", input);
  expect(f.backend.mock.calls[0][0]).toEqual(f.backend.mock.calls[1][0]);
  f.backend.mockImplementationOnce(async () => {
    f.auth.expiresAt = 0;
    return Response.json(create.response, { status: 201 });
  });
  const expired = await f.tool("create_trip", input);
  expect(expired.structuredContent.outcome).toBe("UNKNOWN");
  expect(expired.structuredContent).not.toHaveProperty("result");
});
it("denies missing read/write scopes and a foreign resource", async () => {
  const f = fixture();
  f.auth.scopes = ["otr.trips.read"];
  const denied = await f.tool("create_trip", {
    call,
    idempotencyKey: create.request.operationId,
  });
  expect(denied.structuredContent.error.code).toBe("WRITE_SCOPE_REQUIRED");
  expect(f.backend).not.toHaveBeenCalled();
  f.auth.resource = "https://foreign.example.invalid/mcp";
  expect((await f.handle(new Request(resource, { method: "POST" }))).status).toBe(401);
});

const metadataRead = {
  capabilityId: "otr.trip.get",
  toolName: "get_trip",
  pathParams: { tripId: randomUUID() },
  query: {},
  request: {},
};

it.each([
  [400, { error: { code: "INVALID_PAYLOAD" } }, "INVALID_PAYLOAD", "REJECTED"],
  [401, { error: { code: "MCP_AUTH_REQUIRED" } }, "MCP_AUTH_REQUIRED", "REJECTED"],
  [403, { error: { code: "TRIP_METADATA_FORBIDDEN" } }, "TRIP_METADATA_FORBIDDEN", "REJECTED"],
  [403, null, "FORBIDDEN", "REJECTED"],
  [409, { error: { code: "STALE_PREVIEW" } }, "STALE_PREVIEW", "CONFLICT"],
  [429, null, "RATE_LIMITED", "UNAVAILABLE"],
  [503, { error: { code: "TRIP_METADATA_CLOSED" } }, "TRIP_METADATA_CLOSED", "UNAVAILABLE"],
  [503, null, "MCP_REQUEST_UNAVAILABLE", "UNAVAILABLE"],
] as const)("preserves status %i and classifies owning and unstructured read failures", async (status, body, code, outcome) => {
  const f = fixture(true);
  f.backend.mockResolvedValueOnce(body === null
    ? new Response("upstream returned non-JSON", { status })
    : Response.json(body, { status }));
  const response = await f.tool(metadataRead.toolName, { call: metadataRead });
  expect(response.isError).toBe(true);
  expect(response.structuredContent).toEqual({
    outcome, httpStatus: status, error_code: code, error: { error: { code } },
  });
  expect(JSON.parse(response.content[0].text)).toEqual(response.structuredContent);
  expect(f.backend).toHaveBeenCalledOnce();
});

it("treats invalid success bodies and thrown transport errors as unavailable reads", async () => {
  const f = fixture(true);
  f.backend.mockResolvedValueOnce(Response.json({ wrongShape: true }));
  f.backend.mockRejectedValueOnce(new Error("private diagnostic"));
  const brokenBody = await f.tool(metadataRead.toolName, { call: metadataRead });
  expect(brokenBody.structuredContent).toMatchObject({
    outcome: "UNAVAILABLE", httpStatus: 200, error_code: "MCP_INVALID_BACKEND_RESPONSE",
  });
  const brokenTransport = await f.tool(metadataRead.toolName, { call: metadataRead });
  expect(brokenTransport.structuredContent).toMatchObject({ outcome: "UNAVAILABLE", error_code: "MCP_REQUEST_UNAVAILABLE" });
  expect(JSON.stringify(brokenTransport)).not.toContain("private diagnostic");
});

it.each([resource, publicMcpResource])("keeps the authoritative item edit base on %s", async (url) => {
  const scopedReference = randomUUID();
  const reference = vi.fn(() => scopedReference);
  const f = fixture(true, url, { publicCoreAccountReference: reference });
  const tripId = randomUUID(), personId = randomUUID();
  const actor = {
    accountId: f.auth.accountId, tripId, personId, personIds: [personId],
    active: true, canManageShared: true,
  };
  const plan = prepareCreate(actor.accountId, {
    request_id: randomUUID(), trip_id: tripId,
    item: { family: "P2", title: "Synthetic flight", flight_number: "QA2027", dates: { start_date: "2027-02-08" } },
  });
  if (plan.kind !== "ITEM") throw Error("Expected an Item command");
  const itemId = plan.command.target.id;
  const observedAt = "2026-12-14T00:00:00Z";
  const graph = applyCoreCommand(emptyCoreGraph(), plan.command, actor, observedAt).graph;
  const collection = await buildCoreActorCollection(
    graph, actor, { epoch: randomUUID(), revision: 1, accessRevision: 1, generatedAt: observedAt }, [],
    async (bytes) => createHash("sha256").update(bytes).digest("hex"),
  );
  const snapshot = buildTripItemSnapshot(graph, actor, collection, itemId, {}, true);
  const args = { call: {
    capabilityId: "otr.p2.get", toolName: "get_trip_item", pathParams: { tripId, itemId }, query: {}, request: {},
  } };
  f.backend.mockResolvedValueOnce(Response.json(snapshot));
  const result = await f.tool("get_trip_item", args);
  const { actorAccountId: _account, ...editBase } = snapshot;
  if (url === publicMcpResource) {
    expect(reference).toHaveBeenCalledWith(tripId, actor.accountId, actor.accountId);
    expect(result.structuredContent.result).toEqual({
      ...editBase,
      record: { ...snapshot.record, body: { ...(snapshot.record.body as object), owner_account_id: scopedReference } },
    });
    expect(JSON.stringify(result.structuredContent)).not.toContain(actor.accountId);
    const missingReference = fixture(true, url);
    missingReference.auth.accountId = actor.accountId;
    missingReference.backend.mockResolvedValueOnce(Response.json(snapshot));
    const unavailable = await missingReference.tool("get_trip_item", args);
    expect(unavailable.isError).toBe(true);
    expect(unavailable.structuredContent.result).toBeUndefined();
    f.backend.mockResolvedValueOnce(Response.json({ ...snapshot, actorAccountId: randomUUID() }));
    const refused = await f.tool("get_trip_item", args);
    expect(refused.isError).toBe(true);
    expect(refused.structuredContent).toMatchObject({ error_code: "MCP_INVALID_BACKEND_RESPONSE" });
    expect(refused.structuredContent.result).toBeUndefined();
    f.backend.mockResolvedValueOnce(Response.json(snapshot));
    const wrongFamily = await f.tool("get_trip_item", { call: { ...args.call, capabilityId: "otr.p3.get" } });
    expect(wrongFamily.isError).toBe(true);
    expect(wrongFamily.structuredContent).toMatchObject({ error_code: "MCP_INVALID_BACKEND_RESPONSE" });
  } else {
    expect(reference).not.toHaveBeenCalled();
    expect(result.structuredContent.result).toEqual(snapshot);
  }
});

it("keeps payment receipt identity while projecting private fields on the public Resource", async () => {
  const tripId = randomUUID();
  const operationId = randomUUID();
  const event = {
    id: randomUUID(),
    expenseId: randomUUID(),
    actorUserId: randomUUID(),
    actorMemberId: randomUUID(),
    eventType: "PAYMENT_RECORD_SUPERSEDED",
    reason: "Private synthetic payment note",
    changedGroups: ["EVIDENCE"],
    revision: 1,
    createdAt: "2026-12-13T00:00:00Z",
  };
  const entity = {
    id: randomUUID(),
    instrumentLabel: "Private synthetic instrument",
    notes: event.reason,
    authorization: null,
    posted: { minor: 1200, currency: "NZD", scale: 2 },
    postedAt: event.createdAt,
    fee: null,
    supersedesPaymentRecordId: randomUUID(),
    auditEvent: event,
  };
  for (const resourceUrl of [resource, "https://mcp.xoery.art/mcp"]) {
    const f = fixture(true, resourceUrl);
    const publicOutput = resourceUrl !== resource;
    const original = {
      operationId,
      actorAccountId: f.auth.accountId,
      tripId,
      requestDigest: "a".repeat(64),
      state: "CONFIRMED",
      receipt: {
        entity,
        serverId: entity.id,
        revision: 1,
        updatedAt: event.createdAt,
        idempotentReplay: false,
      },
    };
    const args = {
      call: {
        capabilityId: "otr.ledger.operation.get",
        toolName: "get_ledger_operation",
        pathParams: { tripId, operationId },
        query: { kind: "EXPENSE_PAYMENT_RECORD" },
        request: {},
      },
    };
    f.backend.mockResolvedValueOnce(Response.json(original));
    const reply = await f.tool("get_ledger_operation", args);
    expect(JSON.parse(reply.content[0].text)).toEqual(reply.structuredContent);
    const { actorAccountId: _account, ...publicOperation } = original;
    expect(reply.structuredContent.result).toEqual(publicOutput ? {
      ...publicOperation,
      receipt: {
        ...original.receipt,
        entity: {
          ...entity,
          instrumentLabel: null,
          notes: null,
          auditEvent: { ...event, actorUserId: null, reason: null },
        },
      },
    } : original);
    if (publicOutput) {
      for (const wrong of [
        { actorAccountId: randomUUID() },
        { tripId: randomUUID() },
        { operationId: randomUUID() },
      ]) {
        f.backend.mockResolvedValueOnce(Response.json({ ...original, ...wrong }));
        const refused = await f.tool("get_ledger_operation", args);
        expect(refused.isError).toBe(true);
        expect(refused.structuredContent).toMatchObject({ error_code: "MCP_INVALID_BACKEND_RESPONSE" });
        expect(refused.structuredContent.result).toBeUndefined();
      }
    }
  }
});

it("publishes a null-only payment text contract and preserves structured payment preview", async () => {
  const f = fixture(true, "https://mcp.xoery.art/mcp");
  const toolName = "expense_payment_record";
  const capabilityId = "otr.expense.payment_record";
  const schema = await f.tool("get_otr_capability_schema", { capabilityId });
  expect(schema.structuredContent.requestSchema.properties.instrumentLabel.type).toBe("null");
  expect(schema.structuredContent.requestSchema.properties.notes.type).toBe("null");
  const guide = await f.tool("get_otr_operating_guide", { section: "FIELDS" });
  expect(guide.structuredContent.text).toContain("Set instrumentLabel to null");
  const request = {
    localId: randomUUID(),
    instrumentLabel: null,
    authorization: null,
    posted: { minor: 1200, currency: "NZD", scale: 2 },
    postedAt: "2026-12-13T00:00:00Z",
    fee: null,
    supersedesPaymentRecordId: null,
  };
  const args = {
    idempotencyKey: randomUUID(),
    mode: "PREVIEW",
    call: {
      capabilityId,
      toolName,
      pathParams: { tripId: randomUUID(), expenseId: randomUUID() },
      query: {},
      request,
    },
  };
  const preview = await f.tool(toolName, args);
  expect(preview.structuredContent).toMatchObject({ outcome: "PREVIEW", capabilityId });
  const rejected = await f.rpc("tools/call", {
    name: toolName,
    arguments: {
      ...args,
      call: { ...args.call, request: { ...request, notes: "Synthetic private text" } },
    },
  });
  expect(rejected.result?.structuredContent?.outcome).not.toBe("PREVIEW");
  expect(JSON.stringify(rejected)).not.toContain("Synthetic private text");
  expect(f.backend).not.toHaveBeenCalled();
});

it.each([resource, publicMcpResource])("projects the roster contract for %s", async (url) => {
  const f = fixture(true, url);
  const tripId = randomUUID();
  const personId = randomUUID();
  const snapshot = await projectTripRoster([{
    personId,
    tripId,
    ledgerMemberId: personId,
    ledgerTripId: tripId,
    authority: "JOURNEY_MEMBERS_A1",
    displayName: "Tūī Reviewer",
    role: "member",
    participationActive: true,
    participationRevision: 1,
  }], f.auth.accountId, tripId, async (bytes) => createHash("sha256").update(bytes).digest("hex"));
  const { actorAccountId, ...publicSnapshot } = snapshot;
  const capabilityId = "otr.people.list";
  const toolName = "list_trip_people";
  const args = { call: { capabilityId, toolName, pathParams: { tripId }, query: {}, request: {} } };

  f.backend.mockResolvedValueOnce(Response.json(snapshot));
  const reply = await f.tool(toolName, args);
  expect(reply.structuredContent.result).toEqual(url === publicMcpResource ? publicSnapshot : snapshot);
  expect(JSON.parse(reply.content[0].text)).toEqual(reply.structuredContent);
  expect(reply.content[0].text.includes(actorAccountId)).toBe(url !== publicMcpResource);
  expect(reply.structuredContent.result.people[0]).toMatchObject({
    personId, ledgerMemberId: personId, displayName: "Tūī Reviewer",
  });
  const schemaResult = await f.tool("get_otr_capability_schema", { capabilityId });
  expect("actorAccountId" in schemaResult.structuredContent.responseSchema.properties)
    .toBe(url !== publicMcpResource);

  f.backend.mockResolvedValueOnce(Response.json({ error: { code: "TRIP_READ_FORBIDDEN" } }, { status: 403 }));
  const denied = await f.tool(toolName, args);
  expect(denied.structuredContent).toMatchObject({
    outcome: "REJECTED", httpStatus: 403, error_code: "TRIP_READ_FORBIDDEN",
  });
});

it.each([resource, publicMcpResource])("validates roster plan paths against the schema for %s", async (url) => {
  const f = fixture(true, url);
  const plan = JSON.parse(readFileSync(
    new URL("../docs/mcp/beta-layer2/results/POS-TRIP-CREATE.actual.json", import.meta.url),
    "utf8",
  ));
  const readback = plan.steps.at(-1);
  readback.call.capabilityId = "otr.people.list";
  readback.call.toolName = "list_trip_people";
  readback.guard[0].capabilityId = "otr.people.list";
  for (const tool of ["validate_otr_plan", "resolve_otr_plan_identities"]) {
    readback.expected.verifyPaths = ["/people/0/personId", "/memberMappingHash"];
    expect((await f.tool(tool, { plan })).isError).not.toBe(true);
    readback.expected.verifyPaths.push("/actorAccountId");
    const original = await f.tool(tool, { plan });
    expect(Boolean(original.isError)).toBe(url === publicMcpResource);
    if (url === publicMcpResource) expect(original.structuredContent.error.code).toBe("INVALID_PLAN");
  }
});

it.each([resource, publicMcpResource])("uses the scoped Personal Payment history contract for %s", async (url) => {
  const f = fixture(true, url);
  const tripId = randomUUID();
  const recordId = randomUUID();
  const operationId = randomUUID();
  const actorUserId = f.auth.accountId;
  const actorMemberId = randomUUID();
  const visibleSnapshot = {
    id: recordId, journey_id: tripId, revision: 1, last_operation_id: operationId,
  };
  const privateText = "Synthetic restricted note";
  const event = {
    id: randomUUID(),
    recordId, journeyId: tripId, priorRevision: null, revision: 1, eventType: "CREATED",
    actorUserId, actorMemberId, operationId, reason: privateText, changedFields: ["amount"],
    recordSnapshotJson: JSON.stringify({ ...visibleSnapshot, note: privateText, owner_user_id: actorUserId }),
    createdAt: "2026-12-13T00:00:00Z",
  };
  const { actorUserId: _account, ...visibleEvent } = event;
  const projected = { ...visibleEvent, reason: null, recordSnapshotJson: JSON.stringify(visibleSnapshot) };
  const rawResponse = {
    targetKind: "PERSONAL_PAYMENT", targetId: recordId, snapshot: "a".repeat(64),
    nextCursor: null, events: [event],
  };
  const publicResponse = { ...rawResponse, events: [projected] };
  const capabilityId = "otr.ledger.history";
  const toolName = "ledger_history";
  const query = { targetKind: "PERSONAL_PAYMENT", targetId: recordId };
  const call = { capabilityId, toolName, pathParams: { tripId }, query, request: {} };
  const forPublic = url === publicMcpResource;
  if (forPublic) {
    for (const invalid of [
      rawResponse,
      { ...publicResponse, targetId: randomUUID() },
      { ...publicResponse, targetKind: "EXPENSE", events: [] },
    ]) {
      f.backend.mockResolvedValueOnce(Response.json(invalid));
      const rejected = await f.tool(toolName, { call });
      expect(rejected.structuredContent).toMatchObject({ outcome: "UNAVAILABLE", error_code: "MCP_INVALID_BACKEND_RESPONSE" });
      expect(JSON.stringify(rejected)).not.toContain(privateText);
      expect(JSON.stringify(rejected)).not.toContain(actorUserId);
    }
  }
  f.backend.mockResolvedValueOnce(Response.json(forPublic ? publicResponse : rawResponse));
  const accepted = await f.tool(toolName, { call });
  expect(accepted.structuredContent.result).toEqual(forPublic ? publicResponse : rawResponse);
  expect(JSON.parse(accepted.content[0].text)).toEqual(accepted.structuredContent);

  const definition = (await f.tool("get_otr_capability_schema", { capabilityId })).structuredContent.responseSchema;
  const variant = (definition.oneOf ?? definition.anyOf).find(
    (schema: any) => schema.properties.targetKind.const === "PERSONAL_PAYMENT",
  );
  expect("actorUserId" in variant.properties.events.items.properties).toBe(!forPublic);

  const plan = JSON.parse(readFileSync(
    new URL("../docs/mcp/beta-layer2/results/POS-TRIP-CREATE.actual.json", import.meta.url), "utf8",
  ));
  const readback = plan.steps.at(-1);
  Object.assign(readback.call, { capabilityId, toolName, query });
  readback.guard[0].capabilityId = capabilityId;
  for (const planTool of ["validate_otr_plan", "resolve_otr_plan_identities"]) {
    readback.expected.verifyPaths = ["/events/0/actorMemberId", "/events/0/operationId"];
    expect((await f.tool(planTool, { plan })).isError).not.toBe(true);
    readback.expected.verifyPaths.push("/events/0/actorUserId");
    const actorPath = await f.tool(planTool, { plan });
    expect(Boolean(actorPath.isError)).toBe(forPublic);
  }
});

it.each([resource, publicMcpResource])("uses the matching Personal Payment record schemas for %s", async (url) => {
  const f = fixture(true, url);
  const forPublic = url === publicMcpResource;
  const tripId = randomUUID();
  const paymentId = randomUUID();
  const privateNote = "Synthetic note kept in the owning view";
  const visible = {
    id: paymentId, journeyId: tripId, ownerMemberId: randomUUID(), counterpartyMemberId: randomUUID(),
    amountMinor: 1250, currency: "NZD", scale: 2, direction: "PAID",
    occurredAt: "2026-12-13T01:00:00Z", revision: 1, deletedAt: null,
    createdAt: "2026-12-13T01:00:00Z", updatedAt: "2026-12-13T01:00:00Z",
  };
  const original = { ...visible, ownerUserId: f.auth.accountId, note: privateNote };
  const exportPage = {
    format: "JSON", schemaVersion: "otr.ledger.export/1", tripId,
    scope: "PERSONAL_PAYMENTS", nextCursor: null, snapshot: "a".repeat(64),
  };
  const scenarios = [
    {
      capabilityId: "otr.personal_payment.list", toolName: "personal_payment_list",
      pathParams: { tripId }, query: {},
      privateBody: { payments: [original], serverTime: visible.createdAt },
      publicBody: { payments: [visible], serverTime: visible.createdAt },
      wrongScope: { payments: [{ ...visible, journeyId: randomUUID() }], serverTime: visible.createdAt },
      allowedPath: "/payments/0/ownerMemberId", privatePath: "/payments/0/ownerUserId",
    },
    {
      capabilityId: "otr.personal_payment.get", toolName: "personal_payment_get",
      pathParams: { tripId, paymentId }, query: {},
      privateBody: { record: original, projections: [] },
      publicBody: { record: visible, projections: [] },
      wrongScope: { record: { ...visible, id: randomUUID() }, projections: [] },
      allowedPath: "/record/ownerMemberId", privatePath: "/record/ownerUserId",
    },
    {
      capabilityId: "otr.ledger.export", toolName: "ledger_export",
      pathParams: { tripId }, query: { scope: "PERSONAL_PAYMENTS", format: "JSON", targetId: paymentId },
      privateBody: { ...exportPage, rows: [original] },
      publicBody: { ...exportPage, rows: [visible] },
      wrongScope: { ...exportPage, scope: "EXPENSES", rows: [] },
      allowedPath: "/rows/0/ownerMemberId", privatePath: "/rows/0/ownerUserId",
    },
  ];
  for (const scenario of scenarios) {
    const { capabilityId, toolName, pathParams, query } = scenario;
    const call = { capabilityId, toolName, pathParams, query, request: {} };
    const body = forPublic ? scenario.publicBody : scenario.privateBody;
    f.backend.mockResolvedValueOnce(Response.json(body));
    const accepted = await f.tool(toolName, { call });
    expect(accepted.structuredContent.result).toEqual(body);
    expect(JSON.parse(accepted.content[0].text)).toEqual(accepted.structuredContent);
    if (forPublic) {
      for (const invalid of [scenario.privateBody, scenario.wrongScope]) {
        f.backend.mockResolvedValueOnce(Response.json(invalid));
        const rejected = await f.tool(toolName, { call });
        expect(rejected.structuredContent).toMatchObject({
          outcome: "UNAVAILABLE", error_code: "MCP_INVALID_BACKEND_RESPONSE",
        });
        expect(JSON.stringify(rejected)).not.toContain(privateNote);
      }
    }
    const definition = (await f.tool("get_otr_capability_schema", { capabilityId })).structuredContent.responseSchema;
    const paymentProperties = capabilityId === "otr.personal_payment.get"
      ? definition.properties.record.properties
      : capabilityId === "otr.personal_payment.list"
        ? definition.properties.payments.items.properties
        : (definition.oneOf ?? definition.anyOf).find(
            (entry: any) => entry.properties.scope.const === "PERSONAL_PAYMENTS",
          ).properties.rows.items.properties;
    expect("ownerUserId" in paymentProperties).toBe(!forPublic);
    expect("note" in paymentProperties).toBe(!forPublic);

    const plan = JSON.parse(readFileSync(
      new URL("../docs/mcp/beta-layer2/results/POS-TRIP-CREATE.actual.json", import.meta.url), "utf8",
    ));
    const readback = plan.steps.at(-1);
    const plannedPath = { ...readback.call.pathParams, ...(pathParams.paymentId && { paymentId }) };
    Object.assign(readback.call, { capabilityId, toolName, pathParams: plannedPath, query });
    readback.guard[0].capabilityId = capabilityId;
    for (const tool of ["validate_otr_plan", "resolve_otr_plan_identities"]) {
      readback.expected.verifyPaths = [scenario.allowedPath];
      expect((await f.tool(tool, { plan })).isError).not.toBe(true);
      readback.expected.verifyPaths.push(scenario.privatePath);
      expect(Boolean((await f.tool(tool, { plan })).isError)).toBe(forPublic);
    }
  }
});

it.each([resource, publicMcpResource])("uses the matching Settlement and Personal Review schemas for %s", async (url) => {
  const f = fixture(true, url);
  const forPublic = url === publicMcpResource;
  const tripId = randomUUID(), settlementId = randomUUID(), rootSettlementId = randomUUID();
  const memberId = randomUUID();
  const timestamp = "2026-12-13T01:00:00Z";
  const internalAccount = f.auth.accountId;
  const page = { snapshot: "b".repeat(64), nextCursor: null };
  const settlement = {
    id: settlementId, journeyId: tripId, rootSettlementId, status: "SETTLED",
    throughTimestamp: timestamp, settlementCurrency: "NZD", settlementScale: 2,
    settingsRevision: 1, algorithmVersion: "ledger-settlement-greedy-v1",
    inputDigest: "a".repeat(64), revision: 1, finalizedAt: timestamp,
    inputs: [], balances: [], transfers: [], auditEvents: [],
  };
  const originalSettlement = { ...settlement, finalizedBy: internalAccount };
  const statement = {
    journeyId: tripId, memberId, currency: "NZD", scale: 2, settingsRevision: 1,
    algorithmVersion: "ledger-settlement-greedy-v1", settlementId, settlementRevision: 1,
    settlementInputDigest: settlement.inputDigest, paidMinor: 1200, shareMinor: 600,
    balanceMinor: 600, contributions: [],
  };
  const review = { statement, statementFingerprint: "c".repeat(64), delta: null, coverage: [] };
  const checkpoint = {
    id: randomUUID(), journeyId: tripId, reviewerMemberId: memberId, reviewedStatement: statement,
    statementFingerprint: review.statementFingerprint, revision: 1, reviewedAt: timestamp, reviewState: "LOOKS_GOOD",
  };
  const history = { ...page, rootSettlementId };
  const event = {
    id: randomUUID(), actorMemberId: memberId, eventType: "FINALIZED", createdAt: timestamp, revision: 1,
    transferId: null, paymentId: null, dischargeId: null, authority: null,
  };
  const exportPage = { ...page, format: "JSON", schemaVersion: "otr.ledger.export/1", tripId, scope: "SETTLEMENT" };
  const cases = [
    {
      capabilityId: "otr.settlement.list", toolName: "settlement_list", pathParams: { tripId }, query: {},
      full: { ...page, tripId, items: [originalSettlement] },
      projected: { ...page, tripId, items: [settlement] },
      wrongScope: { ...page, tripId, items: [{ ...settlement, journeyId: randomUUID() }] },
      allowed: "/items/0/inputDigest", private: "/items/0/finalizedBy",
    },
    {
      capabilityId: "otr.settlement.get", toolName: "settlement_get", pathParams: { tripId, settlementId }, query: {},
      full: originalSettlement, projected: settlement, wrongScope: { ...settlement, id: randomUUID() },
      allowed: "/inputDigest", private: "/finalizedBy",
    },
    {
      capabilityId: "otr.settlement.history", toolName: "settlement_history", pathParams: { tripId, settlementId }, query: {},
      full: { ...history, items: [originalSettlement] },
      projected: { ...history, requestedSettlementId: settlementId, items: [settlement] },
      wrongScope: { ...history, requestedSettlementId: randomUUID(), items: [settlement] },
      allowed: "/items/0/inputDigest", private: "/items/0/finalizedBy",
    },
    {
      capabilityId: "otr.ledger.history", toolName: "ledger_history", pathParams: { tripId },
      query: { targetId: settlementId, targetKind: "SETTLEMENT" },
      full: { ...page, targetId: settlementId, targetKind: "SETTLEMENT", events: [{ ...event, actorUserId: internalAccount, reason: "Synthetic reason" }] },
      projected: { ...page, targetId: settlementId, targetKind: "SETTLEMENT", events: [event] },
      wrongScope: { ...page, targetId: settlementId, targetKind: "EXPENSE", events: [] },
      allowed: "/events/0/actorMemberId", private: "/events/0/actorUserId",
    },
    {
      capabilityId: "otr.ledger.export", toolName: "ledger_export", pathParams: { tripId },
      query: { scope: "SETTLEMENT", format: "JSON", targetId: settlementId },
      full: { ...exportPage, rows: [originalSettlement] }, projected: { ...exportPage, rows: [settlement] },
      wrongScope: { ...exportPage, rows: [{ ...settlement, journeyId: randomUUID() }] },
      allowed: "/rows/0/inputDigest", private: "/rows/0/finalizedBy",
    },
    {
      capabilityId: "otr.personal_review.read", toolName: "personal_review_read", pathParams: { tripId }, query: {},
      full: { ...review, checkpoint: { ...checkpoint, reviewerUserId: internalAccount } },
      projected: { ...review, checkpoint },
      wrongScope: { ...review, checkpoint: { ...checkpoint, reviewedStatement: { ...statement, journeyId: randomUUID() } } },
      allowed: "/checkpoint/reviewerMemberId", private: "/checkpoint/reviewerUserId",
    },
  ];
  for (const scenario of cases) {
    const { capabilityId, toolName, pathParams, query } = scenario;
    const call = { capabilityId, toolName, pathParams, query, request: {} };
    const body = forPublic ? scenario.projected : scenario.full;
    f.backend.mockResolvedValueOnce(Response.json(body));
    const accepted = await f.tool(toolName, { call });
    expect(accepted.structuredContent.result).toEqual(body);
    expect(JSON.parse(accepted.content[0].text)).toEqual(accepted.structuredContent);
    if (forPublic) {
      for (const rejectedBody of [scenario.full, scenario.wrongScope]) {
        f.backend.mockResolvedValueOnce(Response.json(rejectedBody));
        const rejected = await f.tool(toolName, { call });
        expect(rejected.structuredContent).toMatchObject({
          outcome: "UNAVAILABLE", error_code: "MCP_INVALID_BACKEND_RESPONSE",
        });
        expect(JSON.stringify(rejected)).not.toContain(internalAccount);
      }
    }
    const plan = JSON.parse(readFileSync(
      new URL("../docs/mcp/beta-layer2/results/POS-TRIP-CREATE.actual.json", import.meta.url), "utf8",
    ));
    const readback = plan.steps.at(-1);
    const plannedPath = { ...readback.call.pathParams, ...(pathParams.settlementId && { settlementId }) };
    Object.assign(readback.call, { capabilityId, toolName, pathParams: plannedPath, query });
    readback.guard[0].capabilityId = capabilityId;
    for (const tool of ["validate_otr_plan", "resolve_otr_plan_identities"]) {
      readback.expected.verifyPaths = [scenario.allowed];
      expect((await f.tool(tool, { plan })).isError).not.toBe(true);
      readback.expected.verifyPaths.push(scenario.private);
      expect(Boolean((await f.tool(tool, { plan })).isError)).toBe(forPublic);
    }
  }
  const payments = {
    capabilityId: "otr.settlement.payments.read", toolName: "settlement_payments_read",
    pathParams: { tripId, settlementId }, query: {}, request: {},
  };
  f.backend.mockResolvedValueOnce(Response.json({ ...page, settlementId, items: [] }));
  expect((await f.tool(payments.toolName, { call: payments })).structuredContent.httpStatus).toBe(200);
  if (forPublic) {
    f.backend.mockResolvedValueOnce(Response.json({ ...page, settlementId: randomUUID(), items: [] }));
    expect((await f.tool(payments.toolName, { call: payments })).structuredContent).toMatchObject({
      outcome: "UNAVAILABLE", error_code: "MCP_INVALID_BACKEND_RESPONSE",
    });
  }
});

it.each([resource, publicMcpResource])("certifies the Core collection at the matching identity boundary for %s", async (url) => {
  const pool = { query: vi.fn(), connect: vi.fn() } as unknown as Pool;
  const adapterOptions = {
    issuer: "https://synthetic-issuer.example.invalid",
    pool,
    indexKey: Buffer.alloc(32, 11),
    dataKeys: new Map([["synthetic", Buffer.alloc(32, 12)]]),
    activeDataKeyId: "synthetic",
  };
  const adapter = createMcpIssuerPgAdapter(adapterOptions);
  const replica = createMcpIssuerPgAdapter(adapterOptions);
  const evidence = vi.fn();
  const reference = (trip: string, reader: string, account: string) =>
    adapter.publicCoreAccountReference(url, trip, reader, account);
  const f = fixture(true, url, { publicCoreAccountReference: reference, evidence });
  const publicRead = url === publicMcpResource;
  const tripId = randomUUID(), rawActor = f.auth.accountId, owner = randomUUID(), person = randomUUID();
  const bookingId = randomUUID();
  const binding = { account_id: rawActor, person_id: person, active: true, participating: true };
  const hash = async (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
  const original = await makeCoreReadCollection([
    { kind: "PERSON_BINDING", id: person, revision: 1, body: binding },
    {
      kind: "BOOKING", id: bookingId, revision: 1,
      body: {
        ...Object.fromEntries(Object.keys(coreTableSchemas.itinerary_reservations.shape).map((key) => [key, null])),
        id: bookingId, trip_id: tripId, owner_account_id: owner, title: "Synthetic shared booking",
        revision: 1, visibility: "GROUP", field_state: {}, commercial_status: "ACTIVE",
        business_contract_version: 2, created_at: "2026-12-13T01:00:00Z", updated_at: "2026-12-13T01:00:00Z",
        trip_booking_observations: [],
      },
    },
  ], {
    actorAccountId: rawActor, tripId, epoch: randomUUID(), revision: 1, accessRevision: 1,
    generatedAt: "2026-12-13T01:00:00Z",
    actorPersonBindingHash: await coreHashValue("otr-trip-core-person-bindings-v2", [binding], hash),
    participatingRosterHash: await coreHashValue("otr-trip-core-participating-roster-v2", [person], hash),
  }, hash);
  const call = {
    capabilityId: "otr.core.collection.read", toolName: "read_core_snapshot",
    pathParams: { tripId }, query: {}, request: {},
  };
  f.backend.mockResolvedValueOnce(Response.json(original));
  const reply = await f.tool("read_core_snapshot", { call });
  expect(reply.structuredContent).toMatchObject({ outcome: "SERVER_RESPONSE", httpStatus: 200 });
  expect(JSON.parse(reply.content[0].text)).toEqual(reply.structuredContent);
  const actual = reply.structuredContent.result;
  if (!publicRead) {
    expect(actual).toEqual(original);
    return;
  }
  const actorRef = reference(tripId, rawActor, rawActor);
  const ownerRef = reference(tripId, rawActor, owner);
  expect(ownerRef).toEqual(replica.publicCoreAccountReference(url, tripId, rawActor, owner));
  expect(reference(randomUUID(), rawActor, owner)).not.toBe(ownerRef);
  expect(reference(tripId, randomUUID(), owner)).not.toBe(ownerRef);
  expect(adapter.publicCoreAccountReference(resource, tripId, rawActor, owner)).not.toBe(ownerRef);
  expect(pool.query).not.toHaveBeenCalled();
  const validated = await validateCoreReadCollection(actual.manifest, actual.pages, actorRef, tripId, hash);
  expect(validated.graph.itinerary_reservations[0]).toMatchObject({ id: bookingId, owner_account_id: ownerRef });
  expect(validated.bindings[0]).toMatchObject({ person_id: person, account_id: actorRef });
  expect(validated.manifest.participatingRosterHash).toBe(original.manifest.participatingRosterHash);
  for (const rawId of [rawActor, owner]) {
    expect(JSON.stringify(reply)).not.toContain(rawId);
    const captured = evidence.mock.calls.find(([event]) => event.event === "SERVER_RESPONSE")?.[0];
    expect(JSON.stringify(captured?.data)).not.toContain(rawId);
  }
  for (const invalid of [
    { ...original, manifest: { ...original.manifest, actorAccountId: randomUUID() } },
    { ...original, pages: [{ ...original.pages[0], pageSha256: "b".repeat(64) }] },
  ]) {
    evidence.mockClear();
    f.backend.mockResolvedValueOnce(Response.json(invalid));
    const rejected = await f.tool("read_core_snapshot", { call });
    expect(rejected.structuredContent).toMatchObject({ outcome: "UNAVAILABLE", error_code: "MCP_INVALID_BACKEND_RESPONSE" });
    expect(evidence.mock.calls.some(([event]) => event.event === "SERVER_RESPONSE")).toBe(false);
  }
  evidence.mockClear();
  f.backend.mockResolvedValueOnce(Response.json({
    error: { code: "NOT_VISIBLE", message: rawActor },
    diagnostic: original,
  }, { status: 403 }));
  const denied = await f.tool("read_core_snapshot", { call });
  expect(denied.structuredContent).toMatchObject({
    outcome: "REJECTED", httpStatus: 403, error_code: "NOT_VISIBLE", error: { error: { code: "NOT_VISIBLE" } },
  });
  expect(JSON.stringify(denied)).not.toContain(rawActor);
  expect(JSON.stringify(denied)).not.toContain(owner);
  const denialCapture = evidence.mock.calls.find(([event]) => event.event === "SERVER_RESPONSE")?.[0];
  expect(denialCapture?.data.originalBody).toEqual({ error: { code: "NOT_VISIBLE" } });
  const noReference = fixture(true, publicMcpResource);
  noReference.auth.accountId = rawActor;
  noReference.backend.mockResolvedValueOnce(Response.json(original));
  const closed = await noReference.tool("read_core_snapshot", { call });
  expect(closed.structuredContent).toMatchObject({ outcome: "UNAVAILABLE", error_code: "MCP_INVALID_BACKEND_RESPONSE" });
  expect(JSON.stringify(closed)).not.toContain(rawActor);
});

it.each([resource, publicMcpResource])("scopes the verified connection context for %s", async (url) => {
  const f = fixture(true, url);
  const reply = await f.tool("get_otr_account_context", {});
  expect(reply.structuredContent).toEqual({
    ...(url !== publicMcpResource && { accountId: f.auth.accountId, clientId: f.auth.clientId }),
    resource: url,
    scopes: f.auth.scopes,
  });
  expect(JSON.parse(reply.content[0].text)).toEqual(reply.structuredContent);
  expect(f.backend).not.toHaveBeenCalled();
});

it("keeps the same derived operation and target IDs without exposing the public Account ID", async () => {
  const publicConnection = fixture(true, publicMcpResource);
  const privateConnection = fixture(true);
  const accountId = "10000000-0000-4000-8000-000000000005";
  publicConnection.auth.accountId = accountId;
  privateConnection.auth.accountId = accountId;
  const plan = JSON.parse(readFileSync(
    new URL("../docs/mcp/beta-layer2/results/POS-TRIP-CREATE.actual.json", import.meta.url),
    "utf8",
  ));
  const resolve = (connection: ReturnType<typeof fixture>) =>
    connection.tool("resolve_otr_plan_identities", { plan });
  const privateResult = (await resolve(privateConnection)).structuredContent;
  expect(privateResult).toMatchObject({
    namespace: "otr.mcp-beta.identity/1",
    accountId,
    intentId: "pos-trip-create",
    executed: false,
    identities: {
      "pos-trip-create:s8:OPERATION": "fa6e6144-4632-57d3-a6ac-8e3d4f7b8cea",
      "pos-trip-create:s3:TARGET": "28afb17a-fdb4-5654-a6da-e71202df88ca",
    },
  });
  const { accountId: _accountId, ...expected } = privateResult;
  const publicReply = await resolve(publicConnection);
  expect(publicReply.structuredContent).toEqual(expected);
  expect(JSON.parse(publicReply.content[0].text)).toEqual(expected);
  expect((await resolve(publicConnection)).structuredContent).toEqual(expected);

  publicConnection.auth.accountId = randomUUID();
  const peer = (await resolve(publicConnection)).structuredContent;
  expect(peer).not.toHaveProperty("accountId");
  expect(peer.identities).not.toEqual(expected.identities);

  for (const connection of [privateConnection, publicConnection]) {
    const invalid = await connection.tool("resolve_otr_plan_identities", { plan: {} });
    expect(invalid.isError).toBe(true);
    expect(invalid.structuredContent).toEqual({ error: { code: "INVALID_PLAN" }, executed: false });
    expect(connection.backend).not.toHaveBeenCalled();
  }
});

const lifecycleObservedAt = "2026-12-14T00:00:00Z";
const lifecycleGraph = "a".repeat(64);

it.each([resource, publicMcpResource])("scopes lifecycle bases and original operations for %s", async (url) => {
  const evidence = vi.fn();
  const f = fixture(true, url, { evidence });
  const forPublic = url === publicMcpResource;
  const tripId = randomUUID(), itemId = randomUUID(), operationId = randomUUID();
  const base = {
    version: "otr.lifecycle.read/1", actorAccountId: f.auth.accountId, tripId,
    graphHash: lifecycleGraph, observedAt: lifecycleObservedAt,
    impact: { affectedItems: [{ itemId, revision: 3 }], hasFinancialReferences: false, changesOriginalFiles: false, warnings: [] },
  };
  const request = { tripId, operationId, expectedMetadataRevision: 2, graphHash: lifecycleGraph, reason: "Fixture archive", action: "ARCHIVE" };
  const scenarios = [
    {
      capabilityId: "otr.trip.lifecycle.base", toolName: "get_trip_lifecycle_base",
      pathParams: { tripId }, query: {},
      body: { ...base, metadataRevision: 2, state: "ACTIVE", availableActions: ["ARCHIVE"] },
      wrong: { tripId: randomUUID() },
    },
    {
      capabilityId: "otr.item.lifecycle.base", toolName: "get_item_lifecycle_base",
      pathParams: { tripId, itemId }, query: { family: "P3" },
      body: { ...base, itemId, itemRevision: 3, family: "P3", availableActions: ["HIDE"] },
      wrong: { family: "P4" },
    },
    {
      capabilityId: "otr.trip.lifecycle.operation.get", toolName: "get_trip_lifecycle_operation",
      pathParams: { tripId, operationId }, query: {},
      body: {
        actorAccountId: f.auth.accountId, tripId, operationId, request, outcome: "APPLIED",
        resultMetadataRevision: 3, state: "ARCHIVED", committedAt: lifecycleObservedAt,
      },
      wrong: { actorAccountId: randomUUID() },
    },
  ];
  for (const { capabilityId, toolName, pathParams, query, body, wrong } of scenarios) {
    const args = { call: { capabilityId, toolName, pathParams, query, request: {} } };
    f.backend.mockResolvedValueOnce(Response.json(body));
    const { actorAccountId, ...projected } = body;
    const response = await f.tool(toolName, args);
    expect(response.structuredContent).toMatchObject({ outcome: "SERVER_RESPONSE", httpStatus: 200 });
    expect(response.structuredContent.result).toEqual(forPublic ? projected : body);
    expect(response.content[0].text.includes(actorAccountId)).toBe(!forPublic);
    const schema = await f.tool("get_otr_capability_schema", { capabilityId });
    expect(JSON.stringify(schema.structuredContent.responseSchema).includes("actorAccountId")).toBe(!forPublic);
    if (forPublic) {
      evidence.mockClear();
      f.backend.mockResolvedValueOnce(Response.json({ ...body, ...wrong }));
      expect((await f.tool(toolName, args)).structuredContent).toMatchObject({
        outcome: "UNAVAILABLE", error_code: "MCP_INVALID_BACKEND_RESPONSE",
      });
      expect(evidence.mock.calls.some(([event]) => event.event === "SERVER_RESPONSE")).toBe(false);
      f.backend.mockResolvedValueOnce(Response.json({ error: { code: "FORBIDDEN", message: actorAccountId }, diagnostic: body }, { status: 403 }));
      expect((await f.tool(toolName, args)).structuredContent).toMatchObject({
        outcome: "REJECTED", httpStatus: 403, error_code: "FORBIDDEN", error: { error: { code: "FORBIDDEN" } },
      });
    }
  }
  const { toolName, capabilityId } = scenarios[2];
  const args = { call: { capabilityId, toolName, pathParams: { tripId, operationId }, query: {}, request: {} } };
  f.backend.mockResolvedValueOnce(Response.json({ outcome: "UNKNOWN", operationId }));
  expect((await f.tool(toolName, args)).structuredContent.result).toEqual({ outcome: "UNKNOWN", operationId });
  if (forPublic) {
    f.backend.mockResolvedValueOnce(Response.json({ outcome: "UNKNOWN", operationId: randomUUID() }));
    expect((await f.tool(toolName, args)).structuredContent.error_code).toBe("MCP_INVALID_BACKEND_RESPONSE");
  }
});

it.each([
  [200, "APPLIED"], [409, "CONFLICT"], [422, "REJECTED"],
] as const)("retains the certified public lifecycle write result for HTTP %s", async (status, outcome) => {
  const evidence = vi.fn();
  const f = fixture(false, publicMcpResource, { evidence });
  const tripId = randomUUID(), operationId = randomUUID();
  const request = { tripId, operationId, expectedMetadataRevision: 2, graphHash: lifecycleGraph, reason: "Fixture archive", action: "ARCHIVE" };
  const args = { call: {
    capabilityId: "otr.trip.archive", toolName: "archive_trip", pathParams: { tripId }, query: {}, request,
  }, idempotencyKey: operationId };
  const preview = await f.tool("archive_trip", args);
  expect(preview.structuredContent.outcome).toBe("PREVIEW");
  const ordinary = {
    tripId, operationId, request: { ...request, action: "ARCHIVE" as const }, outcome,
    resultMetadataRevision: 3, state: "ARCHIVED" as const, committedAt: lifecycleObservedAt,
  };
  const stored: TripLifecycleReceipt = { ...ordinary, actorAccountId: f.auth.accountId };
  f.backend.mockImplementationOnce(({ method, path, body, headers }) =>
    tripLifecycleBoundary(new Request(new URL(path, "https://backend.example.invalid"), {
      method, headers, body: JSON.stringify(body),
    }), f.auth.accountId, {
      base: async () => { throw Error("Unexpected lifecycle base read"); },
      apply: async () => stored,
      receipt: async () => stored,
    }),
  );
  const publicResult = await f.tool("archive_trip", { ...args, mode: "APPLY", previewDigest: preview.structuredContent.previewDigest });
  expect(publicResult.structuredContent).toMatchObject({
    httpStatus: status, outcome: status === 200 ? "SERVER_RESPONSE" : outcome,
  });
  if (status === 422) expect(publicResult.structuredContent.error_code).toBe("REQUEST_REJECTED");
  expect(publicResult.structuredContent[status === 200 ? "result" : "error"]).toEqual(ordinary);
  expect(publicResult.content[0].text).not.toContain(f.auth.accountId);
  expect(evidence.mock.calls.find(([event]) => event.event === "SERVER_RESPONSE")?.[0].data.originalBody).toEqual(ordinary);
});

it.each([resource, publicMcpResource])("uses the lifecycle result schema in Plans for %s", async (url) => {
  const f = fixture(true, url);
  const plan = JSON.parse(readFileSync(
    new URL("../docs/mcp/beta-layer2/results/POS-TRIP-CREATE.actual.json", import.meta.url), "utf8",
  ));
  const readback = plan.steps.at(-1);
  readback.call.capabilityId = readback.guard[0].capabilityId = "otr.trip.lifecycle.base";
  readback.call.toolName = "get_trip_lifecycle_base";
  for (const toolName of ["validate_otr_plan", "resolve_otr_plan_identities"]) {
    readback.expected.verifyPaths = ["/graphHash", "/metadataRevision"];
    expect((await f.tool(toolName, { plan })).isError).not.toBe(true);
    readback.expected.verifyPaths.push("/actorAccountId");
    expect(Boolean((await f.tool(toolName, { plan })).isError)).toBe(url === publicMcpResource);
  }
});

it.each([resource, publicMcpResource])("keeps Core commit and original operation evidence scoped to %s", async (url) => {
  const evidence = vi.fn();
  const f = fixture(false, url, { evidence });
  const forPublic = url === publicMcpResource;
  const tripId = randomUUID(), personId = randomUUID(), domainReceiptId = randomUUID();
  const ready = prepareCreate(f.auth.accountId, {
    trip_id: tripId, request_id: randomUUID(),
    item: { family: "P3", title: "Synthetic protected name", dates: { start_date: "2026-12-14", end_date: "2026-12-15" } },
  });
  if (ready.kind !== "ITEM") throw Error("ITEM_REQUIRED");
  const command = ready.command;
  const { operationId } = command;
  const refs = { evidenceRefs: ["SYNTH_EVIDENCE_REF"], authorizationRefs: ["SYNTH_AUTHORIZATION_REF"] };
  const hash = async (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
  let graph = emptyCoreGraph();
  let stored: Extract<CoreReceiptProjection, { projection: "FULL" }> | undefined;
  let receiptVisible = true;
  const commit = vi.fn<CoreCommandTransaction["commit"]>(async (mutation, receipt) => {
    if (!mutation) throw Error("EXPECTED_SYNTHETIC_MUTATION");
    graph = mutation.graph;
    stored = { projection: "FULL", domainReceiptId, receipt };
    return domainReceiptId;
  });
  const connection: CoreHttpConnection = {
    hash, ...(forPublic && { publicMcpProjection: true as const }),
    commands: {
      withLockedCommand: async (scope, work) => {
        expect(scope).toMatchObject({ actorAccountId: f.auth.accountId, tripId, operationId });
        return work({
          actor: { accountId: f.auth.accountId, tripId, personId, personIds: [personId], active: true, canManageShared: true },
          authoritativeClock: async () => lifecycleObservedAt,
          readReceipt: async () => stored ? { domainReceiptId, receiptText: JSON.stringify(stored.receipt) } : null,
          hasLegacyOperation: async () => false,
          canReadReceipt: async () => receiptVisible,
          enabledCommands: async () => ["CREATE_ITEM"],
          readLockedGraph: async () => graph,
          verifyAdmission: async () => {},
          lifecycleGraphHash: async () => undefined,
          admissionAudit: async () => refs,
          commit,
        });
      },
    },
    readOperation: async (actor, trip, operation) =>
      actor === f.auth.accountId && trip === tripId && operation === operationId && stored
        ? receiptVisible ? stored : coreReceiptStatus(domainReceiptId, stored.receipt)
        : null,
  };
  const own: BetaBackend = async ({ method, path, headers, body }) => (await coreHttpBoundary(
    new Request(new URL(path, "https://backend.example.invalid"), {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    }),
    f.auth.accountId, async () => receiptVisible, connection,
  ))!;
  const args = { idempotencyKey: operationId, call: {
    capabilityId: "otr.p3.create", toolName: "create_trip_item", pathParams: { tripId }, query: {}, request: command,
  } };
  const rargs = { call: {
    capabilityId: "otr.core.operation.get", toolName: "get_operation_status",
    pathParams: { tripId, operationId }, query: {}, request: {},
  } };
  const preview = await f.tool("create_trip_item", args);
  expect(preview.structuredContent.outcome).toBe("PREVIEW");
  const apply = { ...args, mode: "APPLY", previewDigest: preview.structuredContent.previewDigest };
  f.backend.mockImplementationOnce(own);
  const applied = await f.tool("create_trip_item", apply);
  expect(applied.structuredContent).toMatchObject({ outcome: "SERVER_RESPONSE", httpStatus: 200 });
  expect(commit).toHaveBeenCalledOnce();
  const original = stored!;
  await expect(validateCoreReceipt(original.receipt, hash)).resolves.toEqual(original.receipt);
  const originalBytes = JSON.stringify(original);
  if (forPublic) {
    expect(applied.structuredContent.result).toMatchObject({
      projection: "SUMMARY", domainReceiptId, operationId, tripId,
      receiptSha256: original.receipt.receiptSha256, outcome: "APPLIED",
      result: { created: [{ kind: "ITEM", id: command.target.id }] },
      targetVector: [{ id: command.target.id, committedRevision: 1 }],
    });
    for (const privateValue of [f.auth.accountId, ...refs.evidenceRefs, ...refs.authorizationRefs, "Synthetic protected name"])
      expect(JSON.stringify(applied)).not.toContain(privateValue);
    expect(evidence.mock.calls.find(([event]) => event.event === "SERVER_RESPONSE")?.[0].data.originalBody)
      .toEqual(applied.structuredContent.result);
  } else {
    expect(applied.structuredContent.result).toEqual(original);
  }

  // Lose the acknowledgement for an owning replay, then query the original operation.
  f.backend.mockImplementationOnce(async (command, signal) => {
    await own(command, signal);
    throw Error("SYNTHETIC_LOST_ACKNOWLEDGEMENT");
  });
  const lost = await f.tool("create_trip_item", apply);
  expect(lost.structuredContent).toMatchObject({ outcome: "UNKNOWN", recovery: { idempotencyKey: operationId } });
  f.backend.mockImplementationOnce(own);
  const recovered = await f.tool("get_operation_status", rargs);
  expect(recovered.structuredContent.result).toEqual(applied.structuredContent.result);
  expect(commit).toHaveBeenCalledOnce();
  expect(JSON.stringify(stored)).toBe(originalBytes);

  receiptVisible = false;
  f.backend.mockImplementationOnce(own);
  const redacted = await f.tool("get_operation_status", rargs);
  expect(redacted.structuredContent.result).toEqual(coreReceiptStatus(domainReceiptId, original.receipt));
  f.backend.mockResolvedValueOnce(Response.json({ outcome: "UNKNOWN", operationId }));
  expect((await f.tool("get_operation_status", rargs)).structuredContent.result).toEqual({ outcome: "UNKNOWN", operationId });

  if (forPublic) {
    for (const mismatch of [
      { ...original, receipt: { ...original.receipt, receiptSha256: "a".repeat(64) } },
      coreReceiptStatus(domainReceiptId, { ...original.receipt, operationId: randomUUID() }),
      { outcome: "UNKNOWN", operationId: randomUUID() },
    ]) {
      evidence.mockClear();
      f.backend.mockResolvedValueOnce(Response.json(mismatch));
      expect((await f.tool("get_operation_status", rargs)).structuredContent.error_code)
        .toBe("MCP_INVALID_BACKEND_RESPONSE");
      expect(evidence.mock.calls.some(([event]) => event.event === "SERVER_RESPONSE")).toBe(false);
    }
    const { receiptSha256: _originalHash, ...originalBody } = original.receipt;
    const privateSourceId = randomUUID();
    const sourceIntent = {
      ...originalBody,
      targetVector: [...originalBody.targetVector, {
        kind: "SOURCE", id: privateSourceId, baseRevision: 1, committedRevision: 1,
      } as const],
    };
    f.backend.mockResolvedValueOnce(Response.json({ ...original, receipt: {
      ...sourceIntent,
      receiptSha256: await coreHashValue("otr-trip-core-receipt-v2", sourceIntent, hash),
    } }));
    const statusOnly = await f.tool("get_operation_status", rargs);
    expect(statusOnly.structuredContent.result).toMatchObject({
      projection: "STATUS_ONLY", operationId, domainReceiptId, outcome: "APPLIED",
    });
    expect(JSON.stringify(statusOnly)).not.toContain(privateSourceId);
    const mismatchedIntent = { ...originalBody, intentSha256: "b".repeat(64) };
    f.backend.mockResolvedValueOnce(Response.json({ ...original, receipt: {
      ...mismatchedIntent,
      receiptSha256: await coreHashValue("otr-trip-core-receipt-v2", mismatchedIntent, hash),
    } }));
    expect((await f.tool("create_trip_item", apply)).structuredContent)
      .toMatchObject({ outcome: "UNKNOWN", recovery: { idempotencyKey: operationId } });
    f.backend.mockResolvedValueOnce(Response.json({ error: { code: "NOT_VISIBLE", message: f.auth.accountId }, debug: original }, { status: 404 }));
    const denied = await f.tool("get_operation_status", rargs);
    expect(denied.structuredContent).toMatchObject({ outcome: "REJECTED", httpStatus: 404,
      error_code: "NOT_VISIBLE", error: { error: { code: "NOT_VISIBLE" } } });
    expect(JSON.stringify(denied)).not.toContain(f.auth.accountId);
  }
});

it.each([resource, publicMcpResource])("advertises and validates Core receipt fields for %s", async (url) => {
  const f = fixture(true, url);
  const forPublic = url === publicMcpResource;
  for (const capabilityId of ["otr.p3.create", "otr.expense.link", "otr.core.operation.get"]) {
    const response = await f.tool("get_otr_capability_schema", { capabilityId });
    const schema = JSON.stringify(response.structuredContent.responseSchema);
    expect(schema).toContain("STATUS_ONLY");
    expect(schema.includes("SUMMARY")).toBe(forPublic);
    expect(schema.includes("actorAccountId")).toBe(!forPublic);
    expect(schema.includes("audit")).toBe(!forPublic);
  }
  const plan = JSON.parse(readFileSync(
    new URL("../docs/mcp/beta-layer2/results/POS-TRIP-CREATE.actual.json", import.meta.url), "utf8",
  ));
  const readback = plan.steps.at(-1);
  readback.call.capabilityId = readback.guard[0].capabilityId = "otr.core.operation.get";
  readback.call.toolName = "get_operation_status";
  readback.call.pathParams.operationId = randomUUID();
  for (const toolName of ["validate_otr_plan", "resolve_otr_plan_identities"]) {
    readback.expected.verifyPaths = forPublic
      ? ["/result/created/0/id", "/targetVector/0/committedRevision"]
      : ["/receipt/result/created/0/id", "/receipt/targetVector/0/committedRevision"];
    expect((await f.tool(toolName, { plan })).isError).not.toBe(true);
    readback.expected.verifyPaths.push("/receipt/actorAccountId");
    expect(Boolean((await f.tool(toolName, { plan })).isError)).toBe(forPublic);
  }
});

it.each([resource, publicMcpResource])("keeps Trip operations, ordered destinations, and capability decisions for %s", async (url) => {
  const evidence = vi.fn();
  const f = fixture(false, url, { evidence, preserveCompletedWriteReceipt: true });
  const forPublic = url === publicMcpResource;
  const actorAccountId = f.auth.accountId, tripId = randomUUID();
  const createId = randomUUID(), updateId = randomUUID(), ownerPersonId = randomUUID();
  const first = { destinationId: randomUUID(), displayLabel: "Dunedin", source: "MANUAL" as const };
  const second = { destinationId: randomUUID(), displayLabel: "Queenstown", source: "MANUAL" as const };
  const original = { name: "Synthetic Trip", destination: null, destinations: [first, second], startDate: null, endDate: null };
  const updated = { ...original, destinations: [second, first] };
  const create = { ...original, formatVersion: 2 as const, tripId, operationId: createId };
  const created = {
    ...create, actorAccountId, ownerPersonId, coreEpoch: randomUUID(),
    coreRevision: 1, coreAccessRevision: 1, metadataRevision: 0 as const,
  };
  const update = {
    formatVersion: 3 as const, tripId, operationId: updateId,
    expectedMetadataRevision: 4, before: original, after: updated,
  };
  const changed = { ...update, actorAccountId, resultMetadataRevision: 5 };
  const snapshot = { formatVersion: 3 as const, tripId, actorAccountId, metadataRevision: 5, metadata: updated };
  const createPort = {
    create: vi.fn(async () => created),
    receipt: async (actor: string, operation: string) =>
      actor === actorAccountId && operation === createId ? created : null,
  };
  const metadataPort = {
    update: vi.fn(async () => changed),
    receipt: async (actor: string, operation: string) =>
      actor === actorAccountId && operation === updateId ? changed : null,
    snapshot: async () => snapshot,
  };
  const capabilityContext = {
    actorAccountId, tripId, accessRevision: 3, epoch: randomUUID(), observedAt: lifecycleObservedAt,
    state: "ACTIVE" as const, canManageTrip: true, commands: ["CREATE_ITEM" as const], families: ["P3" as const],
  };
  f.backend.mockImplementation(async ({ path, body, method, headers }) => {
    const request = new Request(new URL(path, "https://owning.example.invalid"), {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (path.endsWith("/capabilities")) return tripBetaCapabilitiesBoundary(
      request, actorAccountId, {
        canReadTrip: async () => true,
        canWriteTrip: async () => true,
        canFinalizeSettlement: async () => false,
        readLedgerCapabilityFacts: async () => ({
          actorAccountId, tripId, hasFinalizedSettlement: false,
          capabilities: {
            canRead: true, canCreateExpense: true, canEditOwnExpense: true, canCorrectAnyExpense: false,
            canSuggestCorrection: true, canResolveOwnExpenseConflict: true, canAddOwnPaymentEvidence: true,
            canManageExpenseValuation: true, canManageLedgerValuationPolicy: false,
          },
        }),
      }, {
        betaCapabilityContext: async () => capabilityContext,
        item: async () => { throw Error("Unexpected item read"); },
        collection: async () => { throw Error("Unexpected collection read"); },
      },
    );
    return path.includes("metadata")
      ? tripMetadataV2Boundary(request, actorAccountId, metadataPort)
      : tripCreateBoundary(request, actorAccountId, createPort);
  });
  const calls = {
    create: { capabilityId: "otr.trip.create", toolName: "create_trip", pathParams: {}, query: {}, request: create },
    readCreate: {
      capabilityId: "otr.trip.operation.get", toolName: "get_trip_operation",
      pathParams: { operationId: createId }, query: {}, request: {},
    },
    update: {
      capabilityId: "otr.trip.update", toolName: "update_trip", pathParams: { tripId }, query: {}, request: update,
    },
    readUpdate: {
      capabilityId: "otr.metadata.operation.get", toolName: "get_trip_metadata_operation",
      pathParams: { operationId: updateId }, query: {}, request: {},
    },
    read: { capabilityId: "otr.trip.get", toolName: "get_trip", pathParams: { tripId }, query: {}, request: {} },
    capabilities: {
      capabilityId: "otr.permissions.read", toolName: "get_trip_capabilities",
      pathParams: { tripId }, query: {}, request: {},
    },
  };
  const get = (call: typeof calls[keyof typeof calls]) => f.tool(call.toolName, { call });
  const getArgs = async (call: typeof calls.create | typeof calls.update) => {
    const args = { call, idempotencyKey: call.request.operationId };
    const preview = await f.tool(call.toolName, args);
    expect(preview.structuredContent.outcome).toBe("PREVIEW");
    return { ...args, mode: "APPLY", previewDigest: preview.structuredContent.previewDigest };
  };
  const createArgs = await getArgs(calls.create), updateArgs = await getArgs(calls.update);
  const wroteCreate = await f.tool(calls.create.toolName, createArgs);
  const wroteUpdate = await f.tool(calls.update.toolName, updateArgs);
  const readCreate = await get(calls.readCreate), readUpdate = await get(calls.readUpdate);
  const read = await get(calls.read), capabilities = await get(calls.capabilities);
  for (const output of [wroteCreate, wroteUpdate, readCreate, readUpdate, read, capabilities]) {
    expect(output.structuredContent.outcome).toBe("SERVER_RESPONSE");
    expect(output.content[0].text.includes(actorAccountId)).toBe(!forPublic);
  }
  for (const call of Object.values(calls)) {
    const output = await f.tool("get_otr_capability_schema", { capabilityId: call.capabilityId });
    expect(JSON.stringify(output.structuredContent.responseSchema).includes("actorAccountId")).toBe(!forPublic);
  }
  expect(wroteCreate.structuredContent.result).toEqual(readCreate.structuredContent.result);
  expect(wroteUpdate.structuredContent.result).toEqual(readUpdate.structuredContent.result);
  expect(readCreate.structuredContent.result).toMatchObject({ tripId, operationId: createId, ownerPersonId });
  expect(readUpdate.structuredContent.result).toMatchObject({ tripId, operationId: updateId, resultMetadataRevision: 5 });
  expect(read.structuredContent.result).toMatchObject({ tripId, metadataRevision: 5, metadata: updated });
  expect(capabilities.structuredContent.result.capabilities.map((row: { id: string }) => row.id))
    .toEqual(betaCapabilities.map(({ capabilityId }) => capabilityId));
  expect(createPort.create).toHaveBeenCalledOnce();
  expect(metadataPort.update).toHaveBeenCalledOnce();

  f.backend.mockResolvedValueOnce(Response.json({ outcome: "UNKNOWN", operationId: updateId }));
  expect((await get(calls.readUpdate)).structuredContent.result).toEqual({ outcome: "UNKNOWN", operationId: updateId });
  if (!forPublic) return;

  const captures = evidence.mock.calls.filter(([event]) => event.event === "SERVER_RESPONSE");
  expect(captures).toHaveLength(7);
  expect(JSON.stringify(captures.map(([event]) => event.data))).not.toContain(actorAccountId);

  for (const [call, forged] of [
    [calls.read, { ...snapshot, tripId: randomUUID() }],
    [calls.readCreate, { ...created, operationId: randomUUID() }],
    [calls.readUpdate, { ...changed, actorAccountId: randomUUID() }],
    [calls.readUpdate, { outcome: "UNKNOWN", operationId: randomUUID() }],
  ] as const) {
    evidence.mockClear();
    f.backend.mockResolvedValueOnce(Response.json(forged));
    expect((await get(call)).structuredContent).toMatchObject({
      outcome: "UNAVAILABLE", error_code: "MCP_INVALID_BACKEND_RESPONSE",
    });
    expect(evidence.mock.calls.some(([event]) => event.event === "SERVER_RESPONSE")).toBe(false);
  }

  f.backend.mockResolvedValueOnce(Response.json({ ...created, tripId: randomUUID() }, { status: 201 }));
  expect((await f.tool(calls.create.toolName, createArgs)).structuredContent).toMatchObject({
    outcome: "UNKNOWN", recovery: { idempotencyKey: createId },
  });
  f.backend.mockResolvedValueOnce(Response.json({ ...changed, after: { ...updated, name: "Different intent" } }));
  expect((await f.tool(calls.update.toolName, updateArgs)).structuredContent).toMatchObject({
    outcome: "UNKNOWN", recovery: { idempotencyKey: updateId },
  });

  f.backend.mockResolvedValueOnce(Response.json({
    error: { code: "TRIP_METADATA_LEASE_BUSY", message: actorAccountId }, diagnostic: changed,
  }, { status: 503 }));
  const busy = await f.tool(calls.update.toolName, updateArgs);
  expect(busy.structuredContent).toMatchObject({
    outcome: "REJECTED", httpStatus: 503, error_code: "TRIP_METADATA_LEASE_BUSY",
    error: { error: { code: "TRIP_METADATA_LEASE_BUSY" } }, recovery: { idempotencyKey: updateId },
  });
  expect(JSON.stringify(busy)).not.toContain(actorAccountId);
  expect((await get(calls.readUpdate)).structuredContent.result).toEqual(wroteUpdate.structuredContent.result);
  const unrelated = { ...calls.readUpdate, pathParams: { operationId: randomUUID() } };
  expect((await get(unrelated)).structuredContent).toMatchObject({
    outcome: "REJECTED", httpStatus: 404, error_code: "TRIP_METADATA_RECEIPT_NOT_FOUND",
  });
});

it.each([resource, publicMcpResource])("validates Trip plans against the corresponding response schema for %s", async (url) => {
  const f = fixture(true, url);
  const plan = JSON.parse(readFileSync(
    new URL("../docs/mcp/beta-layer2/results/POS-TRIP-CREATE.actual.json", import.meta.url), "utf8",
  ));
  const readback = plan.steps.at(-1);
  for (const toolName of ["validate_otr_plan", "resolve_otr_plan_identities"]) {
    readback.expected.verifyPaths = ["/tripId", "/metadataRevision", "/metadata/destinations"];
    expect((await f.tool(toolName, { plan })).isError).not.toBe(true);
    readback.expected.verifyPaths.push("/actorAccountId");
    expect(Boolean((await f.tool(toolName, { plan })).isError)).toBe(url === publicMcpResource);
  }
});

it("private attachment tools require new managed consent and both file identity fields",async()=>{
 const stage=vi.fn(async()=>({state:"VERIFIED"}))
 const attachmentTools={stage,save:vi.fn(),status:vi.fn()}
 const f=fixture(true,resource,{attachmentTools})
 const tools=(await f.rpc("tools/list")).result.tools
 const item=tools.find((t:{name:string})=>t.name==="stage_trip_file")
 expect(item._meta["openai/fileParams"]).toEqual(["file"])
 expect(item.annotations.readOnlyHint).toBe(false)
 expect(item.inputSchema.properties.file.required.sort()).toEqual(["download_url","file_id"])
 const input={operationId:randomUUID(),target:{kind:"TRIP",tripId:randomUUID()},purpose:"ARCHIVE_SYNTHETIC_HOTEL_PDF",file:{file_id:"synthetic",download_url:"https://test.invalid/file"}}
 expect((await f.tool(item.name,input)).isError).toBe(true)
 expect(stage).not.toHaveBeenCalled()
 f.auth.scopes=[...f.auth.scopes,"otr.files.write"]
 f.auth.managedConsent={evidenceId:randomUUID(),sessionId:randomUUID(),policyHash:"a".repeat(64)}
 for(const key of ["file_id","download_url"])
 expect((await f.tool(item.name,{...input,file:{...input.file,[key]:undefined}})).isError).toBe(true)
 expect(stage).not.toHaveBeenCalled()
 await f.tool(item.name,input)
 expect(stage).toHaveBeenCalledTimes(1)
 stage.mockRejectedValueOnce(Error(input.file.download_url))
 const failure=await f.tool(item.name,input)
 expect(failure.isError).toBe(true)
 expect(JSON.stringify(failure)).not.toContain(input.file.download_url)
 expect(JSON.stringify(failure)).toContain("FILE_OPERATION_UNAVAILABLE_CHECK_ORIGINAL")
 expect(item.description).toContain("request a fresh handoff")
 const other=fixture(true,resource,{attachmentTools,fileAudience:{accountId:randomUUID(),clientId:"synthetic-client"}})
 expect((await other.rpc("tools/list")).result.tools.some((t:{name:string})=>t.name===item.name)).toBe(false)
 const publicServer=fixture(true,publicMcpResource,{attachmentTools})
 expect((await publicServer.rpc("tools/list")).result.tools.some((t:{name:string})=>t.name===item.name)).toBe(false)
})
