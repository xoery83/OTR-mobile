import { beforeEach, expect, it, vi } from "vitest";
import { emptyCoreGraph } from "@/domain/trip/tripCoreV2Mutation";
import type { CoreAcceptedSnapshot } from "../repositories/tripCoreV2Repository";
import {
  observeLedgerExpenseTripItems,
  readLedgerExpenseTripItems,
  readLedgerItemExpenses,
  observeLedgerItemExpenses,
  selectExpenseTripItems,
} from "./ledgerExpenseTripItems";

const port = vi.hoisted(() => ({
  captureContext: vi.fn(),
  acceptedSnapshot: vi.fn(),
  readPendingNewItemExpenseIds: vi.fn(),
  getExpense: vi.fn(),
  listExpensesForJourney: vi.fn(),
  assertScope: vi.fn(),
  subscribe: vi.fn(),
}));
vi.mock("../auth/accountGeneration", () => ({ getAccountGeneration: () => 4 }));
vi.mock("./ledgerActivity", () => ({
  subscribeLedgerOperationalSyncCompletion: port.subscribe,
}));
vi.mock("../repositories/tripCoreV2Repository", () => ({
  createTripCoreV2Repository: () => ({
    ...port,
    readItemExpensePresentation: async (
      context: unknown, item: string, read: (snapshot: CoreAcceptedSnapshot | null, pendingIds: string[]) => unknown,
    ) => read(await port.acceptedSnapshot(context), await port.readPendingNewItemExpenseIds(context, item)),
  }),
}));
vi.mock("../repositories/defaultLedgerExpenseRepository", () => ({
  getDefaultLedgerExpenseRepository: async () => port,
}));
vi.mock("../auth/accountRequestContext", () => ({
  assertAccountRequestContext: port.assertScope,
}));
vi.mock("../auth/authRepository", () => ({ requireAdoptedUserId: vi.fn() }));
vi.mock("../db/database", () => ({ readInitializedDatabase: vi.fn() }));
vi.mock("../repositories/tripCoreSha256", () => ({ tripCoreSha256Hex: vi.fn() }));

const tripId = "b9eb9618-9730-4947-b5b4-0aabbdce9bf9";
const scope = { tripId, accountId: "actor", generation: 4 };
const expenseServerId = "server-expense";
function fixture(): CoreAcceptedSnapshot {
  const graph = emptyCoreGraph();
  const items = [
    { id: "plan", experience_family: "P1" },
    { id: "stay", experience_family: "P3" },
    { id: "private", visibility: "PRIVATE" },
    { id: "hidden", hidden_at: "2026-11-23" },
    { id: "cross-trip", trip_id: "other-trip" },
    { id: "unknown-family", experience_family: "UNKNOWN" },
    { id: "other-expense" },
    { id: "receipt" },
    { id: "foreign-relation" },
  ];
  graph.itinerary_events = items.map((item) => ({
    trip_id: tripId,
    title: item.id,
    visibility: "GROUP",
    owner_account_id: "other-account",
    experience_family: "P6",
    ...item,
  }));
  graph.expense_links = [...items, items[0]].map(({ id }) => ({
    journey_id: id === "foreign-relation" ? "other-trip" : tripId,
    target_id: id,
    type: id === "receipt" ? "RECEIPT" : "ITINERARY_EVENT",
    expense_id: id === "other-expense" ? "other-expense" : expenseServerId,
  }));
  return {
    graph,
    actor: { ...scope, active: true, canManageShared: false, personId: null, personIds: [] },
    certificate: {
      epoch: "epoch", revision: "2", access_revision: 1, applied_generation: 4,
      actor_person_binding_hash: "", roster_hash: "", manifest_sha256: "",
      ordinary_order_version: 0,
    },
    participatingPersonIds: [],
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  port.captureContext.mockResolvedValue(scope);
  port.acceptedSnapshot.mockResolvedValue(fixture());
  port.readPendingNewItemExpenseIds.mockResolvedValue([]);
  port.getExpense.mockResolvedValue({
    id: "local-expense", serverId: expenseServerId, journeyId: tripId, deletedAt: null,
  });
});

it("lists each authorized item once for an Expense with several accepted relations", () => {
  expect(selectExpenseTripItems(fixture(), scope, expenseServerId)).toEqual([
    { id: "plan", title: "plan", family: "P1" },
    { id: "stay", title: "stay", family: "P3" },
  ]);
});

