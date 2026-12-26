import { readTripPersonManagementIntent, tripPersonManageKind } from "./tripPersonManagementIntent";
import { retainedDeferredTripMetadataSchema } from "@/domain/trip/tripDeferredMetadata";
import { canonicalCoreJson, type Json } from "@/domain/trip/tripCoreV2Json";
import { readTripMetadataConfirmation } from "../repositories/tripMetadataConfirmation";
import type { CoreInstructionParentScope } from "@/domain/trip/tripCoreInstructionParent";
import {
  personCloudCreateKind,
  personCloudCreateSchema,
  personCloudCreateWireSchema,
} from "@/domain/trip/tripPersonCloudCreate";
import type * as SQLite from "expo-sqlite";
import { z } from "zod";
import { structuredTripCreateRequestSchema } from "@/domain/trip/tripStructuredDestinationContract";
import { tripMetadataWireUpdateSchema } from "@/domain/trip/tripMetadataV2Contract";
import type { CoreCommand } from "@/domain/trip/tripCoreV2Commands";
import {
  validateCoreCommand,
  isReviewedSourceCreate,
  isNormalManualCoreCommand,
  isManualItemDocumentUnlink,
  isManualDocumentTitleEdit,
  isManualP2DetailsPatch,
  isNormalImportCoreCommand,
  isNormalManualCreate,
} from "@/domain/trip/tripCoreV2Commands";
import type { TripCreateTarget } from "@/domain/trip/tripCreateContract";
import {
  captureAccountScope,
  assertAccountRequestContext,
} from "../auth/accountRequestContext";
import { ApiClientError } from "../api/client";
import type { createTripDeferredMetadataRepository } from "../repositories/tripDeferredMetadataRepository";

export const normalTripSyncScopeSchema = z.strictObject({
  accountId: z.uuid(),
  newTripsFrom: z.iso.datetime(),
  manualOnly: z.boolean().optional(),
});
export type NormalTripSyncScope = z.infer<typeof normalTripSyncScopeSchema>;
type Row = {
  id: string;
  trip_id: string;
  entity_id: string;
  idempotency_key: string;
  entity_type: string;
  operation_type: string;
  payload_json: string;
  dependency_operation_id?: string | null;
  attempt_count?: number;
  failure_category?: string | null;
  last_error_code?: string | null;
  intent_state?: string;
  status?: string;
  claim_owner?: string | null;
  last_attempt_at?: string | null;
  pending_children_json?: string | null;
  independent_rejected_person?: number;
};
// Keep a rejected predecessor ahead of its dependents so one wake can recover the chain.
export const serverParentQueueSql = `SELECT op.*, CASE
   WHEN op.status='CONFLICT' AND NOT EXISTS(
     SELECT 1 FROM sync_operations dependent
     WHERE dependent.dependency_operation_id=op.id
       AND dependent.owner_user_id=op.owner_user_id AND dependent.trip_id=op.trip_id
       AND dependent.status NOT IN ('COMPLETED','FAILED','CONFLICT')
   ) THEN 1 ELSE 0 END AS independent_rejected_person
 FROM sync_operations op
 LEFT JOIN local_trip_containers trip ON trip.account_id=op.owner_user_id AND trip.id=op.trip_id
 WHERE op.owner_user_id=? AND (
   (op.created_at>=? AND trip.id IS NULL)
   OR (op.entity_type='TRIP_PERSON' AND op.operation_type='TRIP_PERSON_MANAGE')
   OR (op.entity_type='TRIP_PERSON' AND op.operation_type='TRIP_PERSON_CLOUD_CREATE'
     AND CASE WHEN json_valid(op.payload_json) THEN json_extract(op.payload_json,'$.version') IN (2,3) ELSE 0 END)
 )
 AND NOT EXISTS(SELECT 1 FROM trip_core_scopes authority
   WHERE authority.account_id=op.owner_user_id AND authority.trip_id=op.trip_id AND authority.revoked=1)
 AND ((op.entity_type='TRIP' AND op.operation_type='UPDATE_TRIP_METADATA')
 OR (op.entity_type='TRIP_PERSON' AND op.operation_type IN ('TRIP_PERSON_CLOUD_CREATE','TRIP_PERSON_MANAGE'))
 OR (op.entity_type='TRIP_READBACK' AND op.operation_type='TRIP_NORMAL_READBACK')
 OR (op.entity_type='TRIP_LOCAL_ACTION' AND op.operation_type='TRIP_METADATA_DEFERRED'))
 AND (op.status IN ('PENDING','RETRYABLE','DEPENDENCY_BLOCKED','PROCESSING')
 OR (op.operation_type='UPDATE_TRIP_METADATA' AND op.status='COMPLETED')
 OR (op.operation_type='TRIP_PERSON_CLOUD_CREATE' AND op.status='CONFLICT'
   AND op.last_error_code='PERSON_CREATE_STALE' AND op.last_attempt_at IS NOT NULL
   AND CASE WHEN json_valid(op.payload_json) THEN json_extract(op.payload_json,'$.version')=2 ELSE 0 END
   AND NOT EXISTS(SELECT 1 FROM sync_operations successor WHERE successor.owner_user_id=op.owner_user_id
     AND successor.trip_id=op.trip_id AND successor.entity_type=op.entity_type
     AND successor.entity_id=op.entity_id AND successor.operation_type=op.operation_type
     AND CASE WHEN json_valid(successor.payload_json) THEN json_extract(successor.payload_json,'$.version')=3 ELSE 0 END)))
 ORDER BY CASE
   WHEN op.status='COMPLETED' OR op.operation_type='TRIP_NORMAL_READBACK' THEN 2
   ELSE independent_rejected_person
 END, op.created_at,op.id`;
