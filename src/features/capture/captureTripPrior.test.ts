import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ApiClientError } from "@/data/api/client";
import { fixture, sha256 } from "@/data/repositories/__fixtures__/captureBatchAssessment";
import {
  createTripRepository,
  readLocalTripRepository,
} from "@/data/repositories/tripRepository";
import { createTripCoreV2Repository } from "@/data/repositories/tripCoreV2Repository";
import { requireActiveUserId } from "@/data/auth/authRepository";
import { captureAccountScope } from "@/data/auth/accountRequestContext";
import {
  createTripDiscoveryRepository,
  readLocalTripDiscoveryRepository,
  refreshTripDiscoveryCache,
} from "@/data/repositories/tripDiscoveryRepository";
import { readCaptureTripPrior, listCaptureTripPriors } from "./captureTripPrior";
vi.mock("@/data/auth/authRepository", () => ({ requireActiveUserId: vi.fn() }));
vi.mock("@/data/repositories/tripRepository", async (original) => ({
  ...(await original<typeof import("@/data/repositories/tripRepository")>()),
  readLocalTripRepository: vi.fn(),
}));
vi.mock("@/data/repositories/tripDiscoveryRepository", async (original) => ({
  ...(await original<typeof import("@/data/repositories/tripDiscoveryRepository")>()),
  readLocalTripDiscoveryRepository: vi.fn(),
  refreshTripDiscoveryCache: vi.fn(),
}));
beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.unstubAllEnvs());

it("normal actor-owned local Trip supplies only readonly prior; foreign/missing and stale/ABA scopes cannot bind it", async () => {
  const f = fixture(false, Number.MAX_SAFE_INTEGER),
    actor = await f.getAccount();
  vi.mocked(requireActiveUserId).mockImplementation(f.getAccount);
  const core = createTripCoreV2Repository(f.db, f.getAccount, sha256);
  const repo = createTripRepository(f.db, f.getAccount, core);
  vi.mocked(readLocalTripRepository).mockResolvedValue(repo);
  vi.mocked(readLocalTripDiscoveryRepository).mockResolvedValue(
    createTripDiscoveryRepository(f.db, f.getAccount),
  );
  const tripId = randomUUID();
  await repo.createTrip({ tripId, operationId: randomUUID(), name: "Readonly prior" });
  const scope = await captureAccountScope(f.getAccount);
  expect(await readCaptureTripPrior(tripId, scope)).toEqual({
    id: tripId,
    name: "Readonly prior",
  });
  expect(await readCaptureTripPrior(randomUUID(), scope)).toBeNull();
  await f.switchTo(randomUUID());
  await expect(readCaptureTripPrior(tripId, scope)).rejects.toThrow();
  expect(
    await readCaptureTripPrior(tripId, await captureAccountScope(f.getAccount)),
  ).toBeNull();
  await f.switchTo(actor);
  await expect(readCaptureTripPrior(tripId, scope)).rejects.toThrow();
});

vi.mock("@/data/db/database", () => ({ readInitializedDatabase: vi.fn() }));

it("Activity scope labels can use the authorized local catalog without an extra discovery request", async () => {
  const f = fixture(false, Number.MAX_SAFE_INTEGER);
  vi.mocked(requireActiveUserId).mockImplementation(f.getAccount);
  const core = createTripCoreV2Repository(f.db, f.getAccount, sha256);
  const repo = createTripRepository(f.db, f.getAccount, core);
  vi.mocked(readLocalTripRepository).mockResolvedValue(repo);
  vi.mocked(readLocalTripDiscoveryRepository).mockResolvedValue(
    createTripDiscoveryRepository(f.db, f.getAccount),
  );
  const tripId = randomUUID();
  await repo.createTrip({ tripId, operationId: randomUUID(), name: "Actual Trip" });
  const before = process.env.EXPO_PUBLIC_OTR_UNIVERSAL_CONTINUOUS_ENABLED;
  process.env.EXPO_PUBLIC_OTR_UNIVERSAL_CONTINUOUS_ENABLED = "true";
  try {
    expect(
      await listCaptureTripPriors(await captureAccountScope(f.getAccount), {
        refresh: false,
      }),
    ).toContainEqual(expect.objectContaining({ id: tripId, name: "Actual Trip", startDate: null, endDate: null }));
    expect(refreshTripDiscoveryCache).not.toHaveBeenCalled();
  } finally {
    if (before === undefined)
      delete process.env.EXPO_PUBLIC_OTR_UNIVERSAL_CONTINUOUS_ENABLED;
    else process.env.EXPO_PUBLIC_OTR_UNIVERSAL_CONTINUOUS_ENABLED = before;
  }
});

