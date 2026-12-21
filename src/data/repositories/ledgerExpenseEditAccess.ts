import type { LedgerExpenseDatabase } from "./ledgerExpenseRepository";

type ExpenseActor = { role: string | null; memberId: string | null };

export function canEditLedgerExpense(role: string | null | undefined, locked: boolean) {
  return !locked && (role === "owner" || role === "group_member");
}

export function canManageLedgerExpense(
  actor: ExpenseActor | null,
  creatorMemberId: string | null,
  locked: boolean,
) {
  return !locked && (
    actor?.role === "owner" ||
    (actor?.role === "group_member" && actor.memberId !== null && actor.memberId === creatorMemberId)
  );
}

export async function hasRevokedLedgerTrip(
  database: Pick<LedgerExpenseDatabase, "getFirstAsync">, userId: string, journeyId: string,
) {
  return Boolean(await database.getFirstAsync(
    "SELECT 1 FROM trip_core_scopes WHERE account_id = ? AND trip_id = ? AND revoked = 1",
    userId,
    journeyId,
  ));
}

export async function assertLedgerExpenseEditable(
  database: LedgerExpenseDatabase,
  userId: string,
  journeyId: string,
  expenseId: string,
  serverId: string | null,
  creatorMemberId: string | null,
) {
  const actor = await database.getFirstAsync<ExpenseActor>(
    `SELECT role, member_id AS memberId FROM ledger_actor_context actor
     WHERE actor.user_id = ? AND actor.journey_id = ?
       AND NOT EXISTS (SELECT 1 FROM trip_core_scopes scope
         WHERE scope.account_id = actor.user_id AND scope.trip_id = actor.journey_id AND scope.revoked = 1)`,
    userId,
    journeyId,
  );
  if (!canManageLedgerExpense(actor, creatorMemberId, false))
    throw new Error("Expense write access is required.");
  const frozen = await database.getFirstAsync<{ found: number }>(
    `SELECT 1 AS found FROM ledger_settlement_inputs input
     JOIN ledger_settlements settlement ON settlement.id = input.settlement_id
     WHERE input.expense_id IN (?, ?) AND settlement.status IN
       ('FINALIZED', 'PARTIALLY_PAID', 'SETTLED') LIMIT 1`,
    expenseId,
    serverId,
  );
  if (frozen)
    throw new Error("This Expense belongs to a completed settlement and is read-only.");
}
