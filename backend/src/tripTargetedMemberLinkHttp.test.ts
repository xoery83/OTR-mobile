import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { targetedMemberLinkBoundary } from "./tripTargetedMemberLinkHttp";

const id = randomUUID;
const token = "a".repeat(64);
function fixture() {
  const tripId = id();
  const actor = { id: id(), accountClass: "NORMAL_ACCOUNT" as const };
  const inviteId = id();
  const personId = id();
  const operationId = id();
  const preview = {
    tripId,
    inviteId,
    personId,
    personName: "Synthetic member",
    tripName: "Synthetic trip",
    expiresAt: "2026-12-20T01:00:00Z",
  };
  const inspect = { action: "INSPECT", inviteId, token };
  const accept = {
    ...inspect,
    action: "ACCEPT",
    personId,
    operationId,
    explicitConsent: true,
  };
  const authority = vi.fn(async (): Promise<unknown> => preview);
  function request(body: unknown, key?: string, search = "") {
    return new Request(
      `https://example.test/v2/trips/${tripId}/targeted-member-link${search}`,
      {
        method: "POST",
        body: JSON.stringify(body),
        headers: key ? { "Idempotency-Key": key } : undefined,
      },
    );
  }
  return { tripId, actor, preview, inspect, accept, authority, request, operationId };
}
it("only previews the exact invitation, keeps the bearer out of the response and disables caching", async () => {
  const q = fixture();
  const output = await targetedMemberLinkBoundary(
    q.request(q.inspect),
    q.actor,
    q.authority,
  );
  expect(output.status).toBe(200);
  expect(output.headers.get("cache-control")).toContain("no-store");
  expect(await output.json()).toEqual(q.preview);
  expect(q.authority).toHaveBeenCalledWith(
    { actorAccountId: q.actor.id, tripId: q.tripId },
    q.inspect,
  );
  q.authority.mockResolvedValueOnce({ ...q.preview, tripId: id() });
  expect(
    (await targetedMemberLinkBoundary(q.request(q.inspect), q.actor, q.authority)).status,
  ).toBe(503);
});
it("requires formal account, exact operation key and explicit consent", async () => {
  const q = fixture();
  expect(
    (
      await targetedMemberLinkBoundary(
        q.request(q.accept, q.operationId),
        {
          ...q.actor,
          accountClass: "ANONYMOUS",
        },
        q.authority,
      )
    ).status,
  ).toBe(403);
  expect(
    (await targetedMemberLinkBoundary(q.request(q.accept, id()), q.actor, q.authority))
      .status,
  ).toBe(400);
  expect(
    (
      await targetedMemberLinkBoundary(
        q.request({ ...q.accept, explicitConsent: false }, q.operationId),
        q.actor,
        q.authority,
      )
    ).status,
  ).toBe(400);
  expect(
    (
      await targetedMemberLinkBoundary(
        q.request(q.inspect, undefined, "?token=" + token),
        q.actor,
        q.authority,
      )
    ).status,
  ).toBe(400);
  expect(q.authority).not.toHaveBeenCalled();
});
it("requires the original receipt to bind the same actor, trip, operation and person", async () => {
  const q = fixture();
  const receipt = {
    receiptVersion: 2,
    operationId: q.operationId,
    actorAccountId: q.actor.id,
    tripId: q.tripId,
    requestId: q.operationId,
    intentDigest: "9".repeat(64),
    commandKind: "SUBMIT_PENDING_CLAIM",
    beforeRevision: null,
    afterRevision: 1,
    outcome: "LINKED",
    acceptedAt: "2026-12-13T01:00:00Z",
    effects: {
      linkedPersonId: q.preview.personId,
      personCreateReceipt: null,
      provisionalRevocation: null,
    },
  };
  q.authority
    .mockResolvedValueOnce(receipt)
    .mockResolvedValueOnce({ ...receipt, requestId: id() });
  const profile = vi.fn(async () => {});
  const first = await targetedMemberLinkBoundary(
    q.request(q.accept, q.operationId),
    q.actor,
    q.authority,
    profile,
  );
  expect(first.status).toBe(200);
  expect(await first.json()).toEqual(receipt);
  expect(profile).toHaveBeenCalledBefore(q.authority);
  expect(
    (
      await targetedMemberLinkBoundary(
        q.request(q.accept, q.operationId),
        q.actor,
        q.authority,
      )
    ).status,
  ).toBe(503);
});