export function serverParentQueueKind(
  operation: Row,
): "metadata" | "person" | "personManage" | "readback" | "deferred" | null {
  if (operation.id !== operation.idempotency_key) return null;
  try {
    if (operation.entity_type === "TRIP_PERSON" && operation.operation_type === tripPersonManageKind) {
      readTripPersonManagementIntent(operation.payload_json, {
        operationId: operation.id, tripId: operation.trip_id, personId: operation.entity_id,
      });
      return "personManage";
    }
    const raw = JSON.parse(operation.payload_json);
    if (
      operation.entity_type === "TRIP" &&
      operation.operation_type === "UPDATE_TRIP_METADATA"
    ) {
      const wire = tripMetadataWireUpdateSchema.parse(raw);
      return "formatVersion" in wire &&
        wire.formatVersion === 3 &&
        wire.operationId === operation.id &&
        wire.tripId === operation.trip_id &&
        operation.entity_id === operation.trip_id
        ? "metadata"
        : null;
    }
    if (operation.entity_type === "TRIP_LOCAL_ACTION" &&
        operation.operation_type === "TRIP_METADATA_DEFERRED" &&
        operation.status === "DEPENDENCY_BLOCKED") {
      const action = retainedDeferredTripMetadataSchema.parse(raw);
      return action.actionId === operation.id && action.tripId === operation.trip_id &&
        operation.entity_id === operation.trip_id && !action.cover ? "deferred" : null;
    }
    if (
      operation.entity_type === "TRIP_READBACK" &&
      operation.operation_type === "TRIP_NORMAL_READBACK"
    ) {
      return raw.version === 1 &&
        raw.tripId === operation.trip_id &&
        operation.entity_id === operation.trip_id &&
        z.uuid().safeParse(raw.createOperationId).success &&
        typeof raw.triggerVersion === "string"
        ? "readback"
        : null;
    }
    if (
      operation.entity_type === "TRIP_PERSON" &&
      operation.operation_type === personCloudCreateKind
    ) {
      const person = personCloudCreateWireSchema.parse(raw);
      return person.operationId === operation.id &&
        person.tripId === operation.trip_id &&
        person.personId === operation.entity_id
        ? "person"
        : null;
    }
  } catch {
    /* Retain unsupported or malformed history without dispatch. */
  }
  return null;
}
export async function readyServerParentDeferredMetadata(
  database: Partial<Pick<SQLite.SQLiteDatabase, "getFirstAsync">>,
  accountId: string,
  row: Row,
) {
  if (!database.getFirstAsync) return null;
  const action = retainedDeferredTripMetadataSchema.parse(JSON.parse(row.payload_json));
  const parent = await database.getFirstAsync(
    `SELECT 1 FROM sync_operations WHERE owner_user_id=? AND trip_id=? AND id=?
       AND entity_type='TRIP' AND entity_id=trip_id AND operation_type='UPDATE_TRIP_METADATA'
       AND idempotency_key=id AND status='COMPLETED'`,
    accountId, row.trip_id, action.dependencyOperationId,
  );
  if (!parent) return null;
  const confirmed = await readTripMetadataConfirmation(
    { getFirstAsync: database.getFirstAsync.bind(database) }, accountId, row.trip_id,
  );
  return confirmed && canonicalCoreJson(confirmed.metadata as Json) === canonicalCoreJson(action.before as Json)
    ? action.operationId : null;
}

