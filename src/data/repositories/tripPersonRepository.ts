import type * as SQLite from "expo-sqlite";

import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { assertAccountRequestContext, captureAccountRequestContext } from "../auth/accountRequestContext";
import type { AccountUserId, TripId, TripPerson } from "@/domain/trip/person";
import { personCloudCreateKind } from "@/domain/trip/tripPersonCloudCreate";
import { localPersonCreateKind } from "@/domain/trip/localTripPerson";

const localPersonIntent = `op.owner_user_id=?
             AND op.trip_id=m.journey_id AND op.entity_id=m.id
             AND op.entity_type='TRIP_PERSON' AND op.operation_type IN (?,?)
             AND m.status='local'
             AND m.participation_revision IS NULL`;
const hasLocalPersonIntent = `EXISTS (SELECT 1 FROM sync_operations op WHERE ${localPersonIntent})`;

export function createTripPersonRepository(
  database: Pick<SQLite.SQLiteDatabase, "getAllAsync">,
  getActiveUserId: () => Promise<AccountUserId>,
) {
  return {
    async listLocalPendingPersonIds(tripId: TripId): Promise<string[]> {
      const scope = await captureAccountRequestContext(tripId, getActiveUserId);
      // A negative dependency comes from an owned local intent, even before Ledger hydrates.
      const rows = await database.getAllAsync<{ personId: string }>(
        `SELECT m.id AS personId FROM ledger_members m
         WHERE ${hasLocalPersonIntent} AND m.journey_id=? ORDER BY m.id`,
        scope.accountId,
        localPersonCreateKind,
        personCloudCreateKind,
        scope.tripId,
      );
      await assertAccountRequestContext(scope, getActiveUserId);
      return rows.map(({ personId }) => personId);
    },
    async listTripPersons(tripId: TripId): Promise<TripPerson[]> {
      const generation = getAccountGeneration();
      const userId = await getActiveUserId();
      // Shared Member cache is readable only in the current account's hydrated
      // Journey context. Person existence/role/status never grants permission.
      const persons = await database.getAllAsync<{
        tripId: TripId;
        personId: string;
        displayName: string;
        participationActive: number | null;
        participationRevision: number | null;
        localState: TripPerson["localState"] | null;
        connection: string | null;
      }>(
        `WITH RECURSIVE blocked_operations(id) AS (
           SELECT id FROM sync_operations
           WHERE owner_user_id=? AND trip_id=? AND status IN ('FAILED','CONFLICT')
           UNION
           SELECT child.id FROM sync_operations child
           JOIN blocked_operations parent ON child.dependency_operation_id=parent.id
           WHERE child.owner_user_id=? AND child.trip_id=? AND child.entity_type='TRIP_PERSON'
             AND child.status<>'COMPLETED'
         )
         SELECT m.journey_id AS tripId, m.id AS personId,
           m.display_name AS displayName,
           m.participation_active AS participationActive,
           m.participation_revision AS participationRevision,
           m.status AS connection,
           (SELECT CASE
              WHEN op.status='CONFLICT' AND op.operation_type='TRIP_PERSON_CLOUD_CREATE'
                AND op.last_error_code='PERSON_CREATE_STALE'
                THEN 'LOCAL_SYNC_STALE'
              WHEN blocked.id IS NOT NULL THEN 'LOCAL_SYNC_BLOCKED'
              ELSE 'LOCAL_PENDING' END
            FROM sync_operations op LEFT JOIN blocked_operations blocked ON blocked.id=op.id
            WHERE ${localPersonIntent}
            ORDER BY (blocked.id IS NULL AND op.status IN ('PENDING','PROCESSING','RETRYABLE','DEPENDENCY_BLOCKED')) DESC,
              blocked.id IS NOT NULL DESC, op.created_at DESC, op.id DESC LIMIT 1) AS localState
         FROM ledger_members m
         WHERE m.journey_id = ?
           AND EXISTS (SELECT 1 FROM ledger_actor_context actor
             WHERE actor.journey_id = m.journey_id AND actor.user_id = ?)
         ORDER BY m.display_name ASC, m.id ASC`,
        userId,
        tripId,
        userId,
        tripId,
        userId,
        localPersonCreateKind,
        personCloudCreateKind,
        tripId,
        userId,
      );
      const currentUserId = await getActiveUserId();
      if (generation !== getAccountGeneration() || userId !== currentUserId) {
        throw new Error("Account changed during Trip Person read.");
      }
      return persons.map(
        ({
          participationActive,
          participationRevision,
          localState,
          connection,
          ...person
        }): TripPerson => ({
          ...person,
          ...(localState ? { localState } : {}),
          ...(connection === "linked" ? { connection: "CONNECTED" as const } : {}),
          ...(connection === "unlinked" ? { connection: "NOT_CONNECTED" as const } : {}),
          participation:
            participationRevision === null
              ? null
              : {
                  isParticipating: participationActive === 1,
                  revision: participationRevision,
                },
        }),
      );
    },
  };
}
