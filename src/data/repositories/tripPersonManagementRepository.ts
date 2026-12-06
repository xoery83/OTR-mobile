import type * as SQLite from "expo-sqlite";
import {
  assertAccountRequestContext,
  captureAccountRequestContext,
  withAccountApplyGate,
  type AccountRequestContext,
} from "../auth/accountRequestContext";
import { ApiClientError } from "../api/client";
import { createUuid } from "@/domain/localId";
import { coreUuid } from "@/domain/trip/tripCoreV2";
import { canonicalCoreJson, type Json } from "@/domain/trip/tripCoreV2Json";
import {
  personTimestampMicros,
  tripPersonManagementCommand,
  tripPersonManagementContext,
  type TripPersonManagementCommand,
  type TripPersonManagementContext,
  type TripPersonManagementReceipt,
} from "@/domain/trip/tripPersonManagement";
import { announceLedgerQueueWorkAvailable } from "../sync/ledgerQueueActivity";
import { createSyncOperationRepository, type SyncOperation } from "../sync/syncOperationRepository";
import {
  readTripPersonManagementIntent,
  tripPersonManageKind,
  type TripPersonManagementIntent,
} from "../sync/tripPersonManagementIntent";

type Database = Pick<SQLite.SQLiteDatabase, "getAllAsync" | "getFirstAsync" | "runAsync" | "withTransactionAsync">;
export type LocalTripPersonManagementContext = TripPersonManagementContext & { generation: number };
export type TripPersonManagementAction =
  | { command: "RENAME"; displayName: string }
  | { command: "REMOVE" };
export type TripPersonManagementOverlay = {
  personId: string;
  displayName?: string;
  removed?: true;
  state: "PENDING" | "CONFIRMED" | "FAILED";
  errorCode?: string;
};
const json = (value: unknown) => canonicalCoreJson(value as Json);

// Ledger's group_member projection may represent a Core Organizer. The exact
// server context is the mutation capability. SQLite proves current Trip scope.
const localManagementAuthority = `
  SELECT cert.epoch, cert.access_revision AS accessRevision
  FROM trip_core_read_certificates cert
  JOIN trip_core_scopes scope USING (account_id, trip_id)
  JOIN ledger_actor_context role ON role.user_id=cert.account_id AND role.journey_id=cert.trip_id
  JOIN trip_core_person_bindings self ON self.account_id=cert.account_id AND self.trip_id=cert.trip_id
    AND self.person_id=role.member_id AND self.linked_account_id=cert.account_id
  WHERE cert.account_id=? AND cert.trip_id=? AND scope.revoked=0
    AND cert.access_revision=scope.access_revision
    AND cert.complete=1 AND self.active=1 AND self.participating=1
`;
// A confirmed Ledger Person can arrive before Core refreshes its bindings. The
// server still supplies the exact Person capability. Reject known contradictions.
const locallyEligibleTarget = `EXISTS (
  SELECT 1 FROM ledger_members target
  WHERE target.journey_id=cert.trip_id AND target.id=?
    AND target.status IN ('unlinked','invite_pending')
    AND NOT EXISTS (
      SELECT 1 FROM trip_core_person_bindings binding
      WHERE binding.account_id=cert.account_id AND binding.trip_id=cert.trip_id
        AND binding.person_id=target.id AND (binding.active<>1 OR binding.linked_account_id IS NOT NULL)
    )
)`;