export async function normalTripReadbackTrigger(
  database: Pick<SQLite.SQLiteDatabase, "getAllAsync">,
  accountId: string,
  tripId: string,
) {
  const rows = await database.getAllAsync<{
    id: string;
    status: string;
    attempt_count: number;
  }>(
    "SELECT id,status,attempt_count FROM sync_operations WHERE owner_user_id=? AND trip_id=? AND ((status='COMPLETED' AND operation_type IN ('CREATE_TRIP','UPDATE_TRIP_METADATA','CORE_V2_COMMAND')) OR (entity_type='TRIP_CORE_V2' AND operation_type='CORE_V2_COMMAND' AND status IN ('PENDING','RETRYABLE','DEPENDENCY_BLOCKED') AND attempt_count>0 AND failure_category IS NOT 'AUTH')) ORDER BY id",
    accountId,
    tripId,
  );
  return JSON.stringify(rows.map((row) => [row.id, row.status, row.attempt_count]));
}
export const cloudSourceP1QueueSql = `WITH wake(account_id,cutover) AS (VALUES (?,?))
       SELECT op.*,intent.state AS intent_state FROM sync_operations op
       JOIN wake ON wake.account_id=op.owner_user_id
       LEFT JOIN local_trip_containers trip ON trip.account_id=op.owner_user_id AND trip.id=op.trip_id
       JOIN trip_core_pending_intents intent ON intent.queue_operation_id=op.id AND intent.account_id=op.owner_user_id AND intent.trip_id=op.trip_id
       WHERE (
         (op.created_at>=wake.cutover AND trip.create_operation_id IS NULL)
         OR CASE WHEN json_valid(intent.canonical_intent_text) THEN
           json_extract(intent.canonical_intent_text,'$.command') IN ('LINK_EXPENSE','UNLINK_EXPENSE','SET_FLIGHT_JOURNEY')
           OR (json_extract(intent.canonical_intent_text,'$.command')='DELETE_ITEM'
               AND (trip.created_at IS NULL OR trip.created_at<wake.cutover))
           OR (json_extract(intent.canonical_intent_text,'$.command')='SET_ITEM_TEXT'
               AND json_extract(intent.canonical_intent_text,'$.target.kind')='DOCUMENT')
           ELSE 0 END
       )
       AND NOT EXISTS(SELECT 1 FROM trip_core_scopes authority
         WHERE authority.account_id=op.owner_user_id AND authority.trip_id=op.trip_id AND authority.revoked=1)
       AND op.entity_type='TRIP_CORE_V2' AND op.operation_type='CORE_V2_COMMAND'
       AND op.status NOT IN ('FAILED','CONFLICT') AND (op.status<>'COMPLETED' OR (intent.state='APPLIED' AND intent.reconciled_revision IS NULL))
       ORDER BY op.created_at,op.id`;
export function cloudSourceP1Command(operation: Row): CoreCommand | null {
  return cloudCommand(operation, false);
}
export const acceptedEditFamilies = ["P1", "P2", "P3", "P4", "P5", "P6"] as const;
export function isManualInstructionEditCommand(command: CoreCommand) {
  return (
    command.target.kind === "INSTRUCTION" &&
    command.admission.mode === "MANUAL" &&
    ["APPEND_INSTRUCTION", "CORRECT_INSTRUCTION"].includes(command.command)
  );
}
function hasRecordedCoreAttempt(operation: Pick<Row, "attempt_count" | "intent_state">) {
  return (operation.attempt_count ?? 0) > 0 || operation.intent_state === "IN_FLIGHT";
}

export function isManualItemReceiptRecovery(
  command: CoreCommand,
  operation: Pick<Row, "attempt_count" | "intent_state" | "failure_category" | "last_error_code">,
) {
  return command.admission.mode === "MANUAL" &&
    command.target.kind === "ITEM" &&
    (operation.intent_state === "IN_FLIGHT"
      ? isNormalManualCoreCommand(command)
      : (operation.failure_category === "UNKNOWN" ||
        operation.last_error_code === "CORE_OUTCOME_UNKNOWN") &&
        hasRecordedCoreAttempt(operation) &&
        ((command.command === "CREATE_ITEM" &&
          (command.payload as { family?: string }).family === "P1") ||
          isManualAcceptedEditCommand(command)));
}

// Positive prior-claim evidence only selects original receipt recovery. Its
// absence is never proof that a new submission is allowed (in particular count0).
function hasOriginalQueueAttempt(operation: Row) {
  return (
    (operation.attempt_count ?? 0) > 0 ||
    operation.intent_state === "IN_FLIGHT" ||
    operation.status === "PROCESSING" ||
    !!operation.claim_owner ||
    !!operation.last_attempt_at
  );
}
function cloudManualInstructionCommand(operation: Row): CoreCommand | null {
  const command = cloudCommand(operation, true, true);
  return command && isManualInstructionEditCommand(command) ? command : null;
}