it("uses the Ledger-confirmed server Expense identity and current account scope", async () => {
  await expect(readLedgerExpenseTripItems("local-expense", tripId, 4)).resolves.toHaveLength(2);
  expect(port.getExpense).toHaveBeenCalledWith("local-expense");
  expect(port.acceptedSnapshot).toHaveBeenCalledWith(scope);
  expect(port.assertScope).toHaveBeenCalledWith(scope, expect.any(Function));
});

it("does not read Trip relations for a local-only, deleted, or foreign Expense", async () => {
  for (const expense of [
    { serverId: null, journeyId: tripId },
    { serverId: expenseServerId, journeyId: tripId, deletedAt: "2026-11-23" },
    { serverId: expenseServerId, journeyId: "other-trip" },
  ]) {
    port.getExpense.mockResolvedValue(expense);
    await expect(readLedgerExpenseTripItems("local-expense", tripId, 4)).resolves.toEqual([]);
  }
  expect(port.acceptedSnapshot).not.toHaveBeenCalled();
});

it("withholds relationships when account scope or accepted access has changed", async () => {
  await expect(readLedgerExpenseTripItems("local-expense", tripId, 3)).resolves.toEqual([]);
  const foreign = fixture();
  foreign.actor.accountId = "old-account";
  expect(selectExpenseTripItems(foreign, scope, expenseServerId)).toEqual([]);
  port.assertScope.mockRejectedValue(new Error("ACCOUNT_CONTEXT_CHANGED"));
  await expect(readLedgerExpenseTripItems("local-expense", tripId, 4)).rejects.toThrow(
    "ACCOUNT_CONTEXT_CHANGED",
  );
});

it("clears mounted links on same-account access loss and refuses a late tap read", async () => {
  const stop = vi.fn();
  port.subscribe.mockReturnValue(stop);
  const publish = vi.fn();
  const reader = observeLedgerExpenseTripItems("local-expense", tripId, 4, publish);
  await vi.waitFor(() => expect(publish.mock.lastCall?.[0]).toHaveLength(2));

  let finish!: (snapshot: CoreAcceptedSnapshot) => void;
  port.acceptedSnapshot.mockReturnValueOnce(
    new Promise<CoreAcceptedSnapshot>((resolve) => { finish = resolve; }),
  );
  const oldTap = reader.resolve("plan");
  await vi.waitFor(() => expect(port.acceptedSnapshot).toHaveBeenCalledTimes(2));
  const notify = port.subscribe.mock.calls[0][0];
  notify({ generation: 4, journeyIds: ["unrelated-trip"] });
  expect(publish.mock.lastCall?.[0]).toHaveLength(2);
  port.acceptedSnapshot.mockResolvedValue(null);
  notify({ generation: 4, journeyIds: [tripId] });
  expect(publish.mock.lastCall?.[0]).toEqual([]);
  finish(fixture());
  await expect(oldTap).resolves.toBeUndefined();
  reader.dispose();
  expect(stop).toHaveBeenCalledOnce();
});

it("does not republish an older list after accepted relations are invalidated", async () => {
  let finish!: (snapshot: CoreAcceptedSnapshot) => void;
  port.acceptedSnapshot.mockReturnValueOnce(
    new Promise<CoreAcceptedSnapshot>((resolve) => { finish = resolve; }),
  );
  port.subscribe.mockReturnValue(vi.fn());
  const publish = vi.fn();
  const reader = observeLedgerExpenseTripItems("local-expense", tripId, 4, publish);
  await vi.waitFor(() => expect(port.acceptedSnapshot).toHaveBeenCalledOnce());
  port.acceptedSnapshot.mockResolvedValue(null);
  port.subscribe.mock.calls[0][0]({ generation: 4, journeyIds: [tripId] });
  await vi.waitFor(() => expect(publish).toHaveBeenCalledTimes(3));
  finish(fixture());
  await vi.waitFor(() => expect(port.assertScope).toHaveBeenCalledTimes(2));
  expect(publish.mock.calls).toEqual([[[]], [[]], [[]]]);
  reader.dispose();
});

it("rejects a replaced server identity before reading its current relations", async () => {
  await expect(readLedgerExpenseTripItems("local-expense", tripId, 4, "old-server-expense"))
    .resolves.toEqual([]);
  expect(port.acceptedSnapshot).not.toHaveBeenCalled();
});

