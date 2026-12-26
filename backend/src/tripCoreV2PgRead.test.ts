import { projectPublicCoreCollection } from "../../mcp/publicCoreCollection";
import { normalBetaItemCommands, normalP1Commands, normalP2SparseCommands } from "./tripNormalP1Policy";
import { createHash, randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { coreDateBoundary } from "../../src/domain/trip/tripCoreV2Temporal";
import { coreDefaults, coreTableSchemas } from "../../src/domain/trip/tripCoreV2";
import {
  applyCoreCommand,
  emptyCoreGraph,
  type CoreActor,
} from "../../src/domain/trip/tripCoreV2Mutation";
import { createCorePgReader } from "./tripCoreV2PgRead";
import { createCorePgHttpConnection } from "./tripCoreV2PgHttpConnection";
import { validateCoreReadCollection } from "../../src/domain/trip/tripCoreV2Read";
import type { CorePgConnection, CorePgLease } from "./tripCoreV2PgStorage";
import { createTripDocumentOriginalRead } from "./tripDocumentOriginalRead";

function fixture() {
  const actor: CoreActor = {
    accountId: randomUUID(),
    tripId: randomUUID(),
    active: true,
    canManageShared: false,
    personId: null,
    personIds: [],
  };
  const bytes = Uint8Array.from([37, 80, 68, 70, 45, 49]);
  const hash = async (value: Uint8Array) =>
    createHash("sha256").update(value).digest("hex");
  const document = {
    ...Object.fromEntries(
      Object.keys(coreTableSchemas.trip_operational_documents.shape).map((key) => [
        key,
        null,
      ]),
    ),
    id: randomUUID(),
    trip_id: actor.tripId,
    revision: 1,
    owner_account_id: actor.accountId,
    visibility: "PRIVATE",
    hidden_at: null,
    created_at: "2026-10-14T00:00:00Z",
    updated_at: "2026-10-14T00:00:00Z",
    field_state: {},
    title: "Synthetic original",
    media_type: "application/pdf",
    byte_size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    custody: "AUTHORIZED_COPY",
    source_representation_id: null,
    storage_object_key: "private/internal/key",
    content_version: 1,
    custody_receipt_id: randomUUID(),
  };
  const graph = emptyCoreGraph();
  graph.trip_operational_documents = [document];
  const state = { epoch: randomUUID(), revision: 1, access_revision: 4 };
  const identity = {
    principal: "otr_trip_core_v2_gateway",
    role: "otr_trip_core_v2_gateway",
  };
  const gate = { runtime_enabled: true };
  const lease = {
    retire: vi.fn(),
    query: vi.fn(async (sql: string, _parameters?: readonly unknown[]) => {
      if (sql.startsWith("SELECT session_user AS principal,current_user AS role"))
        return { rows: [identity] };
      if (sql.startsWith("SELECT epoch, public.trip_core_finite_scope_allowed"))
        return { rows: [{ ...state, allowed: gate.runtime_enabled }] };
      if (sql.includes("trip_core_finite_scope_allowed"))
        return { rows: [{ allowed: gate.runtime_enabled }] };
      if (sql.includes("trip_core_lock_actor_scope")) return { rows: [{ actor }] };
      if (sql.includes("trip_core_activation_gate")) return { rows: [gate] };
      if (sql.includes("FROM public.trip_core_read_state")) return { rows: [state] };
      if (sql.includes('FROM public."trip_operational_documents"'))
        return {
          rows: graph.trip_operational_documents.map((fact) => ({
            core_table: "trip_operational_documents",
            fact,
          })),
        };
      if (sql.includes("trip_core_read_person_bindings"))
        return { rows: [{ bindings: [] }] };
      return { rows: [] };
    }),
  };
  const acquire = vi.fn();
  const connection: CorePgConnection = {
    async withLease(work) {
      acquire();
      return work(lease);
    },
  };
  const reader = createCorePgReader(connection, hash);
  const request = {
    actorAccountId: actor.accountId,
    tripId: actor.tripId,
    documentId: document.id,
    contentVersion: 1,
    sha256: document.sha256,
  };
  const retained = {
    ...request,
    custodyReceiptId: document.custody_receipt_id,
    byteSize: bytes.length,
    custody: "AUTHORIZED_COPY" as const,
    state: "BOUND" as const,
    right: "CURRENT_COPY_GRANT" as const,
    generation: "retention-1",
  };
  const ports = {
    currentAccess: reader.currentDocumentAccess,
    currentRetention: vi.fn(async () => retained),
    readRetained: vi.fn(async () => ({ ...retained, bytes })),
  };
  return {
    actor,
    graph,
    document,
    state,
    identity,
    gate,
    lease,
    connection,
    acquire,
    reader,
    request,
    ports,
  };
}

it.each([false, true])("reads Beta capabilities without the Trip graph (sustained=%s)", async (sustainedDev) => {
  const f = fixture();
  const trip = f.actor.tripId;
  const account = f.actor.accountId;
  const actor = { ...f.actor, canManageShared: true };
  let scopeChecks = 0;
  let denyFinalCheck = false;
  let statePresent = true;
  const gate = {
    runtime_enabled: true,
    enabled_commands: [...normalP1Commands],
    enabled_families: ["P1"],
    enabled_admission_modes: ["MANUAL"],
  };
  const scopeFunction = sustainedDev
    ? "trip_sustained_core_read_scope_allowed"
    : "trip_core_finite_scope_allowed";
  const gateSource = sustainedDev
    ? "trip_sustained_core_capabilities"
    : "trip_core_activation_gate";
  const query = vi.fn<CorePgLease["query"]>(async (sql) => {
    if (sql.startsWith("SELECT session_user")) return { rows: [f.identity] };
    if (sql.includes(scopeFunction)) {
      scopeChecks += 1;
      return { rows: [{ ...f.identity, allowed: scopeChecks !== 2 || !denyFinalCheck, actor }] };
    }
    if (sql.includes("trip_core_lock_actor_scope")) return { rows: [{ actor }] };
    if (sql.includes("FROM public.trip_core_read_state"))
      return { rows: statePresent ? [f.state] : [] };
    if (sql.includes("trip_core_item_lifecycle_states"))
      return { rows: [{ result: { tripState: "ARCHIVED", deletedItemIds: [] } }] };
    if (sql.includes(gateSource)) return { rows: [gate] };
    return { rows: [] };
  });
  const hash = vi.fn(async () => "unused");
  const reader = createCorePgReader(
    {
      async withLease(work) {
        return work({ ...f.lease, query });
      },
    },
    hash,
    undefined,
    { ...(sustainedDev ? { sustainedDev: true } : {}), betaLifecycle: true },
  );

  await expect(reader.betaCapabilityContext(account, trip)).resolves.toMatchObject({
    actorAccountId: account,
    tripId: trip,
    epoch: f.state.epoch,
    accessRevision: f.state.access_revision,
    state: "ARCHIVED",
    canManageTrip: true,
    families: ["P1"],
    commands: normalP1Commands,
  });
  expect(scopeChecks).toBe(2);
  expect(query.mock.calls.at(-1)?.[0]).toBe("COMMIT");
  expect(query.mock.calls.map(([sql]) => sql).join("\n")).not.toMatch(
    /SET LOCAL ROLE|UNION ALL|trip_core_read_person_bindings|trip_core_expense/,
  );
  expect(hash).not.toHaveBeenCalled();

  scopeChecks = 0;
  denyFinalCheck = true;
  await expect(reader.betaCapabilityContext(account, trip)).rejects.toThrow(
    "CORE_CAPABILITY_CLOSED",
  );
  expect(query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");

  statePresent = false;
  await expect(reader.betaCapabilityContext(account, trip)).rejects.toThrow(
    "CORE_READ_UNAVAILABLE",
  );
  expect(query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");
});

it("reads the complete roster and bound member command input without projecting the Trip graph", async () => {
  const f = fixture();
  const { accountId, tripId } = f.actor;
  const personId = randomUUID();
  const memberAccess = {
    actorAccountId: accountId,
    tripId,
    personId,
    targetAccountId: randomUUID(),
    canRemove: true,
    canSetOrganizer: false,
    coreReference: {
      epoch: f.state.epoch,
      revision: f.state.revision,
      accessRevision: f.state.access_revision,
    },
  };
  let scopeChecks = 0;
  let denyFinalScope = false;
  let scopedActor = f.actor;
  const query = vi.fn<CorePgLease["query"]>(async (sql) => {
    if (sql.includes("trip_sustained_core_read_scope_allowed")) {
      scopeChecks += 1;
      return { rows: [{ ...f.identity, allowed: !denyFinalScope || scopeChecks !== 2, actor: scopedActor }] };
    }
    if (sql.includes("trip_core_read_roster"))
      return { rows: [{ result: [{
        personId, tripId, ledgerMemberId: personId, ledgerTripId: tripId,
        authority: "JOURNEY_MEMBERS_A1", displayName: "Traveler",
        role: "organizer", participationActive: true, participationRevision: 2,
      }] }] };
    if (sql.includes("trip_core_member_access")) return { rows: [{ result: memberAccess }] };
    return f.lease.query(sql);
  });
  const authorize = vi.fn<NonNullable<Parameters<typeof createCorePgReader>[2]>["authorize"]>();
  const reader = createCorePgReader(
    { async withLease(work) { return work({ ...f.lease, query }); } },
    async (value) => createHash("sha256").update(value).digest("hex"),
    { authorize },
    { sustainedDev: true, betaLifecycle: true },
  );
  const normal = await reader.people(accountId, tripId);
  expect(normal).toMatchObject({
    actorAccountId: accountId, tripId, complete: true, memberMappingsComplete: true,
    people: [{ personId, ledgerMemberId: personId, role: "ORGANIZER" }],
  });
  expect(normal).not.toHaveProperty("actorRole");
  scopedActor = Object.assign({}, f.actor, { canManageShared: false, delegatedOrganizer: true });
  expect(await reader.people(accountId, tripId, undefined, true)).toEqual({
    ...normal,
    actorRole: {
      actorAccountId: accountId, tripId, personId: f.actor.personId,
      role: "ORGANIZER", epoch: f.state.epoch, accessRevision: f.state.access_revision,
    },
  });
  scopedActor = f.actor;
  expect(query.mock.calls.map(([sql]) => sql).join("\n")).not.toContain("trip_core_member_access");
  expect(await reader.people(accountId, tripId, personId)).toEqual({ ...normal, memberAccess });
  expect(query.mock.calls.map(([sql]) => sql).join("\n")).not.toMatch(
    /SET LOCAL ROLE|core_graph|trip_core_read_person_bindings|trip_core_expense/,
  );
  expect(authorize).not.toHaveBeenCalled();

  memberAccess.coreReference.accessRevision += 1;
  await expect(reader.people(accountId, tripId, personId)).rejects.toThrow("MEMBER_ACCESS_RESULT_BINDING");
  expect(query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");

  scopeChecks = 0;
  denyFinalScope = true;
  await expect(reader.people(accountId, tripId)).rejects.toThrow("CORE_CAPABILITY_CLOSED");
  expect(query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");
});

it("returns current internal ACL state only after the existing snapshot commits; collection remains original-disabled", async () => {
  const f = fixture();
  expect(f.acquire).not.toHaveBeenCalled();
  const access = await f.reader.currentDocumentAccess(f.request);
  expect(access).toMatchObject({ actor: f.actor, accessRevision: 4 });
  expect(access.graph.trip_operational_documents).toEqual([f.document]);
  const queries = f.lease.query.mock.calls.map(([sql]) => sql);
  expect(queries[0]).toMatch(/^BEGIN ISOLATION LEVEL REPEATABLE READ;/);
  expect(queries.at(-1)).toBe("COMMIT");
  expect(queries).toContain("SET LOCAL ROLE otr_trip_core_v2_writer");
  const collection = await f.reader.collection(f.actor.accountId, f.actor.tripId);
  expect(
    collection.pages
      .flatMap((page) => page.records)
      .some((row) => row.kind === "DOCUMENT"),
  ).toBe(false);
  await expect(
    createTripDocumentOriginalRead({
      currentAccess: f.reader.currentDocumentAccess,
    }).read(f.actor.accountId, f.request),
  ).resolves.toEqual({ status: "UNAVAILABLE" });
});

it("composes with independent custody and rejects access-revision drift after byte acquisition", async () => {
  const f = fixture();
  const read = createTripDocumentOriginalRead(f.ports);
  expect((await read.read(f.actor.accountId, f.request)).status).toBe("AVAILABLE");
  f.ports.readRetained.mockImplementationOnce(async () => {
    f.state.access_revision++;
    return {
      ...(await f.ports.currentRetention()),
      bytes: Uint8Array.from([37, 80, 68, 70, 45, 49]),
    };
  });
  await expect(read.read(f.actor.accountId, f.request)).resolves.toEqual({
    status: "UNAVAILABLE",
  });
});

it("denies a different private-document owner before invoking custody", async () => {
  const f = fixture();
  f.document.owner_account_id = randomUUID();
  await expect(
    createTripDocumentOriginalRead(f.ports).read(f.actor.accountId, f.request),
  ).resolves.toEqual({ status: "UNAVAILABLE" });
  expect(f.ports.currentRetention).not.toHaveBeenCalled();
  expect(f.ports.readRetained).not.toHaveBeenCalled();
});

it.each(["principal", "gate", "actor", "scope", "revision", "graph"])(
  "preserves the snapshot's %s rejection and rollback",
  async (reason) => {
    const f = fixture();
    if (reason === "principal") f.identity.principal = "service_role";
    if (reason === "gate") f.gate.runtime_enabled = false;
    if (reason === "actor") f.actor.active = false;
    if (reason === "scope") f.actor.tripId = randomUUID();
    if (reason === "revision") f.state.access_revision = 0;
    if (reason === "graph") f.document.trip_id = randomUUID();
    await expect(f.reader.currentDocumentAccess(f.request)).rejects.toThrow();
    expect(f.lease.query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");
    expect(f.lease.query.mock.calls.some(([sql]) => sql === "COMMIT")).toBe(false);
  },
);

it("rejects malformed account scope before a lease and retires when rollback fails", async () => {
  const f = fixture();
  await expect(
    f.reader.currentDocumentAccess({ ...f.request, actorAccountId: "invalid" }),
  ).rejects.toThrow();
  expect(f.acquire).not.toHaveBeenCalled();
  f.gate.runtime_enabled = false;
  const query = f.lease.query.getMockImplementation()!;
  f.lease.query.mockImplementation(async (sql) => {
    if (sql === "ROLLBACK") throw new Error("synthetic rollback unavailable");
    return query(sql);
  });
  await expect(f.reader.currentDocumentAccess(f.request)).rejects.toThrow(
    "CORE_CAPABILITY_CLOSED",
  );
  expect(f.lease.retire).toHaveBeenCalledOnce();
});

it("finite capabilities require current linked actor and owning read state, never listing alone", async () => {
  const f = fixture();
  expect(
    (await f.reader.capabilities(f.actor.accountId, f.actor.tripId)).activationState,
  ).toBe("CLOSED");
  f.actor.personId = randomUUID();
  const c = await f.reader.capabilities(f.actor.accountId, f.actor.tripId);
  expect(c.activationState).toBe("ENABLED");
  expect(c.enabledCommands).toEqual(["CREATE_ITEM"]);
  expect(c.enabledFamilies).toEqual(["P1", "P3"]);
  expect(c.enabledAdmissionModes).toEqual(["MANUAL"]);
  expect(c.operationalCustodyAvailable).toBe(false);
  f.actor.active = false;
  expect(
    (await f.reader.capabilities(f.actor.accountId, f.actor.tripId)).activationState,
  ).toBe("CLOSED");
});
it("checks current scope again after locking the actor and closes before reading capabilities", async () => {
  const f = fixture();
  f.actor.personId = randomUUID();
  const query = f.lease.query.getMockImplementation()!;
  f.lease.query.mockImplementation(async (sql, params) => {
    if (sql.startsWith("SELECT epoch, public.trip_core_finite_scope_allowed"))
      return { rows: [{ epoch: randomUUID(), allowed: false }] };
    return query(sql, params);
  });
  const caps = await f.reader.capabilities(f.actor.accountId, f.actor.tripId);
  expect(caps.activationState).toBe("CLOSED");
  expect(caps.enabledCommands).toEqual([]);
  expect(f.lease.query.mock.calls.map(([sql]) => sql)).toEqual([
    "BEGIN ISOLATION LEVEL REPEATABLE READ",
    expect.stringContaining("session_user AS principal"),
    expect.stringContaining("SELECT public.trip_core_finite_scope_allowed"),
    expect.stringContaining("trip_core_lock_actor_scope"),
    expect.stringContaining("SELECT epoch, public.trip_core_finite_scope_allowed"),
    "COMMIT",
  ]);
});

it("advertises only the isolated Native Manual subset and closes on profile drift", async () => {
  const f = fixture();
  f.actor.personId = randomUUID();
  const base = f.lease.query.getMockImplementation()!;
  const gate = {
    runtime_enabled: true,
    enabled_commands: [...normalBetaItemCommands, "CREATE_DOCUMENT_METADATA", "RECONCILE_ITEM_DOCUMENTS"],
    enabled_families: ["P1", "P2", "P3", "P4", "P5", "P6"],
    enabled_admission_modes: ["MANUAL", "IMPORT"],
  };
  f.lease.query.mockImplementation(async (sql, params) => {
    if (sql.includes("trip_sustained_core_read_scope_allowed"))
      return base(sql.replaceAll("trip_sustained_core_read_scope_allowed", "trip_core_finite_scope_allowed"), params);
    if (sql.includes("trip_sustained_core_capabilities")) return { rows: [gate] };
    return base(sql, params);
  });
  const reader = createCorePgReader(f.connection, async (bytes) => createHash("sha256").update(bytes).digest("hex"),
    undefined, { sustainedDev: true, candidateNativeManual: true });
  const capabilities = () => reader.capabilities(f.actor.accountId, f.actor.tripId);
  expect((await capabilities()).enabledCommands).toEqual([
    ...normalP2SparseCommands, "CREATE_DOCUMENT_METADATA", "RECONCILE_ITEM_DOCUMENTS",
  ]);
  gate.enabled_commands.push("UNKNOWN");
  expect(await capabilities()).toMatchObject({ activationState: "CLOSED", enabledCommands: [] });
});

it("expired read scope rejects before graph access and leaves cached data untouched", async () => {
  const f = fixture();
  f.gate.runtime_enabled = false;
  await expect(f.reader.collection(f.actor.accountId, f.actor.tripId)).rejects.toThrow(
    "CORE_CAPABILITY_CLOSED",
  );
  expect(f.lease.query.mock.calls.some(([q]) => q.includes("to_jsonb(facts)"))).toBe(
    false,
  );
});

it.each(["P2", "P3", "P4", "P5", "P6"] as const)(
  "advertises the exact %s reviewed window without granting Manual or other family edits",
  async (family) => {
    const f = fixture();
    f.actor.personId = randomUUID();
    const base = f.lease.query.getMockImplementation()!;
    f.lease.query.mockImplementation(async (sql) => {
      if (sql.includes("trip_sustained_import_p1_capabilities"))
        return {
          rows: [
            {
              runtime_enabled: true,
              enabled_commands: [
                family === "P2" ? "CREATE_SPARSE_FLIGHT" : "CREATE_ITEM",
              ],
              enabled_families: [family],
              enabled_admission_modes: ["REVIEWED_SOURCE"],
            },
          ],
        } as any;
      return base(sql);
    });
    const reader = createCorePgReader(
      f.connection,
      async (value) => createHash("sha256").update(value).digest("hex"),
      undefined,
      { sustainedDev: true, reviewedP1: true },
    );
    const c = await reader.capabilities(f.actor.accountId, f.actor.tripId);
    expect(c.enabledCommands).toEqual([
      family === "P2" ? "CREATE_SPARSE_FLIGHT" : "CREATE_ITEM",
    ]);
    expect(c.enabledFamilies).toEqual([family]);
    expect(c.enabledAdmissionModes).toEqual(["REVIEWED_SOURCE"]);
    expect(c.sourceEvidenceAvailable).toBe(true);
  },
);

it("binds Source capability reads to one transaction-local operation and validates before acquiring", async () => {
  const f = fixture(),
    operation = randomUUID();
  f.actor.personId = randomUUID();
  const base = f.lease.query.getMockImplementation()!;
  let selected = "";
  const query = vi.fn(async (sql: string, values?: readonly unknown[]) => {
    if (sql.includes("set_config('otr.core.operation'")) {
      selected = String(values?.[3] ?? "");
      return base(sql, values);
    }
    if (sql.includes("trip_sustained_import_p1_capabilities"))
      return {
        rows: [
          {
            runtime_enabled: selected === operation,
            enabled_commands: ["CREATE_ITEM"],
            enabled_families: ["P1"],
            enabled_admission_modes: ["REVIEWED_SOURCE"],
          },
        ],
      };
    return base(sql);
  });
  const acquire = vi.fn(async (work: any) => {
    selected = "";
    return work({ ...f.lease, query });
  });
  const reader = createCorePgReader(
    { withLease: acquire },
    async (v) => createHash("sha256").update(v).digest("hex"),
    undefined,
    { sustainedDev: true, reviewedP1: true },
  );
  expect(
    (await reader.capabilities(f.actor.accountId, f.actor.tripId, operation))
      .sourceEvidenceAvailable,
  ).toBe(true);
  expect(
    (await reader.capabilities(f.actor.accountId, f.actor.tripId, randomUUID()))
      .sourceEvidenceAvailable,
  ).toBe(false);
  expect(
    (await reader.capabilities(f.actor.accountId, f.actor.tripId))
      .sourceEvidenceAvailable,
  ).toBe(false);
  const calls = acquire.mock.calls.length;
  await expect(
    reader.capabilities(f.actor.accountId, f.actor.tripId, "bad"),
  ).rejects.toThrow();
  expect(acquire).toHaveBeenCalledTimes(calls);
});

function memberReadFixture() {
  const f = fixture();
  f.actor.personId = randomUUID();
  f.actor.personIds = [f.actor.personId];
  f.gate.runtime_enabled = false; // Existing write/finite qualification stays closed.
  const scope = { allowed: true };
  const base = f.lease.query.getMockImplementation()!;
  f.lease.query.mockImplementation(async (sql) => {
    if (sql.includes("trip_sustained_core_read_scope_allowed"))
      return { rows: [{ ...f.identity, allowed: scope.allowed, actor: f.actor }] } as any;
    if (sql.includes("to_jsonb(facts)"))
      return {
        rows: Object.entries(f.graph).flatMap(([table, rows]) =>
          rows.map((fact) => ({ core_table: table, fact })),
        ),
      } as any;
    return base(sql);
  });
  const reader = createCorePgReader(
    f.connection,
    async (bytes) => createHash("sha256").update(bytes).digest("hex"),
    undefined,
    { sustainedDev: true },
  );
  return { ...f, reader, scope };
}

it("keeps a retained itinerary item in the collection without assigning an owner", async () => {
  const f = memberReadFixture();
  const previous = { ...f.actor, accountId: randomUUID(), canManageShared: true };
  for (const visibility of ["GROUP", "SELECTED_PERSONS", "PRIVATE"] as const) {
    const id = randomUUID();
    const result = applyCoreCommand(
      f.graph,
      {
        contractVersion: 2,
        intentVersion: 2,
        operationId: randomUUID(),
        tripId: previous.tripId,
        command: "CREATE_ITEM",
        target: { kind: "ITEM", id },
        baseVector: [{ kind: "ITEM", id, revision: null }],
        admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
        payload: {
          family: "P1",
          core: { title: visibility },
          schedule: { start: coreDateBoundary("2026-12-14") },
          ...coreDefaults("organizer"),
          acl: { visibility, people: visibility === "SELECTED_PERSONS" ? f.actor.personIds : [] },
        },
      },
      previous,
      "2026-12-14T00:00:00Z",
    );
    Object.assign(f.graph, result.graph);
  }
  for (const row of f.graph.itinerary_events) row.owner_account_id = null;
  const collection = await f.reader.collection(f.actor.accountId, f.actor.tripId);
  const verified = await validateCoreReadCollection(
    collection.manifest, collection.pages, f.actor.accountId, f.actor.tripId,
    async (bytes) => createHash("sha256").update(bytes).digest("hex"),
  );
  expect(verified.graph.itinerary_events).toHaveLength(2);
  expect(verified.graph.itinerary_events).toEqual(expect.arrayContaining([
    expect.objectContaining({ title: "GROUP", owner_account_id: "00000000-0000-0000-0000-000000000000" }),
    expect.objectContaining({ title: "SELECTED_PERSONS", owner_account_id: "00000000-0000-0000-0000-000000000000" }),
  ]));
});

it.each(["valid", "final scope denied", "foreign expense relation"] as const)(
  "reads sustained Beta metadata through one gateway round trip (%s)",
  async (scenario) => {
    const f = memberReadFixture();
    const base = f.lease.query.getMockImplementation()!;
    const actor = f.actor.accountId;
    const trip = f.actor.tripId;
    let scopeChecks = 0;
    const expense = randomUUID();
    const metadata = {
      expense_relations: {
        links: scenario === "foreign expense relation" ? [{
          id: randomUUID(),
          expense_id: expense,
          journey_id: randomUUID(),
          type: "ITINERARY_EVENT",
          target_id: randomUUID(),
          metadata: {},
          created_by: actor,
          created_at: "2026-12-04T00:00:00Z",
        }] : [],
        authorizedExpenseIds: [expense],
      },
      states: { tripState: "ACTIVE", deletedItemIds: [] },
      bindings: [{
        person_id: f.actor.personId,
        account_id: actor,
        active: true,
        participating: true,
        revision: 1,
      }],
    };
    const query = vi.fn<CorePgLease["query"]>(async (sql, parameters) => {
      if (sql.includes("trip_sustained_core_read_scope_allowed") && ++scopeChecks === 2 && scenario === "final scope denied")
        return { rows: [{ allowed: false }] };
      if (sql.includes("WITH expenses AS MATERIALIZED"))
        return { rows: [metadata] };
      return base(sql, parameters);
    });
    const reader = createCorePgReader(
      { withLease: work => work({ ...f.lease, query }) },
      async bytes => createHash("sha256").update(bytes).digest("hex"),
      undefined, { sustainedDev: true, betaLifecycle: true },
    );
    const result = reader.collection(actor, trip);
    if (scenario === "valid")
      expect((await result).manifest).toMatchObject({
        actorAccountId: actor, tripId: trip, accessRevision: f.state.access_revision,
      });
    else
      await expect(result).rejects.toThrow(
        scenario === "final scope denied" ? "CORE_CAPABILITY_CLOSED" : "CROSS_TRIP_REFERENCE",
      );

    const calls = query.mock.calls;
    const contextReads = calls.filter(([sql]) =>
      /trip_core_read_expense_relations|trip_core_item_lifecycle_states|trip_core_read_person_bindings/.test(sql));
    expect(contextReads).toHaveLength(1);
    const [[statement, parameters]] = contextReads;
    expect(statement).toContain("FROM expenses");
    expect(statement).toContain("AS bindings FROM lifecycle");
    expect(parameters).toEqual([actor, trip]);
    expect(calls[calls.indexOf(contextReads[0]) - 1]?.[0]).toBe("SET LOCAL ROLE otr_trip_core_v2_gateway");
    expect(scopeChecks).toBe(scenario === "foreign expense relation" ? 1 : 2);
    expect(calls.at(-1)?.[0]).toBe(scenario === "valid" ? "COMMIT" : "ROLLBACK");
  },
);

it("sustained linked member reads GROUP items without gaining PRIVATE documents, Items or write capabilities", async () => {
  const f = memberReadFixture(),
    owner = { ...f.actor, accountId: randomUUID(), canManageShared: true };
  f.document.owner_account_id = owner.accountId;
  let group = "";
  for (const visibility of ["GROUP", "PRIVATE"]) {
    const id = randomUUID();
    if (visibility === "GROUP") group = id;
    const result = applyCoreCommand(
      f.graph,
      {
        contractVersion: 2,
        intentVersion: 2,
        operationId: randomUUID(),
        tripId: owner.tripId,
        command: "CREATE_ITEM",
        target: { kind: "ITEM", id },
        baseVector: [{ kind: "ITEM", id, revision: null }],
        admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
        payload: {
          family: "P1",
          core: { title: visibility },
          schedule: { start: coreDateBoundary("2026-11-04") },
          ...coreDefaults("organizer"),
          acl: { visibility, people: [] },
        },
      },
      owner,
      "2026-11-04T00:00:00Z",
    );
    Object.assign(f.graph, result.graph);
  }
  const records = (
    await f.reader.collection(f.actor.accountId, f.actor.tripId)
  ).pages.flatMap((p) => p.records);
  expect(records.filter((r) => r.kind === "ITEM").map((r) => r.id)).toEqual([group]);
  expect(records.some((r) => r.kind === "DOCUMENT")).toBe(false);
  const qualifiedReads = f.lease.query.mock.calls.filter(([sql]) =>
    sql.includes("trip_sustained_core_read_scope_allowed") || sql.includes("trip_core_lock_actor_scope"));
  expect(qualifiedReads).toHaveLength(2);
  expect(qualifiedReads[0]?.[0]).toContain("CASE WHEN allowed IS TRUE");
  expect(qualifiedReads[0]?.[0]).toContain("FROM identity");
  expect(qualifiedReads[0]?.[1]).toEqual([f.actor.accountId, f.actor.tripId, true, null]);
  expect(f.lease.query.mock.calls.filter(([sql]) => sql.includes("set_config('otr.core.actor'"))).toEqual([qualifiedReads[0]]);
  expect(qualifiedReads[1]?.[0]).toBe(
    "SELECT public.trip_sustained_core_read_scope_allowed($1::uuid,$2::uuid) AS allowed",
  );
  expect(
    (await f.reader.capabilities(f.actor.accountId, f.actor.tripId)).activationState,
  ).toBe("CLOSED");
});

it("rejects a sustained collection when the combined read binds no gateway identity", async () => {
  const f = memberReadFixture();
  const query = f.lease.query.getMockImplementation()!;
  f.lease.query.mockImplementation((sql, parameters) => sql.includes("checked AS MATERIALIZED")
    ? Promise.resolve({ rows: [] })
    : query(sql, parameters));
  await expect(f.reader.collection(f.actor.accountId, f.actor.tripId)).rejects.toThrow(
    "CORE_PRINCIPAL_UNAVAILABLE",
  );
  expect(f.lease.query.mock.calls.some(([sql]) => sql.includes("FROM public.trip_core_read_state"))).toBe(false);
  expect(f.lease.query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");
});

it("member read-only policy closure rejects before graph acquisition", async () => {
  const f = memberReadFixture();
  f.scope.allowed = false;
  await expect(f.reader.collection(f.actor.accountId, f.actor.tripId)).rejects.toThrow(
    "CORE_CAPABILITY_CLOSED",
  );
  expect(f.lease.query.mock.calls.some(([sql]) => sql.includes("to_jsonb(facts)"))).toBe(
    false,
  );
});

it("member read-only scope does not replace the current actor denial", async () => {
  const f = memberReadFixture();
  f.actor.active = false;
  await expect(f.reader.collection(f.actor.accountId, f.actor.tripId)).rejects.toThrow(
    "NOT_VISIBLE",
  );
  expect(f.lease.query.mock.calls.some(([sql]) => sql.includes("to_jsonb(facts)"))).toBe(
    false,
  );
});

it("rejects the wrong actor bound by the combined scope read", async () => {
  const f = memberReadFixture();
  const base = f.lease.query.getMockImplementation()!;
  f.lease.query.mockImplementation(async (sql) => {
    if (sql.includes("checked AS MATERIALIZED"))
      return { rows: [{ ...f.identity, allowed: true, actor: { ...f.actor, tripId: randomUUID() } }] };
    return base(sql);
  });
  await expect(f.reader.collection(f.actor.accountId, f.actor.tripId)).rejects.toThrow("CORE_PERSON_BINDING_INVALID");
  expect(f.lease.query.mock.calls.some(([sql]) => sql.includes("FROM public.trip_core_read_state"))).toBe(false);
  expect(f.lease.query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");
});

it("member read scope is requalified before returning a snapshot", async () => {
  const f = memberReadFixture(),
    base = f.lease.query.getMockImplementation()!;
  let reads = 0;
  f.lease.query.mockImplementation(async (sql) => {
    if (sql.includes("trip_sustained_core_read_scope_allowed"))
      return { rows: [{ ...f.identity, allowed: ++reads === 1, actor: f.actor }] } as any;
    return base(sql);
  });
  await expect(f.reader.collection(f.actor.accountId, f.actor.tripId)).rejects.toThrow(
    "CORE_CAPABILITY_CLOSED",
  );
  expect(reads).toBe(2);
  expect(f.lease.query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");
});
it("derives an authorized version through the same qualified collection snapshot, without claiming cheaper SQL", async () => {
  const f = fixture();
  const collection = await f.reader.collection(f.actor.accountId, f.actor.tripId);
  const collectionQueries = f.lease.query.mock.calls.length;
  f.lease.query.mockClear();
  const version = await f.reader.authorizedVersion(f.actor.accountId, f.actor.tripId);
  expect(version).toMatchObject({
    actorAccountId: f.actor.accountId,
    tripId: f.actor.tripId,
  });
  expect(Object.keys(version).sort()).toEqual([
    "actorAccountId",
    "token",
    "tripId",
    "version",
  ]);
  expect(f.lease.query.mock.calls.length).toBe(collectionQueries);
  expect(JSON.stringify(version).length).toBeLessThan(JSON.stringify(collection).length);
  f.gate.runtime_enabled = false;
  await expect(
    f.reader.authorizedVersion(f.actor.accountId, f.actor.tripId),
  ).rejects.toThrow("CORE_CAPABILITY_CLOSED");
});

it("sets identical read transaction budgets in one round trip before Actor or graph reads", async () => {
  const f = fixture();
  await f.reader.collection(f.actor.accountId, f.actor.tripId);
  const sql = f.lease.query.mock.calls.map(([text]) => text);
  expect(sql[0]).toBe("BEGIN ISOLATION LEVEL REPEATABLE READ; SET LOCAL statement_timeout='5000ms'; SET LOCAL lock_timeout='1000ms'; SET LOCAL TIME ZONE 'UTC'");
  expect(sql[1]).toContain("WHERE session_user='otr_trip_core_v2_gateway' AND current_user='otr_trip_core_v2_gateway'");
  expect(f.lease.query.mock.calls[1]?.[1]).toEqual([f.actor.accountId, f.actor.tripId, false, null]);
  expect(sql.at(-1)).toBe("COMMIT");
});

it("rolls back failed combined setup before exposing any Actor or graph", async () => {
  const f = fixture();
  const query = f.lease.query;
  f.lease.query.mockImplementation(async (sql) => {
    if (sql.includes("SET LOCAL statement_timeout")) throw Error("SETUP_FAILED");
    return { rows: [] };
  });
  await expect(f.reader.collection(f.actor.accountId, f.actor.tripId)).rejects.toThrow("SETUP_FAILED");
  expect(query.mock.calls.map(([sql]) => sql)).toEqual([
    "BEGIN ISOLATION LEVEL REPEATABLE READ; SET LOCAL statement_timeout='5000ms'; SET LOCAL lock_timeout='1000ms'; SET LOCAL TIME ZONE 'UTC'",
    "ROLLBACK",
  ]);
});

it("qualifies only the selected advisory Item under ordinary scope without lifecycle or write flags", async () => {
  const f = fixture();
  const itemId = randomUUID();
  const personId = randomUUID();
  const other = randomUUID();
  const row = {
    id: itemId,
    trip_id: f.actor.tripId,
    owner_account_id: other as string | null,
    visibility: "SELECTED_PERSONS",
    participation_mode: "WHOLE_GROUP",
    experience_family: "P2",
    semantic_revision: 3,
    selected: true,
  };
  const actor = { ...f.actor, personId, canManageShared: true };
  let lifecycle = { tripState: "ACTIVE", deletedItemIds: [] as string[] };
  let revoked = false;
  let setupFails = false;
  const query = vi.fn<CorePgLease["query"]>(async (sql) => {
    if (setupFails && sql.includes("SET LOCAL lock_timeout")) throw Error("SETUP_FAILED");
    if (sql.startsWith("SELECT session_user")) return { rows: [f.identity] };
    if (sql.includes("trip_core_item_lifecycle_states")) {
      if (revoked) throw Error("NOT_VISIBLE");
      return { rows: [{ result: lifecycle }] };
    }
    if (sql.includes("trip_core_lock_actor_scope")) return { rows: [{ actor }] };
    if (sql.includes("FROM public.itinerary_events i")) return { rows: [row] };
    return { rows: [] };
  });
  const reader = createCorePgReader(
    {
      async withLease(work) {
        return work({ ...f.lease, query });
      },
    },
    async () => "unused",
    undefined,
    { sustainedDev: true },
  );
  const check = (id?: string) =>
    reader.advisoryAccess(f.actor.accountId, f.actor.tripId, id);
  await expect(check()).resolves.toEqual({ item: null });
  expect(query).toHaveBeenCalledTimes(4);
  expect(query.mock.calls[0]?.[0]).toBe("BEGIN ISOLATION LEVEL REPEATABLE READ; SET LOCAL statement_timeout='5000ms'; SET LOCAL lock_timeout='1000ms'");
  expect(query.mock.calls[1]?.[1]).toEqual([f.actor.accountId, f.actor.tripId, true, null]);
  query.mockClear();
  await expect(check(itemId)).resolves.toEqual({ item: { family: "P2", revision: 3 } });
  expect(query).toHaveBeenCalledTimes(6);
  expect(query.mock.calls.map(([sql]) => sql).join("\n")).not.toMatch(
    /activation_gate|capabilities|SET LOCAL ROLE|UNION ALL/,
  );

  row.owner_account_id = null;
  await expect(check(itemId)).resolves.toEqual({ item: { family: "P2", revision: 3 } });
  row.visibility = "PRIVATE";
  await expect(check(itemId)).resolves.toEqual({ item: null });
  row.visibility = "SELECTED_PERSONS";
  row.selected = false;
  await expect(check(itemId)).resolves.toEqual({ item: null });
  row.selected = true;
  row.trip_id = other;
  await expect(check(itemId)).resolves.toEqual({ item: null });
  row.trip_id = f.actor.tripId;
  lifecycle = { tripState: "ACTIVE", deletedItemIds: [itemId] };
  await expect(check(itemId)).resolves.toEqual({ item: null });
  lifecycle = { tripState: "ARCHIVED", deletedItemIds: [] };
  await expect(check()).resolves.toBeNull();
  revoked = true;
  await expect(check(itemId)).resolves.toBeNull();
  expect(query).toHaveBeenLastCalledWith("ROLLBACK");
  query.mockClear();
  setupFails = true;
  await expect(check(itemId)).rejects.toThrow("SETUP_FAILED");
  expect(query).toHaveBeenCalledTimes(2);
  expect(query).toHaveBeenLastCalledWith("ROLLBACK");
});

function journeyReadFixture(mode: Parameters<typeof createCorePgReader>[3]) {
  const f = fixture();
  f.actor.personId = randomUUID();
  f.actor.personIds = [f.actor.personId];
  const memberIds = [randomUUID(), randomUUID()];
  for (const id of memberIds) {
    const result = applyCoreCommand(
      f.graph,
      {
        contractVersion: 2,
        intentVersion: 2,
        operationId: randomUUID(),
        tripId: f.actor.tripId,
        command: "CREATE_SPARSE_FLIGHT",
        target: { kind: "ITEM", id },
        baseVector: [{ kind: "ITEM", id, revision: null }],
        admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
        payload: {
          flightNumberLiteral: "NZ9001",
          departureDate: "2026-11-23",
          ...coreDefaults("member"),
        },
      },
      f.actor,
      "2026-11-21T00:00:00Z",
    );
    Object.assign(f.graph, result.graph);
  }
  const journey = {
    id: randomUUID(),
    trip_id: f.actor.tripId,
    revision: 1,
    owner_account_id: f.actor.accountId,
    visibility: "PRIVATE" as const,
    hidden_at: null,
    field_state: {},
    created_at: "2026-11-21T00:00:00Z",
    updated_at: "2026-11-21T00:00:00Z",
    member_item_ids: memberIds,
  };
  f.graph.trip_flight_journeys = [journey];
  const base = f.lease.query.getMockImplementation()!;
  f.lease.query.mockImplementation(async (sql) => {
    if (sql.includes("FROM public.trip_core_activation_gate"))
      return {
        rows: [
          {
            runtime_enabled: true,
            enabled_commands: [...normalP2SparseCommands],
            enabled_families: ["P1", "P2", "P3", "P4", "P5", "P6"],
            enabled_admission_modes: ["MANUAL"],
          },
        ],
      } as any;
    if (sql.includes("to_jsonb(facts)"))
      return {
        rows: Object.entries(f.graph)
          .filter(([table]) => sql.includes(`FROM public."${table}"`))
          .flatMap(([core_table, rows]) => rows.map((fact) => ({ core_table, fact }))),
      } as any;
    return base(sql);
  });
  return {
    ...f,
    journey,
    reader: createCorePgReader(
      f.connection,
      async (b) => createHash("sha256").update(b).digest("hex"),
      undefined,
      mode,
    ),
  };
}

it.each([
  [{}, false, false],
  [{ flightJourney: true }, true, true],
  [{ flightJourney: true }, false, false],
  [{ flightJourneyRead: true }, true, false],
] as const)(
  "keeps Journey read and write qualification independent: %j",
  async (mode, visible, writable) => {
    const selected: NonNullable<Parameters<typeof createCorePgReader>[3]> = { ...mode };
    const f = journeyReadFixture(selected);
    if (writable) selected.flightJourneyWriteScope = {
      accountId: f.actor.accountId, tripId: f.actor.tripId, closesAt: Date.now() + 60000,
    };
    const records = (
      await f.reader.collection(f.actor.accountId, f.actor.tripId, undefined, false, 1)
    ).pages.flatMap((p) => p.records);
    expect(records.some((r) => r.id === f.journey.id)).toBe(visible);
    const capabilities = await f.reader.capabilities(f.actor.accountId, f.actor.tripId);
    if (writable) expect(capabilities.enabledCommands).toContain("SET_FLIGHT_JOURNEY");
    else expect(capabilities.enabledCommands).not.toContain("SET_FLIGHT_JOURNEY");
    expect(
      f.lease.query.mock.calls.some(([sql]) =>
        sql.includes('FROM public."trip_flight_journeys"'),
      ),
    ).toBe(visible);
    if (visible) {
      const version = await f.reader.authorizedVersion(
        f.actor.accountId,
        f.actor.tripId,
        undefined,
        false,
        1,
      );
      f.journey.revision++;
      expect(
        await f.reader.authorizedVersion(
          f.actor.accountId,
          f.actor.tripId,
          undefined,
          false,
          1,
        ),
      ).not.toEqual(version);
    }
  },
);

it.each(["collection", "authorizedVersion"] as const)(
  "%s reads sustained Journey qualification as Gateway and graph as Writer",
  async (method) => {
    const f = journeyReadFixture({ sustainedDev: true, flightJourneyRead: true });
    const base = f.lease.query.getMockImplementation()!;
    let role = "otr_trip_core_v2_gateway";
    f.lease.query.mockImplementation(async (sql) => {
      if (sql.startsWith("SET LOCAL ROLE ")) role = sql.slice("SET LOCAL ROLE ".length);
      if (sql.includes("trip_sustained_core_read_scope_allowed"))
        return { rows: [{ ...f.identity, allowed: true, actor: f.actor }] } as any;
      if (sql.includes("trip_sustained_core_capabilities")) {
        if (role !== "otr_trip_core_v2_gateway")
          throw Object.assign(Error("DENIED"), { code: "42501" });
        return base("SELECT * FROM public.trip_core_activation_gate");
      }
      if (sql.includes("to_jsonb(facts)")) expect(role).toBe("otr_trip_core_v2_writer");
      return base(sql);
    });
    await expect(
      f.reader[method](f.actor.accountId, f.actor.tripId, undefined, false, 1),
    ).resolves.toBeDefined();
    expect(role).toBe("otr_trip_core_v2_gateway");
  },
);

it("read-only Journey recovery retains negotiation, ownership, member visibility and revoked actor checks", async () => {
  const f = journeyReadFixture({ flightJourneyRead: true });
  const records = async (header?: 1) =>
    (
      await f.reader.collection(
        f.actor.accountId,
        f.actor.tripId,
        undefined,
        false,
        header,
      )
    ).pages.flatMap((p) => p.records);
  expect((await records()).some((r) => r.kind === "FLIGHT_JOURNEY")).toBe(false);
  f.journey.owner_account_id = randomUUID();
  expect((await records(1)).some((r) => r.kind === "FLIGHT_JOURNEY")).toBe(false);
  f.journey.owner_account_id = f.actor.accountId;
  f.graph.itinerary_events[0].owner_account_id = randomUUID();
  expect((await records(1)).some((r) => r.kind === "FLIGHT_JOURNEY")).toBe(false);
  f.actor.active = false;
  await expect(records(1)).rejects.toThrow("NOT_VISIBLE");
});

it("omits booking and ticket access references from the public reader before hashing and projecting Item detail", async () => {
  const mode = { betaLifecycle: true } as const;
  const f = journeyReadFixture(mode);
  const { accountId, tripId } = f.actor;
  const itemId = f.journey.member_item_ids[0];
  const otherAccountId = randomUUID();
  const otherPersonId = randomUUID();
  const code = "SYNTH-BOOKING-CODE";
  const bookingUrl = "https://example.invalid/booking?code=synthetic-booking";
  const providerUrl = "https://example.invalid/ticket?ticket=synthetic-ticket";
  const reference = "SYNTH-TICKET-REFERENCE";
  const storageKey = "synthetic/private/document.pdf";
  const booking = coreTableSchemas.itinerary_reservations.parse({
    ...Object.fromEntries(Object.keys(coreTableSchemas.itinerary_reservations.shape).map((key) => [key, null])),
    id: randomUUID(),
    trip_id: tripId,
    revision: 1,
    owner_account_id: accountId,
    visibility: "PRIVATE",
    created_at: "2026-11-21T00:00:00Z",
    updated_at: "2026-11-21T00:00:00Z",
    field_state: {},
    business_contract_version: 2,
    title: "Synthetic booking",
    commercial_status: "ACTIVE",
    confirmation_code: code,
    contact: "SYNTH-BOOKING-CONTACT",
    supplier_observation: "SYNTH-SUPPLIER-OBSERVATION",
    booking_url: bookingUrl,
  });
  const peerBooking = coreTableSchemas.itinerary_reservations.parse({
    ...booking, id: randomUUID(), visibility: "GROUP", title: "Synthetic shared booking",
    owner_account_id: otherAccountId, confirmation_code: null, booking_url: null,
    contact: null, supplier_observation: null,
  });
  f.graph.itinerary_reservations = [booking, peerBooking];
  f.graph.trip_booking_item_links = [coreTableSchemas.trip_booking_item_links.parse({
    booking_id: booking.id,
    item_id: itemId,
    trip_id: tripId,
    active: true,
    linked_by: accountId,
    linked_at: "2026-11-21T00:00:00Z",
  })];
  f.graph.trip_booking_item_links.push(coreTableSchemas.trip_booking_item_links.parse({
    ...f.graph.trip_booking_item_links[0], booking_id: peerBooking.id, linked_by: otherAccountId,
  }));
  const rowOwner = {
    trip_id: tripId,
    revision: 1,
    owner_account_id: accountId,
    visibility: "PRIVATE",
    created_at: booking.created_at,
    updated_at: booking.updated_at,
    field_state: {},
  };
  const entitlement = coreTableSchemas.trip_entitlements.parse({
    ...Object.fromEntries(Object.keys(coreTableSchemas.trip_entitlements.shape).map((key) => [key, null])),
    ...rowOwner,
    id: randomUUID(),
    kind: "TICKET",
    title: "Synthetic ticket",
    status: "ACTIVE",
    access_class: "EXTERNAL_DYNAMIC",
    provider_url: providerUrl,
    reference,
  });
  f.graph.trip_entitlements = [entitlement];
  f.graph.trip_entitlement_item_links = [coreTableSchemas.trip_entitlement_item_links.parse({
    ...Object.fromEntries(Object.keys(coreTableSchemas.trip_entitlement_item_links.shape).map((key) => [key, null])),
    trip_id: tripId,
    entitlement_id: entitlement.id,
    item_id: itemId,
    active: true,
    linked_by: accountId,
    linked_at: booking.created_at,
  })];
  const document = coreTableSchemas.trip_operational_documents.parse({
    ...Object.fromEntries(Object.keys(coreTableSchemas.trip_operational_documents.shape).map((key) => [key, null])),
    ...rowOwner,
    id: randomUUID(),
    title: "Synthetic document",
    media_type: "application/pdf",
    custody: "AUTHORIZED_COPY",
    byte_size: 128,
    sha256: "a".repeat(64),
    content_version: 1,
    custody_receipt_id: randomUUID(),
    storage_object_key: storageKey,
  });
  f.graph.trip_operational_documents = [document];
  const base = f.lease.query.getMockImplementation()!;
  const query: CorePgLease["query"] = async (sql, params) => {
    if (sql.includes("trip_core_read_person_bindings")) {
      return { rows: [{ bindings: [
        { person_id: f.actor.personId, account_id: accountId, active: true, participating: true, revision: 1 },
        { person_id: otherPersonId, account_id: otherAccountId, active: true, participating: true, revision: 1 },
      ] }] };
    }
    if (sql.includes("trip_core_read_expense_relations"))
      return { rows: [{ result: { links: [], authorizedExpenseIds: [] } }] };
    if (sql.includes("trip_core_item_lifecycle_states"))
      return { rows: [{ result: { tripState: "ACTIVE", deletedItemIds: [] } }] };
    return base(sql, params);
  };
  const hash = async (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
  const db: CorePgConnection = { withLease: (work) => work({ ...f.lease, query }) };
  const connection = createCorePgHttpConnection(db, hash, undefined, mode);
  const privateRead = connection.read!;
  const publicRead = connection.publicMcpRead!;
  const [original, minimized, originalItem, minimizedItem, supplementalItem] = await Promise.all([
    privateRead.collection(accountId, tripId),
    publicRead.collection(accountId, tripId),
    privateRead.itemSnapshot!(accountId, tripId, itemId),
    publicRead.itemSnapshot!(accountId, tripId, itemId),
    publicRead.item(accountId, tripId, itemId),
  ]);
  expect(originalItem.item.bookingSummaries?.find((row) => row.id === booking.id)?.confirmationCode).toBe(code);
  expect(minimizedItem.item.bookingSummaries?.find((row) => row.id === booking.id)).toMatchObject({
    id: booking.id,
    title: booking.title,
  });
  expect(minimizedItem.item.bookingSummaries?.find((row) => row.id === booking.id)).not.toHaveProperty("confirmationCode");
  const originalBooking = original.pages.flatMap((p) => p.records).find((r) => r.kind === "BOOKING" && r.id === booking.id);
  const minimizedBooking = minimized.pages.flatMap((p) => p.records).find((r) => r.kind === "BOOKING" && r.id === booking.id);
  expect(originalBooking?.body).toMatchObject({ confirmation_code: code, booking_url: bookingUrl });
  const ticket = (collection: typeof original) =>
    collection.pages.flatMap((p) => p.records).find((r) => r.kind === "ENTITLEMENT");
  expect(ticket(original)?.body).toMatchObject({ reference, provider_url: providerUrl });
  expect(ticket(minimized)?.body).toMatchObject({
    title: entitlement.title, reference: null, provider_url: null,
  });
  expect(JSON.stringify(originalItem)).toContain(providerUrl);
  const authority = { authorize: async () => ({ originalDocumentIds: [document.id], ledgerExpenseIds: [] }) };
  const documentCollection = (publicMcpProjection?: true) =>
    createCorePgReader(db, hash, authority, mode, { publicMcpProjection }).collection(accountId, tripId);
  const documentRecord = (collection: typeof original) =>
    collection.pages.flatMap((p) => p.records).find((r) => r.kind === "DOCUMENT");
  expect(documentRecord(await documentCollection())?.body).toMatchObject({ storage_object_key: storageKey });
  expect(documentRecord(await documentCollection(true))?.body).toMatchObject({
    title: document.title, storage_object_key: null,
  });
  expect(minimizedBooking?.body).toMatchObject({ confirmation_code: null, booking_url: null });
  expect(minimizedBooking?.body).toMatchObject({
    title: booking.title,
    contact: null,
    supplier_observation: null,
  });
  expect(originalBooking?.body).toMatchObject({
    contact: "SYNTH-BOOKING-CONTACT",
    supplier_observation: "SYNTH-SUPPLIER-OBSERVATION",
  });
  expect(JSON.stringify([minimized, minimizedItem, supplementalItem])).not.toContain("SYNTH-BOOKING-CONTACT");
  expect(JSON.stringify([minimized, minimizedItem, supplementalItem])).not.toContain("SYNTH-SUPPLIER-OBSERVATION");
  expect(supplementalItem?.bookingSummaries?.some((row) => row.id === booking.id)).toBe(true);
  for (const value of [code, bookingUrl, providerUrl, reference])
    expect(JSON.stringify([minimized, minimizedItem, supplementalItem])).not.toContain(value);
  const bindingsOf = (collection: typeof original) =>
    collection.pages.flatMap((page) => page.records).filter((record) => record.kind === "PERSON_BINDING");
  expect(bindingsOf(original).find((record) => record.id === otherPersonId)?.body)
    .toMatchObject({ account_id: otherAccountId });
  expect(bindingsOf(minimized).find((record) => record.id === otherPersonId)?.body)
    .toMatchObject({ account_id: null, person_id: otherPersonId, active: true, participating: true });
  expect(bindingsOf(minimized).find((record) => record.id === f.actor.personId)?.body)
    .toMatchObject({ account_id: accountId });
  expect(minimized.manifest.actorPersonBindingHash).toBe(original.manifest.actorPersonBindingHash);
  expect(minimized.manifest.participatingRosterHash).toBe(original.manifest.participatingRosterHash);
  const publicRecords = minimized.pages.flatMap((page) => page.records);
  expect(publicRecords.find(({ kind, id }) => kind === "BOOKING" && id === peerBooking.id)?.body)
    .toMatchObject({ owner_account_id: otherAccountId, title: peerBooking.title });
  expect(publicRecords).toContainEqual(expect.objectContaining({
    kind: "RELATION",
    body: expect.objectContaining({
      row: expect.objectContaining({ booking_id: peerBooking.id, linked_by: otherAccountId }),
    }),
  }));
  expect(minimized.manifest.actorAccountId).toBe(accountId);
  expect(minimized.pages[0].actorAccountId).toBe(accountId);
  const references = new Map([[accountId, randomUUID()], [otherAccountId, randomUUID()]]);
  const projected = await projectPublicCoreCollection(minimized, accountId, tripId, (trip, reader, raw) => {
    expect(trip).toBe(tripId);
    expect(reader).toBe(accountId);
    return references.get(raw)!;
  });
  const readerReference = references.get(accountId)!;
  const peerReference = references.get(otherAccountId)!;
  const rebuilt = await validateCoreReadCollection(projected.manifest, projected.pages, readerReference, tripId, hash);
  expect(rebuilt.graph.itinerary_reservations.find(({ id }) => id === peerBooking.id))
    .toMatchObject({ owner_account_id: peerReference, title: peerBooking.title });
  expect(rebuilt.graph.trip_booking_item_links.find(({ booking_id }) => booking_id === peerBooking.id))
    .toMatchObject({ linked_by: peerReference, item_id: itemId });
  expect(projected.manifest.participatingRosterHash).toBe(minimized.manifest.participatingRosterHash);
  expect(JSON.stringify(projected)).not.toContain(otherAccountId);
  expect(JSON.stringify(projected)).not.toContain(accountId);
  await expect(validateCoreReadCollection(projected.manifest, projected.pages, accountId, tripId, hash))
    .rejects.toThrow("CORE_READ_SCOPE_MISMATCH");
  await expect(validateCoreReadCollection(minimized.manifest, minimized.pages, accountId, tripId, hash))
    .resolves.toMatchObject({ manifest: minimized.manifest });
  expect(f.graph.itinerary_reservations[0].confirmation_code).toBe(code);
});

it("preserves a promoted owner's LOCAL_ONLY metadata for legacy collection clients", async () => {
  const { localImportDocumentId } = await import("../../src/domain/trip/universalImportIdentity");
  const { actor, document, connection } = fixture();
  document.id = localImportDocumentId(actor.accountId, actor.tripId, document.sha256) as typeof document.id;
  document.storage_object_key = "attachment:" + document.custody_receipt_id;
  const reader = createCorePgReader(connection, async value => createHash("sha256").update(value).digest("hex"), undefined, undefined, {
    attachmentDirectory: async () => [{ id: document.id }],
  });
  const get = (copies: boolean) => reader.collection(actor.accountId,actor.tripId,undefined,true,undefined,undefined,copies);
  const old = JSON.stringify(await get(false));
  expect(old).toContain(document.id);
  expect(old).toContain("LOCAL_ONLY");
  expect(old).not.toContain(document.custody_receipt_id);
  expect(JSON.stringify(await get(true))).toContain("AUTHORIZED_COPY");
});