it.each(["false", "true"])("normal discovery excludes a Trip revoked during refresh, with legacy flag %s", async (flag) => {
  const f = fixture(false, Number.MAX_SAFE_INTEGER);
  vi.mocked(requireActiveUserId).mockImplementation(f.getAccount);
  const core = createTripCoreV2Repository(f.db, f.getAccount, sha256);
  const local = createTripRepository(f.db, f.getAccount, core);
  const catalog = createTripDiscoveryRepository(f.db, f.getAccount);
  vi.mocked(readLocalTripRepository).mockResolvedValue(local);
  vi.mocked(readLocalTripDiscoveryRepository).mockResolvedValue(catalog);
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "dev");
  vi.stubEnv("EXPO_PUBLIC_OTR_API_BASE_URL", "https://api-dev.xoery.art");
  vi.stubEnv("EXPO_PUBLIC_OTR_NATIVE_QA_SCOPE", "");
  vi.stubEnv("EXPO_PUBLIC_OTR_UNIVERSAL_CONTINUOUS_ENABLED", flag);

  const revokedId = randomUUID();
  const remoteId = randomUUID();
  await local.createTrip({ tripId: revokedId, operationId: randomUUID(), name: "Revoked Cabin" });
  const scope = await captureAccountScope(f.getAccount);
  vi.mocked(refreshTripDiscoveryCache).mockImplementationOnce(async () => {
    await catalog.replaceSnapshot(scope, [
      { id: remoteId, name: "Current Trip", destination: null, startDate: null, endDate: null, createdAt: null },
    ]);
    await f.db.runAsync(
      "INSERT INTO trip_core_scopes(account_id,trip_id,refresh_generation,access_revision,revoked) VALUES(?,?,1,1,1)",
      scope.accountId, revokedId,
    );
    return 1;
  });
  expect(await listCaptureTripPriors(scope)).toEqual([
    { id: remoteId, name: "Current Trip", startDate: null, endDate: null, createdAt: null },
  ]);
  expect(refreshTripDiscoveryCache).toHaveBeenCalledOnce();
});

it.each([
  [new ApiClientError("Backend unavailable", "http", 503), true],
  [new ApiClientError("Timed out", "timeout"), true],
  [new ApiClientError("Access denied", "http", 403), false],
] as const)("keeps the current catalog on transient read failure only (%s)", async (error, transient) => {
  const f = fixture(false, Number.MAX_SAFE_INTEGER);
  vi.mocked(requireActiveUserId).mockImplementation(f.getAccount);
  const catalog = createTripDiscoveryRepository(f.db, f.getAccount);
  vi.mocked(readLocalTripDiscoveryRepository).mockResolvedValue(catalog);
  vi.stubEnv("EXPO_PUBLIC_OTR_UNIVERSAL_CONTINUOUS_ENABLED", "true");
  const scope = await captureAccountScope(f.getAccount);
  const prior = {
    id: randomUUID(), name: "Cached Trip", destination: null,
    startDate: null, endDate: null, createdAt: null,
  };
  await catalog.replaceSnapshot(scope, [prior]);
  vi.mocked(refreshTripDiscoveryCache).mockRejectedValueOnce(error);
  const result = listCaptureTripPriors(scope);
  if (transient)
    await expect(result).resolves.toEqual([expect.objectContaining({ id: prior.id, name: prior.name })]);
  else await expect(result).rejects.toBe(error);
});

