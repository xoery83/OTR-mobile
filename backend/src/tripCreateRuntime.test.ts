import { randomUUID } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
import { createDevBackendHandler, type DevBackendGateway } from "./app";
import type { CorePgLease } from "./tripCoreV2PgStorage";
import {
  guestAdoptionContractVersionHeader,
  guestAdoptionTargetConfirmationHeader,
} from "../../src/data/api/guestAdoptionContracts";
import { fixture as adoptionFixture, seal } from "./guestAdoptionCompositePlan.fixture";
import { coreHashValue } from "../../src/domain/trip/tripCoreV2Read";
import { tripCoreSha256Hex } from "../../src/data/repositories/tripCoreSha256";
import { migrations } from "../../src/data/db/migrations";
import { loadDevTripCreateRuntime, tripCreateRuntimePath } from "./tripCreateRuntime";

const f = vi.hoisted(() => ({
  open: vi.fn(),
  pg: vi.fn(),
  storage: vi.fn(),
  parentFactory: vi.fn(),
  create: vi.fn(),
  receipt: vi.fn(),
  core: vi.fn(),
  metadata: vi.fn(),
  person: vi.fn(),
  claim: vi.fn(),
  nickname: vi.fn(),
}));
vi.mock("node:fs/promises", () => ({ open: f.open }));
vi.mock("./tripCoreV2PgConnection", async (original) => ({
  ...(await original<typeof import("./tripCoreV2PgConnection")>()),
  createTripPgConnection: f.pg,
  createTripMetadataPgConnection: f.pg,
  createCorePgConnection: f.pg,
  createPersonPgConnection: f.pg,
}));
vi.mock("./tripMetadataV2PgStorage", () => ({
  createTripMetadataV2PgStorage: f.metadata,
}));
vi.mock("./tripCoreV2PgHttpConnection", () => ({ createCorePgHttpConnection: f.core }));
vi.mock("./tripCreatePgStorage", () => ({
  createTripPgStorage: f.storage,
  createTripParentReceiptPgReader: f.parentFactory,
}));
vi.mock("./tripPersonCloudCreatePg", () => ({
  createTripPersonCloudCreatePgPort: f.person,
}));
vi.mock("./tripPersonSelfNicknamePg", async (original) => ({
  ...(await original<typeof import("./tripPersonSelfNicknamePg")>()),
  createTripPersonSelfNicknamePgPort: f.nickname,
}));
vi.mock("./tripMemberClaimPg", () => ({ createTripMemberClaimPgPort: f.claim }));
const environment = {
  OTR_DEV_BACKEND_NETWORK_MODE: "host",
  OTR_DEV_SUPABASE_URL: "https://tuqigdxrvrerfewsxqgm.supabase.co",
};
function fixture() {
  const config = {
    version: 1,
    enabled: true,
    expiresAt: new Date(Date.now() + 60000).toISOString(),
    actorAccountId: randomUUID(),
    request: {
      operationId: randomUUID(),
      tripId: randomUUID(),
      name: "Synthetic QA",
      destination: "Coast",
      startDate: null,
      endDate: null,
    },
    tripPg: {
      host: "db.tuqigdxrvrerfewsxqgm.supabase.co",
      port: 5432,
      database: "postgres",
      password: "synthetic-private-credential",
    },
  };
  const stat = {
      isFile: () => true,
      uid: 0,
      gid: 999,
      mode: 0o100440,
      nlink: 1,
      size: 1000,
    },
    close = vi.fn();
  f.open.mockResolvedValue({
    stat: async () => stat,
    readFile: async () => JSON.stringify(config),
    close,
  });
  const connection = { withLease: vi.fn(), close: vi.fn(async () => {}) };
  f.pg.mockReturnValue(connection);
  f.storage.mockReturnValue({ create: f.create, receipt: f.receipt });
  const result = {
    ...config.request,
    actorAccountId: config.actorAccountId,
    ownerPersonId: randomUUID(),
    coreEpoch: randomUUID(),
    coreRevision: 1,
    coreAccessRevision: 1,
  };
  f.create.mockResolvedValue(result);
  f.receipt.mockResolvedValue(result);
  return { config, stat, close, connection, result };
}
beforeEach(() => vi.resetAllMocks());
it("keeps missing mount CLOSED without a connection or alternate credential", async () => {
  f.open.mockRejectedValue(Object.assign(new Error("missing"), { code: "ENOENT" }));
  expect(await loadDevTripCreateRuntime(environment)).toBeUndefined();
  expect(f.open).toHaveBeenCalledWith(tripCreateRuntimePath, expect.any(Number));
  expect(f.pg).not.toHaveBeenCalled();
});
it("composes the existing exact dedicated port and preserves request/receipt identities", async () => {
  const v = fixture(),
    runtime = await loadDevTripCreateRuntime({
      ...environment,
      OTR_DEV_TRIP_PARENT_RECEIPT_READ_ENABLED: "1",
    });
  expect(f.parentFactory).not.toHaveBeenCalled();
  expect(runtime!.tripCreatePort.parentReceipt).toBeUndefined();
  expect(f.pg).toHaveBeenCalledExactlyOnceWith(v.config.tripPg);
  expect(f.storage).toHaveBeenCalledExactlyOnceWith(v.connection);
  expect(
    await runtime!.tripCreatePort.create(v.config.actorAccountId, v.config.request),
  ).toEqual(v.result);
  expect(
    await runtime!.tripCreatePort.receipt(
      v.config.actorAccountId,
      v.config.request.operationId,
    ),
  ).toEqual(v.result);
  expect(f.create).toHaveBeenCalledExactlyOnceWith(
    v.config.actorAccountId,
    v.config.request,
  );
  expect(v.close).toHaveBeenCalledExactlyOnceWith();
});
it.each([
  "uid",
  "gid",
  "mode",
  "nlink",
  "size",
  "file",
  "expiry",
  "window",
  "host",
  "port",
  "database",
  "unknown",
  "network",
  "project",
])("rejects invalid %s before creating a connection", async (kind) => {
  const v = fixture();
  if (kind === "uid") v.stat.uid = 10001;
  if (kind === "gid") v.stat.gid = 10001;
  if (kind === "mode") v.stat.mode = 0o100644;
  if (kind === "nlink") v.stat.nlink = 2;
  if (kind === "size") v.stat.size = 16385;
  if (kind === "file") v.stat.isFile = () => false;
  if (kind === "expiry") v.config.expiresAt = new Date(Date.now() - 1).toISOString();
  if (kind === "window") v.config.expiresAt = new Date(Date.now() + 901000).toISOString();
  if (kind === "host") v.config.tripPg.host = "db.foreign.supabase.co";
  if (kind === "port") v.config.tripPg.port = 6543;
  if (kind === "database") v.config.tripPg.database = "foreign";
  if (kind === "unknown") Object.assign(v.config, { serviceRole: "not-accepted" });
  await expect(
    loadDevTripCreateRuntime(
      kind === "network"
        ? { ...environment, OTR_DEV_BACKEND_NETWORK_MODE: "bridge" }
        : kind === "project"
          ? { ...environment, OTR_DEV_SUPABASE_URL: "https://foreign.supabase.co" }
          : environment,
    ),
  ).rejects.toThrow("TRIP_CREATE_RUNTIME_UNAVAILABLE");
  expect(f.pg).not.toHaveBeenCalled();
  expect(v.close).toHaveBeenCalledOnce();
});
it("rejects another actor, operation, Trip or changed original payload before port execution", async () => {
  const v = fixture(),
    runtime = await loadDevTripCreateRuntime(environment);
  await expect(
    runtime!.tripCreatePort.receipt(randomUUID(), v.config.request.operationId),
  ).rejects.toMatchObject({ code: "TRIP_CREATE_FORBIDDEN" });
  await expect(
    runtime!.tripCreatePort.receipt(v.config.actorAccountId, randomUUID()),
  ).rejects.toMatchObject({ code: "TRIP_CREATE_FORBIDDEN" });
  for (const change of [
    { tripId: randomUUID() },
    { name: "different" },
    { destination: null },
    { startDate: "2027-01-01" },
    { endDate: "2027-01-02" },
  ])
    await expect(
      runtime!.tripCreatePort.create(v.config.actorAccountId, {
        ...v.config.request,
        ...change,
      }),
    ).rejects.toMatchObject({ code: "TRIP_CREATE_COLLISION" });
  expect(f.create).not.toHaveBeenCalled();
  expect(f.receipt).not.toHaveBeenCalled();
});
it("rejects expiry and closed activation, including a late result, without retrying", async () => {
  const v = fixture(),
    runtime = await loadDevTripCreateRuntime(environment);
  const clock = vi.spyOn(Date, "now");
  f.create.mockImplementationOnce(async () => {
    clock.mockReturnValue(Date.parse(v.config.expiresAt));
    return v.result;
  });
  try {
    await expect(
      runtime!.tripCreatePort.create(v.config.actorAccountId, v.config.request),
    ).rejects.toMatchObject({ code: "TRIP_CREATE_CLOSED" });
    await expect(
      runtime!.tripCreatePort.receipt(
        v.config.actorAccountId,
        v.config.request.operationId,
      ),
    ).rejects.toMatchObject({ code: "TRIP_CREATE_CLOSED" });
    expect(f.create).toHaveBeenCalledOnce();
    expect(f.receipt).not.toHaveBeenCalled();
  } finally {
    clock.mockRestore();
  }
  await runtime!.close();
  await expect(
    runtime!.tripCreatePort.receipt(
      v.config.actorAccountId,
      v.config.request.operationId,
    ),
  ).rejects.toMatchObject({ code: "TRIP_CREATE_CLOSED" });
});
it("rejects a foreign Trip in a same-operation receipt and preserves a missing receipt", async () => {
  const v = fixture(),
    runtime = await loadDevTripCreateRuntime(environment);
  f.receipt.mockResolvedValueOnce({ ...v.result, tripId: randomUUID() });
  await expect(
    runtime!.tripCreatePort.receipt(
      v.config.actorAccountId,
      v.config.request.operationId,
    ),
  ).rejects.toMatchObject({ code: "TRIP_CREATE_RESULT_MISMATCH" });
  f.receipt.mockResolvedValueOnce(null);
  expect(
    await runtime!.tripCreatePort.receipt(
      v.config.actorAccountId,
      v.config.request.operationId,
    ),
  ).toBeNull();
});
it("reuses the existing private Create mount for a disjoint normal runtime and existing owning ports", async () => {
  const v = fixture();
  const now = Date.now();
  const config = {
    version: 2,
    enabled: true,
    actorAccountId: v.config.actorAccountId,
    adoptionCutoff: new Date(now - 1000).toISOString(),
    startsAt: new Date(now - 1000).toISOString(),
    expiresAt: new Date(now + 3600000).toISOString(),
    tripPg: v.config.tripPg,
    metadataPg: v.config.tripPg,
    corePg: v.config.tripPg,
  };
  f.open.mockResolvedValue({
    stat: async () => v.stat,
    readFile: async () => JSON.stringify(config),
    close: vi.fn(),
  });
  f.metadata.mockReturnValue({ update: vi.fn(), receipt: vi.fn(), snapshot: vi.fn() });
  f.core.mockReturnValue({
    hash: vi.fn(),
    commands: { withLockedCommand: vi.fn() },
    readOperation: vi.fn(),
  });
  const runtime = await loadDevTripCreateRuntime({
    ...environment,
    OTR_DEV_TRIP_PARENT_RECEIPT_READ_ENABLED: "1",
  });
  expect(f.parentFactory).not.toHaveBeenCalled();
  expect(runtime!.tripCreatePort.parentReceipt).toBeUndefined();
  expect(runtime).toHaveProperty("coreConnection");
  expect(runtime).toHaveProperty("tripMetadataV2Port");
  expect(f.pg).toHaveBeenCalledTimes(3);
  await runtime?.close();
  await expect(
    runtime!.tripCreatePort.receipt(config.actorAccountId, randomUUID()),
  ).rejects.toMatchObject({ code: "TRIP_NORMAL_DEV_CLOSED" });
});

