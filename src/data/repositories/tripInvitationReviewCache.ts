import type { SQLiteDatabase } from "expo-sqlite";
import {
  assertAccountRequestContext,
  withAccountApplyGate,
  type AccountRequestContext,
} from "@/data/auth/accountRequestContext";
import type { TripInvitationReview } from "./tripInvitationReviewIndex";

type Database = Pick<SQLiteDatabase, "getAllAsync" | "getFirstAsync" | "runAsync" | "withTransactionAsync">;

export function createTripInvitationReviewCache(db: Database, account: () => Promise<string>) {
  const scopeArgs = ({ accountId, tripId }: AccountRequestContext) => [accountId, tripId];
  const hasTripAccess = async (scope: AccountRequestContext) => !(await db.getFirstAsync<{ revoked: number }>(
    "SELECT revoked FROM trip_core_scopes WHERE account_id=? AND trip_id=?", ...scopeArgs(scope),
  ))?.revoked;
  function scoped<T>(scope: AccountRequestContext, operation: () => Promise<T>) {
    return withAccountApplyGate(async () => {
      await assertAccountRequestContext(scope, account);
      const result = await operation();
      await assertAccountRequestContext(scope, account);
      return result;
    });
  }
  return {
    read(scope: AccountRequestContext) {
      return scoped(scope, async () => !await hasTripAccess(scope) ? [] :
        db.getAllAsync<TripInvitationReview>(
          `SELECT request_id AS requestId, expires_at AS expiresAt FROM trip_invitation_review_summary
           WHERE account_id=? AND trip_id=? AND expires_at>? ORDER BY request_id`, ...scopeArgs(scope), Date.now(),
        ));
    },
    replace(scope: AccountRequestContext, reviews: readonly TripInvitationReview[], current: () => boolean) {
      return scoped(scope, async () => {
        let applied: TripInvitationReview[] | null = null;
        await db.withTransactionAsync(async () => {
          if (!current()) return;
          const rows = await hasTripAccess(scope) ? reviews.filter(row => row.expiresAt > Date.now()) : [];
          if (!current()) return;
          await db.runAsync("DELETE FROM trip_invitation_review_summary WHERE account_id=? AND trip_id=?", ...scopeArgs(scope));
          for (const row of rows)
            await db.runAsync(
              "INSERT INTO trip_invitation_review_summary (account_id,trip_id,request_id,expires_at) VALUES (?,?,?,?)",
              ...scopeArgs(scope), row.requestId, row.expiresAt,
            );
          applied = rows;
        });
        return applied;
      });
    },
    remove(scope: AccountRequestContext, requestId: string) {
      return scoped(scope, () => db.runAsync(
        "DELETE FROM trip_invitation_review_summary WHERE account_id=? AND trip_id=? AND request_id=?",
        ...scopeArgs(scope), requestId,
      ));
    },
  };
}
