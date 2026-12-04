import { randomUUID } from "node:crypto";
import type { SQLiteDatabase } from "expo-sqlite";
import { afterEach, expect, it, vi } from "vitest";
import { requireActiveUserId } from "@/data/auth/authRepository";
import { captureAccountScope } from "@/data/auth/accountRequestContext";
import { readInitializedDatabase } from "@/data/db/database";
import { fixture } from "@/data/repositories/__fixtures__/captureBatchAssessment";
import { createTripDiscoveryTransport } from "@/data/sync/tripDiscoveryTransport";
import { readLocalTripDiscoveryRepository } from "@/data/repositories/tripDiscoveryRepository";
import { listCaptureTripPriors } from "@/data/operations/captureTripPrior";

vi.mock("@/data/auth/authRepository", () => ({ requireActiveUserId: vi.fn() }));
vi.mock("@/data/db/database", () => ({ readInitializedDatabase: vi.fn() }));
vi.mock("@/data/sync/tripDiscoveryTransport", async load => ({
  ...(await load<typeof import("@/data/sync/tripDiscoveryTransport")>()),
  createTripDiscoveryTransport: vi.fn(),
}));

afterEach(() => { vi.unstubAllEnvs(); });

it("does not refresh a different account after the empty picker database read yields", async () => {
  const f = fixture(false, Number.MAX_SAFE_INTEGER);
  // The SQLite fixture implements the database methods used by discovery.
  const database = f.db as unknown as SQLiteDatabase;
  vi.mocked(requireActiveUserId).mockImplementation(f.getAccount);
  vi.stubEnv("EXPO_PUBLIC_OTR_UNIVERSAL_CONTINUOUS_ENABLED", "true");
  const original = await captureAccountScope(f.getAccount);
  const b = randomUUID();
  const trip = { id: randomUUID(), name: "B's catalogue entry", destination: null,
    startDate: null, endDate: null, createdAt: null };
  const page = vi.fn(async () => ({ items: [trip], nextCursor: null, trips: [trip] }));
  vi.mocked(createTripDiscoveryTransport).mockReturnValue({ page });
  let reached!: () => void;
  let resume!: () => void;
  const waiting = new Promise<void>(resolve => { reached = resolve; });
  const hold = new Promise<void>(resolve => { resume = resolve; });
  vi.mocked(readInitializedDatabase).mockResolvedValue(database)
    .mockResolvedValueOnce(database).mockImplementationOnce(async () => {
      reached();
      await hold;
      return database;
    });
  const pending = listCaptureTripPriors(original, { refresh: "if-empty" });
  const rejected = expect(pending).rejects.toThrow("Account changed");
  await waiting;
  await f.switchTo(b);
  resume();
  await rejected;
  expect(page).not.toHaveBeenCalled();
  expect((await (await readLocalTripDiscoveryRepository()).readMerged()).trips).toEqual([]);
});
