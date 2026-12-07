import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { createClaimResolutionPgStorage, composeClaimResolutionPg, composeClaimOriginPg, composeGeneralInvitePg } from "./tripClaimResolutionPg";
import type { CorePgLease } from "./tripCoreV2PgStorage";
import { readClaimResolutionDirectedOriginOnTransaction, type ClaimResolutionTransaction } from "./tripClaimResolutionCore";

const transactionSetup = "BEGIN; SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='10s'";

function fixture(result: unknown = true) {
  const scope = { actorAccountId: randomUUID(), tripId: randomUUID() };
  const lease: CorePgLease = {
    retire: vi.fn(),
    query: vi.fn(async (sql) => ({ rows: (sql.includes("trip_claim_resolution_state") || sql.includes("trip_member_claim_transaction")) ? [{ result }] : [] })),
  };
  const lock = vi.fn(async (_sql: string, _params?: readonly unknown[]) => ({ rows: [{ result: true }] }));
  const connection = { withLease: async <T>(work: (l: CorePgLease) => Promise<T>) => work({
    ...lease, query: async (sql, params) => sql.includes("trip_member_claim_transaction('lock'")
      ? lock(sql, params) : lease.query(sql, params),
  }) };
  const storage = createClaimResolutionPgStorage(connection);
  const statements = () => vi.mocked(lease.query).mock.calls.map(([sql]) => sql);
  return { scope, lease, connection, storage, statements, lock };
}

it("keeps origin verification off unless explicitly composed and binds the actual normal scope on one lease", async () => {
  const f = fixture(), input = { requestId: randomUUID(), inviteId: randomUUID(), purpose: "PERSON_CLAIM" as const, token: "synthetic opaque bearer" };
  expect(composeClaimOriginPg(f.connection)).toBeUndefined();
  expect(f.lease.query).not.toHaveBeenCalled();
  const value = { accountId: f.scope.actorAccountId, tripId: f.scope.tripId, requestId: input.requestId,
    inviteId: input.inviteId, purpose: input.purpose, verified: true, expiresAt: "2026-11-22T00:00:00Z" };
  vi.mocked(f.lease.query).mockImplementation(async sql => ({ rows: sql.includes("trip_claim_origin_verify") ? [{ result: value }] : [] }));
  await expect(composeClaimOriginPg(f.connection, true)!.verify(f.scope, input)).resolves.toEqual(value);
  expect(vi.mocked(f.lease.query).mock.calls.find(([sql]) => sql.includes("trip_claim_origin_verify"))?.[1])
    .toEqual([f.scope.actorAccountId, f.scope.tripId, input.requestId, input.inviteId, input.token]);
  expect(f.statements().at(-1)).toBe("COMMIT");
});
it("rolls back mismatched origin proof and preserves unknown COMMIT without replay", async () => {
  const f = fixture(), input = { requestId: randomUUID(), inviteId: randomUUID(), purpose: "PERSON_CLAIM" as const, token: "synthetic opaque bearer" };
  const value = { accountId: f.scope.actorAccountId, tripId: f.scope.tripId, requestId: input.requestId,
    inviteId: input.inviteId, purpose: input.purpose, verified: true, expiresAt: "2026-11-22T00:00:00Z" };
  vi.mocked(f.lease.query).mockImplementation(async sql => ({ rows: sql.includes("trip_claim_origin_verify") ? [{ result: { ...value, accountId: randomUUID() } }] : [] }));
  await expect(composeClaimOriginPg(f.connection, true)!.verify(f.scope, input)).rejects.toThrow("BINDING");
  expect(f.statements().at(-1)).toBe("ROLLBACK");
  vi.mocked(f.lease.query).mockClear().mockImplementation(async sql => {
    if (sql === "COMMIT") throw Error("lost commit");
    return { rows: sql.includes("trip_claim_origin_verify") ? [{ result: value }] : [] };
  });
  await expect(composeClaimOriginPg(f.connection, true)!.verify(f.scope, input)).rejects.toThrow("lost commit");
  expect(f.lease.retire).toHaveBeenCalledOnce();
  expect(f.statements().filter(sql => sql.includes("trip_claim_origin_verify"))).toHaveLength(1);
  expect(f.statements()).not.toContain("ROLLBACK");
});