export function isManualLocalDocumentCommand(command: CoreCommand) {
  if (isManualItemDocumentUnlink(command) || isManualDocumentTitleEdit(command)) return true;
  if (!["MANUAL", "IMPORT"].includes(command.admission.mode)) return false;
  if (command.command === "CREATE_DOCUMENT_METADATA")
    return command.target.kind === "DOCUMENT";
  if (command.command !== "RECONCILE_ITEM_DOCUMENTS" || command.target.kind !== "ITEM")
    return false;
  const payload = command.payload as { add: string[]; remove: string[] };
  return (
    payload.add.length > 0 &&
    payload.add.length <= 5 &&
    payload.remove.length === 0 &&
    payload.add.every((id) =>
      command.baseVector.some((base) => base.kind === "DOCUMENT" && base.id === id),
    )
  );
}

// Private SELF creates use the accepted Core Person on every Trip.
export function cloudManualCreatePerson(command: CoreCommand): string | null {
  if (
    !(
      isNormalManualCreate(command) ||
      (isNormalImportCoreCommand(command) &&
        ["CREATE_ITEM", "CREATE_SPARSE_FLIGHT"].includes(command.command))
    ) ||
    command.target.kind !== "ITEM" ||
    !["MANUAL", "IMPORT"].includes(command.admission.mode) ||
    command.baseVector.length !== 1
  )
    return null;
  const [base] = command.baseVector;
  if (base.kind !== "ITEM" || base.id !== command.target.id || base.revision !== null)
    return null;
  const { participation, acl } = command.payload as {
    participation: { mode: string; selfPersonId: string | null; people: unknown[] };
    acl: { visibility: string; people: unknown[] };
  };
  return participation.mode === "SELF" &&
    participation.people.length === 0 &&
    acl.visibility === "PRIVATE" &&
    acl.people.length === 0
    ? participation.selfPersonId
    : null;
}

export function isManualAcceptedEditCommand(
  command: CoreCommand,
  family?: (typeof acceptedEditFamilies)[number],
) {
  return (
    !isNormalManualCreate(command) &&
    command.command !== "SET_FLIGHT_JOURNEY" &&
    !isManualLocalDocumentCommand(command) &&
    isNormalManualCoreCommand(command, family)
  );
}
// Preserve the published P6-only helpers for existing consumers.
export function isManualP6EditCommand(command: CoreCommand) {
  return isManualAcceptedEditCommand(command, "P6");
}
export function cloudManualP6EditCommand(operation: Row): CoreCommand | null {
  const command = cloudCommand(operation, true);
  return command && isManualP6EditCommand(command) ? command : null;
}
export function normalManualQueueCommand(operation: Row) {
  return cloudCommand(operation, true);
}
export function expenseRelationItem(command: CoreCommand): string | null {
  return (command.command === "LINK_EXPENSE" || command.command === "UNLINK_EXPENSE") &&
    isNormalManualCoreCommand(command)
    ? (command.payload as { targetId: string }).targetId
    : null;
}
function cloudCommand(
  operation: Row,
  manual: boolean,
  instruction = false,
): CoreCommand | null {
  try {
    const command = validateCoreCommand(JSON.parse(operation.payload_json));
    if (
      operation.entity_type !== "TRIP_CORE_V2" ||
      operation.operation_type !== "CORE_V2_COMMAND" ||
      operation.id !== operation.idempotency_key ||
      command.operationId !== operation.id ||
      command.tripId !== operation.trip_id ||
      command.target.id !== operation.entity_id ||
      (command.target.kind !== "ITEM" &&
        command.command !== "SET_FLIGHT_JOURNEY" &&
        !expenseRelationItem(command) &&
        !isManualLocalDocumentCommand(command) &&
        !(instruction && isManualInstructionEditCommand(command))) ||
      !(manual
        ? isNormalManualCoreCommand(command) ||
          isNormalImportCoreCommand(command) ||
          (instruction && isManualInstructionEditCommand(command))
        : isReviewedSourceCreate(command))
    )
      return null;
    return command;
  } catch {
    return null;
  }
}