it("returns only the most recent tapped relation when reads overlap", async () => {
  port.subscribe.mockReturnValue(vi.fn());
  const publish = vi.fn();
  const observer = observeLedgerExpenseTripItems("local-expense", tripId, 4, publish);
  await vi.waitFor(() => expect(publish.mock.lastCall?.[0]).toHaveLength(2));
  const firstRead = Promise.withResolvers<CoreAcceptedSnapshot>();
  port.acceptedSnapshot.mockReturnValueOnce(firstRead.promise);
  const first = observer.resolve("plan");
  await vi.waitFor(() => expect(port.acceptedSnapshot).toHaveBeenCalledTimes(2));
  await expect(observer.resolve("stay")).resolves.toMatchObject({ id: "stay" });
  firstRead.resolve(fixture());
  await expect(first).resolves.toBeUndefined();
  observer.dispose();
});

const linkedItem = "bbe04c86-2720-440e-a0f4-d24724300f6f";
const linkedExpense = (id: string, serverId: string, minor: number) => ({
  id, serverId, journeyId: tripId, title: id, status: "ACCEPTED",
  economicDate: "2026-12-04", occurredAt: "2026-12-03T12:00:00Z",
  deletedAt: null, original: { minor, currency: "NZD", scale: 2 },
});
function reverseFixture() {
  const snapshot = fixture();
  snapshot.graph.itinerary_events[0].id = linkedItem;
  snapshot.graph.expense_links.push(
    ...["server-one", "server-two", "server-one"].map(expense_id => ({
      expense_id, target_id: linkedItem, type: "ITINERARY_EVENT", journey_id: tripId,
    })),
    { expense_id: "not-authorized", target_id: linkedItem, type: "RECEIPT", journey_id: tripId },
    { expense_id: "from-another-trip", target_id: linkedItem, type: "ITINERARY_EVENT", journey_id: "foreign" },
  );
  port.acceptedSnapshot.mockResolvedValue(snapshot);
  port.listExpensesForJourney.mockResolvedValue([
    linkedExpense("local-one", "server-one", 2450),
    linkedExpense("local-two", "server-two", 1260),
    linkedExpense("duplicate", "server-one", 2450),
    linkedExpense("wrong-type", "not-authorized", 100),
    linkedExpense("wrong-trip", "from-another-trip", 100),
  ]);
  return snapshot;
}
it("joins authorized accepted relationships to scoped ledger rows once by server identity", async () => {
  reverseFixture();
  await expect(readLedgerItemExpenses(linkedItem, tripId, 4)).resolves.toEqual([
    { id: "local-one", linkedServerId: "server-one", title: "local-one", date: "2026-12-04", original: { minor: 2450, currency: "NZD", scale: 2 } },
    { id: "local-two", linkedServerId: "server-two", title: "local-two", date: "2026-12-04", original: { minor: 1260, currency: "NZD", scale: 2 } },
  ]);
});
it("shows an expense before server acceptance and keeps one row when the original link is accepted", async () => {
  const snapshot = reverseFixture();
  const expense = { ...linkedExpense("new-expense", "new-server-expense", 350), serverId: null };
  port.listExpensesForJourney.mockResolvedValue([expense]);
  port.readPendingNewItemExpenseIds.mockResolvedValue([expense.id]);
  await expect(readLedgerItemExpenses(linkedItem, tripId, 4)).resolves.toMatchObject([{ id: expense.id }]);

  snapshot.graph.expense_links.push({
    expense_id: "new-server-expense", target_id: linkedItem, type: "ITINERARY_EVENT", journey_id: tripId,
  });
  port.listExpensesForJourney.mockResolvedValue([{ ...expense, serverId: "new-server-expense" }]);
  port.readPendingNewItemExpenseIds.mockResolvedValue([]);
  await expect(readLedgerItemExpenses(linkedItem, tripId, 4)).resolves.toMatchObject([{ id: expense.id }]);
});
it("clears linked expenses on same Trip invalidation and denies old taps", async () => {
  reverseFixture();
  port.subscribe.mockReturnValue(vi.fn());
  const publish = vi.fn(), observer = observeLedgerItemExpenses(linkedItem, tripId, 4, publish);
  await vi.waitFor(() => expect(publish.mock.lastCall?.[0]).toHaveLength(2));
  const pending = Promise.withResolvers<CoreAcceptedSnapshot>();
  port.acceptedSnapshot.mockReturnValueOnce(pending.promise);
  const click = observer.resolve("local-one");
  await vi.waitFor(() => expect(port.acceptedSnapshot).toHaveBeenCalledTimes(2));
  port.acceptedSnapshot.mockResolvedValue(null);
  port.subscribe.mock.calls[0][0]({ generation: 4, journeyIds: [tripId] });
  await vi.waitFor(() => expect(publish.mock.lastCall?.[0]).toEqual([]));
  pending.resolve(fixture());
  await expect(click).resolves.toBeUndefined();
  observer.dispose();
});