it("stays closed without enablement and qualified effects", () => {
  const f = fixture();
  expect(composeClaimResolutionPg(f.connection)).toBeUndefined();
  expect(composeClaimResolutionPg(f.connection, undefined, true)).toBeUndefined();
  expect(f.lease.query).not.toHaveBeenCalled();
});
it("uses exact trusted scope on one lease and commits only awaited work", async () => {
  const f = fixture();
  await expect(f.storage.atomic(f.scope, tx => tx.resolver())).resolves.toBe(true);
  expect(f.statements()[0]).toBe(transactionSetup);
  expect(f.lock.mock.calls[0][1]).toEqual([f.scope.actorAccountId, f.scope.tripId]);
  expect(f.statements().at(-1)).toBe("COMMIT");
});
it("uses one database clock after source verification when submitting a pending claim", async () => {
  const f = fixture();
  const input = { requestId: randomUUID(), inviteId: randomUUID(), requestedPersonId: randomUUID() };
  const expiresAt = "2026-12-05T00:00:00Z";
  let checkedAt = "2026-12-04T23:59:59Z";
  const methods: string[] = [];
  vi.mocked(f.lease.query).mockImplementation(async (sql, params) => {
    if (!sql.includes("trip_claim_resolution_state")) return { rows: [] };
    const method = String(params?.[0]);
    methods.push(method);
    const result = method === "clock" ? checkedAt : method === "receipt" || method === "request" ? null : true;
    return { rows: [{ result }] };
  });
  const authority = composeClaimResolutionPg(f.connection, {
    source: async () => {
      methods.push("source");
      return { fingerprint: "a".repeat(64), access: "READ", expiresAt };
    },
    finalize: vi.fn(),
  }, true)!;
  const preview = await authority.previewPendingClaim(f.scope, input);
  const command = {
    ...input, kind: "SUBMIT_PENDING_CLAIM" as const, operationId: randomUUID(),
    expectedRevision: null, expectedPreviewDigest: preview!.previewDigest, explicitConsent: true as const,
  };

  methods.length = 0;
  await expect(authority.submitPendingClaim(f.scope, command)).resolves.toMatchObject({
    status: "RECORDED", receipt: { acceptedAt: checkedAt, operationId: command.operationId },
  });
  expect(methods).toEqual(["receipt", "request", "source", "clock", "saveRequest", "saveReceipt"]);

  checkedAt = expiresAt;
  methods.length = 0;
  await expect(authority.submitPendingClaim(f.scope, { ...command, operationId: randomUUID() }))
    .resolves.toEqual({ status: "DENIED" });
  expect(methods).toEqual(["receipt", "request", "source", "clock"]);
});
it("rolls back a setup failure before locking the Trip or running work", async () => {
  const f = fixture();
  const work = vi.fn();
  vi.mocked(f.lease.query).mockRejectedValueOnce(Error("setup interrupted"));
  await expect(f.storage.atomic(f.scope, work)).rejects.toThrow("setup interrupted");
  expect(f.statements()).toEqual([transactionSetup, "ROLLBACK"]);
  expect(f.lock).not.toHaveBeenCalled();
  expect(work).not.toHaveBeenCalled();
});
it("rejects invalid scope before acquiring SQL", async () => {
  const f = fixture();
  await expect(f.storage.atomic({ ...f.scope, actorAccountId: "bad" }, tx => tx.resolver())).rejects.toThrow();
  expect(f.lease.query).not.toHaveBeenCalled();
});
it("does not turn malformed data or a missing result into authoritative absence", async () => {
  for (const result of [null, {}, "true"]) {
    const f = fixture(result);
    await expect(f.storage.atomic(f.scope, tx => tx.resolver())).rejects.toThrow();
    expect(f.statements()).not.toContain("COMMIT");
    expect(f.statements().at(-1)).toBe("ROLLBACK");
  }
});
it("rejects transaction methods after release without further SQL", async () => {
  const f = fixture();
  let escaped!: ClaimResolutionTransaction;
  await f.storage.atomic(f.scope, async tx => { escaped = tx; await tx.resolver(); });
  const count = f.statements().length;
  await expect(escaped.resolver()).rejects.toThrow("RELEASED");
  expect(f.statements()).toHaveLength(count);
});
it("never commits a caught method validation failure", async () => {
  const f = fixture("not boolean");
  await expect(f.storage.atomic(f.scope, async tx => { await tx.resolver().catch(() => {}); })).rejects.toThrow("UNFINISHED");
  expect(f.statements()).not.toContain("COMMIT");
});
it("retires unfinished work without issuing rollback alongside in-flight SQL", async () => {
  const f = fixture();
  let complete!: (v: { rows: { result: boolean }[] }) => void;
  vi.mocked(f.lease.query).mockImplementation(async sql => (sql.includes("trip_claim_resolution_state") || sql.includes("trip_member_claim_transaction"))
    ? new Promise(resolve => { complete = resolve; }) : { rows: [] });
  let unfinished!: Promise<boolean>;
  await expect(f.storage.atomic(f.scope, async tx => { unfinished = tx.resolver(); void unfinished.catch(() => {}); })).rejects.toThrow("UNFINISHED");
  expect(f.lease.retire).toHaveBeenCalledOnce();
  expect(f.statements()).not.toContain("COMMIT");
  expect(f.statements()).not.toContain("ROLLBACK");
  complete({ rows: [{ result: true }] });
  await expect(unfinished).rejects.toThrow();
});
it("preserves unknown COMMIT failures without rollback or re-execution", async () => {
  const f = fixture();
  const failure = Object.assign(Error("commit lost"), { code: "23505" });
  vi.mocked(f.lease.query).mockImplementation(async sql => {
    if (sql === "COMMIT") throw failure;
    return { rows: (sql.includes("trip_claim_resolution_state") || sql.includes("trip_member_claim_transaction")) ? [{ result: true }] : [] };
  });
  await expect(f.storage.atomic(f.scope, tx => tx.resolver())).rejects.toBe(failure);
  expect(f.lease.retire).toHaveBeenCalledOnce();
  expect(f.statements().filter(sql => (sql.includes("trip_claim_resolution_state") || sql.includes("trip_member_claim_transaction")))).toHaveLength(1);
  expect(f.statements()).not.toContain("ROLLBACK");
});
it.each(["before", "during"] as const)("runtime closure %s COMMIT never releases a current result", async when => {
  const f = fixture();
  let closed = false;
  const storage = createClaimResolutionPgStorage(f.connection, () => { if (closed) throw Error("RUNTIME_CLOSED"); });
  vi.mocked(f.lease.query).mockImplementation(async sql => {
    if (sql === "COMMIT") closed = true;
    return { rows: (sql.includes("trip_claim_resolution_state") || sql.includes("trip_member_claim_transaction")) ? [{ result: true }] : [] };
  });
  await expect(storage.atomic(f.scope, async tx => {
    const result = await tx.resolver();
    if (when === "before") closed = true;
    return result;
  })).rejects.toThrow("RUNTIME_CLOSED");
  if (when === "before") {
    expect(f.statements()).not.toContain("COMMIT"); expect(f.statements().at(-1)).toBe("ROLLBACK");
  } else {
    expect(f.lease.retire).toHaveBeenCalledOnce(); expect(f.statements()).not.toContain("ROLLBACK");
  }
});
it("retains foreign receipt collision metadata but rejects any foreign body", async () => {
  const operationId = randomUUID();
  const row = { version: 1, actor: randomUUID(), trip: randomUUID(), request: null, digest: "a".repeat(64), body: null };
  const f = fixture(row);
  await expect(f.storage.atomic(f.scope, tx => tx.receipt(operationId))).resolves.toEqual(row);
  const bad = fixture({ ...row, body: { secret: true } });
  await expect(bad.storage.atomic(bad.scope, tx => tx.receipt(operationId))).rejects.toThrow("FOREIGN_RECEIPT");
});
it("maps a proven pre-commit collision to typed CONFLICT through the authority", async () => {
  const f = fixture();
  vi.mocked(f.lease.query).mockImplementation(async sql => {
    if ((sql.includes("trip_claim_resolution_state") || sql.includes("trip_member_claim_transaction"))) throw Object.assign(Error("collision"), { code: "23505" });
    return { rows: [] };
  });
  const authority = composeClaimResolutionPg(f.connection, { source: vi.fn(), finalize: vi.fn() }, true)!;
  await expect(authority.resolveClaimRequest(f.scope, {
    kind: "RESOLVE_CLAIM_REQUEST", operationId: randomUUID(), requestId: randomUUID(),
    expectedRevision: 1, decision: { kind: "REJECT" },
  })).resolves.toEqual({ status: "CONFLICT", currentRevision: null });
  expect(f.statements().at(-1)).toBe("ROLLBACK");
});
it("fences owning-effects SQL after transaction release", async () => {
  const f = fixture();
  let escaped!: CorePgLease;
  await f.storage.atomic(f.scope, async tx => { escaped = tx.lease; await tx.resolver(); });
  const count = f.statements().length;
  await expect(escaped.query("SELECT 1")).rejects.toThrow("UNAVAILABLE");
  expect(f.statements()).toHaveLength(count);
});
it("rejects parallel owning-effects SQL and never commits a poisoned transaction", async () => {
  const f = fixture();
  await expect(f.storage.atomic(f.scope, async tx => {
    await Promise.allSettled([tx.lease.query("SELECT 1"), tx.lease.query("SELECT 2")]);
  })).rejects.toThrow("UNFINISHED");
  expect(f.statements()).not.toContain("COMMIT");
});
it("recovers only the original receipt; absence is unconfirmed and SQL errors stay failures", async () => {
  const f = fixture(null);
  const authority = composeClaimResolutionPg(f.connection, { source: vi.fn(), finalize: vi.fn() }, true)!;
  const original = { operationId: randomUUID(), requestId: randomUUID(), intentDigest: "a".repeat(64) };
  await expect(authority.recoverOperation(f.scope, original)).resolves.toEqual({ status: "ABSENT_UNCONFIRMED" });
  expect(vi.mocked(f.lease.query).mock.calls.filter(([, args]) => args?.[0] === "receipt").map(([, args]) => args))
    .toEqual([["receipt", f.scope.actorAccountId, f.scope.tripId, JSON.stringify({ operationId: original.operationId })]]);
  vi.mocked(f.lease.query).mockRejectedValueOnce(Error("database unavailable"));
  await expect(authority.recoverOperation(f.scope, original)).rejects.toThrow();
});
it("runs the fixed directed-origin verifier on the caller's bounded transaction", async () => {
  const fact = { fingerprint: "b".repeat(64), access: "READ", expiresAt: "2026-11-16T00:00:00Z" };
  const f = fixture(fact);
  const input = { requestId: randomUUID(), inviteId: randomUUID(), requestedPersonId: randomUUID() };
  await expect(f.storage.atomic(f.scope, tx => readClaimResolutionDirectedOriginOnTransaction(tx, f.scope, input))).resolves.toEqual(fact);
  expect(f.statements().filter(sql => sql === transactionSetup)).toHaveLength(1);
  expect(f.statements().at(-1)).toBe("COMMIT");
  expect(vi.mocked(f.lease.query).mock.calls.find(([sql]) => sql.includes("'directedOrigin'"))?.[1])
    .toEqual([f.scope.actorAccountId, f.scope.tripId, JSON.stringify(input)]);
});
it("rejects missing RPC rows instead of returning not-found", async () => {
  const f = fixture();
  vi.mocked(f.lease.query).mockResolvedValue({ rows: [] });
  await expect(f.storage.atomic(f.scope, tx => tx.request(randomUUID()))).rejects.toThrow("RESULT_MISSING");
  expect(f.statements()).not.toContain("COMMIT");
});
it.each([
  { resolver: true, policy: true, actions: 4 },
  { resolver: false, policy: true, actions: 0 },
  { resolver: true, policy: false, actions: 0 },
])("maps atomic request eligibility without inferring resolver rights: %j", async ({ resolver, policy, actions }) => {
  const f = fixture(), requestId = randomUUID(), personId = randomUUID();
  const row = { inviteId: randomUUID(), sourceFingerprint: "a".repeat(64), snapshot: {
    requestId, tripId: f.scope.tripId, claimantAccountId: f.scope.actorAccountId,
    originalPersonId: personId, revision: 1, state: "PENDING_REVIEW", proposal: { kind: "EXISTING_PERSON", personId },
    proposalRevision: 1, proposalOperationId: randomUUID(), proposedByAccountId: randomUUID(),
    proposalDigest: "b".repeat(64), proposedAccess: "READ",
    consent: { state: "RECORDED", proposalDigest: "b".repeat(64), operationId: randomUUID() },
    provisionalGrant: null, expiresAt: "2026-11-22T00:00:00Z",
  } };
  vi.mocked(f.lease.query).mockImplementation(async (sql, args) => ({ rows: [{ result:
    sql.includes("'decisionFacts'") ? { sourceCurrent: true, proposalPreview: { personId, displayName: "Trip public label" } }
      : sql.includes("'writeAllowed'") ? policy : args?.[0] === "request" ? row
      : sql.includes("trip_member_claim_transaction") ? resolver : args?.[0] === "clock" ? "2026-11-15T00:00:00Z" : true,
  }] }));
  const authority = composeClaimResolutionPg(f.connection, { source: vi.fn(), finalize: vi.fn() }, true)!;
  const view = await authority.readRequestView({ ...f.scope }, requestId);
  expect(view).toMatchObject({ accountId: f.scope.actorAccountId, tripId: f.scope.tripId,
    requestId, snapshot: { revision: 1 }, canConsent: false,
    proposalPreview: { personId, displayName: "Trip public label" } });
  expect(view?.eligibleActions).toHaveLength(actions);
  expect(f.statements().filter(sql => sql === transactionSetup)).toHaveLength(1);
  expect(f.statements().at(-1)).toBe("COMMIT");
});
it("treats a v3 invite receipt as an occupied operation, never absent or a Claim receipt", async () => {
  const f = fixture();
  const receipt = { version: 3, actor: f.scope.actorAccountId, trip: f.scope.tripId,
    request: null, digest: "a".repeat(64), body: null };
  vi.mocked(f.lease.query).mockImplementation(async sql => ({ rows: (sql.includes("trip_claim_resolution_state") || sql.includes("trip_member_claim_transaction")) ? [{ result: receipt }] : [] }));
  const authority = composeClaimResolutionPg(f.connection, { source: vi.fn(), finalize: vi.fn() }, true)!;
  const command = { kind: "RESOLVE_CLAIM_REQUEST" as const, requestId: randomUUID(), operationId: randomUUID(),
    expectedRevision: 1, decision: { kind: "REJECT" as const } };
  await expect(authority.resolveClaimRequest(f.scope, command)).resolves.toEqual({ status: "CONFLICT", currentRevision: null });
  await expect(authority.recoverOperation(f.scope, { operationId: command.operationId, requestId: command.requestId, intentDigest: "b".repeat(64) }))
    .resolves.toEqual({ status: "CONFLICT" });
  receipt.body = {} as never;
  await expect(f.storage.atomic(f.scope, tx => tx.receipt(command.operationId))).rejects.toThrow("FOREIGN_RECEIPT_BODY");
});
it("maps pending index from the original Submit operation on one transaction", async () => {
  const f = fixture(), initialSubmitOperationId = randomUUID();
  const entry = { requestId: randomUUID(), inviteId: randomUUID(), initialSubmitOperationId,
    claimantAccountId: randomUUID(), originalPersonId: randomUUID(), revision: 3,
    state: "AWAITING_CONSENT", expiresAt: "2026-11-22T00:00:00Z" };
  vi.mocked(f.lease.query).mockImplementation(async sql => ({ rows: sql.includes("'pendingIndex'")
    ? [{ result: { requests: [entry], nextRequestId: null } }] : [] }));
  const authority = composeClaimResolutionPg(f.connection, { source: vi.fn(), finalize: vi.fn() }, true)!;
  const value = await authority.listRequests(f.scope, null);
  expect(value).toMatchObject({ accountId: f.scope.actorAccountId, tripId: f.scope.tripId,
    entries: [{ requestId: entry.requestId, initialOperationId: initialSubmitOperationId, revision: 3 }], nextRequestId: null });
  expect(value?.entries[0]).not.toHaveProperty("initialSubmitOperationId");
  expect(f.statements().filter(sql => sql === transactionSetup)).toHaveLength(1);
  expect(f.statements().at(-1)).toBe("COMMIT");
});
it("preserves unauthorized pending index as null and missing data as failure", async () => {
  const f = fixture(null);
  const authority = composeClaimResolutionPg(f.connection, { source: vi.fn(), finalize: vi.fn() }, true)!;
  await expect(authority.listRequests(f.scope, null)).resolves.toBeNull();
  vi.mocked(f.lease.query).mockImplementation(async () => ({ rows: [] }));
  await expect(authority.listRequests(f.scope, null)).rejects.toThrow("INDEX_UNAVAILABLE");
});
it("composes initial General Persons on the same bounded lease without promoting absent or foreign source", async () => {
  const f = fixture(), input = { requestId: randomUUID(), inviteId: randomUUID(), afterPersonId: null };
  const value = { version: 1, accountId: f.scope.actorAccountId, tripId: f.scope.tripId, requestId: input.requestId, inviteId: input.inviteId,
    expiresAt: "2026-11-23T00:00:00Z", tripName: "Synthetic Trip", persons: [], nextPersonId: null };
  vi.mocked(f.lease.query).mockImplementation(async sql => ({ rows: sql.includes("generalInitialPersons") ? [{ result: value }] : [] }));
  await expect(composeClaimOriginPg(f.connection, true)!.initialPersons!(f.scope, input)).resolves.toEqual(value);
  expect(f.statements().at(-1)).toBe("COMMIT");
  vi.mocked(f.lease.query).mockImplementation(async sql => ({ rows: sql.includes("generalInitialPersons") ? [{ result: { ...value, requestId: randomUUID() } }] : [] }));
  await expect(composeClaimOriginPg(f.connection, true)!.initialPersons!(f.scope, input)).rejects.toThrow("BINDING");
  expect(f.statements().at(-1)).toBe("ROLLBACK");
});
it.each(["23505", "42501"])("classifies only pre-COMMIT General issuer %s as no-mutation", async code => {
  const f = fixture(); expect(composeGeneralInvitePg(f.connection)).toBeUndefined();
  const input = { operationId: randomUUID(), expiresAt: null, maxUses: 1 };
  vi.mocked(f.lease.query).mockImplementation(async sql => {
    if (sql.includes("trip_claim_general_invite_issue")) throw Object.assign(Error("denied"), { code });
    return { rows: [] };
  });
  await expect(composeGeneralInvitePg(f.connection, true)!.issue(f.scope, input)).resolves.toEqual({ status: code === "23505" ? "CONFLICT" : "DENIED" });
  expect(f.statements().at(-1)).toBe("ROLLBACK"); expect(f.statements()).not.toContain("COMMIT");
});
it("does not reinterpret a General COMMIT permission-shaped failure as a safe denial", async () => {
  const f = fixture(), input = { operationId: randomUUID(), expiresAt: null, maxUses: 1 };
  const value = { receiptVersion: 3, operationId: input.operationId, actorAccountId: f.scope.actorAccountId, tripId: f.scope.tripId,
    inviteId: randomUUID(), intentDigest: "a".repeat(64), sourceFingerprint: "b".repeat(64), purpose: "PERSON_CLAIM", outcome: "GENERAL_INVITE_ISSUED",
    expiresAt: "2026-11-23T00:00:00Z", maxUses: 1, acceptedAt: "2026-11-16T00:00:00Z" };
  const failure = Object.assign(Error("lost COMMIT"), { code: "42501" });
  vi.mocked(f.lease.query).mockImplementation(async sql => {
    if (sql === "COMMIT") throw failure;
    return { rows: sql.includes("trip_claim_general_invite_issue") ? [{ result: value }] : [] };
  });
  await expect(composeGeneralInvitePg(f.connection, true)!.issue(f.scope, input)).rejects.toBe(failure);
  expect(f.lease.retire).toHaveBeenCalledOnce(); expect(f.statements()).not.toContain("ROLLBACK");
});
it("reads request-bound CreateNew provenance through the same lease with current Organizer identity", async () => {
  const f = fixture(), requestId = randomUUID(), value = { version: 1, actorAccountId: f.scope.actorAccountId, tripId: f.scope.tripId,
    requestId, requestRevision: 3, tripCreateOperationId: randomUUID() };
  vi.mocked(f.lease.query).mockImplementation(async sql => ({ rows: sql.includes("createPersonContext") ? [{ result: value }] : [] }));
  const authority = composeClaimResolutionPg(f.connection, { source: vi.fn(), finalize: vi.fn() }, true)!;
  await expect(authority.readCreatePersonContext(f.scope, requestId)).resolves.toEqual(value);
  expect(f.statements().at(-1)).toBe("COMMIT");
  vi.mocked(f.lease.query).mockImplementation(async sql => ({ rows: sql.includes("createPersonContext") ? [{ result: { ...value, actorAccountId: randomUUID() } }] : [] }));
  await expect(authority.readCreatePersonContext(f.scope, requestId)).rejects.toThrow();
  expect(f.statements().at(-1)).toBe("ROLLBACK");
});