export function createTripPersonManagementRepository(
  database: Database, account: () => Promise<string>, clock = () => new Date().toISOString(),
) {
  const queue = createSyncOperationRepository(database, account);
  const authenticatedScope = (tripId: string) => captureAccountRequestContext(coreUuid.parse(tripId), account);
  async function localAuthority(scope: AccountRequestContext, personId?: string) {
    await assertAccountRequestContext(scope, account);
    const result = await database.getFirstAsync<{ epoch: string; accessRevision: number }>(
      localManagementAuthority + (personId ? ` AND ${locallyEligibleTarget}` : ""),
      scope.accountId,
      scope.tripId,
      ...(personId ? [personId] : []),
    );
    await assertAccountRequestContext(scope, account);
    return result;
  }
  async function assertDispatchScope(scope: AccountRequestContext) {
    if (!(await localAuthority(scope)))
      throw new ApiClientError("Person management access changed", "http", 403, "PERSON_MANAGEMENT_FORBIDDEN");
  }
  async function readCache(scope: AccountRequestContext, personId: string) {
    const proof = await localAuthority(scope, personId);
    if (!proof) return null;
    const row = await database.getFirstAsync<{ context_json: string }>(
      "SELECT context_json FROM trip_person_management_context WHERE account_id=? AND trip_id=? AND person_id=?",
      scope.accountId, scope.tripId, personId,
    );
    await assertAccountRequestContext(scope, account);
    if (!row) return null;
    const context = tripPersonManagementContext.parse(JSON.parse(row.context_json));
    return context.personId === personId && context.actorAccountId === scope.accountId &&
      context.tripId === scope.tripId && context.epoch === proof.epoch &&
      context.accessRevision >= proof.accessRevision ? context : null;
  }
  async function cache(scope: AccountRequestContext, personId: string, value: TripPersonManagementContext | null) {
    return withAccountApplyGate(() => database.withTransactionAsync(async () => {
      if (value) {
        const proof = await localAuthority(scope, personId);
        if (!proof || value.actorAccountId !== scope.accountId || value.tripId !== scope.tripId ||
            value.personId !== personId || value.epoch !== proof.epoch ||
            value.accessRevision < proof.accessRevision)
          throw new Error("PERSON_MANAGEMENT_CONTEXT_MISMATCH");
        const previous = await readCache(scope, personId);
        if (previous && (previous.accessRevision > value.accessRevision ||
            personTimestampMicros(previous.personUpdatedAt) > personTimestampMicros(value.personUpdatedAt))) return;
        await database.runAsync(
          `INSERT INTO trip_person_management_context (account_id,trip_id,person_id,context_json)
           VALUES (?,?,?,?) ON CONFLICT(account_id,trip_id,person_id)
           DO UPDATE SET context_json=excluded.context_json`,
          scope.accountId, scope.tripId, personId, json(value),
        );
      } else {
        await assertAccountRequestContext(scope, account);
        await database.runAsync(
          "DELETE FROM trip_person_management_context WHERE account_id=? AND trip_id=? AND person_id=?",
          scope.accountId, scope.tripId, personId,
        );
      }
      await assertAccountRequestContext(scope, account);
    }));
  }
  return {
    authenticatedScope,
    assertDispatchScope,
    async context(
      tripId: string,
      personId: string,
      fetchContext: (scope: AccountRequestContext, personId: string) => Promise<TripPersonManagementContext>,
    ): Promise<LocalTripPersonManagementContext | null> {
      const scope = await authenticatedScope(tripId);
      coreUuid.parse(personId);
      if (!(await localAuthority(scope, personId))) return null;
      try {
        await cache(scope, personId, await fetchContext(scope, personId));
      } catch (error) {
        await assertAccountRequestContext(scope, account);
        if (!(error instanceof ApiClientError) ||
            !(["network", "timeout"].includes(error.kind) || (error.status ?? 0) >= 500)) {
          await cache(scope, personId, null);
          return null;
        }
      }
      const observed = await readCache(scope, personId);
      return observed ? { ...observed, generation: scope.generation } : null;
    },
    async save(local: LocalTripPersonManagementContext, action: TripPersonManagementAction) {
      const { generation, ...input } = local;
      const context = tripPersonManagementContext.parse(input);
      const scope = await authenticatedScope(context.tripId);
      if (scope.accountId !== context.actorAccountId || scope.generation !== generation)
        throw new Error("PERSON_MANAGEMENT_CONTEXT_STALE");
      const operationId = await withAccountApplyGate(async () => {
        let id = createUuid();
        await database.withTransactionAsync(async () => {
          const current = await readCache(scope, context.personId);
          if (json(current) !== json(context) || (action.command === "REMOVE" && !context.canRemove))
            throw new Error("PERSON_MANAGEMENT_CONTEXT_STALE");
          const pending = await database.getFirstAsync<{ id: string; payload_json: string; status: string }>(
            `SELECT id,payload_json,status FROM sync_operations
             WHERE owner_user_id=? AND trip_id=? AND entity_type='TRIP_PERSON'
               AND entity_id=? AND operation_type=? AND status IN ('PENDING','PROCESSING','RETRYABLE','DEPENDENCY_BLOCKED')`,
            scope.accountId, scope.tripId, context.personId, tripPersonManageKind,
          );
          const command = tripPersonManagementCommand.parse({
            version: 1, operationId: pending?.id ?? id, tripId: scope.tripId, personId: context.personId,
            expectedEpoch: context.epoch, expectedAccessRevision: context.accessRevision,
            expectedPersonUpdatedAt: context.personUpdatedAt,
            ...(action.command === "RENAME" ? { command: "RENAME", displayName: action.displayName.trim() } : action),
          });
          const intent: TripPersonManagementIntent = { request: command, dispatch: "UNSENT" };
          if (pending) {
            id = pending.id;
            const retained = readTripPersonManagementIntent(pending.payload_json, {
              operationId: id, tripId: scope.tripId, personId: context.personId,
            });
            if (json(retained.request) === json(command)) return;
            if (retained.request.command !== "RENAME" || command.command !== "RENAME" ||
                retained.dispatch !== "UNSENT" || retained.receipt ||
                retained.request.expectedPersonUpdatedAt !== command.expectedPersonUpdatedAt)
              throw new Error("PERSON_MANAGEMENT_PENDING");
            const rewrite = await database.runAsync(
              `UPDATE sync_operations SET payload_json=?, updated_at=?
               WHERE id=? AND owner_user_id=? AND trip_id=? AND entity_type='TRIP_PERSON' AND entity_id=?
                 AND operation_type=? AND idempotency_key=id AND payload_json=?
                 AND status='PENDING' AND attempt_count=0 AND last_attempt_at IS NULL AND claim_owner IS NULL`,
              json(intent), new Date().toISOString(), id, scope.accountId, scope.tripId,
              context.personId, tripPersonManageKind, pending.payload_json,
            );
            if (rewrite.changes !== 1) throw new Error("PERSON_MANAGEMENT_PENDING");
          } else {
            await queue.enqueue({
              id, tripId: scope.tripId, entityType: "TRIP_PERSON", entityId: context.personId,
              operationType: tripPersonManageKind, idempotencyKey: id, baseVersion: null,
              payloadJson: json(intent), status: "PENDING", nextAttemptAt: null,
            });
          }
          await assertAccountRequestContext(scope, account);
        });
        return id;
      });
      announceLedgerQueueWorkAvailable();
      return { operationId };
    },
    async retainClaim(
      scope: AccountRequestContext,
      op: SyncOperation,
      prior: TripPersonManagementIntent,
      next: TripPersonManagementIntent,
      assertCurrent = () => {},
    ) {
      return withAccountApplyGate(() => database.withTransactionAsync(async () => {
        await assertDispatchScope(scope);
        if (!op.claimOwner) throw new Error("PERSON_MANAGEMENT_CLAIM_REQUIRED");
        assertCurrent();
        const now = clock();
        const updated = await database.runAsync(
          `UPDATE sync_operations SET payload_json=?,updated_at=?
           WHERE id=? AND owner_user_id=? AND trip_id=? AND entity_type='TRIP_PERSON' AND entity_id=?
             AND operation_type=? AND idempotency_key=id AND status='PROCESSING' AND claim_owner=?
             AND lease_expires_at>? AND payload_json=?`,
          json(next), now, op.id, scope.accountId, scope.tripId, op.entityId,
          tripPersonManageKind, op.claimOwner, now, json(prior),
        );
        if (updated.changes !== 1) throw new Error("PERSON_MANAGEMENT_CLAIM_CHANGED");
        if (next.receipt) {
          const receipt = next.receipt;
          if (receipt.request.command === "RENAME" && samePersonManagementReceipt(receipt, scope, next.request)) {
            const member = await database.getFirstAsync<{ updated_at: string }>(
              `SELECT updated_at FROM ledger_members
               WHERE journey_id=? AND id=? AND status IN ('unlinked','invite_pending')`,
              scope.tripId, op.entityId,
            );
            if (member && personTimestampMicros(member.updated_at) <= personTimestampMicros(receipt.personUpdatedAt)) {
              await database.runAsync(
                `UPDATE ledger_members SET display_name=?, updated_at=?
                 WHERE journey_id=? AND id=? AND updated_at=?`,
                receipt.displayName, receipt.personUpdatedAt, scope.tripId, op.entityId, member.updated_at,
              );
            }
          }
          await database.runAsync(
            "DELETE FROM trip_person_management_context WHERE account_id=? AND trip_id=? AND person_id=?",
            scope.accountId, scope.tripId, op.entityId,
          );
        }
        await assertAccountRequestContext(scope, account);
        assertCurrent();
      }));
    },
    async overlay(tripId: string): Promise<TripPersonManagementOverlay[]> {
      const scope = await authenticatedScope(tripId);
      if (!(await localAuthority(scope))) return [];
      const rows = await database.getAllAsync<{
        id: string; entity_id: string; payload_json: string; status: string; latest: string | null; errorCode: string | null;
      }>(
        `SELECT op.id,op.entity_id,op.payload_json,op.status,m.updated_at AS latest,
                op.last_error_code AS errorCode FROM sync_operations op
         LEFT JOIN ledger_members m ON m.journey_id=op.trip_id AND m.id=op.entity_id
         WHERE op.owner_user_id=? AND op.trip_id=? AND op.entity_type='TRIP_PERSON' AND op.operation_type=?
           AND op.idempotency_key=op.id AND (m.status IS NULL OR m.status IN ('unlinked','invite_pending','removed'))
           AND NOT EXISTS(SELECT 1 FROM trip_core_person_bindings p
             WHERE p.account_id=op.owner_user_id AND p.trip_id=op.trip_id AND p.person_id=op.entity_id
               AND p.linked_account_id IS NOT NULL)
         ORDER BY op.rowid DESC`,
        scope.accountId, scope.tripId, tripPersonManageKind,
      );
      await assertAccountRequestContext(scope, account);
      const found = new Map<string, TripPersonManagementOverlay>();
      for (const row of rows) {
        if (found.has(row.entity_id)) continue;
        let intent: TripPersonManagementIntent;
        try {
          intent = readTripPersonManagementIntent(row.payload_json, {
            operationId: row.id, tripId: scope.tripId, personId: row.entity_id,
          });
        } catch {
          continue;
        }
        const item: TripPersonManagementOverlay = { personId: row.entity_id, state: "FAILED" };
        const receipt = intent.receipt;
        if (receipt?.actorAccountId === scope.accountId && json(receipt.request) === json(intent.request)) {
          item.state = "CONFIRMED";
          if (receipt.removed) item.removed = true;
          else if (!row.latest || !Number.isFinite(personTimestampMicros(row.latest)) ||
              personTimestampMicros(row.latest) <= personTimestampMicros(receipt.personUpdatedAt))
            item.displayName = receipt.displayName;
        } else if (["PENDING", "PROCESSING", "RETRYABLE", "DEPENDENCY_BLOCKED"].includes(row.status)) {
          item.state = "PENDING";
          if (intent.request.command === "REMOVE") item.removed = true;
          else item.displayName = intent.request.displayName;
        } else if (row.errorCode && /^PERSON_MANAGEMENT_[A-Z_]+$/.test(row.errorCode)) {
          item.errorCode = row.errorCode;
        }
        found.set(row.entity_id, item);
      }
      return [...found.values()];
    },
  };
}

export const samePersonManagementReceipt = (
  receipt: TripPersonManagementReceipt,
  scope: AccountRequestContext,
  request: TripPersonManagementCommand,
) => receipt.actorAccountId === scope.accountId && json(receipt.request) === json(request);

async function nativePersonManagement() {
  const [{ requireActiveUserId }, { readInitializedDatabase }] = await Promise.all([
    import("../auth/authRepository"), import("../db/database"),
  ]);
  return {
    account: requireActiveUserId,
    repository: createTripPersonManagementRepository(await readInitializedDatabase(), requireActiveUserId),
  };
}

export async function readPersonManagementContext(tripId: string, personId: string) {
  const { account, repository } = await nativePersonManagement();
  const { createTripPersonManagementTransport } = await import("../sync/tripPersonManagementSync");
  return repository.context(tripId, personId,
    createTripPersonManagementTransport(account, () => true, repository.assertDispatchScope).context);
}

export async function savePersonManagement(context: LocalTripPersonManagementContext, action: TripPersonManagementAction) {
  const { repository } = await nativePersonManagement();
  return repository.save(context, action);
}

export async function listPersonManagementOverlay(tripId: string) {
  const { repository } = await nativePersonManagement();
  return repository.overlay(tripId);
}
