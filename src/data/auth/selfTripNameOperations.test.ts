import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import type { SelfNicknameCommand } from "@/domain/trip/tripPersonSelfNickname";
import { captureAccountRequestContext } from "./accountRequestContext";
import { createSelfTripNameOperations } from "./selfTripNameOperations";

async function fixture() {
  const accountId = randomUUID(), tripId = randomUUID(), personId = randomUUID();
  const account = async () => accountId;
  const scope = { ...await captureAccountRequestContext(tripId, account), personId };
  const original = {
    accountId, tripId, personId, contractVersion: 1 as const,
    nickname: "Assigned traveler", nicknameRevision: 1, observedAt: "2026-12-09T00:00:00Z",
  };
  const updated = { ...original, nickname: "Trip nickname", nicknameRevision: 2 };
  const records = new Map<string, string>();
  const storage = {
    getItem: async (key: string) => records.get(key) ?? null,
    setItem: async (key: string, value: string) => { records.set(key, value); },
    deleteItem: async (key: string) => { records.delete(key); },
  };
  const accepted = (command: SelfNicknameCommand) => ({
    receiptVersion: 1 as const, receiptId: randomUUID(),
    actorAccountId: accountId, tripId, personId, operationId: command.operationId,
    intentDigest: command.intentDigest, expectedNicknameRevision: command.expectedNicknameRevision,
    desiredNickname: command.nickname, outcome: "APPLIED" as const, acceptedAt: original.observedAt,
    prior: { nickname: original.nickname, nicknameRevision: 1 },
    resulting: { nickname: updated.nickname, nicknameRevision: 2 },
  });
  const read = vi.fn(async () => updated);
  const execute = vi.fn(async (_scope, command: SelfNicknameCommand) => ({
    receipt: accepted(command), idempotentReplay: false,
  }));
  const recover = vi.fn(async (_scope, command: SelfNicknameCommand) => ({
    kind: "EXACT_RECEIPT" as const, receipt: accepted(command),
  }));
  const repository = { read, execute, recover };
  const make = () => createSelfTripNameOperations(storage, account, repository);
  return { make, scope, original, updated, records, read, execute, recover };
}

it("keeps the original through response loss and after reopen recovers without another write", async () => {
  const f = await fixture();
  f.execute.mockRejectedValueOnce(Error("UNCONFIRMED"));
  await expect(f.make().save(f.scope, f.original, f.updated.nickname)).rejects.toThrow("UNCONFIRMED");
  const sent = f.execute.mock.calls[0][1];
  expect(f.records.size).toBe(1);
  expect(await f.make().read(f.scope)).toMatchObject({ pending: true });

  await expect(f.make().save(f.scope, f.original, "Other name")).rejects.toThrow("SELF_NICKNAME_ORIGINAL_RETAINED");
  expect(await f.make().recover(f.scope)).toEqual({ observation: f.updated, conflict: false });
  expect(f.recover).toHaveBeenCalledExactlyOnceWith(f.scope, sent);
  expect(f.execute).toHaveBeenCalledOnce();
  expect(f.records.size).toBe(0);
});

it("waits for independent readback before clearing an accepted save", async () => {
  const f = await fixture();
  f.read.mockResolvedValueOnce(f.original);
  await expect(f.make().save(f.scope, f.original, f.updated.nickname)).rejects.toThrow("SELF_NICKNAME_READBACK_PENDING");
  expect(f.records.size).toBe(1);
  expect(await f.make().recover(f.scope)).toMatchObject({ observation: f.updated });
  expect(f.execute).toHaveBeenCalledOnce();
});
