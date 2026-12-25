import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  accountContactEmailPurpose,
  accountContactEmailPath,
} from "../../src/domain/auth/accountContactEmail";
import {
  createAccountContactEmailAuthority,
  type AccountContactEmailOperation,
  type AccountContactEmailSender,
  type AccountContactEmailState,
  type AccountContactEmailStore,
} from "./accountContactEmailAuthority";
import { accountContactEmailBoundary } from "./accountContactEmailHttp";

function fixture(
  sender = vi.fn<AccountContactEmailSender["send"]>().mockResolvedValue("ACCEPTED"),
) {
  const states = new Map<string, AccountContactEmailState>();
  const operations = new Map<string, AccountContactEmailOperation>();
  const destinationCooldowns = new Map<string, string>();
  const a = { id: randomUUID(), accountClass: "NORMAL_ACCOUNT" as const };
  const b = { id: randomUUID(), accountClass: "NORMAL_ACCOUNT" as const };
  const signal = new AbortController().signal;
  let time = Date.parse("2026-12-07T05:00:00Z");
  let serialized = Promise.resolve();

  const store: AccountContactEmailStore = {
    atomic(accountId, work) {
      const task = serialized.then(async () => {
        const state = states.get(accountId) ?? {
          verified: null,
          pending: null,
          lastRequestedAt: null,
        };
        let next = structuredClone(state);
        const writes = new Map<string, AccountContactEmailOperation>();
        const cooldowns = new Map<string, string>();
        const result = await work({
          read: async () => structuredClone(next),
          save: async (value) => {
            next = structuredClone(value);
          },
          findOperation: async (id) =>
            structuredClone(writes.get(id) ?? operations.get(accountId + id) ?? null),
          saveOperation: async (value) => {
            writes.set(value.receipt.operationId, structuredClone(value));
          },
          reserveRecipient: async (key, now, until) => {
            const prior = cooldowns.get(key) ?? destinationCooldowns.get(key);
            if (prior && prior > now) return false;
            cooldowns.set(key, until);
            return true;
          },
        });
        states.set(accountId, next);
        for (const [id, operation] of writes) operations.set(accountId + id, operation);
        for (const [id, expiresAt] of cooldowns) destinationCooldowns.set(id, expiresAt);
        return result;
      });
      serialized = task.then(
        () => undefined,
        () => undefined,
      );
      return task;
    },
  };
  const service = createAccountContactEmailAuthority({
    store,
    sender: { send: sender },
    verifierKey: new Uint8Array(32).fill(7),
    now: () => time,
  });
  const request = (email: string, operationId = randomUUID(), actor = a) =>
    service.execute(actor, { kind: "REQUEST_VERIFICATION", operationId, email }, signal);
  const verify = (
    challengeId: string,
    code: string,
    operationId = randomUUID(),
    actor = a,
  ) => service.execute(actor, { kind: "VERIFY", operationId, challengeId, code }, signal);
  async function pending() {
    const value = (await service.read(a)).pending;
    if (!value) throw new Error("Expected an active test challenge.");
    return value;
  }
  return {
    a,
    b,
    service,
    sender,
    states,
    operations,
    request,
    verify,
    pending,
    advance(ms: number) {
      time += ms;
    },
  };
}

