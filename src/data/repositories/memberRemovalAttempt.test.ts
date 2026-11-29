import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync, unlinkSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import {
  actor,
  trip,
  memberCommand,
  memberReceipt,
} from "../../../backend/src/__fixtures__/tripCoreMemberAccess";
import { captureAccountRequestContext } from "../auth/accountRequestContext";
import { advanceAccountGeneration } from "../auth/accountGeneration";
import { createMemberClaimAttemptRepository } from "./memberClaimAttemptRepository";
import { coreMemberRevokeReceiptSchema, coreOrganizerCommandSchema, coreOrganizerReceiptSchema } from "@/domain/trip/tripCoreMemberAccess";
async function fixture() {
  const context = await captureAccountRequestContext(trip, async () => actor);
  const values = new Map<string, string>();
  const storage = {
    getItem: vi.fn(async (k: string) => values.get(k) ?? null),
    setItem: vi.fn(async (k: string, v: string) => {
      values.set(k, v);
    }),
    deleteItem: vi.fn(async (k: string) => {
      values.delete(k);
    }),
  };
  const command = memberCommand(),
    receipt = await memberReceipt(command);
  const result = {
    projection: "FULL" as const,
    domainReceiptId: command.operationId,
    receipt: coreMemberRevokeReceiptSchema.parse(receipt),
  };
  const removal = {
    resolveMemberRemovalInput: vi.fn<ReturnType<typeof import("../api/memberRemovalTransport").createMemberRemovalTransport>["resolveMemberRemovalInput"]>(async () => null),
    execute: vi.fn(async () => result),
    recover: vi.fn(async () => result as typeof result | null),
  };
  const repository = () =>
    createMemberClaimAttemptRepository(
      storage,
      async () => actor,
      undefined,
      undefined,
      undefined,
      removal,
    );
  return {
    context,
    values,
    storage,
    command,
    receipt: result.receipt,
    removal,
    repository,
  };
}
it("persists the original before POST, shares the existing slot and archives only a formal receipt", async () => {
  const f = await fixture();
  f.removal.execute.mockImplementationOnce(async () => {
    const saved = await f.repository().readRemoval(f.context);
    expect(saved?.original).toEqual(f.command);
    expect(saved?.receipt).toBeNull();
    return {
      projection: "FULL",
      domainReceiptId: f.command.operationId,
      receipt: f.receipt,
    };
  });
  await expect(f.repository().executeRemovalOnce(f.context, f.command)).resolves.toEqual(
    f.receipt,
  );
  await expect(
    f.repository().executeRemovalOnce(f.context, memberCommand()),
  ).rejects.toThrow("RECOVER_ORIGINAL_REQUIRED");
  await expect(f.repository().readResolution(f.context)).rejects.toThrow(
    "RECOVER_ORIGINAL_REQUIRED",
  );
  await f.repository().clearResolvedRemoval(f.context, f.command.operationId);
  expect(await f.repository().readRemoval(f.context)).toBeNull();
  await expect(f.repository().executeRemovalOnce(f.context, f.command)).rejects.toThrow(
    "ALREADY_RESOLVED",
  );
  expect(f.removal.execute).toHaveBeenCalledTimes(1);
});
it("process loss and absent recovery preserve UNKNOWN original without repost or a new operation", async () => {
  const f = await fixture();
  f.removal.execute.mockRejectedValueOnce(Error("response lost"));
  await expect(f.repository().executeRemovalOnce(f.context, f.command)).rejects.toThrow();
  f.removal.recover.mockResolvedValueOnce(null);
  await expect(f.repository().recoverRemoval(f.context)).resolves.toBeNull();
  await expect(
    f.repository().clearResolvedRemoval(f.context, f.command.operationId),
  ).rejects.toThrow();
  await expect(
    f.repository().executeRemovalOnce(f.context, memberCommand()),
  ).rejects.toThrow();
  expect((await f.repository().readRemoval(f.context))?.original.operationId).toBe(
    f.command.operationId,
  );
  await expect(f.repository().recoverRemoval(f.context)).resolves.toEqual(f.receipt);
  expect(f.removal.execute).toHaveBeenCalledTimes(1);
  expect(f.removal.recover).toHaveBeenLastCalledWith(f.context, f.command);
});
it("storage failure prevents dispatch; late generation prevents disposition apply", async () => {
  const f = await fixture();
  f.storage.setItem.mockRejectedValueOnce(Error("storage failed"));
  await expect(f.repository().executeRemovalOnce(f.context, f.command)).rejects.toThrow();
  expect(f.removal.execute).not.toHaveBeenCalled();
  f.removal.execute.mockImplementationOnce(async () => {
    advanceAccountGeneration();
    return {
      projection: "FULL",
      domainReceiptId: f.command.operationId,
      receipt: f.receipt,
    };
  });
  await expect(f.repository().executeRemovalOnce(f.context, f.command)).rejects.toThrow();
  expect([...f.values.values()].map((value) => JSON.parse(value))[0].receipt).toBeNull();
});
it("tampered retained receipts fail closed; the default capability cannot dispatch", async () => {
  const f = await fixture();
  await f.repository().executeRemovalOnce(f.context, f.command);
  const key = [...f.values.keys()][0],
    saved = JSON.parse(f.values.get(key)!);
  saved.receipt.receiptSha256 = "0".repeat(64);
  f.values.set(key, JSON.stringify(saved));
  await expect(f.repository().readRemoval(f.context)).rejects.toThrow();
  const closed = createMemberClaimAttemptRepository(f.storage, async () => actor);
  await expect(closed.executeRemovalOnce(f.context, memberCommand())).rejects.toThrow(
    "CAPABILITY_CLOSED",
  );
});
it("failed post-commit local save recovers the same original and concurrent submissions dispatch only once", async () => {
  const f = await fixture();
  f.storage.setItem.mockImplementationOnce(async (key, value) => { f.values.set(key, value); })
    .mockRejectedValueOnce(Error("receipt save failed"));
  const results = await Promise.allSettled([
    f.repository().executeRemovalOnce(f.context, f.command),
    f.repository().executeRemovalOnce(f.context, memberCommand()),
  ]);
  expect(results.every(result => result.status === "rejected")).toBe(true);
  expect(f.removal.execute).toHaveBeenCalledTimes(1);
  expect((await f.repository().readRemoval(f.context))?.receipt).toBeNull();
  await expect(f.repository().recoverRemoval(f.context)).resolves.toEqual(f.receipt);
  expect(f.removal.recover).toHaveBeenCalledExactlyOnceWith(f.context, f.command);
});

