import { randomUUID } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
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
vi.mock("./tripCoreV2PgConnection", () => ({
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
  const person = { create: vi.fn(), receipt: vi.fn(async () => null) };
  f.person.mockReturnValue(person);
  const runtime = await loadDevTripCreateRuntime(environment);
  expect(f.pg).toHaveBeenCalledTimes(4);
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
  );
  expect(runtime && "tripPersonCloudCreatePort" in runtime).toBe(true);
  expect(runtime && "tripPersonCloudCreatePort" in runtime ? runtime.tripPersonCloudCreatePort : undefined).not.toHaveProperty("existingOwnerV2");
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

function claimFixture() {
  const v = fixture();
  const config = {
    version: 3,
    enabled: true,
    tripPg: v.config.tripPg,
    metadataPg: v.config.tripPg,
    corePg: v.config.tripPg,
    personPg: v.config.tripPg,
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
it("preserves the explicitly qualified Person v2 port through the runtime close wrapper", async () => {
  const v = claimFixture();
  f.person.mockReturnValue({ existingOwnerV2: true, create: vi.fn(), receipt: vi.fn() });
  const runtime = await loadDevTripCreateRuntime(environment, undefined, { existingPersonV2: true });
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
it("finite runtime does not acquire or export nickname even with explicit selection", async () => {
  fixture();
  const runtime = await loadDevTripCreateRuntime(environment, undefined, {
    selfTripNickname: true,
  });
  expect(runtime).not.toHaveProperty("selfTripNicknamePort");
  expect(f.nickname).not.toHaveBeenCalled();
  expect(f.pg).toHaveBeenCalledOnce();
});

it("keeps optional Auth ports absent without explicit composition", async () => {
  claimFixture();
  const runtime = await loadDevTripCreateRuntime(environment);
  for (const port of ["directedInviteReadPort", "claimResolutionPort", "claimOriginPort", "generalInvitePort"])
    expect(runtime).not.toHaveProperty(port);
});
it("composes existing Auth authorities without exposing provisional reads or querying PG", async () => {
  const fixture = claimFixture();
  const runtime = await loadDevTripCreateRuntime(environment, undefined, {
    directedInviteRead: true, claimResolution: true, claimGeneralOrigin: true,
  });
  expect(runtime).toHaveProperty("directedInviteReadPort");
  expect(runtime).toHaveProperty("claimOriginPort");
  expect(runtime).toHaveProperty("generalInvitePort");
  expect(runtime).toHaveProperty("claimResolutionPort");
  expect(runtime).not.toHaveProperty("claimResolutionPort.readProvisionalView");
  expect(fixture.connection.withLease).not.toHaveBeenCalled();
});

it("Member Access is explicit sustained composition only; no SQL runs at construction", async () => {
  const fxt = claimFixture();
  await loadDevTripCreateRuntime(environment);
  expect(f.core.mock.calls.at(-1)?.[5]).toBeUndefined();
  await loadDevTripCreateRuntime(environment, undefined, { memberAccess: true });
  expect(f.core.mock.calls.at(-1)?.[5]).toEqual({ memberAccess: true });
  expect(fxt.connection.withLease).not.toHaveBeenCalled();
});
