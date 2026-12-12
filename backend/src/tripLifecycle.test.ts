import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import {
  createTripLifecyclePgStorage,
  tripLifecycleBoundary,
  type TripLifecyclePort,
} from "./tripLifecycle";
import { tripLifecycleReceiptSchema } from "../../src/domain/trip/tripLifecycleContract";
import { createMcpL3LifecyclePort } from "./mcpL3LifecycleAdmission";
const actor = randomUUID(),
  trip = randomUUID(),
  operation = randomUUID();
const input = {
  operationId: operation,
  tripId: trip,
  expectedMetadataRevision: 2,
  graphHash: "a".repeat(64),
  reason: "Owner requested archive",
  action: "ARCHIVE" as const,
};
const receipt = {
  operationId: operation,
  tripId: trip,
  actorAccountId: actor,
  request: input,
  outcome: "APPLIED" as const,
  resultMetadataRevision: 3,
  state: "ARCHIVED" as const,
  committedAt: "2026-11-15T20:00:00Z",
};
const base = {
  version: "otr.lifecycle.read/1" as const,
  actorAccountId: actor,
  tripId: trip,
  metadataRevision: 2,
  graphHash: input.graphHash,
  state: "ACTIVE" as const,
  availableActions: ["ARCHIVE" as const, "DELETE" as const],
  impact: {
    affectedItems: [],
    hasFinancialReferences: false,
    changesOriginalFiles: false as const,
    warnings: [],
  },
  observedAt: receipt.committedAt,
};
function fixture() {
  return {
    base: vi.fn(async () => base),
    apply: vi.fn(async () => receipt),
    receipt: vi.fn(async () => receipt),
  } satisfies TripLifecyclePort;
}
function post(body: unknown = input, key = operation) {
  return new Request(`http://local/v2/trips/${trip}/lifecycle`, {
    method: "POST",
    headers: { "Idempotency-Key": key },
    body: JSON.stringify(body),
  });
}
it("validates the complete request and identity before invoking the owning command", async () => {
  const p = fixture();
  expect((await tripLifecycleBoundary(post(), actor, p)).status).toBe(200);
  for (const body of [
    { ...input, tripId: randomUUID() },
    { ...input, reason: null },
    { ...input, expectedMetadataRevision: -1 },
    { ...input, action: "RESTORE" },
    { ...input, actorAccountId: randomUUID() },
  ])
    expect((await tripLifecycleBoundary(post(body), actor, p)).status).toBe(400);
  expect((await tripLifecycleBoundary(post(input, randomUUID()), actor, p)).status).toBe(
    400,
  );
  expect(p.apply).toHaveBeenCalledTimes(1);
});
it("keeps missing authority closed and rejects mismatched owning results", async () => {
  expect((await tripLifecycleBoundary(post(), actor)).status).toBe(503);
  const p = fixture();
  p.apply.mockResolvedValueOnce({ ...receipt, actorAccountId: randomUUID() });
  expect((await tripLifecycleBoundary(post(), actor, p)).status).toBe(503);
  expect(
    tripLifecycleReceiptSchema.safeParse({
      ...receipt,
      request: { ...input, operationId: randomUUID() },
    }).success,
  ).toBe(false);
});
it("blocks deletion without an owner approval binding before the owning SQL command", async () => {
  const query = vi.fn(async (_sql: string) => ({ rows: [] }));
  const port = createTripLifecyclePgStorage({
    withLease: (work) => work({ query, retire: vi.fn() }),
  });
  const response = await tripLifecycleBoundary(post({ ...input, action: "DELETE" }), actor, port);
  expect(response.status).toBe(403);
  expect(query.mock.calls).toEqual([["BEGIN"], ["ROLLBACK"]]);
});
it("cannot reach the delete command without the stored, exact first-party approval", async () => {
  const query = vi.fn(async (_sql: string, _params?: readonly unknown[]) => ({ rows: [] }));
  const clientId = randomUUID(), resource = "https://api-dev.xoery.art/mcp";
  const port = createMcpL3LifecyclePort(
    { withLease: (work) => work({ query, retire: vi.fn() }) },
    { accountId: actor, clientId, resource },
  );
  const deletion = { ...input, action: "DELETE" };
  const response = await tripLifecycleBoundary(post(deletion), actor, port);
  expect(response.status).toBe(403);
  expect(query.mock.calls).toEqual([
    ["BEGIN"],
    [expect.stringContaining("mcp_l3_assert_lifecycle"), [
      actor, clientId, resource, operation, JSON.stringify(deletion),
    ]],
    ["ROLLBACK"],
  ]);
});
it("reads the current base and immutable original result without creating an operation", async () => {
  const p = fixture();
  for (const path of [
    `/v2/trips/${trip}/lifecycle`,
    `/v2/trips/${trip}/lifecycle-operations/${operation}`,
  ]) {
    const response = await tripLifecycleBoundary(
      new Request("http://local" + path),
      actor,
      p,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  }
  expect(p.apply).not.toHaveBeenCalled();
  expect(
    (
      await tripLifecycleBoundary(
        new Request(`http://local/v2/trips/${trip}/lifecycle?actor=forged`),
        actor,
        p,
      )
    ).status,
  ).toBe(400);
});

it("checks current Managed OAuth before locking the exact local Consent for deletion", async () => {
  const query = vi.fn(async (_sql: string, _params?: readonly unknown[]) => ({ rows: [] }));
  const admission = vi.fn(async () => true);
  const managedConsent = { sessionId: randomUUID(), evidenceId: randomUUID(), policyHash: "a".repeat(64) };
  const clientId = randomUUID(), resource = "https://api-dev.xoery.art/mcp";
  const port = createMcpL3LifecyclePort(
    { withLease: (work) => work({ query, retire: vi.fn() }) },
    { accountId: actor, clientId, resource, managedConsent },
  );
  const deletion = { ...input, action: "DELETE" };
  expect((await tripLifecycleBoundary(post(deletion), actor, port, admission)).status).toBe(403);
  expect(admission).toHaveBeenCalledWith(actor, deletion);
  const lock = query.mock.calls.findIndex(([sql]) => sql.includes("mcp_managed_l3_assert_lifecycle"));
  expect(lock).toBeGreaterThan(0);
  expect(admission.mock.invocationCallOrder[0]).toBeLessThan(query.mock.invocationCallOrder[lock]);
  expect(query.mock.calls[lock][1]).toEqual([
    actor, clientId, resource, operation, JSON.stringify(deletion), JSON.stringify(managedConsent),
  ]);
  expect(query.mock.calls.some(([sql]) => sql.includes("trip_lifecycle_command("))).toBe(false);
});

it("uses the candidate Metadata transaction for issuer authority before approval and Apply", async () => {
  const deletion = { ...input, action: "DELETE" as const };
  const applied = { ...receipt, request: deletion, state: "DELETED" as const };
  const query = vi.fn(async (sql: string, _params?: readonly unknown[]) => ({
    rows: sql.includes("trip_lifecycle_command")
      ? [{ result: applied }]
      : sql.includes("mcp_managed_l3_assert_lifecycle") ? [{ allowed: true }] : [],
  }));
  const lease = { query, retire: vi.fn() };
  const admission = vi.fn(async () => false);
  const port = createMcpL3LifecyclePort(
    { withLease: (work) => work(lease) },
    {
      accountId: actor,
      clientId: randomUUID(),
      resource: "https://synthetic.example.invalid/mcp",
      managedConsent: { sessionId: randomUUID(), evidenceId: randomUUID(), policyHash: "a".repeat(64) },
    },
    {
      managedAdmissionUsesWriterTransaction: true,
      async selectIssuer(tx) {
        expect(tx).toBe(lease);
        await tx.query("SELECT_ISSUER");
      },
    },
  );

  expect((await tripLifecycleBoundary(post(deletion), actor, port, admission)).status).toBe(401);
  expect(admission).toHaveBeenCalledWith(actor, deletion, undefined, lease);
  expect(query.mock.calls.map(([sql]) => sql)).toEqual([
    "BEGIN", "SET LOCAL idle_in_transaction_session_timeout='20s'", "ROLLBACK",
  ]);

  query.mockClear();
  admission.mockResolvedValueOnce(true);
  const response = await tripLifecycleBoundary(post(deletion), actor, port, admission);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(applied);
  expect(query.mock.calls.map(([sql]) => sql)).toEqual([
    "BEGIN",
    "SET LOCAL idle_in_transaction_session_timeout='20s'",
    "SET LOCAL idle_in_transaction_session_timeout TO DEFAULT",
    "SELECT_ISSUER",
    expect.stringContaining("mcp_managed_l3_assert_lifecycle"),
    expect.stringContaining("trip_lifecycle_command"),
    "COMMIT",
  ]);
});

it("isolates confirmed first-party DELETE from Managed MCP lifecycle admission", async () => {
  const deleted = { ...input, action: "DELETE" as const };
  const applied = { ...receipt, request: deleted, state: "DELETED" as const };
  const firstParty = new Request(`http://local/v2/trips/${trip}/delete`, {
    method: "POST",
    headers: { "Idempotency-Key": operation },
    body: JSON.stringify(deleted),
  });
  const p = { ...fixture(), firstPartyDelete: { ...fixture(), apply: vi.fn(async () => applied) } };
  expect((await tripLifecycleBoundary(firstParty.clone(), actor, fixture(), undefined, true)).status).toBe(503);
  expect((await tripLifecycleBoundary(firstParty.clone(), actor, p, vi.fn(), true)).status).toBe(503);
  expect((await tripLifecycleBoundary(firstParty.clone(), actor, p)).status).toBe(400);
  expect(p.firstPartyDelete.apply).not.toHaveBeenCalled();

  const response = await tripLifecycleBoundary(firstParty, actor, p, undefined, true);
  expect(response.status).toBe(200);
  expect(p.firstPartyDelete.apply).toHaveBeenCalledWith(actor, deleted);
  expect(p.apply).not.toHaveBeenCalled();
});

it("scopes the Shared DEV delete base, mutation and result to the approved Trips", async () => {
  const query = vi.fn(async () => ({ rows: [] }));
  const withLease = vi.fn(async () => { throw new Error("Unexpected database lease"); });
  const port = createTripLifecyclePgStorage({ withLease }, undefined, new Set([randomUUID()]));
  const paths = [`/v2/trips/${trip}/delete`, `/v2/trips/${trip}/delete-operations/${operation}`];
  for (const path of paths) {
    const response = await tripLifecycleBoundary(new Request("http://local" + path), actor, port, undefined, true);
    expect(response.status).toBe(403);
  }
  const response = await tripLifecycleBoundary(new Request("http://local" + paths[0], {
    method: "POST",
    headers: { "Idempotency-Key": operation },
    body: JSON.stringify({ ...input, action: "DELETE" }),
  }), actor, port, undefined, true);
  expect(response.status).toBe(403);
  expect(withLease).not.toHaveBeenCalled();

  const eligible = createTripLifecyclePgStorage({
    withLease: (work) => work({ query, retire: vi.fn() }),
  }, undefined, new Set([trip]));
  query.mockResolvedValue({ rows: [{ result: base }] } as never);
  expect((await tripLifecycleBoundary(new Request("http://local" + paths[0]), actor, eligible, undefined, true)).status).toBe(200);
  expect(query).toHaveBeenCalledWith(expect.stringContaining("trip_first_party_delete_base("), [actor, trip]);
});