it("reuses the private mount for non-expiring sustained ports without minting an Account/Trip permission", async () => {
  const v = fixture();
  const config = {
    version: 3,
    enabled: true,
    tripPg: v.config.tripPg,
    metadataPg: v.config.tripPg,
    corePg: v.config.tripPg,
    personPg: v.config.tripPg,
    coreCapacity: { connections: 8, waiters: 32 },
  };
  f.open.mockResolvedValue({
    stat: async () => v.stat,
    readFile: async () => JSON.stringify(config),
    close: v.close,
  });
  f.core.mockReturnValue({
    hash: vi.fn(),
    commands: { withLockedCommand: vi.fn() },
    readOperation: vi.fn(),
  });
  f.metadata.mockReturnValue({ update: vi.fn(), receipt: vi.fn(), snapshot: vi.fn() });
  const person = { existingOwnerV2: true as const, create: vi.fn(), receipt: vi.fn(async () => null) };
  f.person.mockReturnValue(person);
  const runtime = await loadDevTripCreateRuntime(environment);
  expect(f.pg).toHaveBeenCalledTimes(4);
  expect(f.pg).toHaveBeenCalledWith(config.corePg, true, config.coreCapacity);
  expect(runtime).not.toHaveProperty("memberClaimPort");
  expect(f.claim).not.toHaveBeenCalled();
  expect(f.core).toHaveBeenCalledWith(
    v.connection,
    expect.any(Function),
    undefined,
    {
      sustainedDev: true,
    },
    undefined,
    { memberAccess: true },
  );
  expect(runtime && "tripPersonCloudCreatePort" in runtime).toBe(true);
  expect(runtime && "tripPersonCloudCreatePort" in runtime ? runtime.tripPersonCloudCreatePort : undefined).toHaveProperty("existingOwnerV2", true);
  if (!runtime || !("tripPersonCloudCreatePort" in runtime))
    throw Error("MISSING_PERSON_PORT");
  expect(
    await runtime.tripPersonCloudCreatePort.receipt(
      v.config.actorAccountId,
      v.config.request.tripId,
      v.config.request.operationId,
    ),
  ).toBeNull();
  expect(person.receipt).toHaveBeenCalledWith(
    v.config.actorAccountId,
    v.config.request.tripId,
    v.config.request.operationId,
  );
  await runtime.close();
  await expect(
    runtime.tripPersonCloudCreatePort.receipt(
      v.config.actorAccountId,
      v.config.request.tripId,
      v.config.request.operationId,
    ),
  ).rejects.toMatchObject({ code: "PERSON_CREATE_CLOSED" });
  await expect(
    runtime.tripCreatePort.create(v.config.actorAccountId, v.config.request),
  ).rejects.toMatchObject({ code: "TRIP_SUSTAINED_DEV_CLOSED" });
});
it.each(["actorAccountId", "request", "expiresAt", "missingPerson"])(
  "rejects mixed or incomplete sustained mount %s",
  async (field) => {
    const v = fixture();
    const config: Record<string, unknown> = {
      version: 3,
      enabled: true,
      tripPg: v.config.tripPg,
      metadataPg: v.config.tripPg,
      corePg: v.config.tripPg,
      personPg: v.config.tripPg,
    };
    if (field === "missingPerson") delete config.personPg;
    else config[field] = field === "request" ? v.config.request : v.config.expiresAt;
    f.open.mockResolvedValue({
      stat: async () => v.stat,
      readFile: async () => JSON.stringify(config),
      close: v.close,
    });
    await expect(loadDevTripCreateRuntime(environment)).rejects.toThrow(
      "TRIP_CREATE_RUNTIME_UNAVAILABLE",
    );
    expect(f.pg).not.toHaveBeenCalled();
  },
);

