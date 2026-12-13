import { tripMetadataRevisionedUpdateSchema } from "../../src/domain/trip/tripMetadataV2Contract";
import { createMcpRiskAdmission } from "./mcpRiskAdmission";
import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { parseBetaCall, betaRequest } from "../../mcp/beta";
import { contentDigest } from "../../mcp/mutation";
import {
  type OperationApprovalRecord,
  OperationApprovalError,
  createMcpOperationApprovalStore,
  createMcpOperationApprovalService,
  createMcpOperationApprovalHandler,
  createApprovalBoundMetadataPort,
} from "./mcpOperationApproval";
const before = {
  name: "Synthetic original Trip",
  startDate: "2026-12-01",
  endDate: "2026-12-02",
  destination: null,
  destinations: [{ source: "MANUAL", destinationId: randomUUID(), displayLabel: "Synthetic destination" }],
};
const intent = {
  accountId: randomUUID(), clientId: randomUUID(), resource: "https://synthetic.example.invalid/mcp",
  tripId: randomUUID(), operationId: randomUUID(), oldName: before.name, newName: "Synthetic renamed Trip",
  before, after: { ...before, name: "Synthetic renamed Trip" },
};
const scope = Object.fromEntries(
  [
    "accountId",
    "clientId",
    "resource",
    "tripId",
    "operationId",
    "oldName",
    "newName",
  ].map((k) => [k, (intent as Record<string, unknown>)[k]]),
);
const request = tripMetadataRevisionedUpdateSchema.parse({
  formatVersion: 3,
  operationId: intent.operationId,
  tripId: intent.tripId,
  expectedMetadataRevision: 2,
  before: intent.before,
  after: intent.after,
});
const call = parseBetaCall({
  capabilityId: "otr.trip.update",
  toolName: "update_trip",
  pathParams: { tripId: intent.tripId },
  query: {},
  request,
}).call;
const approval = {
  accountId: intent.accountId,
  clientId: intent.clientId,
  resource: intent.resource,
  operationIds: [intent.operationId],
  summary: "",
  digest: contentDigest({
    accountId: intent.accountId,
    clientId: intent.clientId,
    resource: intent.resource,
    call,
    request: betaRequest(call, intent.operationId),
  }),
};
it.each([true, false])("binds a standing approval to the current account and its exact grant (pinned %s)", async (pinned) => {
  const accountId = randomUUID();
  const policyHash = "a".repeat(64);
  const deleteCall = parseBetaCall({
    capabilityId: "otr.trip.delete", toolName: "delete_trip",
    pathParams: { tripId: intent.tripId }, query: {},
    request: {
      action: "DELETE", tripId: intent.tripId, operationId: intent.operationId,
      expectedMetadataRevision: 2, graphHash: "b".repeat(64), reason: "unit only",
    },
  }).call;
  const { row } = fixture();
  const digest = contentDigest({
    accountId, clientId: intent.clientId, resource: intent.resource,
    call: deleteCall, request: betaRequest(deleteCall, intent.operationId),
  });
  const store = vi.fn(async () => ({
    ...row(), accountId, call: deleteCall, digest, kind: "TRIP_DELETE" as const, targetName: "Unit",
    managedConsent: { policyHash, evidenceId: randomUUID(), sessionId: randomUUID() },
  }));
  const service = createMcpOperationApprovalService({
    kind: "TRIP_DELETE_STANDING", accountId: null,
    ...(pinned ? { clientId: intent.clientId } : {}),
    resource: intent.resource, policyHash,
  }, store, "s".repeat(48));
  const signal = new AbortController().signal;
  const principal = { accountId, sessionId: randomUUID(), clientIds: [intent.clientId] };
  await expect(service.view(row().id, principal, signal)).resolves.toMatchObject({ accountId });
  await expect(service.view(row().id, { ...principal, clientIds: [randomUUID()] }, signal))
    .rejects.toThrow("OPERATION_APPROVAL_NOT_FOUND");
  await expect(service.view(row().id, { ...principal, accountId: randomUUID() }, signal))
    .rejects.toThrow("OPERATION_APPROVAL_NOT_FOUND");
});
function fixture() {
  let row: OperationApprovalRecord & { id: string; expiresAt: string } = {
    id: randomUUID(),
    state: "PENDING",
    accountId: intent.accountId,
    clientId: intent.clientId,
    clientName: "Synthetic app",
    resource: intent.resource,
    tripId: intent.tripId,
    operationId: intent.operationId,
    digest: approval.digest,
    call,
    completed: false,
    expiresAt: new Date(Date.now() + 60000).toISOString(),
    decisionAt: null as string | null,
    normalSessionId: null as string | null,
  };
  const store = vi.fn(
    async (
      action: string,
      _actor: string,
      _id: string | null,
      _context: unknown,
      decision: boolean | null,
      session: string | null,
    ) => {
      if (action === "DECIDE")
        row = {
          ...row,
          state: decision ? "APPROVED" : "DECLINED",
          normalSessionId: session,
          decisionAt: new Date().toISOString(),
        };
      return row;
    },
  );
  const service = createMcpOperationApprovalService(scope, store, "s".repeat(48));
  return {
    service,
    store,
    row: () => row,
    set: (x: Partial<typeof row>) => {
      row = { ...row, ...x };
    },
  };
}
it("binds the whole structured request and refuses model-changed identity, operation, digest and fields before storing", async () => {
  const f = fixture(),
    signal = new AbortController().signal;
  await f.service.port.prepare(approval, call, signal);
  expect(f.store).toHaveBeenCalledTimes(1);
  for (const changed of [
    { ...approval, accountId: randomUUID() },
    { ...approval, clientId: randomUUID() },
    { ...approval, resource: "https://other.invalid/mcp" },
    { ...approval, digest: "a".repeat(64) },
    { ...approval, operationIds: [randomUUID()] },
  ])
    await expect(f.service.port.prepare(changed, call, signal)).rejects.toThrow();
  await expect(
    f.service.port.prepare(
      approval,
      { ...call, request: { ...request, after: { ...intent.after, destinations: [] } } },
      signal,
    ),
  ).rejects.toThrow();
  expect(f.store).toHaveBeenCalledTimes(1);
});
it("normal first-party CSRF context binds account/session/request and cannot be replayed by another session", async () => {
  const f = fixture(),
    signal = new AbortController().signal,
    principal = { accountId: intent.accountId, sessionId: randomUUID() };
  const view = await f.service.view(f.row().id, principal, signal);
  await expect(
    f.service.decide(
      f.row().id,
      { ...principal, sessionId: randomUUID() },
      view.csrfContext!,
      true,
      signal,
    ),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    f.service.decide(
      f.row().id,
      { ...principal, accountId: randomUUID() },
      view.csrfContext!,
      true,
      signal,
    ),
  ).rejects.toMatchObject({ status: 404 });
  expect(f.store.mock.calls.some((c) => c[0] === "DECIDE")).toBe(false);
  const decision = await f.service.decide(
    f.row().id,
    principal,
    view.csrfContext!,
    true,
    signal,
  );
  expect(decision.state).toBe("APPROVED");
  expect((await f.service.port.check(approval, call, signal)).approved).toBe(true);
  f.set({ expiresAt: new Date(Date.now() - 1000).toISOString() });
  expect((await f.service.port.check(approval, call, signal)).approved).toBe(false);
});
it("a declined server decision never authorizes Apply and GET does not return session credentials", async () => {
  const f = fixture(),
    signal = new AbortController().signal,
    principal = { accountId: intent.accountId, sessionId: randomUUID() };
  const view = await f.service.view(f.row().id, principal, signal);
  expect(view).not.toHaveProperty("normalSessionId");
  await f.service.decide(f.row().id, principal, view.csrfContext!, false, signal);
  expect((await f.service.port.check(approval, call, signal)).approved).toBe(false);
});
it("HTTP rejects MCP audience via normal-auth verifier, cross-origin, unsigned decision and cross-account access", async () => {
  const f = fixture(),
    principal = { accountId: intent.accountId, sessionId: randomUUID() },
    base = new URL(intent.resource).origin;
  const handler = createMcpOperationApprovalHandler({
    origin: base,
    service: f.service,
    authenticate: async (token) =>
      token === "normal"
        ? principal
        : token === "outside"
          ? { ...principal, accountId: randomUUID() }
          : null,
  });
  const url = base + "/mcp/operation-approvals/" + f.row().id;
  const send = (
    token: string,
    method = "GET",
    headers: Record<string, string> = {},
    body?: unknown,
  ) =>
    handler(
      new Request(url, {
        method,
        headers: { Authorization: "Bearer " + token, ...headers },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
    );
  expect((await send("mcp"))?.status).toBe(401);
  expect((await send("outside"))?.status).toBe(404);
  expect(
    (
      await send(
        "normal",
        "POST",
        { Origin: "https://other.invalid" },
        { decision: "APPROVE" },
      )
    )?.status,
  ).toBe(403);
  expect(
    (await send("normal", "POST", { Origin: base }, { decision: "APPROVE" }))?.status,
  ).toBe(403);
  const view = await (await send("normal"))!.json();
  expect(
    (
      await send(
        "normal",
        "POST",
        { Origin: base, "X-OTR-Operation-Context": view.csrfContext },
        { decision: "APPROVE" },
      )
    )?.status,
  ).toBe(200);
});
it("metadata guard fails before entering the original writer and rolls back; accepted admission uses the same original transaction", async () => {
  const result = {
    ...request,
    actorAccountId: intent.accountId,
    resultMetadataRevision: 3,
  };
  let allowed = false;
  const query = vi.fn(async (sql: string) => ({
    rows:
      sql.includes("approval_for_metadata") || sql.includes("finite_scope_allowed")
        ? [{ allowed: sql.includes("approval_for_metadata") ? allowed : true }]
        : sql.startsWith("SELECT")
          ? [{ result }]
          : [],
  }));
  const connection = {
    withLease: async <T>(work: (lease: any) => Promise<T>) =>
      work({ query, retire: vi.fn() }),
  };
  const port = createApprovalBoundMetadataPort(connection, {
    accountId: intent.accountId,
    clientId: intent.clientId,
    resource: intent.resource,
  });
  await expect(port.update(intent.accountId, request)).rejects.toMatchObject({
    code: "OPERATION_APPROVAL_REQUIRED",
  });
  expect(query.mock.calls.some(([s]) => s.includes("update_command"))).toBe(false);
  expect(query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");
  allowed = true;
  query.mockClear();
  expect(await port.update(intent.accountId, request)).toEqual(result);
  const sql = query.mock.calls.map(([s]) => s);
  expect(sql[0]).toBe("BEGIN");
  expect(sql[1]).toContain("approval_for_metadata");
  expect(sql.some((s) => s.includes("update_command"))).toBe(true);
  expect(sql.at(-1)).toBe("COMMIT");
});

it("ends every approval storage lease explicitly and rolls back invalid records", async () => {
  const sql: string[] = [];
  let value: unknown = fixture().row();
  const store = createMcpOperationApprovalStore({
    withLease: async (work) =>
      work({
        retire: async () => {},
        query: async (statement) => {
          sql.push(statement);
          return { rows: [{ result: value }] };
        },
      }),
  });
  await store("CHECK", intent.accountId, null, {}, null, null);
  expect(sql[0]).toBe("BEGIN");
  expect(sql.at(-1)).toBe("COMMIT");
  sql.length = 0;
  value = {};
  await expect(store("CHECK", intent.accountId, null, {}, null, null)).rejects.toThrow(
    "OPERATION_APPROVAL_UNAVAILABLE",
  );
  expect(sql.at(-1)).toBe("ROLLBACK");
});

it.each([
  ["40001", "OPERATION_APPROVAL_STALE_REVISION", 409],
  ["PT409", "OPERATION_APPROVAL_STALE_REVISION", 409],
  ["40001", "could not serialize access due to concurrent update", 503],
  ["40P01", "deadlock detected", 503],
  ["40003", "statement completion unknown", 503],
] as const)("keeps the original approval decision distinct from transaction SQL %s", async (code, message, status) => {
  const sql: string[] = [];
  const store = createMcpOperationApprovalStore({
    withLease: async (work) => work({
      retire: async () => {},
      query: async (statement) => {
        sql.push(statement);
        if (statement.startsWith("SELECT")) throw Object.assign(new Error(message), { code });
        return { rows: [] };
      },
    }),
  }, "MANAGED_L3_TRIP_DELETE");
  await expect(store("DECIDE", intent.accountId, randomUUID(), {}, true, randomUUID()))
    .rejects.toMatchObject({ status, code: "OPERATION_APPROVAL_UNAVAILABLE" });
  expect(sql).toEqual(["BEGIN", expect.stringContaining("mcp_managed_l3_trip_delete_approval"), "ROLLBACK"]);
});

it("holds candidate authority inside the decision transaction and never calls DECIDE after revocation", async () => {
  const row = fixture().row();
  const signal = new AbortController().signal;
  let valid = false;
  const events: string[] = [];
  const lease = {
    retire: async () => {},
    query: async (sql: string) => {
      events.push(sql.startsWith("SELECT") ? "DECIDE" : sql);
      return { rows: [{ result: row }] };
    },
  };
  const store = createMcpOperationApprovalStore(
    { withLease: async (work) => work(lease) },
    "MANAGED_L3_TRIP_DELETE",
    async (expected, activeSignal, transaction) => {
      expect(expected).toBe(row);
      expect(activeSignal).toBe(signal);
      expect(transaction).toBe(lease);
      events.push("VERIFY");
      return valid;
    },
  );
  const decide = () => store("DECIDE", row.accountId, row.id, null, true, randomUUID(), { row, signal });
  await expect(decide()).rejects.toMatchObject({ status: 404 });
  expect(events).toEqual(["BEGIN", "VERIFY", "ROLLBACK"]);
  valid = true;
  events.length = 0;
  await expect(decide()).resolves.toEqual(row);
  expect(events).toEqual(["BEGIN", "VERIFY", "DECIDE", "COMMIT"]);
});

it("selects candidate Consent inside the risk, plan and approval transaction only", async () => {
  const events: string[] = [];
  const row = fixture().row();
  const lease = {
    retire: vi.fn(),
    async query(sql: string) {
      events.push(sql);
      return { rows: [{ result: sql.includes("_risk_")
        ? { risk: "L2_SENSITIVE_WRITE", reserved: false } : row }] };
    },
  };
  const connection: import("./tripCoreV2PgStorage").CorePgConnection = { withLease: (work) => work(lease) };
  const select = async (tx: unknown) => {
    expect(tx).toBe(lease);
    events.push("SELECT_ISSUER");
  };
  const signal = new AbortController().signal;
  const risk = createMcpRiskAdmission(connection, true, select);
  for (const mode of ["ASSESS", "RESERVE", "REGISTER_PLAN"] as const) {
    await risk(mode, approval, call, signal);
    expect(events.splice(0)).toEqual(["BEGIN", "SELECT_ISSUER", expect.stringContaining("mcp_managed_risk_"), "COMMIT"]);
  }
  const store = createMcpOperationApprovalStore(connection, "MANAGED_L3_TRIP_DELETE", undefined, select);
  for (const action of ["PREPARE", "CHECK", "READ", "DECIDE"] as const) {
    await store(action, row.accountId, row.id, null, null, null);
    expect(events.splice(0)).toEqual(["BEGIN", "SELECT_ISSUER", expect.stringContaining("mcp_managed_l3_"), "COMMIT"]);
  }
  await createMcpRiskAdmission(connection, true)("ASSESS", approval, call, signal);
  expect(events).toEqual(["BEGIN", expect.stringContaining("mcp_managed_risk_"), "COMMIT"]);
});

it("binds currency approval and first-party display to the original operation and account", async () => {
  const resource = "https://mcp.xoery.art/mcp";
  const operationId = randomUUID();
  const managedConsent = { evidenceId: randomUUID(), sessionId: randomUUID(), policyHash: "a".repeat(64) };
  const change = { currentCurrency: "NZD", proposedCurrency: "EUR", settingsRevision: 4, affectedExpenses: 2, expectedUnresolvedCount: 1 };
  const currencyCall = parseBetaCall({
    capabilityId: "otr.trip.currency.update", toolName: "update_trip_currency",
    pathParams: { tripId: intent.tripId }, query: {},
    request: { proposedCurrency: "EUR", baseSettingsRevision: 4, previewDigest: "b".repeat(64) },
  }).call;
  const digest = contentDigest({
    accountId: intent.accountId, clientId: intent.clientId, resource, call: currencyCall,
    request: betaRequest(currencyCall, operationId),
  });
  const bound = {
    accountId: intent.accountId, clientId: intent.clientId, resource, operationIds: [operationId],
    digest, managedConsent, summary: "",
  };
  const { row } = fixture();
  let current: OperationApprovalRecord = {
    ...row(), operationId, digest, resource, managedConsent, call: currencyCall,
    kind: "TRIP_CURRENCY", targetName: "Synthetic trip", currencyChange: change,
  };
  const store = vi.fn(async (action: string) => {
    if (action === "DECIDE") current = {
      ...current, state: "APPROVED", normalSessionId: approver.sessionId, decisionAt: new Date().toISOString(),
    };
    return current;
  });
  const scope = { kind: "TRIP_CURRENCY_STANDING", accountId: null, resource, policyHash: managedConsent.policyHash };
  const service = createMcpOperationApprovalService(scope, store, "s".repeat(48));
  const approver = { accountId: intent.accountId, sessionId: randomUUID(), clientIds: [intent.clientId] };
  const signal = new AbortController().signal;
  const prepared = await service.port.prepare(bound, currencyCall, signal);
  expect(prepared.state).toBe("PENDING");
  expect(store).toHaveBeenCalledWith(
    "PREPARE", intent.accountId, null,
    expect.objectContaining({ digest, operationIds: [operationId], call: currencyCall, managedConsent }),
    null, null,
  );
  await expect(service.port.check({ ...bound, operationIds: [randomUUID()] }, currencyCall, signal))
    .rejects.toThrow("OPERATION_APPROVAL_BINDING_MISMATCH");
  await expect(service.port.check({ ...bound, managedConsent: undefined }, currencyCall, signal))
    .rejects.toThrow("OPERATION_APPROVAL_BINDING_MISMATCH");
  await expect(service.port.check(bound, {
    ...currencyCall,
    request: { proposedCurrency: "EUR", baseSettingsRevision: 4, previewDigest: "c".repeat(64) },
  }, signal)).rejects.toThrow("OPERATION_APPROVAL_BINDING_MISMATCH");

  const view = await service.view(prepared.id!, approver, signal);
  expect(view).toMatchObject({ kind: "TRIP_CURRENCY", currencyChange: change, csrfContext: expect.any(String) });
  await expect(service.view(prepared.id!, { ...approver, clientIds: [randomUUID()] }, signal))
    .rejects.toThrow("OPERATION_APPROVAL_NOT_FOUND");
  await expect(service.decide(prepared.id!, { ...approver, sessionId: randomUUID() }, view.csrfContext!, true, signal))
    .rejects.toThrow("OPERATION_APPROVAL_CONTEXT_CHANGED");
  current = { ...current, currencyChange: { ...change, affectedExpenses: 3 } };
  await expect(service.decide(prepared.id!, approver, view.csrfContext!, true, signal))
    .rejects.toThrow("OPERATION_APPROVAL_CONTEXT_CHANGED");
  current = { ...current, currencyChange: { ...change, proposedCurrency: "GBP" } };
  await expect(service.view(prepared.id!, approver, signal))
    .rejects.toThrow("OPERATION_APPROVAL_CONTEXT_CHANGED");
  current = { ...current, currencyChange: change };
  const earlierService = {
    ...service,
    view: vi.fn(async () => { throw new OperationApprovalError(404, "OPERATION_APPROVAL_NOT_FOUND"); }),
    decide: vi.fn(),
  };
  const origin = new URL(resource).origin;
  const http = createMcpOperationApprovalHandler({
    origin,
    service: earlierService,
    currencyService: service,
    authenticate: async () => approver,
  });
  const approvalUrl = origin + "/mcp/operation-approvals/" + prepared.id;
  const opened = await http(new Request(approvalUrl, { headers: { Authorization: "Bearer verified" } }));
  expect(opened?.status).toBe(200);
  const offered = await opened?.json();
  expect(offered).toMatchObject({ kind: "TRIP_CURRENCY", currencyChange: change });
  const decision = await http(new Request(approvalUrl, {
    method: "POST",
    headers: {
      Authorization: "Bearer verified", Origin: origin,
      "Content-Type": "application/json", "X-OTR-Operation-Context": offered.csrfContext,
    },
    body: JSON.stringify({ decision: "APPROVE" }),
  }));
  expect(decision?.status).toBe(200);
  expect(await decision?.json()).toMatchObject({ state: "APPROVED" });
  expect(earlierService.decide).not.toHaveBeenCalled();
  await expect(service.port.check(bound, currencyCall, signal)).resolves.toMatchObject({
    approved: true, binding: { digest, operationIds: [operationId] },
  });
});