describe("dedicated Contact Email verification", () => {
  it("uses verified Google contact until the Account verifies a replacement", async () => {
    const f = fixture();
    const googleContact = { email: "google@example.test", verifiedAt: "2026-12-01T00:00:00.000Z" };
    const owner = { ...f.a, googleContact };
    expect((await f.service.read(owner)).verified).toEqual(googleContact);
    expect((await f.service.read(f.b)).verified).toBeNull();
    expect(f.states.get(owner.id)?.verified).toBeNull();
    expect((await f.request(googleContact.email, randomUUID(), owner)).status).toBe("ALREADY_VERIFIED");
    expect(f.sender).not.toHaveBeenCalled();

    await f.request("replacement@example.test", randomUUID(), owner);
    expect((await f.service.read(owner)).verified).toEqual(googleContact);
    const challenge = await f.pending();
    await f.verify(challenge.challengeId, f.sender.mock.calls[0][0].code, randomUUID(), owner);
    expect((await f.service.read(owner)).verified?.email).toBe("replacement@example.test");
  });

  it("keeps the old verified address until the owning challenge succeeds", async () => {
    const f = fixture();
    await f.request("First@example.test");
    const first = await f.pending();
    const one = f.sender.mock.calls[0][0];
    expect(one).toMatchObject({
      purpose: accountContactEmailPurpose,
      email: "First@example.test",
    });
    expect(one.code).toMatch(/^\d{8}$/);
    await f.verify(first.challengeId, one.code);
    f.advance(60_000);
    await f.request("New@EXAMPLE.test");
    const second = await f.pending();
    expect(second.email).toBe("New@example.test");
    expect(await f.service.read(f.a)).toMatchObject({
      verified: { email: "First@example.test" },
    });
    expect(JSON.stringify(f.states.get(f.a.id))).not.toContain(one.code);
    expect(JSON.stringify(f.operations.get(f.a.id + one.operationId))).not.toContain(
      one.code,
    );
    const two = f.sender.mock.calls[1][0];
    const wrong = two.code === "00000000" ? "00000001" : "00000000";
    const original = randomUUID();
    expect(await f.verify(second.challengeId, wrong, original)).toMatchObject({
      status: "INVALID_CODE",
    });
    expect(await f.verify(second.challengeId, wrong, original)).toMatchObject({
      status: "INVALID_CODE",
    });
    expect((await f.pending()).attemptsRemaining).toBe(5);
    await expect(f.verify(second.challengeId, two.code, original)).rejects.toThrow(
      "OPERATION_MISMATCH",
    );
    expect(await f.verify(second.challengeId, two.code)).toMatchObject({
      status: "VERIFIED",
    });
    expect(await f.service.read(f.a)).toMatchObject({
      verified: { email: "New@example.test" },
      pending: null,
    });
    expect(await f.verify(second.challengeId, two.code)).toMatchObject({
      status: "CHALLENGE_UNAVAILABLE",
    });
  });

  it("recovers an ambiguous sender reply under the original operation and never resends it", async () => {
    const f = fixture(
      vi
        .fn<AccountContactEmailSender["send"]>()
        .mockRejectedValue(new Error("simulated disconnect")),
    );
    const id = randomUUID();
    expect(await f.request("me@example.test", id)).toMatchObject({
      status: "SEND_UNKNOWN",
    });
    expect(await f.service.recover(f.a, id)).toMatchObject({
      status: "SEND_UNKNOWN",
      operationId: id,
    });
    expect(await f.service.recover(f.b, id)).toBeNull();
    await f.request("me@example.test", id);
    expect(f.sender).toHaveBeenCalledTimes(1);
    const original = await f.pending();
    const code = f.sender.mock.calls[0][0].code;
    expect(await f.verify(original.challengeId, code, randomUUID(), f.b)).toMatchObject({
      status: "CHALLENGE_UNAVAILABLE",
    });
    expect(await f.verify(original.challengeId, code)).toMatchObject({
      status: "VERIFIED",
    });
    expect(await f.service.read(f.b)).toMatchObject({ verified: null, pending: null });
  });

  it("serializes duplicate send requests, throttles destination abuse and bounds guesses", async () => {
    const f = fixture();
    const operationId = randomUUID();
    await Promise.all([
      f.request("code@example.test", operationId),
      f.request("code@example.test", operationId),
    ]);
    expect(f.sender).toHaveBeenCalledTimes(1);
    const secondActor = await f.request("CODE@example.test", randomUUID(), f.b);
    expect(secondActor.status).toBe("RATE_LIMITED");
    const pending = await f.pending();
    const code = f.sender.mock.calls[0][0].code;
    const wrong = code === "00000000" ? "00000001" : "00000000";
    for (let i = 0; i < 5; i++)
      expect(await f.verify(pending.challengeId, wrong)).toMatchObject({
        status: "INVALID_CODE",
      });
    expect(await f.verify(pending.challengeId, wrong)).toMatchObject({
      status: "EXHAUSTED",
    });
    expect(await f.verify(pending.challengeId, code)).toMatchObject({
      status: "EXHAUSTED",
    });
    f.advance(600_000);
    expect(await f.verify(pending.challengeId, code)).toMatchObject({
      status: "EXPIRED",
    });
    expect(await f.service.read(f.a)).toMatchObject({ verified: null, pending: null });
  });

  it("keeps the HTTP port closed without runtime configuration and rejects guest or misbound intents", async () => {
    const f = fixture();
    const path = "https://example.test" + accountContactEmailPath;
    expect((await accountContactEmailBoundary(new Request(path), f.a)).status).toBe(503);
    expect(
      (
        await accountContactEmailBoundary(
          new Request(path),
          { id: f.a.id, accountClass: "ANONYMOUS" },
          f.service,
        )
      ).status,
    ).toBe(403);
    const operationId = randomUUID();
    function post(command: unknown, header = operationId) {
      return accountContactEmailBoundary(
        new Request(path + "/operations", {
          method: "POST",
          headers: { "Idempotency-Key": header },
          body: JSON.stringify(command),
        }),
        f.a,
        f.service,
      );
    }
    const command = {
      kind: "REQUEST_VERIFICATION",
      operationId,
      email: "me@example.test",
    };
    expect((await post(command, randomUUID())).status).toBe(400);
    expect((await post({ ...command, accountId: f.b.id })).status).toBe(400);
    const accepted = await post(command);
    expect(accepted.status).toBe(200);
    expect(accepted.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await accepted.json()).toMatchObject({ accountId: f.a.id, status: "SENT" });
    expect((await post({ ...command, email: "other@example.test" })).status).toBe(409);
    expect(f.sender).toHaveBeenCalledTimes(1);
  });
});