it("picker uses its warm local catalog without discovery and excludes retained revoked Trips", async () => {
  const f = fixture(false, Number.MAX_SAFE_INTEGER);
  vi.mocked(requireActiveUserId).mockImplementation(f.getAccount);
  vi.stubEnv("EXPO_PUBLIC_OTR_UNIVERSAL_CONTINUOUS_ENABLED", "true");
  const catalog = createTripDiscoveryRepository(f.db, f.getAccount);
  vi.mocked(readLocalTripDiscoveryRepository).mockResolvedValue(catalog);
  const scope = await captureAccountScope(f.getAccount);
  const visible = {
    id: randomUUID(), name: "Accessible cached Trip", destination: null,
    startDate: "2026-12-04", endDate: "2026-12-06", createdAt: null,
  };
  const revokedId = randomUUID();
  await catalog.replaceSnapshot(scope, [
    visible, { ...visible, id: revokedId, name: "Former Trip" },
  ]);
  await f.db.runAsync(
    "INSERT INTO trip_core_scopes(account_id,trip_id,refresh_generation,access_revision,revoked) VALUES(?,?,1,2,1)",
    scope.accountId, revokedId,
  );

  expect(await listCaptureTripPriors(scope, { refresh: "if-empty" })).toEqual([{
    id: visible.id, name: visible.name, startDate: visible.startDate,
    endDate: visible.endDate, createdAt: null,
  }]);
  expect(refreshTripDiscoveryCache).not.toHaveBeenCalled();
  await f.switchTo(randomUUID());
  await expect(listCaptureTripPriors(scope, { refresh: "if-empty" })).rejects.toThrow();
  expect(refreshTripDiscoveryCache).not.toHaveBeenCalled();
});

it("picker discovers an empty catalog and rereads the original account", async () => {
  const f = fixture(false, Number.MAX_SAFE_INTEGER);
  vi.mocked(requireActiveUserId).mockImplementation(f.getAccount);
  vi.stubEnv("EXPO_PUBLIC_OTR_UNIVERSAL_CONTINUOUS_ENABLED", "true");
  const catalog = createTripDiscoveryRepository(f.db, f.getAccount);
  vi.mocked(readLocalTripDiscoveryRepository).mockResolvedValue(catalog);
  const scope = await captureAccountScope(f.getAccount);
  const discovered = {
    id: randomUUID(), name: "First discovered Trip", destination: null,
    startDate: null, endDate: null, createdAt: null,
  };
  vi.mocked(refreshTripDiscoveryCache).mockImplementationOnce(async () => {
    await catalog.replaceSnapshot(scope, [discovered]);
    return 1;
  });
  expect(await listCaptureTripPriors(scope, { refresh: "if-empty" })).toEqual([{
    id: discovered.id, name: discovered.name, startDate: null, endDate: null, createdAt: null,
  }]);
  expect(refreshTripDiscoveryCache).toHaveBeenCalledOnce();
});

it.each(["before discovery", "during discovery"] as const)(
  "picker never returns old-scope rows when the account switches %s",
  async (change) => {
    const f = fixture(false, Number.MAX_SAFE_INTEGER);
    vi.mocked(requireActiveUserId).mockImplementation(f.getAccount);
    vi.stubEnv("EXPO_PUBLIC_OTR_UNIVERSAL_CONTINUOUS_ENABLED", "true");
    const catalog = createTripDiscoveryRepository(f.db, f.getAccount);
    vi.mocked(readLocalTripDiscoveryRepository).mockResolvedValue(catalog);
    const scope = await captureAccountScope(f.getAccount);
    let reached!: () => void;
    let resume!: () => void;
    const reachedBarrier = new Promise<void>((resolve) => { reached = resolve; });
    const hold = new Promise<void>((resolve) => { resume = resolve; });
    if (change === "before discovery") {
      vi.spyOn(catalog, "readMerged").mockImplementationOnce(async () => {
        reached();
        await hold;
        return { cachedAt: null, trips: [] };
      });
    } else {
      vi.mocked(refreshTripDiscoveryCache).mockImplementationOnce(async () => {
        reached();
        await hold;
        return 0;
      });
    }

    const pending = listCaptureTripPriors(scope, { refresh: "if-empty" });
    const rejected = expect(pending).rejects.toThrow("Account changed");
    await reachedBarrier;
    await f.switchTo(randomUUID());
    resume();
    await rejected;
    expect(refreshTripDiscoveryCache).toHaveBeenCalledTimes(change === "before discovery" ? 0 : 1);
  },
);
