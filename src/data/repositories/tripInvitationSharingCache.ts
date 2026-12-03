import type { SQLiteDatabase } from "expo-sqlite";
import {
  assertAccountRequestContext,
  withAccountApplyGate,
  type AccountRequestContext,
} from "@/data/auth/accountRequestContext";
import { tripInvitationSnapshot, type TripInvitationSnapshot } from "@/domain/auth/tripInvitationSnapshot";
import { shareTripInvitationUrl } from "@/domain/trip/tripInvitationLink";

type Database = Pick<SQLiteDatabase, "getFirstAsync" | "getAllAsync" | "runAsync" | "withTransactionAsync">;
type Row = {
  revision: number;
  status: TripInvitationSnapshot["status"];
  invite_id: string;
  issue_operation_id: string;
  expires_at: string | null;
  max_uses: number | null;
  url: string | null;
  needs_refresh: number;
  retired_invite_id: string | null;
};

export function createTripInvitationSharingCache(
  db: Database,
  account: () => Promise<string>,
  clock = Date.now,
) {
  const get = (scope: AccountRequestContext) =>
    db.getFirstAsync<Row>(
      `SELECT revision,status,invite_id,issue_operation_id,expires_at,max_uses,url,needs_refresh,retired_invite_id
       FROM trip_invitation_sharing_cache WHERE account_id=? AND trip_id=?`,
      scope.accountId, scope.tripId,
    );
  const hasTripAccess = async (scope: AccountRequestContext) =>
    !(await db.getFirstAsync<{ revoked: number }>(
      "SELECT revoked FROM trip_core_scopes WHERE account_id=? AND trip_id=?",
      scope.accountId, scope.tripId,
    ))?.revoked;
  const clear = async (scope: AccountRequestContext) => {
    await db.runAsync(
      "DELETE FROM trip_invitation_sharing_cache WHERE account_id=? AND trip_id=?",
      scope.accountId, scope.tripId,
    );
  };

  return {
    async openTrips(scope: Pick<AccountRequestContext, "accountId" | "generation">) {
      await assertAccountRequestContext(scope, account);
      const rows = await db.getAllAsync<{ trip_id: string }>(
        `SELECT i.trip_id FROM trip_invitation_sharing_cache i
          LEFT JOIN trip_core_scopes s ON s.trip_id=i.trip_id AND s.account_id=i.account_id
          WHERE i.account_id=? AND (i.status='OPEN' OR i.needs_refresh=1) AND COALESCE(s.revoked,0)=0`,
        scope.accountId,
      );
      await assertAccountRequestContext(scope, account);
      return rows.map(row => row.trip_id);
    },
    invalidate(scope: AccountRequestContext) {
      return withAccountApplyGate(async () => {
        await assertAccountRequestContext(scope, account);
        await clear(scope);
      });
    },
    markAcceptedForRefresh(scope: AccountRequestContext, inviteId: string, issueOperationId: string, predecessor: string | null, closed: boolean) {
      return withAccountApplyGate(async () => {
        await assertAccountRequestContext(scope, account);
        await db.withTransactionAsync(async () => {
          if (!await hasTripAccess(scope)) return;
          const old = await get(scope);
          if (old) {
            if (old.invite_id !== predecessor && old.invite_id !== inviteId) return;
            if (!old.needs_refresh && old.invite_id === inviteId &&
                (closed ? old.status !== "OPEN" : old.issue_operation_id === issueOperationId)) return;
          }
          await db.runAsync(
            `INSERT INTO trip_invitation_sharing_cache
             (account_id,trip_id,revision,status,invite_id,issue_operation_id,retired_invite_id,needs_refresh)
             VALUES (?,?,0,'OPEN',?,?,?,1)
             ON CONFLICT (account_id,trip_id) DO UPDATE SET
               invite_id=excluded.invite_id,issue_operation_id=excluded.issue_operation_id,url=NULL,
               retired_invite_id=excluded.retired_invite_id,needs_refresh=1`,
            scope.accountId, scope.tripId, inviteId, issueOperationId, closed ? inviteId : predecessor,
          );
          await assertAccountRequestContext(scope, account);
        });
      });
    },
    read(scope: AccountRequestContext) {
      return withAccountApplyGate(async () => {
        await assertAccountRequestContext(scope, account);
        const allowed = await hasTripAccess(scope);
        const row = allowed ? await get(scope) : null;
        await assertAccountRequestContext(scope, account);
        if (!row || row.needs_refresh) return null;
        const status = row.status === "OPEN" && row.expires_at !== null && Date.parse(row.expires_at) <= clock()
          ? "EXPIRED" : row.status;
        return {
          inviteId: row.invite_id, issueOperationId: row.issue_operation_id,
          revision: row.revision, expiresAt: row.expires_at, maxUses: row.max_uses, status,
          url: status === "OPEN" ? row.url : null,
        };
      });
    },
    apply(scope: AccountRequestContext, input: TripInvitationSnapshot) {
      const next = tripInvitationSnapshot.parse(input);
      if (next.accountId !== scope.accountId || next.tripId !== scope.tripId)
        throw Error("TRIP_INVITATION_SNAPSHOT_SCOPE_MISMATCH");
      return withAccountApplyGate(async () => {
        await assertAccountRequestContext(scope, account);
        let changed = false;
        await db.withTransactionAsync(async () => {
          if (!await hasTripAccess(scope)) {
            await clear(scope);
            return;
          }
          const old = await get(scope);
          if (old && old.revision > next.revision) return;
          if (old?.needs_refresh && old.revision === next.revision) return;
          if (next.status === "OPEN" && old?.retired_invite_id === next.inviteId) return;
          const url = next.status === "OPEN" ? shareTripInvitationUrl(
            { tripId: next.tripId, inviteId: next.inviteId, token: next.token },
            process.env.EXPO_PUBLIC_OTR_API_BASE_URL, process.env.EXPO_PUBLIC_OTR_SYNC_TRANSPORT,
          ) : null;
          if (old?.revision === next.revision) {
            if (old.status !== next.status || old.invite_id !== next.inviteId ||
                old.issue_operation_id !== next.issueOperationId || old.expires_at !== next.expiresAt ||
                old.max_uses !== next.maxUses || old.url !== url)
              throw Error("TRIP_INVITATION_SNAPSHOT_REVISION_MISMATCH");
            return;
          }
          await db.runAsync(
            `INSERT INTO trip_invitation_sharing_cache
             (account_id,trip_id,revision,status,invite_id,issue_operation_id,expires_at,max_uses,url)
             VALUES (?,?,?,?,?,?,?,?,?)
             ON CONFLICT(account_id,trip_id) DO UPDATE SET
               revision=excluded.revision,status=excluded.status,invite_id=excluded.invite_id,
               issue_operation_id=excluded.issue_operation_id,expires_at=excluded.expires_at,max_uses=excluded.max_uses,url=excluded.url,needs_refresh=0`,
            scope.accountId, scope.tripId, next.revision, next.status, next.inviteId, next.issueOperationId,
            next.expiresAt, next.maxUses, url,
          );
          await assertAccountRequestContext(scope, account);
          changed = true;
        });
        return changed;
      });
    },
  };
}
