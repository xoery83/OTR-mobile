import { coreUuid } from "@/domain/trip/tripCoreV2";
import { coreCanRead } from "@/domain/trip/tripCoreV2Mutation";
import {
  assertAccountRequestContext,
  type AccountRequestContext,
} from "../auth/accountRequestContext";
import { readAdoptedLocalSession, requireAdoptedUserId } from "../auth/authRepository";
import { readInitializedDatabase } from "../db/database";
import { getDefaultLedgerExpenseRepository } from "../repositories/defaultLedgerExpenseRepository";
import {
  createTripCoreV2Repository,
  type CoreAcceptedSnapshot,
} from "../repositories/tripCoreV2Repository";
import { tripCoreSha256Hex } from "../repositories/tripCoreSha256";
import { getAccountGeneration } from "../auth/accountGeneration";
import { subscribeLedgerOperationalSyncCompletion } from "./ledgerActivity";

export function selectExpenseTripItems(
  snapshot: CoreAcceptedSnapshot | null,
  scope: AccountRequestContext,
  expenseServerId: string,
) {
  if (
    !snapshot ||
    snapshot.actor.accountId !== scope.accountId ||
    snapshot.actor.tripId !== scope.tripId
  )
    return [];
  const { graph, actor } = snapshot;
  const itemIds = new Set(
    graph.expense_links
      .filter(
        (link) =>
          link.journey_id === scope.tripId &&
          link.expense_id === expenseServerId &&
          link.type === "ITINERARY_EVENT",
      )
      .map((link) => link.target_id),
  );
  return graph.itinerary_events.flatMap((item) => {
    const { id, title, experience_family: family } = item;
    return itemIds.has(id) &&
      item.trip_id === scope.tripId &&
      !item.hidden_at &&
      typeof id === "string" &&
      typeof title === "string" &&
      typeof family === "string" &&
      /^P[1-6]$/.test(family) &&
      coreCanRead(graph, actor, "ITEM", item)
      ? [{ id, title, family }]
      : [];
  });
}

export async function readLedgerExpenseTripItems(
  expenseId: string,
  tripId: string,
  generation: number,
  expectedServerId?: string,
) {
  if (!coreUuid.safeParse(tripId).success) return [];
  const core = createTripCoreV2Repository(
    await readInitializedDatabase(),
    requireAdoptedUserId,
    tripCoreSha256Hex,
  );
  const scope = await core.captureContext(tripId);
  if (scope.generation !== generation) return [];
  const ledger = await getDefaultLedgerExpenseRepository();
  const expense = await ledger.getExpense(expenseId);
  if (
    !expense?.serverId ||
    expense.journeyId !== tripId ||
    (expectedServerId !== undefined && expense.serverId !== expectedServerId) ||
    expense.deletedAt ||
    expense.status === "DELETED"
  )
    return [];
  const snapshot = await core.acceptedSnapshot(scope);
  await assertAccountRequestContext(scope, requireAdoptedUserId);
  return selectExpenseTripItems(snapshot, scope, expense.serverId);
}

export function selectItemExpenseIds(
  snapshot: CoreAcceptedSnapshot | null,
  scope: AccountRequestContext,
  itemId: string,
) {
  if (snapshot?.actor.accountId !== scope.accountId || snapshot.actor.tripId !== scope.tripId)
    return new Set<string>();
  const { graph, actor } = snapshot;
  const item = graph.itinerary_events.find((row) => row.id === itemId && row.trip_id === scope.tripId);
  if (!item || item.hidden_at || !coreCanRead(graph, actor, "ITEM", item))
    return new Set<string>();
  return new Set(graph.expense_links.flatMap((link) =>
    link.journey_id === scope.tripId && link.target_id === itemId &&
    link.type === "ITINERARY_EVENT" && typeof link.expense_id === "string"
      ? [link.expense_id] : [],
  ));
}