function claimFixture(guestAdoption?: boolean) {
  const v = fixture();
  const config = {
    version: 3,
    enabled: true,
    tripPg: v.config.tripPg,
    metadataPg: v.config.tripPg,
    corePg: v.config.tripPg,
    personPg: v.config.tripPg,
    guestAdoption,
  };
  f.open.mockResolvedValue({
    stat: async () => v.stat,
    readFile: async () => JSON.stringify(config),
    close: v.close,
  });
  f.core.mockReturnValue({
    hash: vi.fn(),
    commands: { withLockedCommand: vi.fn() },
    readOperation: vi.fn(),
  });
  f.metadata.mockReturnValue({ update: vi.fn(), receipt: vi.fn(), snapshot: vi.fn() });
  f.person.mockReturnValue({ create: vi.fn(), receipt: vi.fn() });
  return v;
}
it("mounts Person v2 in ordinary sustained v3 without a separate selector", async () => {
  const v = claimFixture();
  f.person.mockReturnValue({ existingOwnerV2: true, create: vi.fn(), receipt: vi.fn() });
  const runtime = await loadDevTripCreateRuntime(environment);
  expect(f.person).toHaveBeenCalledExactlyOnceWith(v.connection, { existingOwnerV2: true });
  expect(runtime && "tripPersonCloudCreatePort" in runtime ? runtime.tripPersonCloudCreatePort : undefined).toHaveProperty("existingOwnerV2", true);
  await runtime?.close();
});
it("explicit internal Claim composition reuses raw Core, exact server expiry and the existing close fence", async () => {
  const v = claimFixture(),
    atomic = vi.fn(async (_scope, work) => work({}));
  f.claim.mockReturnValue({ atomic });
  const trusted = { inviteExpiresAt: "2026-11-03T12:00:00Z" };
  const runtime = await loadDevTripCreateRuntime(environment, undefined, {
    memberClaim: trusted,
  });
  if (!runtime || !("memberClaimPort" in runtime) || !runtime.memberClaimPort)
    throw Error("MISSING_CLAIM_PORT");
  const port = runtime.memberClaimPort;
  expect(f.claim).toHaveBeenCalledExactlyOnceWith(v.connection, trusted);
  expect(f.pg).toHaveBeenCalledTimes(4);
  const scope = {
    tripId: v.config.request.tripId,
    actorAccountId: v.config.actorAccountId,
  };
  await expect(port.atomic(scope, async () => "read")).resolves.toBe("read");
  await expect(
    port.atomic(scope, async () => {
      await runtime.close();
      return "late";
    }),
  ).rejects.toThrow("MEMBER_CLAIM_RUNTIME_CLOSED");
  expect(atomic).toHaveBeenCalledTimes(2);
  await expect(port.atomic(scope, async () => "closed")).rejects.toThrow(
    "MEMBER_CLAIM_RUNTIME_CLOSED",
  );
  expect(atomic).toHaveBeenCalledTimes(2);
});
it("a queued Claim transaction cannot start work after runtime close", async () => {
  const v = claimFixture();
  let release!: () => void;
  const queued = new Promise<void>((resolve) => {
    release = resolve;
  });
  const atomic = vi.fn(async (_scope, work) => {
    await queued;
    return work({});
  });
  f.claim.mockReturnValue({ atomic });
  const runtime = await loadDevTripCreateRuntime(environment, undefined, {
    memberClaim: { inviteExpiresAt: "2026-11-03T12:00:00Z" },
  });
  if (!runtime || !("memberClaimPort" in runtime) || !runtime.memberClaimPort)
    throw Error("MISSING_CLAIM_PORT");
  const port = runtime.memberClaimPort;
  const work = vi.fn(async () => "must not execute");
  const pending = port.atomic(
    { tripId: v.config.request.tripId, actorAccountId: v.config.actorAccountId },
    work,
  );
  await runtime.close();
  release();
  await expect(pending).rejects.toThrow("MEMBER_CLAIM_RUNTIME_CLOSED");
  expect(work).not.toHaveBeenCalled();
  expect(atomic).toHaveBeenCalledOnce();
});

