import { expect, it, vi } from "vitest";
import { ApiClientError, createApiClient } from "@/data/api/client";
import { advanceAccountGeneration, getAccountGeneration } from "@/data/auth/accountGeneration";
import { createLedgerExpenseMutationTransport } from "./ledgerExpenseMutationTransport";

function fixture() {
  const accountId = "10000000-0000-4000-8000-000000000001";
  const tripId = "10000000-0000-4000-8000-000000000002";
  const scope = { accountId, tripId, generation: getAccountGeneration() };
  const get = vi.fn();
  const createClient = () => ({ get }) as unknown as ReturnType<typeof createApiClient>;
  const transport = createLedgerExpenseMutationTransport({
    readSession: async () => ({
      accessToken: "synthetic", refreshToken: null, expiresAt: null,
      identity: { userId: accountId, displayName: "QA", email: null },
    }),
    createClient,
  });
  const targetId = "10000000-0000-4000-8000-000000000003";
  const idempotencyKey = "old key";
  const query = `/v2/trips/${tripId}/ledger/operations/old%20key`;
  return { transport, get, scope, targetId, idempotencyKey, query };
}

const oldReader = () => new ApiClientError("Invalid request", "http", 400, "INVALID_PAYLOAD");

it.each(["EXPENSE", "EXPENSE_RESOLUTION"])("reads the original %s result through the old reader without resending", async (kind) => {
  const { transport, get, scope, targetId, idempotencyKey, query } = fixture();
  const original = { state: "CONFIRMED", operationId: idempotencyKey };
  get.mockRejectedValueOnce(oldReader()).mockResolvedValueOnce(original);
  const input = { scope, targetId, idempotencyKey };
  const result = kind === "EXPENSE"
    ? await transport.readTypedOperation({ ...input, exactKey: true, valuation: false })
    : await transport.readResolutionOperation(input);
  expect(result).toBe(original);
  const path = `${query}?kind=${kind}&targetId=${targetId}`;
  expect(get.mock.calls.map(([url]) => url)).toEqual([`${path}&exactKey=1`, path]);
});

it("treats an old reader's unconfirmed answer as UNKNOWN and disallows claimed exact absence", async () => {
  const { transport, get, scope, targetId, idempotencyKey } = fixture();
  const input = { scope, targetId, idempotencyKey, exactKey: true, valuation: false };
  get.mockRejectedValueOnce(oldReader()).mockResolvedValueOnce({ state: "UNKNOWN" });
  await expect(transport.readTypedOperation(input)).resolves.toEqual({ state: "UNKNOWN" });
  get.mockRejectedValueOnce(oldReader()).mockResolvedValueOnce({ state: "NO_COMMITTED_RESULT" });
  await expect(transport.readTypedOperation(input)).rejects.toThrow("Exact Expense receipt");
});

it("keeps a valid exact answer and leaves a denied lookup closed", async () => {
  const { transport, get, scope, targetId, idempotencyKey } = fixture();
  const input = { scope, targetId, idempotencyKey, exactKey: true, valuation: false };
  get.mockResolvedValueOnce({ state: "NO_COMMITTED_RESULT" });
  await expect(transport.readTypedOperation(input)).resolves.toEqual({ state: "NO_COMMITTED_RESULT" });
  get.mockRejectedValueOnce(new ApiClientError("Denied", "http", 403, "FORBIDDEN"));
  await expect(transport.readTypedOperation(input)).rejects.toMatchObject({ code: "TRIP_READ_FORBIDDEN" });
  expect(get).toHaveBeenCalledTimes(2);
});

it("does not make the fallback request after an Account-generation change", async () => {
  const { transport, get, scope, targetId, idempotencyKey } = fixture();
  get.mockImplementationOnce(async () => {
    advanceAccountGeneration();
    throw oldReader();
  });
  await expect(transport.readTypedOperation({
    scope, targetId, idempotencyKey, exactKey: true, valuation: false,
  })).rejects.toThrow();
  expect(get).toHaveBeenCalledOnce();
});