export async function readLedgerItemExpenses(itemId: string, tripId: string, generation: number) {
  if (!coreUuid.safeParse(tripId).success || !coreUuid.safeParse(itemId).success) return [];
  const core = createTripCoreV2Repository(
    await readInitializedDatabase(), requireAdoptedUserId, tripCoreSha256Hex,
  );
  const scope = await core.captureContext(tripId);
  if (scope.generation !== generation) return [];
  const ledger = await getDefaultLedgerExpenseRepository();
  return core.readItemExpensePresentation(scope, itemId, async (snapshot, pendingIds) => {
    const linked = selectItemExpenseIds(snapshot, scope, itemId);
    const pending = new Set(pendingIds);
    if (!linked.size && !pending.size) return [];
    const expenses = await ledger.listExpensesForJourney(tripId);
    await assertAccountRequestContext(scope, requireAdoptedUserId);
    const seen = new Set<string>();
    return expenses.flatMap(({ id, serverId, journeyId, title, original, economicDate, occurredAt, deletedAt, status }) => {
      const identity = serverId ?? id;
      if (journeyId !== tripId || deletedAt || status !== "ACCEPTED" || seen.has(identity) ||
          (!pending.has(id) && !(serverId && linked.has(serverId)))) return [];
      seen.add(identity);
      return [{ id, title, original, date: economicDate ?? occurredAt,
        linkedServerId: serverId && linked.has(serverId) ? serverId : null,
      }];
    });
  });
}

export function observeLedgerItemExpenses(
  itemId: string,
  tripId: string,
  generation: number,
  publish: (expenses: Awaited<ReturnType<typeof readLedgerItemExpenses>>) => void,
) {
  return observeTripRelations(tripId, generation, publish,
    () => readLedgerItemExpenses(itemId, tripId, generation), false);
}

export function observeLedgerExpenseTripItems(
  expenseId: string,
  tripId: string,
  generation: number,
  publish: (items: ReturnType<typeof selectExpenseTripItems>) => void,
  expectedServerId?: string,
) {
  return observeTripRelations(tripId, generation, publish,
    () => readLedgerExpenseTripItems(expenseId, tripId, generation, expectedServerId));
}

function observeTripRelations<Row extends { id: string }>(
  tripId: string, generation: number,
  publish: (rows: Row[]) => void, read: () => Promise<Row[]>,
  clearBeforeRead = true,
) {
  let active = true;
  let revision = 0;
  let latestTap = 0;
  const current = (expected: number) =>
    active && revision === expected && getAccountGeneration() === generation;
  const refresh = () => {
    const expected = ++revision;
    if (clearBeforeRead) publish([]);
    void read()
      .then((items) => {
        if (current(expected)) publish(items);
      })
      .catch(() => {
        if (current(expected)) publish([]);
      });
  };
  const stop = subscribeLedgerOperationalSyncCompletion((event) => {
    if (event.generation === generation && event.journeyIds.includes(tripId)) refresh();
  });
  refresh();
  return {
    async resolve(itemId: string) {
      const expected = revision;
      if (!current(expected)) return;
      const tap = ++latestTap;
      const items = await read();
      if (current(expected) && tap === latestTap)
        return items.find(({ id }) => id === itemId);
    },
    dispose() {
      active = false;
      stop();
    },
  };
}

export async function readNewExpenseItemSource(itemId: string, tripId: string, generation: number) {
  if (!coreUuid.safeParse(itemId).success || !coreUuid.safeParse(tripId).success)
    return null;
  if (!(await readAdoptedLocalSession())?.identity?.userId ||
      generation !== getAccountGeneration()) return null;
  const repository = createTripCoreV2Repository(
    await readInitializedDatabase(), requireAdoptedUserId, tripCoreSha256Hex,
  );
  const scope = await repository.captureContext(tripId);
  if (scope.generation !== generation) return null;
  try {
    const source = await repository.readNewExpenseItemSource(scope, itemId);
    return source && { itemId, generation, title: source.title, family: source.family };
  } catch (error) {
    if (error instanceof Error &&
        ["CORE_ACCESS_REVOKED", "CORE_READ_VERSION_MISMATCH"].includes(error.message)) return null;
    throw error;
  }
}

export async function openExpenseItemRelations(
  itemId: string,
  tripId: string,
  generation: number,
) {
  if (!coreUuid.safeParse(itemId).success || !coreUuid.safeParse(tripId).success)
    return null;
  const repository = createTripCoreV2Repository(
    await readInitializedDatabase(), requireAdoptedUserId, tripCoreSha256Hex,
  );
  const scope = await repository.captureContext(tripId);
  if (scope.generation !== generation) return null;
  const state = await repository.readExpenseItemChoices(scope, itemId);
  if (!state) return null;
  const { itemRevision, accessRevision } = state;
  return {
    ...state,
    change: itemRevision === undefined || accessRevision === undefined ? null :
      (choice: (typeof state.choices)[number]) =>
        repository.enqueueExpenseItemRelation(scope, itemId, { itemRevision, accessRevision, ...choice }),
  };
}