it("does not expose nickname merely because sustained Core exists or an Env flag is present", async () => {
  claimFixture();
  const runtime = await loadDevTripCreateRuntime({
    ...environment,
    OTR_DEV_SELF_TRIP_NICKNAME: "enabled",
  });
  expect(runtime).not.toHaveProperty("selfTripNicknamePort");
  expect(f.nickname).not.toHaveBeenCalled();
  expect(f.pg).toHaveBeenCalledTimes(4);
});
it("explicit nickname composition exports the existing typed port on the same Core connection with a close fence", async () => {
  const v = claimFixture();
  const port = { read: vi.fn(), execute: vi.fn(), recover: vi.fn() };
  f.nickname.mockReturnValue(port);
  const runtime = await loadDevTripCreateRuntime(environment, undefined, {
    selfTripNickname: true,
  });
  if (!runtime || !("selfTripNicknamePort" in runtime))
    throw Error("MISSING_NICKNAME_PORT");
  expect(runtime.selfTripNicknamePort).toBe(port);
  expect(f.nickname).toHaveBeenCalledExactlyOnceWith(v.connection, expect.any(Function));
  expect(f.pg).toHaveBeenCalledTimes(4);
  expect(runtime).not.toHaveProperty("rawCoreConnection");
  const assertOpen = f.nickname.mock.calls[0][1] as () => void;
  expect(assertOpen).not.toThrow();
  await runtime.close();
  expect(assertOpen).toThrow("SELF_NICKNAME_RUNTIME_CLOSED");
});
it("mounts Beta self naming only from the protected sustained runtime configuration", async () => {
  const v = claimFixture();
  const port = { read: vi.fn(), execute: vi.fn(), recover: vi.fn() };
  f.nickname.mockReturnValue(port);
  f.open.mockResolvedValue({
    stat: async () => v.stat,
    readFile: async () => JSON.stringify({
      version: 3, enabled: true, tripPg: v.config.tripPg, metadataPg: v.config.tripPg,
      corePg: v.config.tripPg, personPg: v.config.tripPg, selfTripNickname: true,
    }),
    close: v.close,
  });
  const runtime = await loadDevTripCreateRuntime(environment);
  expect(runtime).toHaveProperty("selfTripNicknamePort", port);
  expect(f.nickname).toHaveBeenCalledExactlyOnceWith(v.connection, expect.any(Function), true);
});

