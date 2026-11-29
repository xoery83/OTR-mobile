import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { claimCreatePersonContextSchema } from "../api/claimResolutionContracts";
import { createNativeDirectedInvitePorts } from "./nativeDirectedInvitePorts";
import { captureAccountRequestContext } from "../auth/accountRequestContext";
const f = vi.hoisted(() => ({
  createPersonContext: vi.fn(), account: vi.fn(),
  removal: { resolveMemberRemovalInput: vi.fn(), execute: vi.fn(), recover: vi.fn() },
}));
vi.mock("../api/memberRemovalTransport", () => ({ createMemberRemovalTransport: () => f.removal }));
vi.mock("../sync/tripDownstreamCoordinator", () => ({
  refreshDirectedClaimPeople: vi.fn(),
}));
vi.mock("../auth/authRepository", () => ({ requireAdoptedUserId: f.account }));
vi.mock("../repositories/claimResolutionRepository", () => ({
  createClaimResolutionRepository: () => ({ createPersonContext: f.createPersonContext }),
}));
it("prepares only after exact current request/revision provenance and does not borrow Owner identity", async () => {
  const context = { accountId: randomUUID(), tripId: randomUUID(), generation: 1 },
    requestId = randomUUID(),
    parent = randomUUID();
  f.createPersonContext.mockResolvedValue({
    version: 1,
    actorAccountId: context.accountId,
    tripId: context.tripId,
    requestId,
    requestRevision: 4,
    tripCreateOperationId: parent,
  });
  const storage = {
    getItem: vi.fn(async () => null),
    setItem: vi.fn(),
    deleteItem: vi.fn(),
  };
  const ports = createNativeDirectedInvitePorts(storage);
  const intent = await ports.prepareNewResolutionPerson(
    context,
    "Traveler 李",
    requestId,
    4,
  );
  expect(f.createPersonContext).toHaveBeenCalledWith(context, requestId);
  expect(intent).toMatchObject({
    tripId: context.tripId,
    tripCreateOperationId: parent,
    displayName: "Traveler 李",
  });
  expect(intent).not.toHaveProperty("actorAccountId");
  expect(storage.setItem).not.toHaveBeenCalled();
  expect(storage.deleteItem).not.toHaveBeenCalled();
  await expect(
    ports.prepareNewResolutionPerson(context, "Traveler 李", requestId, 3),
  ).rejects.toThrow("CONTEXT_CHANGED");
});

it("prepares existing Person v2 from the current request/Core reference without a same-device parent", async () => {
  const context = { accountId: randomUUID(), tripId: randomUUID(), generation: 1 }, requestId = randomUUID();
  const current = claimCreatePersonContextSchema.parse({ version: 1, actorAccountId: context.accountId,
    tripId: context.tripId, requestId, requestRevision: 2, expectedEpoch: randomUUID(), expectedAccessRevision: 7 });
  f.createPersonContext.mockResolvedValue(current);
  const storage = { getItem: vi.fn(async () => null), setItem: vi.fn(), deleteItem: vi.fn() };
  const command = await createNativeDirectedInvitePorts(storage).prepareNewResolutionPerson(context, "Traveler 李", requestId, 2);
  expect(command).toMatchObject({ version: 2, tripId: context.tripId, expectedEpoch: current.expectedEpoch,
    expectedAccessRevision: 7, displayName: "Traveler 李" });
  expect(command).not.toHaveProperty("tripCreateOperationId");
  expect(storage.setItem).not.toHaveBeenCalled();
  expect(() => claimCreatePersonContextSchema.parse({ ...current, tripCreateOperationId: randomUUID() })).toThrow();
  expect(() => claimCreatePersonContextSchema.parse({ ...current, expectedEpoch: undefined })).toThrow();
});

it("uses server-qualified removal input and recovers only the original operation after response loss", async () => {
  const accountId = randomUUID(), tripId = randomUUID(), personId = randomUUID();
  const targetAccountId = randomUUID(), epoch = randomUUID(), operationId = randomUUID();
  f.account.mockResolvedValue(accountId);
  const context = await captureAccountRequestContext(tripId, f.account);
  f.removal.resolveMemberRemovalInput.mockResolvedValue({
    actorAccountId: accountId, tripId, personId, targetAccountId,
    coreReference: { epoch, revision: 10, accessRevision: 7 }, canRemove: true,
  });
  f.removal.execute.mockRejectedValueOnce(Error("response lost"));
  f.removal.recover.mockResolvedValueOnce(null);
  const rows = new Map<string, string>();
  const storage = { getItem: async (key: string) => rows.get(key) ?? null,
    setItem: async (key: string, value: string) => { rows.set(key, value); },
    deleteItem: async (key: string) => { rows.delete(key); } };
  const ports = createNativeDirectedInvitePorts(storage);
  const actions = await ports.memberAccess.readActions(context, personId);
  expect(actions?.canRemove).toBe(true);
  await expect(actions!.execute(operationId, "REMOVE"))
    .rejects.toThrow("response lost");
  const reopened = createNativeDirectedInvitePorts(storage);
  const original = (await reopened.attempts.readMemberAccess(context))?.original;
  expect(original).toMatchObject({ operationId, tripId,
    baseVector: [{ kind: "TRIP_ACCESS", id: tripId, revision: 7 }],
    payload: { personId, targetAccountId, coreEpoch: epoch } });
  await expect(reopened.memberAccess.hasPending(context)).resolves.toBe(true);
  await expect(reopened.memberAccess.recover(context)).resolves.toBeNull();
  expect(f.removal.recover).toHaveBeenCalledExactlyOnceWith(context, original);
  expect(f.removal.execute).toHaveBeenCalledTimes(1);
  expect(f.removal.resolveMemberRemovalInput).toHaveBeenCalledTimes(2);
  expect((await reopened.attempts.readMemberAccess(context))?.original).toEqual(original);
});