type Deps = {
  database: Pick<SQLite.SQLiteDatabase, "getAllAsync"> & Partial<Pick<SQLite.SQLiteDatabase, "getFirstAsync">>;
  account(): Promise<string>;
  enabled(): boolean;
  deferred: Pick<
    ReturnType<typeof createTripDeferredMetadataRepository>,
    "materializeDeferredMetadata"
  >;
  recoverP1Readback(tripId: string): Promise<void>;
  recoverTripReadback(tripId: string, createOperationId: string): Promise<void>;
  runCreate(target: TripCreateTarget): Promise<unknown>;
  runMetadata(target: TripCreateTarget): Promise<unknown>;
  /** Existing Core worker must still enforce capabilities, Actor, Person and receipt contracts. */
  runP1(target: TripCreateTarget): Promise<unknown>;
  runPerson(target: TripCreateTarget & {
    reconcileRejected?: true;
    shouldYieldRecovery?: () => boolean;
  }): Promise<unknown>;
  runPersonManagement?(target: TripCreateTarget): Promise<unknown>;
  isManualItem(
    tripId: string,
    itemId: string,
    family: "P1" | "P2" | "P3" | "P4" | "P5" | "P6",
    command?: CoreCommand,
  ): Promise<boolean>;
  isAcceptedExpenseItem?(tripId: string, itemId: string): Promise<boolean>;
  participantsReady(tripId: string, command: CoreCommand): Promise<boolean>;
  // Separate integration switch, default absent/closed. Never a business capability.
  instructionSubmissionEnabled?(): boolean;
  resolveInstructionParent?(
    tripId: string,
    command: CoreCommand,
  ): Promise<CoreInstructionParentScope | null>;
};
// One wake composes existing exact-target runners; no timer, retry loop or historical replay.
export function createNormalTripSyncWake(deps: Deps, input: NormalTripSyncScope) {
  const adopted = normalTripSyncScopeSchema.parse(input);
  return async (authState: string, shouldYieldIdleReads?: () => boolean) => {
    if (!deps.enabled() || authState !== "AUTHENTICATED_ONLINE")
      return { status: "closed" as const, runnerCalls: 0 };
    const scope = await captureAccountScope(deps.account);
    if (scope.accountId !== adopted.accountId) throw Error("TRIP_SYNC_ACCOUNT_MISMATCH");
    const guard = async () => {
      await assertAccountRequestContext(scope, deps.account);
      if (!deps.enabled()) throw Error("TRIP_SYNC_PORT_CLOSED");
    };
    // Existing-Trip Person commands use the server-parent runner, even on a locally created Trip.
    const creates = await deps.database.getAllAsync<Row>(
      `SELECT op.*, CASE WHEN op.status='COMPLETED' THEN (
         SELECT json_group_array(CASE
           WHEN child.entity_type='TRIP_PERSON' AND child.operation_type='TRIP_PERSON_CLOUD_CREATE'
             AND typeof(child.id)='text' AND typeof(child.idempotency_key)='text'
             AND typeof(child.entity_id)='text' AND typeof(child.trip_id)='text'
             AND typeof(child.payload_json)='text'
           THEN json_object('id',child.id,'idempotency_key',child.idempotency_key,
             'entity_id',child.entity_id,'entity_type',child.entity_type,
             'trip_id',child.trip_id,'operation_type',child.operation_type,'payload_json',child.payload_json)
           ELSE NULL END)
         FROM sync_operations child
         WHERE child.owner_user_id=op.owner_user_id AND child.trip_id=op.trip_id
           AND child.operation_type IN ('UPDATE_TRIP_METADATA','TRIP_METADATA_DEFERRED','TRIP_PERSON_CLOUD_CREATE','CORE_V2_COMMAND')
           AND child.status NOT IN ('COMPLETED','FAILED','CONFLICT')
       ) END AS pending_children_json
       FROM local_trip_containers trip JOIN sync_operations op
       ON op.id=trip.create_operation_id AND op.owner_user_id=trip.account_id AND op.trip_id=trip.id
       WHERE trip.account_id=? AND trip.created_at>=? AND op.entity_type='TRIP' AND op.operation_type='CREATE_TRIP'
       AND NOT EXISTS(SELECT 1 FROM trip_core_scopes authority
         WHERE authority.account_id=trip.account_id AND authority.trip_id=trip.id AND authority.revoked=1)
       ORDER BY trip.created_at,trip.id`,
      scope.accountId,
      adopted.newTripsFrom,
    );
    await guard();
    let runnerCalls = 0;
    const blockedTripIds: string[] = [];
    const tripIds: string[] = [];
    const failedOperations = new Set<string>();
    const failedTargets = new Set<string>();
    const revokedTrips = new Set<string>();
    const targetKey = (operation: Row) =>
      JSON.stringify([operation.trip_id, operation.entity_type, operation.entity_id]);
    const recordBlockedTrip = (tripId: string) => {
      if (!blockedTripIds.includes(tripId)) blockedTripIds.push(tripId);
    };
    const operationCanRun = (operation: Row) => {
      if (revokedTrips.has(operation.trip_id)) return false;
      if (failedTargets.has(targetKey(operation)) ||
          (operation.dependency_operation_id && failedOperations.has(operation.dependency_operation_id))) {
        failedOperations.add(operation.id);
        failedTargets.add(targetKey(operation));
        return false;
      }
      return true;
    };
    const recordOperationFailure = (operation: Row, error: unknown) => {
      failedOperations.add(operation.id);
      failedTargets.add(targetKey(operation));
      recordBlockedTrip(operation.trip_id);
      if ((error instanceof Error && error.message === "CORE_ACCESS_REVOKED") ||
          (error instanceof ApiClientError && error.code === "CORE_ACCESS_REVOKED"))
        revokedTrips.add(operation.trip_id);
    };
    const runLocalTrip = async (row: Row) => {
      if (revokedTrips.has(row.trip_id)) return;
      // Unknown/V1 history remains retained, not silently upgraded or an all-queue parse failure.
      let request;
      try {
        request = structuredTripCreateRequestSchema.safeParse({
          ...JSON.parse(row.payload_json),
          operationId: row.id,
        });
      } catch {
        return;
      }
      if (
        !request.success ||
        request.data.tripId !== row.trip_id ||
        row.entity_id !== row.trip_id ||
        row.idempotency_key !== row.id
      )
        return;
      if (!tripIds.includes(row.trip_id)) tripIds.push(row.trip_id);
      const target = {
        accountId: scope.accountId,
        tripId: row.trip_id,
        operationId: row.id,
      };
      try {
        await guard();
        await deps.runCreate(target);
        await guard();
        runnerCalls++;
        let parentReadbackReady = true;
        try {
          await deps.recoverTripReadback(row.trip_id, row.id);
          await guard();
          await deps.deferred.materializeDeferredMetadata(row.trip_id);
          await deps.recoverP1Readback(row.trip_id);
        } catch (error) {
          await guard();
          recordOperationFailure(row, error);
          if (row.status !== "COMPLETED" || revokedTrips.has(row.trip_id)) return;
          parentReadbackReady = false;
        }
        await guard();
        const pending = await deps.database.getAllAsync<Row>(
          `SELECT op.*,intent.state AS intent_state FROM sync_operations op
           LEFT JOIN trip_core_pending_intents intent ON intent.queue_operation_id=op.id
             AND intent.account_id=op.owner_user_id AND intent.trip_id=op.trip_id
           WHERE op.owner_user_id=? AND op.trip_id=? AND op.status NOT IN ('COMPLETED','FAILED','CONFLICT')
             AND op.operation_type IN ('UPDATE_TRIP_METADATA','TRIP_PERSON_CLOUD_CREATE','CORE_V2_COMMAND')
           ORDER BY op.created_at,op.rowid`,
          scope.accountId,
          row.trip_id,
        );
        await guard();
        for (const operation of pending) {
          if (!operationCanRun(operation)) continue;
          try {
            const selected = { ...target, operationId: operation.id };
            if (operation.idempotency_key !== operation.id ||
                (!parentReadbackReady && operation.operation_type !== "CORE_V2_COMMAND")) continue;
            if (operation.operation_type === "UPDATE_TRIP_METADATA") {
              let wire;
              try {
                wire = tripMetadataWireUpdateSchema.safeParse(
                  JSON.parse(operation.payload_json),
                );
              } catch {
                continue;
              }
              if (
                !wire.success ||
                !("formatVersion" in wire.data) ||
                wire.data.formatVersion !== 3 ||
                wire.data.tripId !== row.trip_id ||
                wire.data.operationId !== operation.id ||
                operation.entity_id !== row.trip_id ||
                operation.entity_type !== "TRIP"
              )
                continue;
              await guard();
              await deps.runMetadata(selected);
              await guard();
              await deps.recoverTripReadback(row.trip_id, row.id);
              await guard();
              runnerCalls++;
            } else if (operation.operation_type === personCloudCreateKind) {
              let person;
              try {
                person = personCloudCreateSchema.parse(JSON.parse(operation.payload_json));
              } catch {
                continue;
              }
              if (
                operation.entity_type !== "TRIP_PERSON" ||
                person.operationId !== operation.id ||
                person.tripId !== row.trip_id ||
                person.personId !== operation.entity_id ||
                person.tripCreateOperationId !== row.id
              )
                continue;
              await guard();
              await deps.runPerson(selected);
              await guard();
              runnerCalls++;
            } else {
              let command;
              try {
                command = validateCoreCommand(JSON.parse(operation.payload_json));
              } catch {
                continue;
              }
              // Relation commands use the accepted Core collection queue below.
              if (expenseRelationItem(command) || command.command === "SET_FLIGHT_JOURNEY") continue;
              if (isManualDocumentTitleEdit(command)) continue; // Accepted-document queue below.
              const instruction = isManualInstructionEditCommand(command);
              const recoveringInstruction =
                instruction &&
                !!deps.instructionSubmissionEnabled?.() &&
                hasOriginalQueueAttempt(operation);
              if (
                operation.entity_type !== "TRIP_CORE_V2" ||
                command.operationId !== operation.id ||
                command.tripId !== row.trip_id ||
                command.target.id !== operation.entity_id ||
                (command.target.kind !== "ITEM" &&
                  !isManualLocalDocumentCommand(command) &&
                  !(instruction && deps.instructionSubmissionEnabled?.())) ||
                (command.admission.mode !== "MANUAL" &&
                  !isNormalImportCoreCommand(command) &&
                  !isReviewedSourceCreate(command)) ||
                (adopted.manualOnly === true &&
                  !["MANUAL", "IMPORT"].includes(command.admission.mode))
              )
                continue;
              // An attempted UNKNOWN edit needs its original receipt even when
              // the accepted item no longer appears in the current projection.
              const recoveringItem = isManualItemReceiptRecovery(command, operation);
              if (!parentReadbackReady && !recoveringItem) continue;
              const instructionScope =
                instruction &&
                !recoveringInstruction &&
                deps.instructionSubmissionEnabled?.()
                  ? await deps.resolveInstructionParent?.(row.trip_id, command)
                  : null;
              const recoveringFlight =
                isManualP2DetailsPatch(command) && hasOriginalQueueAttempt(operation);
              const manual =
                recoveringItem ||
                recoveringFlight ||
                (instruction &&
                  (recoveringInstruction ||
                    (instructionScope?.family === "P3" &&
                      ["ARRIVAL", "DEPARTURE"].includes(instructionScope.section) &&
                      (await deps.isManualItem(
                        row.trip_id,
                        instructionScope.parentItemId,
                        "P3",
                      ))))) ||
                isReviewedSourceCreate(command) ||
                isNormalImportCoreCommand(command) ||
                (isNormalManualCoreCommand(command) &&
                  (isNormalManualCreate(command) ||
                    isManualLocalDocumentCommand(command) ||
                    (
                      await Promise.all(
                        acceptedEditFamilies.map(
                          async (family) =>
                            isManualAcceptedEditCommand(command, family) &&
                            (await deps.isManualItem(
                              row.trip_id,
                              command.target.id,
                              family,
                              command,
                            )),
                        ),
                      )
                    ).some(Boolean)));
              await guard();
              if (manual) {
                const ready =
                  recoveringInstruction || recoveringFlight ||
                  recoveringItem ||
                  (await deps.participantsReady(row.trip_id, command));
                await guard();
                if (ready) {
                  await deps.runP1(selected);
                  await guard();
                  runnerCalls++;
                }
              }
            }
          } catch (error) {
            await guard();
            recordOperationFailure(operation, error);
          }
        }
      } catch (error) {
        await guard();
        recordOperationFailure(row, error);
      }
    };
    const idleRoots: Row[] = [];
    for (const row of creates) {
      const children = row.pending_children_json
        ? JSON.parse(row.pending_children_json) as (Row | null)[]
        : null;
      if (children?.every((child) => {
        if (!child || serverParentQueueKind(child) !== "person") return false;
        const { version } = JSON.parse(child.payload_json);
        return version === 2 || version === 3;
      })) {
        idleRoots.push(row);
      } else {
        await runLocalTrip(row);
      }
    }
    // Reuse original explicit Metadata/Person operations without inventing local Create lineage.
    const parentRows = await deps.database.getAllAsync<Row>(
      serverParentQueueSql,
      scope.accountId,
      adopted.newTripsFrom,
    );
    await guard();
    const recoveredParents = new Set<string>();
    for (const operation of parentRows) {
      const kind = serverParentQueueKind(operation);
      if (!kind || revokedTrips.has(operation.trip_id) ||
          (kind === "personManage" && !deps.runPersonManagement)) continue;
      // Readback can restore an earlier accepted base after a later write fails.
      const readOnly = kind === "readback" || (kind === "metadata" && operation.status === "COMPLETED");
      if (!readOnly && !operationCanRun(operation)) continue;
      try {
        const target = {
          accountId: scope.accountId,
          tripId: operation.trip_id,
          operationId: operation.id,
        };
        const materialized = kind === "deferred"
          ? await readyServerParentDeferredMetadata(deps.database, scope.accountId, operation) : null;
        if (kind === "deferred" && !materialized) continue;
        await guard();
        if (materialized) await deps.runMetadata({ ...target, operationId: materialized });
        else if (kind === "person") await deps.runPerson(operation.status === "CONFLICT"
          ? {
              ...target,
              reconcileRejected: true,
              ...(operation.independent_rejected_person === 1 && shouldYieldIdleReads
                ? { shouldYieldRecovery: shouldYieldIdleReads } : {}),
            }
          : target);
        else if (kind === "personManage") await deps.runPersonManagement!(target);
        else if (kind === "metadata" && operation.status !== "COMPLETED")
          await deps.runMetadata(target);
        await guard();
        runnerCalls++;
        if (kind === "metadata" || kind === "readback" || materialized) {
          if (
            operation.status !== "COMPLETED" ||
            !recoveredParents.has(operation.trip_id)
          ) {
            const parentOperationId =
              kind === "readback"
                ? JSON.parse(operation.payload_json).createOperationId
                : materialized ?? operation.id;
            await deps.recoverTripReadback(operation.trip_id, parentOperationId);
            recoveredParents.add(operation.trip_id);
          }
        }
        await guard();
        if (!tripIds.includes(operation.trip_id)) tripIds.push(operation.trip_id);
      } catch (error) {
        await guard();
        recordOperationFailure(operation, error);
      }
    }
    // Authorized cloud-only Manual and reviewed Source commands reuse the exact existing queue.
    const sourceRows = await deps.database.getAllAsync<Row>(
      cloudSourceP1QueueSql,
      scope.accountId,
      adopted.newTripsFrom,
    );
    await guard();
    for (const operation of sourceRows) {
      const instruction = deps.instructionSubmissionEnabled?.()
        ? cloudManualInstructionCommand(operation)
        : null;
      const manual = cloudCommand(operation, true) ?? instruction;
      const command =
        manual ?? (adopted.manualOnly ? null : cloudSourceP1Command(operation));
      if (!command || !operationCanRun(operation)) continue;
      const expenseItem = expenseRelationItem(command);
      try {
        // Retained attempts reach receipt/status recovery even after the target disappears.
        const recovering =
          !!manual &&
          (hasRecordedCoreAttempt(operation) ||
            (!!instruction && hasOriginalQueueAttempt(operation)));
        if (expenseItem && !recovering) {
          if (!(await deps.isAcceptedExpenseItem?.(operation.trip_id, expenseItem))) continue;
        } else if (instruction && !recovering) {
          const parent = await deps.resolveInstructionParent?.(
            operation.trip_id,
            instruction,
          );
          if (
            !parent ||
            parent.family !== "P3" ||
            !["ARRIVAL", "DEPARTURE"].includes(parent.section) ||
            !(await deps.isManualItem(operation.trip_id, parent.parentItemId, "P3"))
          )
            continue;
        } else if (
          manual &&
          !recovering &&
          command.command !== "SET_FLIGHT_JOURNEY" &&
          !isManualLocalDocumentCommand(command) &&
          !isNormalManualCreate(command) &&
          !isNormalImportCoreCommand(command)
        ) {
          let eligible = false;
          for (const family of acceptedEditFamilies) {
            if (
              isManualAcceptedEditCommand(command, family) &&
              (await deps.isManualItem(
                operation.trip_id, command.target.id, family, command,
              ))
            ) {
              eligible = true;
              break;
            }
          }
          if (!eligible) continue;
        }
        await guard();
        const ready =
          recovering || (await deps.participantsReady(operation.trip_id, command));
        await guard();
        if (!ready) continue;
        await deps.runP1({
          accountId: scope.accountId,
          tripId: operation.trip_id,
          operationId: operation.id,
        });
        await guard();
        runnerCalls++;
        if (!tripIds.includes(operation.trip_id)) tripIds.push(operation.trip_id);
      } catch (error) {
        await guard();
        recordOperationFailure(operation, error);
      }
    }
    // Let the next scheduled wake pick up writes enqueued during this one.
    for (const row of idleRoots) {
      if (shouldYieldIdleReads?.()) break;
      await runLocalTrip(row);
    }
    return { status: "ready" as const, runnerCalls, blockedTripIds, tripIds };
  };
}