it("finite runtime does not acquire or export nickname even with explicit selection", async () => {
  fixture();
  const runtime = await loadDevTripCreateRuntime(environment, undefined, {
    selfTripNickname: true,
  });
  expect(runtime).not.toHaveProperty("selfTripNicknamePort");
  expect(f.nickname).not.toHaveBeenCalled();
  expect(f.pg).toHaveBeenCalledOnce();
});

it("mounts standing Trip invitations and Claim without provisional reads or startup PG queries", async () => {
  const fixture = claimFixture();
  const runtime = await loadDevTripCreateRuntime(environment);
  expect(runtime).toHaveProperty("directedInviteReadPort");
  expect(runtime).toHaveProperty("claimOriginPort");
  expect(runtime).toHaveProperty("generalInvitePort");
  expect(runtime).toHaveProperty("claimResolutionPort");
  expect(runtime).not.toHaveProperty("claimResolutionPort.readProvisionalView");
  expect(fixture.connection.withLease).not.toHaveBeenCalled();
});

it("Member Access mounts on sustained v3 without running SQL at construction", async () => {
  const fxt = claimFixture();
  await loadDevTripCreateRuntime(environment);
  expect(f.core.mock.calls.at(-1)?.[5]).toEqual({ memberAccess: true });
  expect(fxt.connection.withLease).not.toHaveBeenCalled();
});

