import { beforeEach, expect, it, vi } from "vitest";
import { captureAccountScope } from "@/data/auth/accountRequestContext";
import { advanceAccountGeneration } from "@/data/auth/accountGeneration";
import { listCaptureTripPriors } from "./captureTripPrior";
const state = vi.hoisted(() => ({ account: "A", list: vi.fn() }));
vi.mock("@/data/auth/authRepository", () => ({
  requireActiveUserId: async () => state.account,
}));
vi.mock("@/data/repositories/tripRepository", () => ({
  readLocalTripRepository: async () => ({ listTrips: state.list }),
}));
beforeEach(() => {
  state.account = "A";
  state.list.mockReset();
});
it("lists only the current repository's Trip display metadata without granting association", async () => {
  state.list.mockResolvedValue([
    { id: "1", name: "one", startDate: "2026-11-22", endDate: "2026-11-23", createdAt: null, destinations: [{ private: "not returned" }] },
  ]);
  expect(
    await listCaptureTripPriors(await captureAccountScope(async () => state.account)),
  ).toEqual([{ id: "1", name: "one", startDate: "2026-11-22", endDate: "2026-11-23", createdAt: null }]);
});
it("rejects a late list after an account ABA transition", async () => {
  const scope = await captureAccountScope(async () => state.account);
  state.list.mockImplementation(async () => {
    advanceAccountGeneration();
    return [{ id: "1", name: "one" }];
  });
  await expect(listCaptureTripPriors(scope)).rejects.toThrow();
});

vi.mock("@/data/repositories/tripDiscoveryRepository", () => ({
  readLocalTripDiscoveryRepository: async () => ({
    readMerged: async () => ({ trips: [] }),
  }),
  refreshTripDiscoveryCache: vi.fn(async () => {
    throw Error("TEST_UNEXPECTED_NETWORK_REFRESH");
  }),
}));