it("binds the normal scope and locks Trip before the first state/request read; lock failure stops all state SQL", async () => {
  const f = fixture();
  await f.storage.atomic(f.scope, tx => tx.resolver());
  expect(f.lock).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("AS MATERIALIZED"),
    [f.scope.actorAccountId, f.scope.tripId]);
  const resolverIndex = vi.mocked(f.lease.query).mock.calls.findIndex(([sql]) => sql.includes("'organizer'"));
  expect(f.lock.mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(f.lease.query).mock.invocationCallOrder[resolverIndex]);
  const bad = fixture();
  bad.lock.mockRejectedValueOnce(Error("ROLE_LOCK_UNAVAILABLE"));
  await expect(bad.storage.atomic(bad.scope, tx => tx.resolver())).rejects.toThrow("ROLE_LOCK_UNAVAILABLE");
  expect(bad.statements().some(sql => sql.includes("trip_claim_resolution_state") || sql.includes("'organizer'"))).toBe(false);
  expect(bad.statements().at(-1)).toBe("ROLLBACK");
});

it("finishes a new directed Account consent in the original revision and negotiates legacy preview separately", async () => {
  const f = fixture();
  const selection = { requestId: randomUUID(), inviteId: randomUUID(), requestedPersonId: randomUUID() };
  const now = "2026-12-07T06:00:00Z";
  const events: string[] = [];
  let sourceEligible = true;
  const summary = { inviterName: "Owner", destination: "Nelson", startDate: "2026-12-10", endDate: "2026-12-12" };
  vi.mocked(f.lease.query).mockImplementation(async (sql, args) => {
    if (!sql.includes("trip_claim_resolution_state")) return { rows: [] };
    const method = String(args?.[0]);
    events.push(method);
    if (method === "saveRequest") {
      expect(JSON.parse(String(args?.[3])).row.snapshot.state).toBe("PENDING_REVIEW");
    }
    return { rows: [{ result: method === "clock" ? now : method === "receipt" || method === "request" ? null : true }] };
  });
  const finalize = vi.fn(async (_tx, _scope, row) => {
    events.push("finalize");
    expect(row.snapshot.state).toBe("LINKED");
    return { linkedPersonId: selection.requestedPersonId, personCreateReceipt: null };
  });
  const authority = composeClaimResolutionPg(f.connection, {
    source: async () => ({
      fingerprint: "a".repeat(64), access: "READ", expiresAt: "2026-12-10T00:00:00Z",
      ...(sourceEligible ? { acceptDirectedAccount: true as const, directedAccountSummary: summary } : {}),
    }),
    finalize,
    issueProvisional: vi.fn(() => { throw Error("DIRECT_ACCEPT_NEVER_CREATES_A_PROVISIONAL_GRANT"); }),
  }, true)!;
  const legacy = await authority.previewPendingClaim(f.scope, selection);
  expect(legacy).not.toHaveProperty("acceptDirectedAccount");
  expect(legacy).not.toHaveProperty("directedAccountSummary");
  const preview = await authority.previewPendingClaim(f.scope, { ...selection, acceptDirectedAccount: true });
  expect(preview).toMatchObject({ acceptDirectedAccount: true, directedAccountSummary: summary });
  expect(preview?.previewDigest).not.toBe(legacy?.previewDigest);
  const command = { ...selection, kind: "SUBMIT_PENDING_CLAIM" as const, operationId: randomUUID(),
    acceptDirectedAccount: true as const, explicitConsent: true as const, expectedRevision: null,
    expectedPreviewDigest: preview!.previewDigest };

  events.length = 0;
  await expect(authority.submitPendingClaim(f.scope, command)).resolves.toMatchObject({
    status: "RECORDED", receipt: { outcome: "LINKED", beforeRevision: null, afterRevision: 1,
      effects: { linkedPersonId: selection.requestedPersonId, personCreateReceipt: null, provisionalRevocation: null } },
  });
  expect(events).toEqual(["receipt", "request", "clock", "saveRequest", "finalize", "saveReceipt"]);
  expect(f.statements().at(-1)).toBe("COMMIT");

  sourceEligible = false;
  await expect(authority.submitPendingClaim(f.scope, command)).resolves.toEqual({ status: "DENIED" });
  expect(finalize).toHaveBeenCalledTimes(1);
});

it("binds directed join results to the authorized Trip and page", async () => {
  const f = fixture();
  const requestId = randomUUID();
  const requests = [{ requestId, personId: randomUUID(), travelerName: "Alex", joinedAt: "2026-12-07T06:00:00Z" }];
  vi.mocked(f.lease.query).mockResolvedValue({ rows: [{ result: { requests, nextRequestId: null } }] });
  const authority = composeClaimResolutionPg(f.connection, { source: vi.fn(), finalize: vi.fn() }, true)!;
  await expect(authority.listDirectedAccountJoins(f.scope, null)).resolves.toEqual({
    accountId: f.scope.actorAccountId, tripId: f.scope.tripId, requests, nextRequestId: null,
  });
  await expect(authority.listDirectedAccountJoins(f.scope, requestId)).rejects.toThrow("CLAIM_JOIN_INDEX_BINDING");
});