it("mounts ordinary Guest v2 on sustained v3 and routes both Accounts to PostgreSQL", async () => {
  const v = claimFixture();
  const accounts = new Map([["alice", randomUUID()], ["bob", randomUUID()]]);
  const gateway = {
    validateAccessToken: async (token: string) => {
      const id = accounts.get(token);
      return id ? { id, accountClass: "NORMAL_ACCOUNT" as const } : null;
    },
  } as unknown as DevBackendGateway;
  const issued = vi.fn(), staged = vi.fn();
  let grantFailure: string | undefined;
  const lease: CorePgLease = {
    retire() {},
    async query(sql, parameters) {
      if (sql.includes("session_user")) return {
        rows: [{ principal: "otr_trip_core_v2_gateway", role: "otr_trip_core_v2_gateway" }],
      };
      if (sql.includes("seal_stage")) {
        staged(...parameters!);
        return { rows: [{ plan_sha256: parameters![2] }] };
      }
      if (!sql.includes("confirm_and_issue")) return { rows: [] };
      const [actor, body] = parameters ?? [];
      const request = JSON.parse(String(body));
      if (grantFailure) throw Error(grantFailure);
      issued(actor, request);
      return { rows: [{ result: {
        ...request, status: "GRANTED", grantId: randomUUID(), policyVersion: "isolated",
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      } }] };
    },
  };
  v.connection.withLease.mockImplementation((work) => work(lease));
  const runtime = await loadDevTripCreateRuntime(environment);
  if (!runtime || !("guestAdoptionRuntime" in runtime)) throw Error("MISSING_ADOPTION_RUNTIME");
  const handle = createDevBackendHandler({ gateway, guestAdoptionRuntime: runtime.guestAdoptionRuntime });
  expect(v.connection.withLease).not.toHaveBeenCalled();
  async function dataset(targetAccountId: string, schemaFailure?: "unknown-version" | "wrong-registry") {
    const f = adoptionFixture();
    await f.source();
    const { adoptionId, sourceGuestLocalId, inventorySha256, resources } = f.grant;
    const binding = { adoptionId, sourceGuestLocalId, inventorySha256, targetAccountId };
    const registry = migrations.map(({ id, name }) => ({ id, name }));
    const sqliteVersion = registry.at(-1)!.id + (schemaFailure === "unknown-version" ? 1 : 0);
    const registrySha256 = schemaFailure === "wrong-registry" ? "f".repeat(64) : seal(registry).sha256;
    const { sourceTablesSha256: _tables, ...records } = f.body;
    const projection = seal({
      ...records, ...binding, schemaId: "otr.auth.guest-trip-p1-source/2",
      capabilityVersion: "otr.auth.guest-trip-p1-partition/1", coverage: "SERVER_TRIP_PERSON_P1_ONLY",
      sqliteVersion, registrySha256,
    });
    const tripId = f.body.trips[0].create.tripId;
    const captureManifest = seal({
      ...binding, schemaId: "otr.auth.guest-capture-handoff/1",
      sourceGeneration: 0, sourceSqliteVersion: sqliteVersion,
      registryQualificationSha256: registrySha256, serverProjectionSha256: projection.sha256,
      trips: [{ sourceTripId: tripId, destinationTripId: tripId }],
      payloads: [], captures: [], batches: [], inputs: [], prospectiveDocuments: [], retainedRecovery: [],
    });
    const partition = seal({
      ...binding, schemaId: "otr.auth.guest-adoption-partition/1", serverProjection: projection, captureManifest,
    });
    return {
      input: { ...binding, contractVersion: 2, resources },
      preparation: seal({
        ...binding, schemaId: "otr.auth.guest-adoption-recovery/4", sourceKind: "GUEST",
        checkpoint: "PREPARED", partition, source: projection, tripIds: [tripId], drafts: [],
      }),
    };
  }
  const request = (token: string, input: Awaited<ReturnType<typeof dataset>>["input"], confirmed: string = accounts.get(token)!) =>
    new Request("https://backend.test/v1/auth/guest-adoptions/preflight", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        [guestAdoptionContractVersionHeader]: String(input.contractVersion),
        [guestAdoptionTargetConfirmationHeader]: confirmed,
        "Idempotency-Key": input.adoptionId,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(input),
    });
  const alice = await dataset(accounts.get("alice")!), bob = await dataset(accounts.get("bob")!);
  expect((await handle(request("alice", bob.input))).status).toBe(403);
  expect((await handle(request("alice", alice.input, bob.input.targetAccountId))).status).toBe(403);
  expect((await handle(request("alice", { ...alice.input, contractVersion: 1 }))).status).toBe(503);
  expect((await createDevBackendHandler({ gateway })(request("alice", alice.input))).status).toBe(503);
  expect(issued).not.toHaveBeenCalled();

  async function stage(token: string, { input, preparation }: Awaited<ReturnType<typeof dataset>>) {
    const result = await handle(request(token, input));
    expect(result.status).toBe(200);
    const grant = await result.json();
    expect(grant).toMatchObject({ ...input, status: "GRANTED" });
    return handle(new Request("https://backend.test/v1/auth/guest-adoptions/stage", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        [guestAdoptionContractVersionHeader]: "2",
        "Idempotency-Key": input.adoptionId,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ grant, preparation }),
    }));
  }
  expect((await stage("alice", alice)).status).toBe(200);
  expect((await stage("bob", bob)).status).toBe(200);
  expect(issued.mock.calls).toEqual([
    [alice.input.targetAccountId, alice.input], [bob.input.targetAccountId, bob.input],
  ]);
  expect(staged.mock.calls.map(args => args[0])).toEqual([alice.input.targetAccountId, bob.input.targetAccountId]);
  for (const failure of ["wrong-registry", "unknown-version"] as const) {
    expect((await stage("alice", await dataset(alice.input.targetAccountId, failure))).status).toBe(503);
  }
  expect(staged).toHaveBeenCalledTimes(2);
  for (const error of ["AUTH_ADOPTION_POLICY_CLOSED", "UNDEFINED_FUNCTION"]) {
    grantFailure = error;
    const response = await handle(request("alice", alice.input));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: { code: "GUEST_ADOPTION_UNAVAILABLE" } });
  }
  expect(staged).toHaveBeenCalledTimes(2);
  await runtime.close();
});

