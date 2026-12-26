import { useDetailCloudRefresh } from "./useDetailCloudRefresh";
import { beforeEach, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({
  generation: 2,
  focus: null as any,
  listener: null as any,
  read: vi.fn(),
  principal: vi.fn(),
  stop: vi.fn(),
  observe: vi.fn(),
  release: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("react", () => ({ useCallback: (fn: any) => fn }));
vi.mock("expo-router", () => ({
  useFocusEffect: (fn: any) => {
    state.focus = fn;
  },
}));
vi.mock("@/data/auth/accountGeneration", () => ({
  getAccountGeneration: () => state.generation,
}));
vi.mock("@/data/auth/authRepository", () => ({
  readCommittedLocalSession: state.read,
  readCommittedLocalPrincipal: state.principal,
}));
vi.mock("@/data/sync/ledgerOperationalSync", () => ({
  subscribeLedgerOperationalSyncCompletion: (fn: any) => {
    state.listener = fn;
    return state.stop;
  },
}));
vi.mock("@/data/operations/tripReadActivity", () => ({
  observeForegroundTrip: state.observe,
  refreshTripFromCloud: state.refresh,
}));
const event = { accountId: "A", generation: 2, journeyIds: ["trip"] };
beforeEach(() => {
  vi.clearAllMocks();
  state.generation = 2;
  state.read.mockResolvedValue({ identity: { userId: "A" } });
  state.principal.mockResolvedValue({ kind: "ACCOUNT", accountId: "A" });
  state.observe.mockReturnValue(state.release);
  state.refresh.mockResolvedValue(undefined);
});
it("invalidates the matching Guest detail without opening a cloud read", async () => {
  state.read.mockResolvedValue(null);
  state.principal.mockResolvedValue({ kind: "GUEST", localId: "guest" });
  const invalidate = vi.fn();
  useDetailCloudRefresh("trip", 2, invalidate);
  state.focus();
  state.listener(event);
  state.listener({ ...event, accountId: "guest" });
  await Promise.resolve();
  expect(invalidate).toHaveBeenCalledOnce();
  expect(state.observe).not.toHaveBeenCalled();
  expect(state.refresh).not.toHaveBeenCalled();
});
it("refreshes the focused owning reader after accepted completion, never performs a write", async () => {
  const invalidate = vi.fn();
  useDetailCloudRefresh("trip", 2, invalidate);
  const close = state.focus();
  state.listener(event);
  await Promise.resolve();
  expect(state.observe).toHaveBeenCalledExactlyOnceWith({ tripId: "trip", accountId: "A", generation: 2 });
  expect(state.refresh).toHaveBeenCalledExactlyOnceWith("trip", { accountId: "A", generation: 2 });
  expect(invalidate).toHaveBeenCalledOnce();
  expect(invalidate.mock.calls[0][0](7)).toBe(8);
  close();
  expect(state.stop).toHaveBeenCalledOnce();
  expect(state.release).toHaveBeenCalledOnce();
});
it.each(["other-account", "other-trip", "old-generation", "closed", "read-failed"])(
  "withholds %s completion",
  async (kind) => {
    const invalidate = vi.fn();
    useDetailCloudRefresh("trip", 2, invalidate);
    const close = state.focus();
    if (kind === "closed") close();
    if (kind === "read-failed") state.principal.mockRejectedValue(Error("unavailable"));
    state.listener({
      ...event,
      ...(kind === "other-account" ? { accountId: "B" } : {}),
      ...(kind === "other-trip" ? { journeyIds: ["other"] } : {}),
      ...(kind === "old-generation" ? { generation: 1 } : {}),
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(invalidate).not.toHaveBeenCalled();
  },
);
it("fences a late session read after Account generation changes", async () => {
  let resolve!: (value: unknown) => void;
  state.read.mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  state.principal.mockImplementation(() => state.read().then(() => ({ kind: "ACCOUNT", accountId: "A" })));
  const invalidate = vi.fn();
  useDetailCloudRefresh("trip", 2, invalidate);
  state.focus();
  state.listener(event);
  state.generation = 3;
  resolve({ identity: { userId: "A" } });
  await Promise.resolve();
  expect(invalidate).not.toHaveBeenCalled();
  expect(state.observe).not.toHaveBeenCalled();
  expect(state.refresh).not.toHaveBeenCalled();
});

it("does not select a foreground Trip after the Detail loses focus before Auth resolves", async () => {
  let resolve!: (value: unknown) => void;
  state.read.mockReturnValue(new Promise((done) => { resolve = done; }));
  useDetailCloudRefresh("trip", 2, vi.fn());
  const close = state.focus();
  close();
  resolve({ identity: { userId: "A" } });
  await Promise.resolve();
  expect(state.observe).not.toHaveBeenCalled();
  expect(state.refresh).not.toHaveBeenCalled();
});
