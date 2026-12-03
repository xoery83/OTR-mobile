import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { tripGeneralInviteBoundary } from "./tripGeneralInviteHttp";
import type { GeneralInviteAuthority } from "../../src/data/api/generalInviteContracts";

function fixture() {
  const user = { id: randomUUID(), accountClass: "NORMAL_ACCOUNT" as const }, tripId = randomUUID();
  const input = { operationId: randomUUID(), expiresAt: null, maxUses: 1 };
  const issue = vi.fn<GeneralInviteAuthority["issue"]>(async () => ({ status: "DENIED" }));
  const recover = vi.fn<GeneralInviteAuthority["recover"]>(async () => ({ status: "ABSENT_UNCONFIRMED" }));
  const delivery = vi.fn<GeneralInviteAuthority["delivery"]>(async () => null);
  const request = (suffix = "", body: unknown = input) => new Request(`https://unit.test/v2/trips/${tripId}/general-invite-operations${suffix}`, {
    method: "POST", headers: { "Idempotency-Key": input.operationId }, body: JSON.stringify(body),
  });
  return { user, tripId, input, port: { issue, recover, delivery }, request };
}
it("default closes issuer/recovery/delivery without invoking another authority", async () => {
  const f = fixture();
  for (const suffix of ["", "/recovery", "/delivery"]) expect((await tripGeneralInviteBoundary(f.request(suffix), f.user)).status).toBe(503);
  expect(f.port.issue).not.toHaveBeenCalled();
});
it("rejects missing explicit limits, role/actor injection and wrong original key before owning call", async () => {
  const f = fixture();
  for (const body of [{ operationId: f.input.operationId, expiresAt: null }, { ...f.input, actorAccountId: randomUUID() }, { ...f.input, maxUses: 0 }])
    expect((await tripGeneralInviteBoundary(f.request("", body), f.user, f.port)).status).toBe(400);
  const wrong = f.request(); wrong.headers.set("Idempotency-Key", randomUUID());
  expect((await tripGeneralInviteBoundary(wrong, f.user, f.port)).status).toBe(400); expect(f.port.issue).not.toHaveBeenCalled();
});
it("passes only normal server identity and distinguishes recovery from issuer and delivery", async () => {
  const f = fixture();
  expect((await tripGeneralInviteBoundary(f.request(), f.user, f.port)).status).toBe(403);
  expect(f.port.issue).toHaveBeenCalledExactlyOnceWith({ actorAccountId: f.user.id, tripId: f.tripId }, f.input);
  expect((await tripGeneralInviteBoundary(f.request("/recovery", { operationId: f.input.operationId }), f.user, f.port)).status).toBe(202);
  expect(f.port.recover).toHaveBeenCalledExactlyOnceWith({ actorAccountId: f.user.id, tripId: f.tripId }, f.input.operationId);
  expect((await tripGeneralInviteBoundary(f.request("/delivery", { operationId: f.input.operationId }), f.user, f.port)).status).toBe(403);
  expect(f.port.issue).toHaveBeenCalledOnce();
});
it("never echoes sensitive delivery error or accepts a foreign account delivery", async () => {
  const f = fixture(), marker = "synthetic-sensitive-marker";
  f.port.delivery.mockRejectedValueOnce(Error(marker));
  const result = await tripGeneralInviteBoundary(f.request("/delivery", { operationId: f.input.operationId }), f.user, f.port);
  expect(result.status).toBe(503); expect(await result.text()).not.toContain(marker);
  f.port.delivery.mockResolvedValueOnce({ accountId: randomUUID(), tripId: f.tripId, operationId: f.input.operationId,
    inviteId: randomUUID(), token: marker, expiresAt: "2026-11-23T00:00:00Z" });
  const foreign = await tripGeneralInviteBoundary(f.request("/delivery", { operationId: f.input.operationId }), f.user, f.port);
  expect(foreign.status).toBe(503); expect(await foreign.text()).not.toContain(marker);
});

it("distinguishes a valid close failure from recovery without exposing request or error data", async () => {
  const f = fixture(), observe = vi.fn();
  const marker = "synthetic-sensitive-marker";
  const lifecycle = vi.fn<NonNullable<GeneralInviteAuthority["lifecycle"]>>();
  lifecycle.mockRejectedValueOnce(Object.assign(new Error(marker), { code: "55P03" }));
  lifecycle.mockRejectedValueOnce(Object.assign(new Error(marker), { code: marker }));
  const port = { ...f.port, lifecycle };
  const close = { operationId: f.input.operationId, kind: "CLOSE", inviteId: randomUUID() };
  for (const failure of ["55P03", "unclassified"]) {
    const result = await tripGeneralInviteBoundary(f.request("", close), f.user, port, observe);
    expect(result.status).toBe(503);
    expect(await result.json()).toEqual({ status: "UNAVAILABLE" });
    expect(observe).toHaveBeenLastCalledWith({ action: "CLOSE", failure });
  }
  expect((await tripGeneralInviteBoundary(f.request("/recovery", { operationId: close.operationId }), f.user, port, observe)).status).toBe(202);
  expect(observe).toHaveBeenLastCalledWith({ action: "recovery" });
  expect(JSON.stringify(observe.mock.calls)).not.toContain(marker);
  expect(JSON.stringify(observe.mock.calls)).not.toContain(close.operationId);
});


it("only delivers a current private snapshot to its authenticated Account and Trip", async () => {
  const f = fixture(), marker = "synthetic-private-token";
  const state = { accountId: f.user.id, tripId: f.tripId, inviteId: randomUUID(), issueOperationId: randomUUID(),
    status: "OPEN" as const, revision: 2, expiresAt: null, maxUses: null, token: marker };
  const current = vi.fn<NonNullable<GeneralInviteAuthority["current"]>>(async () => state);
  const port = { ...f.port, current }, observe = vi.fn();
  const get = () => new Request(`https://unit.test/v2/trips/${f.tripId}/general-invite-operations/delivery`);
  const result = await tripGeneralInviteBoundary(get(), f.user, port, observe);
  expect(result.headers.get("Cache-Control")).toBe("private, no-store");
  expect(await result.json()).toEqual(state);
  expect(current).toHaveBeenCalledExactlyOnceWith({ actorAccountId: f.user.id, tripId: f.tripId });
  expect(observe).toHaveBeenCalledExactlyOnceWith({ action: "current" });
  expect(f.port.issue).not.toHaveBeenCalled();
  expect(f.port.delivery).not.toHaveBeenCalled();
  current.mockResolvedValueOnce({ ...state, accountId: randomUUID() });
  const foreign = await tripGeneralInviteBoundary(get(), f.user, port);
  expect(foreign.status).toBe(503);
  expect(await foreign.text()).not.toContain(marker);
  const { token: _token, ...metadata } = state;
  const management = { ...metadata, managementOnly: true as const };
  current.mockResolvedValueOnce(management);
  expect((await tripGeneralInviteBoundary(get(), f.user, port)).status).toBe(403);
  current.mockResolvedValueOnce(management);
  const upgraded = await tripGeneralInviteBoundary(new Request(get(), {
    headers: { "OTR-Trip-Invite-State": "2" },
  }), f.user, port);
  expect(upgraded.status).toBe(200);
  expect(await upgraded.json()).toEqual(management);
  current.mockRejectedValueOnce(Object.assign(Error(marker), { code: "42501" }));
  const denied = await tripGeneralInviteBoundary(get(), f.user, port);
  expect(denied.status).toBe(403);
  expect(await denied.text()).not.toContain(marker);
});