it.each([undefined, false, true])("treats the legacy Guest mount field %s as optional compatibility", async legacyFlag => {
  const fxt = claimFixture(legacyFlag);
  const runtime = await loadDevTripCreateRuntime(environment);
  expect(runtime).toHaveProperty("guestAdoptionRuntime.ports.v2", expect.any(Function));
  expect(fxt.connection.withLease).not.toHaveBeenCalled();
  await runtime?.close();
});

it.each([-60_000, 60_000])("retains the finite runtime at deadline offset %s without widening it", async deadlineOffset => {
  const fxt = claimFixture(true);
  const scope = {
    accountId: fxt.config.actorAccountId, sourceGuestLocalId: randomUUID(),
    expiresAt: new Date(Date.now() + deadlineOffset).toISOString(),
  };
  const runtime = await loadDevTripCreateRuntime({
    ...environment, OTR_DEV_AUTH_GUEST_ADOPTION: "1",
    OTR_DEV_AUTH_GUEST_ADOPTION_SCOPE: JSON.stringify(scope),
  });
  expect(runtime).toHaveProperty("guestAdoptionRuntime.scope", scope);
  expect(runtime).not.toHaveProperty("guestAdoptionRuntime.ports.v2");
  expect(fxt.connection.withLease).not.toHaveBeenCalled();
  await runtime?.close();
});

it("keeps ambiguous legacy settings closed", async () => {
  const fxt = claimFixture(true);
  const runtime = await loadDevTripCreateRuntime({
    ...environment, OTR_DEV_AUTH_GUEST_ADOPTION: "0", OTR_DEV_AUTH_GUEST_ADOPTION_SCOPE: "{}",
  });
  expect(runtime).toHaveProperty("guestAdoptionRuntime", undefined);
  await runtime?.close();
  await expect(loadDevTripCreateRuntime({
    ...environment, OTR_DEV_AUTH_GUEST_ADOPTION: "1",
  })).rejects.toThrow("GUEST_ADOPTION_RUNTIME_UNAVAILABLE");
  expect(fxt.connection.withLease).not.toHaveBeenCalled();
});

