import { coreUuid } from "@/domain/trip/tripCoreV2";
import { coreCanRead } from "@/domain/trip/tripCoreV2Mutation";
import {
  assertAccountRequestContext,
  type AccountRequestContext,
} from "../auth/accountRequestContext";
import { requireAdoptedUserId } from "../auth/authRepository";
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

export function observeLedgerExpenseTripItems(
  expenseId: string,
  tripId: string,
  generation: number,
  publish: (items: ReturnType<typeof selectExpenseTripItems>) => void,
  expectedServerId?: string,
) {
  let active = true;
  let revision = 0;
  let latestTap = 0;
  const current = (expected: number) =>
    active && revision === expected && getAccountGeneration() === generation;
  const refresh = () => {
    const expected = ++revision;
    publish([]);
    void readLedgerExpenseTripItems(expenseId, tripId, generation, expectedServerId)
      .then((items) => {
        if (current(expected)) publish(items);
      })
      .catch(() => undefined);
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
      const items = await readLedgerExpenseTripItems(expenseId, tripId, generation, expectedServerId);
      if (current(expected) && tap === latestTap)
        return items.find(({ id }) => id === itemId);
    },
    dispose() {
      active = false;
      stop();
    },
  };
}