it("reopens an on-disk UNKNOWN original and archives the recovered receipt without a second POST", async () => {
  const f = await fixture(), dir = mkdtempSync(join(tmpdir(), "otr-removal-attempt-"));
  const path = (key: string) => join(dir, encodeURIComponent(key));
  const storage = {
    getItem: async (key: string) => existsSync(path(key)) ? readFileSync(path(key), "utf8") : null,
    setItem: async (key: string, value: string) => { writeFileSync(path(key), value); },
    deleteItem: async (key: string) => { unlinkSync(path(key)); },
  };
  const open = () => createMemberClaimAttemptRepository(storage, async () => actor,
    undefined, undefined, undefined, f.removal);
  try {
    f.removal.execute.mockRejectedValueOnce(Error("lost committed response"));
    await expect(open().executeRemovalOnce(f.context, f.command)).rejects.toThrow();
    expect((await open().readRemoval(f.context))?.original).toEqual(f.command);
    await expect(open().recoverRemoval(f.context)).resolves.toEqual(f.receipt);
    await open().clearResolvedRemoval(f.context, f.command.operationId);
    expect(await open().readRemoval(f.context)).toBeNull();
    await expect(open().executeRemovalOnce(f.context, f.command)).rejects.toThrow("ALREADY_RESOLVED");
    expect(f.removal.execute).toHaveBeenCalledTimes(1);
    expect(f.removal.recover).toHaveBeenCalledExactlyOnceWith(f.context, f.command);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
it("rejects wrong Trip and self-removal before dispatch and hides A's original from B", async () => {
  const f = await fixture();
  await expect(f.repository().executeRemovalOnce({ ...f.context, tripId: randomUUID() },
    f.command)).rejects.toThrow("SCOPE_MISMATCH");
  await expect(f.repository().executeRemovalOnce(f.context,
    { ...f.command, payload: { ...f.command.payload, targetAccountId: actor } })).rejects.toThrow("SCOPE_MISMATCH");
  expect(f.removal.execute).not.toHaveBeenCalled();
  expect(f.values.size).toBe(0);
  f.removal.execute.mockRejectedValueOnce(Error("UNKNOWN"));
  await expect(f.repository().executeRemovalOnce(f.context, f.command)).rejects.toThrow();
  const b = randomUUID(), bContext = await captureAccountRequestContext(trip, async () => b);
  const asB = createMemberClaimAttemptRepository(f.storage, async () => b,
    undefined, undefined, undefined, f.removal);
  expect(await asB.readRemoval(bContext)).toBeNull();
  await expect(asB.recoverRemoval(f.context)).rejects.toThrow();
  expect(f.removal.recover).not.toHaveBeenCalled();
  expect((await f.repository().readRemoval(f.context))?.original).toEqual(f.command);
});

it.each([true, false])("recovers Organizer enabled=%s through the same original slot without turning it into Member Removal", async enabled => {
  const f = await fixture();
  const command = coreOrganizerCommandSchema.parse({ ...memberCommand(), command: "SET_TRIP_ORGANIZER",
    payload: { ...f.command.payload, enabled } });
  const receipt = coreOrganizerReceiptSchema.parse(await memberReceipt(command));
  const result = { projection: "FULL" as const, domainReceiptId: command.operationId, receipt };
  const transport = { resolveMemberRemovalInput: vi.fn(async () => null),
    execute: vi.fn(async () => { throw Error("lost role response"); }),
    recover: vi.fn(async () => result as typeof result | null) };
  const open = () => createMemberClaimAttemptRepository(f.storage, async () => actor,
    undefined, undefined, undefined, transport);
  await expect(open().executeMemberAccessOnce(f.context, command)).rejects.toThrow("lost role response");
  expect((await open().readMemberAccess(f.context))?.original).toEqual(command);
  await expect(open().readRemoval(f.context)).rejects.toThrow("RECOVER_ORIGINAL_REQUIRED");
  await expect(open().recoverRemoval(f.context)).rejects.toThrow("RECOVER_ORIGINAL_REQUIRED");
  // The legacy removal API rejects Organizer input even from an untyped caller.
  await expect(open().executeRemovalOnce(f.context, command as never)).rejects.toThrow();
  transport.recover.mockResolvedValueOnce(null);
  expect(await open().recoverMemberAccess(f.context)).toBeNull();
  expect((await open().readMemberAccess(f.context))?.receipt).toBeNull();
  expect(await open().recoverMemberAccess(f.context)).toEqual(receipt);
  expect(transport.execute).toHaveBeenCalledTimes(1);
  expect(transport.recover).toHaveBeenLastCalledWith(f.context, command);
  await expect(open().clearResolvedRemoval(f.context, command.operationId)).rejects.toThrow();
  await open().clearResolvedMemberAccess(f.context, command.operationId);
  expect(await open().readMemberAccess(f.context)).toBeNull();
  await expect(open().executeMemberAccessOnce(f.context, command)).rejects.toThrow("ALREADY_RESOLVED");
});

it("consumes Person-only input once and recovers a lost response without resolving the Person again", async () => {
  const f = await fixture();
  const { payload, operationId, baseVector } = f.command;
  f.removal.resolveMemberRemovalInput.mockResolvedValue({
    actorAccountId: actor, tripId: trip, personId: payload.personId,
    targetAccountId: payload.targetAccountId, canRemove: true, canSetOrganizer: false, targetIsOrganizer: false,
    coreReference: { epoch: payload.coreEpoch, revision: 17, accessRevision: baseVector[0].revision },
  });
  f.removal.execute.mockRejectedValueOnce(Error("lost response"));
  const actions = await f.repository().readMemberAccessActions(f.context, payload.personId);
  const attempt = () => actions!.execute(operationId, "REMOVE");
  await expect(attempt()).rejects.toThrow("lost response");
  await expect(attempt()).rejects.toThrow("RECOVER_ORIGINAL_REQUIRED");
  expect(f.removal.resolveMemberRemovalInput.mock.calls).toEqual([
    [f.context, payload.personId], [f.context, payload.personId],
  ]);
  expect(f.removal.execute).toHaveBeenCalledExactlyOnceWith(f.context, f.command);
  expect(await f.repository().recoverMemberAccess(f.context)).toEqual(f.receipt);
  expect(f.removal.recover).toHaveBeenCalledExactlyOnceWith(f.context, f.command);
});

it("refuses to reuse a member confirmation after the same Person links to another Account", async () => {
  const f = await fixture();
  const { payload, operationId, baseVector } = f.command;
  const authorized = {
    actorAccountId: actor, tripId: trip, personId: payload.personId,
    targetAccountId: payload.targetAccountId, canRemove: true, canSetOrganizer: true, targetIsOrganizer: false,
    coreReference: { epoch: payload.coreEpoch, revision: 17, accessRevision: baseVector[0].revision },
  };
  f.removal.resolveMemberRemovalInput.mockResolvedValueOnce(authorized).mockResolvedValueOnce({
    ...authorized, targetAccountId: randomUUID(),
  });
  const repository = f.repository();
  const actions = await repository.readMemberAccessActions(f.context, payload.personId);
  await expect(actions!.execute(operationId, "REMOVE")).rejects.toThrow("MEMBER_ACCESS_TARGET_UNAVAILABLE");
  expect(f.removal.execute).not.toHaveBeenCalled();
  expect(await repository.readMemberAccess(f.context)).toBeNull();
});
