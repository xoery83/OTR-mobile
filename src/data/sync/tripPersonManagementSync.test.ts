import { randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { getAccountGeneration } from "../auth/accountGeneration";
import { createTripPersonManagementTransport } from "./tripPersonManagementSync";
import type { TripPersonManagementCommand } from "@/domain/trip/tripPersonManagement";

const token = vi.hoisted(() => vi.fn());
vi.mock("../auth/sessionAccessToken", () => ({ sessionAccessToken: token }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  token.mockReset();
});

function fixture() {
  const scope = { accountId: randomUUID(), tripId: randomUUID(), generation: getAccountGeneration() };
  const request: TripPersonManagementCommand = {
    version: 1, operationId: randomUUID(), tripId: scope.tripId, personId: randomUUID(),
    expectedEpoch: randomUUID(), expectedAccessRevision: 3,
    expectedPersonUpdatedAt: "2026-12-05T00:00:00.000000Z", command: "RENAME", displayName: "New name",
  };
  const account = async () => scope.accountId;
  const transport = createTripPersonManagementTransport(account, () => true, async () => {});
  const send = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", send);
  vi.stubEnv("EXPO_PUBLIC_OTR_API_BASE_URL", "https://person-qa.invalid");
  token.mockResolvedValue({ token: "fixture", userId: scope.accountId });
  const response = {
    receiptVersion: 1, actorAccountId: scope.accountId, request, displayName: request.displayName,
    removed: false, committedAccessRevision: 4, personUpdatedAt: request.expectedPersonUpdatedAt,
    acceptedAt: request.expectedPersonUpdatedAt,
  };
  return { scope, request, transport, send, response };
}

it("keeps an unproven 401 on the original receipt path without a second POST", async () => {
  const f = fixture();
  f.send.mockResolvedValueOnce(Response.json({ error: { code: "INVALID_SESSION", requestId: randomUUID() } }, { status: 401 }));
  const mark = vi.fn(async () => {});
  const clear = vi.fn(async () => {});
  await expect(f.transport.submit(f.scope, f.request, mark, clear)).rejects.toThrow();
  expect(f.send).toHaveBeenCalledOnce();
  expect(mark).toHaveBeenCalledOnce();
  expect(clear).not.toHaveBeenCalled();
  expect(token).toHaveBeenCalledOnce();
});

it("re-arms the same exact command only after a correlated pre-handler rejection", async () => {
  const f = fixture();
  const requestId = randomUUID();
  f.send.mockResolvedValueOnce(Response.json({ error: { code: "INVALID_SESSION", requestId } },
    { status: 401, headers: { "x-request-id": requestId } })).mockResolvedValueOnce(Response.json(f.response));
  const mark = vi.fn(async () => {});
  const clear = vi.fn(async () => {});
  await expect(f.transport.submit(f.scope, f.request, mark, clear)).resolves.toEqual(f.response);
  expect(mark).toHaveBeenCalledTimes(2);
  expect(clear).toHaveBeenCalledOnce();
  expect(f.send.mock.calls.map(([, init]) => [init?.method, init?.body])).toEqual([
    ["POST", JSON.stringify(f.request)], ["POST", JSON.stringify(f.request)],
  ]);
  expect(token.mock.calls.map(([input]) => input.forceRefresh)).toEqual([false, true]);
});