it.each([1, 2] as const)("recovers the original normal-account Journal in v%i while legacy writes stay closed", async version => {
  const fxt = claimFixture();
  const targetAccountId = randomUUID();
  const otherAccountId = randomUUID();
  const input = {
    targetAccountId, sourceGuestLocalId: randomUUID(), adoptionId: randomUUID(),
    inventorySha256: "a".repeat(64), contractVersion: version,
  };
  const unsigned = {
    ...input, schemaId: `otr.auth.guest-adoption-receipt/${version}`,
    receiptId: randomUUID(), grantId: randomUUID(), policyVersion: "isolated",
    recordedAt: "2026-11-29T00:00:00Z", outcome: "CANCELLED",
    preparationSha256: null, planSha256: null,
  } as const;
  const receiptSha256 = await coreHashValue(`otr-auth-guest-adoption-receipt-v${version}`, unsigned, tripCoreSha256Hex);
  const receiptRef = { receiptId: unsigned.receiptId, receiptSha256 };
  const where = vi.fn();
  const lease: CorePgLease = {
    retire() {},
    async query(sql, parameters) {
      if (!sql.includes("otr_auth_guest_composite.")) return { rows: [] };
      const [actor, raw, id, digest] = parameters!;
      const binding = JSON.parse(String(raw));
      const isReceipt = sql.includes(".receipt(");
      where(sql, actor, binding);
      if (actor !== targetAccountId || binding.contractVersion !== version ||
          binding.adoptionId !== input.adoptionId || binding.sourceGuestLocalId !== input.sourceGuestLocalId ||
          binding.inventorySha256 !== input.inventorySha256 ||
          (isReceipt && (id !== receiptRef.receiptId || digest !== receiptSha256)))
        throw Error("AUTH_ADOPTION_RECOVERY_FORBIDDEN");
      return { rows: [{ result: isReceipt ? { ...unsigned, receiptSha256 } : {
        ...binding, status: "CANCELLED", nextAction: "READ_CANCELLATION_RECEIPT", receipt: receiptRef,
      } }] };
    },
  };
  fxt.connection.withLease.mockImplementation(work => work(lease));
  const runtime = await loadDevTripCreateRuntime(environment);
  if (!runtime || !("guestAdoptionRuntime" in runtime)) throw Error("MISSING_ADOPTION_RUNTIME");
  const gateway = {
    async validateAccessToken(token: string) {
      return token === "owner" || token === "other"
        ? { id: token === "owner" ? targetAccountId : otherAccountId, accountClass: "NORMAL_ACCOUNT" as const }
        : null;
    },
  } as unknown as DevBackendGateway;
  const handle = createDevBackendHandler({ gateway, guestAdoptionRuntime: runtime.guestAdoptionRuntime });
  const request = (route: string, token: string, body: unknown, wireVersion: number = version) =>
    handle(new Request(`https://backend.test/v1/auth/guest-adoptions/${route}`, {
      method: "POST", headers: {
        Authorization: `Bearer ${token}`, "Content-Type": "application/json",
        [guestAdoptionContractVersionHeader]: String(wireVersion), "Idempotency-Key": input.adoptionId,
      }, body: JSON.stringify(body),
    }));
  expect((await request("status", "other", input)).status).toBe(403);
  expect((await request("receipt", "other", { ...input, ...receiptRef })).status).toBe(403);
  expect(where).not.toHaveBeenCalled();
  expect((await request("status", "other", { ...input, targetAccountId: otherAccountId })).status).toBe(503);
  expect((await request("status", "owner", { ...input, contractVersion: version === 1 ? 2 : 1 },
    version === 1 ? 2 : 1)).status).toBe(503);
  expect(await (await request("status", "owner", input)).json()).toEqual({
    ...input, status: "CANCELLED", nextAction: "READ_CANCELLATION_RECEIPT", receipt: receiptRef,
  });
  expect((await request("receipt", "owner", { ...input, ...receiptRef, receiptSha256: "b".repeat(64) })).status).toBe(503);
  expect(await (await request("receipt", "owner", { ...input, ...receiptRef })).json()).toEqual({
    ...unsigned, receiptSha256,
  });
  const calls = where.mock.calls.length;
  expect((await request("cancel", "owner", { ...input, contractVersion: 1 }, 1)).status).toBe(503);
  expect(where).toHaveBeenCalledTimes(calls);
  expect(where.mock.calls.every(([sql]) => /\.(status|receipt)\(/.test(sql))).toBe(true);
  await runtime.close();
});
