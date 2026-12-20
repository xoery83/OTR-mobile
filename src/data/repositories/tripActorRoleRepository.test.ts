import { randomUUID } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
import { captureAccountRequestContext } from "../auth/accountRequestContext";
import { readTripActorRole, refreshTripActorRole } from "./tripActorRoleRepository";
import type { CoreAcceptedSnapshot, CoreDatabase } from "./tripCoreV2Repository";
import { emptyCoreGraph } from "@/domain/trip/tripCoreV2Mutation";
import { tripActorRoleHeader } from "@/domain/trip/tripPersonCloudCreate";

const get = vi.hoisted(() => vi.fn());
vi.mock("../api/authenticatedClient", () => ({
  createAuthenticatedApiClient: () => ({ get }),
}));
beforeEach(() => get.mockReset());

async function fixture() {
  const accountId = randomUUID();
  const tripId = randomUUID();
  const account = async () => accountId;
  const context = await captureAccountRequestContext(tripId, account);
  const personId = randomUUID();
  const epoch = randomUUID();
  const actorRole = { actorAccountId: accountId, tripId, personId, epoch, accessRevision: 2, role: "ORGANIZER" };
  get.mockResolvedValue({ actorAccountId: accountId, tripId, complete: true, actorRole });
  const snapshot: CoreAcceptedSnapshot = {
    actor: { accountId, tripId, personId, active: true, canManageShared: false, personIds: [personId] },
    certificate: {
      epoch, revision: "1", access_revision: 2, applied_generation: 1,
      actor_person_binding_hash: "binding", roster_hash: "roster", manifest_sha256: "manifest",
      ordinary_order_version: 0,
    },
    graph: emptyCoreGraph(),
    participatingPersonIds: [personId],
  };
  const core = {
    readAcceptedSnapshotWithinTransaction: vi.fn().mockResolvedValue(snapshot),
  };
  const select = vi.fn<(source: string, ...params: unknown[]) => Promise<unknown>>()
    .mockResolvedValue({ needed: 1 });
  const write = vi.fn<(source: string, ...params: unknown[]) => void>();
  const database: CoreDatabase = {
    async getFirstAsync<T>(source: string, ...params: unknown[]) {
      return await select(source, ...params) as T | null;
    },
    async getAllAsync<T>() { return [] as T[]; },
    async runAsync(source: string, ...params: unknown[]) {
      write(source, ...params);
      return { changes: 1, lastInsertRowId: 0 };
    },
    withTransactionAsync: (work: () => Promise<void>) => work(),
  };
  return { account, context, actorRole, snapshot, core, database, select, write };
}

it("negotiates and stores only the exact current actor observation, then reuses it offline", async () => {
  const f = await fixture();
  const { accountId, tripId } = f.context;
  expect(await refreshTripActorRole(f.database, f.core, f.context, f.account)).toBe(true);
  expect(get).toHaveBeenCalledWith(
    `/v2/trips/${tripId}/people`, expect.anything(), { [tripActorRoleHeader]: "1" },
  );
  expect(f.write).toHaveBeenCalledWith(
    expect.stringContaining("INSERT INTO trip_core_actor_role_observations"),
    accountId, tripId, f.actorRole.epoch, 2, f.actorRole.personId, "ORGANIZER",
  );
  f.select.mockResolvedValue({ role: "ORGANIZER" });
  expect(await readTripActorRole(f.database, f.snapshot.actor, f.snapshot.certificate)).toBe("ORGANIZER");
  expect(f.select).toHaveBeenLastCalledWith(
    expect.stringContaining("person_id IS ?"), accountId, tripId, f.actorRole.epoch, 2, f.actorRole.personId,
  );
  f.select.mockResolvedValue(null);
  expect(await refreshTripActorRole(f.database, f.core, f.context, f.account)).toBe(false);
  expect(get).toHaveBeenCalledTimes(1);
});

it("does not retain an Organizer observation after the accepted access revision advances", async () => {
  const f = await fixture();
  f.core.readAcceptedSnapshotWithinTransaction.mockResolvedValue({
    ...f.snapshot,
    certificate: { ...f.snapshot.certificate, access_revision: 3 },
  });
  expect(await refreshTripActorRole(f.database, f.core, f.context, f.account)).toBe(false);
  expect(f.write).not.toHaveBeenCalled();
});
