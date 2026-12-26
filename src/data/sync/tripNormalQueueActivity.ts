import { hasAcceptedCoreQueueDependency } from "../repositories/tripCoreQueueDependency";
import {
  normalTripReadbackTrigger,
  serverParentQueueSql,
  serverParentQueueKind,
  readyServerParentDeferredMetadata,
  cloudSourceP1QueueSql,
  cloudSourceP1Command,
  normalManualQueueCommand,
  isManualItemReceiptRecovery,
  cloudManualCreatePerson,
  normalTripSyncScopeSchema,
  type NormalTripSyncScope,
} from "./tripNormalSync";
import { structuredTripCreateRequestSchema } from "@/domain/trip/tripStructuredDestinationContract";
import { tripMetadataWireUpdateSchema } from "@/domain/trip/tripMetadataV2Contract";
import {
  personCloudCreateWireSchema,
  personCloudCreateKind,
  personCloudCreateSchema,
} from "@/domain/trip/tripPersonCloudCreate";
import { retainedDeferredTripMetadataSchema } from "@/domain/trip/tripDeferredMetadata";
import {
  validateCoreCommand,
  isReviewedSourceCreate,
  isNormalManualCoreCommand,
  isNormalImportCoreCommand,
} from "@/domain/trip/tripCoreV2Commands";
import { readTripMetadataConfirmation } from "../repositories/tripMetadataConfirmation";
import { createTripPersonRepository } from "../repositories/tripPersonRepository";
import {
  hasAcceptedPersonQueueDependency,
  readUnsentTravelerWithReplacedDependency,
} from "../repositories/tripPersonCloudCreateRepository";
import { manualP1ParticipantsReady } from "./p1SharedParticipantQualification";
import { createTripCoreV2Repository, type CoreDatabase } from "../repositories/tripCoreV2Repository";
import { tripCoreSha256Hex } from "../repositories/tripCoreSha256";
import { canonicalCoreJson, type Json } from "@/domain/trip/tripCoreV2Json";
type Row = {
  id: string;
  trip_id: string;
  entity_type: string;
  entity_id: string;
  operation_type: string;
  idempotency_key: string;
  payload_json: string;
  status: string;
  attempt_count?: number;
  intent_state?: string;
  failure_category: string | null;
  dependency_operation_id: string | null;
  next_attempt_at: string | null;
  last_error_code: string | null;
  lease_expires_at: string | null;
};
const json = (v: unknown) => canonicalCoreJson(v as Json);
// Pure owning selection. The existing operational scheduler remains the only timer/retry owner.
export async function getNormalTripQueueActivity(
  database: CoreDatabase,
  input: NormalTripSyncScope,
  now = Date.now(),
) {
  const scope = normalTripSyncScopeSchema.parse(input);
  let actionableNow = 0;
  let nextActionableAt: number | null = null;
  const creates = await database.getAllAsync<Row>(
    "SELECT op.* FROM local_trip_containers t JOIN sync_operations op ON op.id=t.create_operation_id AND op.owner_user_id=t.account_id AND op.trip_id=t.id WHERE t.account_id=? AND t.created_at>=? AND op.entity_type='TRIP' AND op.operation_type='CREATE_TRIP'",
    scope.accountId,
    scope.newTripsFrom,
  );
  const account = async () => scope.accountId;
  const roster = createTripPersonRepository(database, account);
  const core = createTripCoreV2Repository(database, account, tripCoreSha256Hex);
  const participantsReady = (command: ReturnType<typeof validateCoreCommand>) =>
    manualP1ParticipantsReady(
      command,
      scope.accountId,
      roster,
      async () => core.acceptedSnapshot(await core.captureContext(command.tripId)),
    );
  for (const create of creates) {
    try {
      const original = structuredTripCreateRequestSchema.parse({
        ...JSON.parse(create.payload_json),
        operationId: create.id,
      });
      if (
        original.tripId !== create.trip_id ||
        create.entity_id !== create.trip_id ||
        create.idempotency_key !== create.id
      )
        continue;
      const ops = await database.getAllAsync<Row>(
        `SELECT op.*,intent.state AS intent_state FROM sync_operations op
         LEFT JOIN trip_core_pending_intents intent ON intent.queue_operation_id=op.id
           AND intent.account_id=op.owner_user_id AND intent.trip_id=op.trip_id
         WHERE op.owner_user_id=? AND op.trip_id=?
           AND op.status IN ('PENDING','RETRYABLE','DEPENDENCY_BLOCKED','PROCESSING')
         ORDER BY op.created_at,op.rowid`,
        scope.accountId,
        create.trip_id,
      );
      for (const op of ops) {
        try {
          if (op.id !== op.idempotency_key || op.failure_category === "AUTH") continue;
          let eligible = false;
          if (op.id === create.id) eligible = true;
          else if (create.status !== "COMPLETED") continue;
          else if (
            op.entity_type === "TRIP_READBACK" &&
            op.operation_type === "TRIP_NORMAL_READBACK"
          ) {
            const r = JSON.parse(op.payload_json);
            eligible =
              r.version === 1 &&
              r.tripId === create.trip_id &&
              r.createOperationId === create.id &&
              op.entity_id === create.trip_id;
          } else if (
            op.entity_type === "TRIP_LOCAL_ACTION" &&
            op.operation_type === "TRIP_METADATA_DEFERRED"
          ) {
            const a = retainedDeferredTripMetadataSchema.parse(
              JSON.parse(op.payload_json),
            );
            if (
              a.actionId !== op.id ||
              a.tripId !== create.trip_id ||
              op.entity_id !== create.trip_id
            )
              continue;
            const parent = await database.getFirstAsync<{ status: string }>(
              "SELECT status FROM sync_operations WHERE id=? AND owner_user_id=? AND trip_id=?",
              a.dependencyOperationId,
              scope.accountId,
              create.trip_id,
            );
            const confirmed = await readTripMetadataConfirmation(
              database,
              scope.accountId,
              create.trip_id,
            );
            eligible =
              parent?.status === "COMPLETED" &&
              !!confirmed &&
              json(confirmed.metadata) === json(a.before);
          } else if (
            op.entity_type === "TRIP" &&
            op.operation_type === "UPDATE_TRIP_METADATA"
          ) {
            const m = tripMetadataWireUpdateSchema.parse(JSON.parse(op.payload_json));
            eligible =
              "formatVersion" in m &&
              m.formatVersion === 3 &&
              m.tripId === create.trip_id &&
              m.operationId === op.id &&
              op.entity_id === create.trip_id;
          } else if (
            op.entity_type === "TRIP_PERSON" &&
            op.operation_type === personCloudCreateKind
          ) {
            const p = personCloudCreateSchema.parse(JSON.parse(op.payload_json));
            eligible =
              p.operationId === op.id &&
              p.tripId === create.trip_id &&
              p.personId === op.entity_id &&
              p.tripCreateOperationId === create.id;
          } else if (
            op.entity_type === "TRIP_CORE_V2" &&
            op.operation_type === "CORE_V2_COMMAND"
          ) {
            if (
              op.status === "DEPENDENCY_BLOCKED" &&
              op.last_error_code &&
              !["DEPENDENCY_BLOCKED", "CORE_DOCUMENT_DEPENDENCY_PENDING"].includes(
                op.last_error_code,
              )
            )
              continue;
            const c = validateCoreCommand(JSON.parse(op.payload_json));
            if (scope.manualOnly && !["MANUAL", "IMPORT"].includes(c.admission.mode)) continue;
            if (
              c.tripId !== create.trip_id ||
              c.operationId !== op.id ||
              (c.target.kind !== "ITEM" && c.command !== "CREATE_DOCUMENT_METADATA") ||
              c.target.id !== op.entity_id ||
              (c.admission.mode !== "MANUAL" && !isNormalImportCoreCommand(c) && !isReviewedSourceCreate(c))
            )
              continue;
            const receiptRecovery = isManualItemReceiptRecovery(c, op);
            const item = receiptRecovery ? null : await database.getFirstAsync<{
              experience_family: string;
            }>(
              "SELECT experience_family FROM trip_core_itinerary_events WHERE cache_account_id=? AND trip_id=? AND id=?",
              scope.accountId,
              create.trip_id,
              c.target.id,
            );
            const manual =
              isReviewedSourceCreate(c) || isNormalImportCoreCommand(c) ||
              isNormalManualCoreCommand(c, item?.experience_family);
            eligible = receiptRecovery ||
              (manual && (!!cloudManualCreatePerson(c) || (await participantsReady(c))));
          }
          if (!eligible) continue;
          if (op.dependency_operation_id) {
            if (op.operation_type === "CORE_V2_COMMAND") {
              const command = validateCoreCommand(JSON.parse(op.payload_json));
              if (!isManualItemReceiptRecovery(command, op) &&
                  !(await hasAcceptedCoreQueueDependency(
                    database, { accountId: scope.accountId, tripId: op.trip_id },
                    command, op.dependency_operation_id,
                  ))) continue;
            } else {
              const parent = await database.getFirstAsync<{ status: string }>(
                "SELECT status FROM sync_operations WHERE id=? AND owner_user_id=? AND trip_id=?",
                op.dependency_operation_id, scope.accountId, create.trip_id,
              );
              if (parent?.status !== "COMPLETED") continue;
            }
          }
          const due =
            op.status === "PROCESSING"
              ? op.lease_expires_at
                ? Date.parse(op.lease_expires_at)
                : NaN
              : op.next_attempt_at
                ? Date.parse(op.next_attempt_at)
                : now;
          if (!Number.isFinite(due)) continue;
          if (due <= now) actionableNow++;
          else nextActionableAt = Math.min(nextActionableAt ?? Infinity, due);
        } catch {
          /* Unknown or unsupported individual history cannot crash/wake the queue. */
        }
      }
    } catch {
      /* Invalid owning Create does not authorize this Trip's queue. */
    }
  }
  const parentRows = await database.getAllAsync<Row>(
    serverParentQueueSql,
    scope.accountId,
    scope.newTripsFrom,
  );
  const consideredReadbacks = new Set<string>();
  for (const selected of parentRows) {
    const kind = serverParentQueueKind(selected);
    if (selected.failure_category === "AUTH" || selected.status === "CONFLICT" || !kind) continue;
    if (kind === "deferred") {
      try {
        if (await readyServerParentDeferredMetadata(database, scope.accountId, selected)) actionableNow++;
      } catch {
        // A damaged confirmation cannot wake cloud-only deferred metadata.
      }
      continue;
    }
    let op = selected;
    if (kind === "readback" || (kind === "metadata" && selected.status === "COMPLETED")) {
      if (consideredReadbacks.has(selected.trip_id)) continue;
      consideredReadbacks.add(selected.trip_id);
      const prior = await database.getFirstAsync<Row>(
        "SELECT * FROM sync_operations WHERE owner_user_id=? AND trip_id=? AND entity_type='TRIP_READBACK' AND operation_type='TRIP_NORMAL_READBACK' ORDER BY rowid LIMIT 1",
        scope.accountId,
        selected.trip_id,
      );
      if (!prior) {
        actionableNow++;
        continue;
      }
      if (
        prior.failure_category === "AUTH" ||
        ["FAILED", "CONFLICT"].includes(prior.status)
      )
        continue;
      const trigger = await normalTripReadbackTrigger(
        database,
        scope.accountId,
        selected.trip_id,
      );
      let same = false;
      try {
        same = JSON.parse(prior.payload_json).triggerVersion === trigger;
      } catch {
        /* Owning readback replaces malformed local read intent. */
      }
      if (same && prior.status === "COMPLETED") continue;
      op = prior;
      if (!same && prior.status !== "PROCESSING") {
        actionableNow++;
        continue;
      }
    }
    if (op.dependency_operation_id) {
      const person = kind === "person"
        ? personCloudCreateWireSchema.parse(JSON.parse(op.payload_json))
        : null;
      if (person?.version === 2) {
        const target = { accountId: scope.accountId, tripId: op.trip_id };
        if (!(await hasAcceptedPersonQueueDependency(database, target, person, op.dependency_operation_id)) &&
            !(op.status === "DEPENDENCY_BLOCKED" &&
              await readUnsentTravelerWithReplacedDependency(database, target, op.id))) continue;
      } else {
        const dependency = await database.getFirstAsync<{ status: string }>(
          "SELECT status FROM sync_operations WHERE id=? AND owner_user_id=? AND trip_id=?",
          op.dependency_operation_id,
          scope.accountId,
          op.trip_id,
        );
        if (dependency?.status !== "COMPLETED") continue;
      }
    }
    const due =
      op.status === "PROCESSING"
        ? op.lease_expires_at
          ? Date.parse(op.lease_expires_at)
          : NaN
        : op.next_attempt_at
          ? Date.parse(op.next_attempt_at)
          : now;
    if (!Number.isFinite(due)) continue;
    if (due <= now) actionableNow++;
    else nextActionableAt = Math.min(nextActionableAt ?? Infinity, due);
  }
  const sourceRows = await database.getAllAsync<Row>(
    cloudSourceP1QueueSql,
    scope.accountId,
    scope.newTripsFrom,
  );
  for (const op of sourceRows) {
    if (op.failure_category === "AUTH") continue;
    const manual = normalManualQueueCommand(op);
    const command = manual ?? (scope.manualOnly ? null : cloudSourceP1Command(op));
    if (!command) continue;
    if (
      op.status === "DEPENDENCY_BLOCKED" &&
      op.last_error_code &&
      ![
        "DEPENDENCY_BLOCKED",
        "CORE_DOCUMENT_DEPENDENCY_PENDING",
        "CORE_SOURCE_EVIDENCE_PENDING",
        "CORE_SOURCE_FINALIZER_CLOSED",
      ].includes(op.last_error_code)
    )
      continue;
    // The worker reads the original receipt and cannot submit an UNKNOWN command.
    const receiptRecovery = manual && isManualItemReceiptRecovery(manual, op);
    try {
      if (!receiptRecovery && !cloudManualCreatePerson(command) && !(await participantsReady(command)))
        continue;
    } catch {
      // A stale or revoked scoped roster must not hide other Trips' queue activity.
      continue;
    }
    if (op.dependency_operation_id && !receiptRecovery &&
        !(await hasAcceptedCoreQueueDependency(
          database, { accountId: scope.accountId, tripId: op.trip_id },
          command, op.dependency_operation_id,
        ))) continue;
    const due =
      op.status === "PROCESSING"
        ? op.lease_expires_at
          ? Date.parse(op.lease_expires_at)
          : NaN
        : op.next_attempt_at
          ? Date.parse(op.next_attempt_at)
          : now;
    if (!Number.isFinite(due)) continue;
    if (due <= now) actionableNow++;
    else nextActionableAt = Math.min(nextActionableAt ?? Infinity, due);
  }
  if (process.env.EXPO_PUBLIC_OTR_ATTACHMENT_QA_ACCOUNT === scope.accountId) {
    const inbox = process.env.EXPO_PUBLIC_OTR_ATTACHMENT_QA_INBOX === "1";
    const trip = process.env.EXPO_PUBLIC_OTR_ATTACHMENT_QA_PROMOTION === "1"
      ? process.env.EXPO_PUBLIC_OTR_ATTACHMENT_QA_TRIP : undefined;
    if (inbox || trip) {
      const { classifyLedgerQueueActivity } = await import("./ledgerQueueActivity");
      const rows = await database.getAllAsync<import("./ledgerQueueActivity").QueueRow>(
        `SELECT status, failure_category AS failureCategory, next_attempt_at AS nextAttemptAt,
          lease_expires_at AS leaseExpiresAt, NULL AS dependencyStatus
         FROM sync_operations WHERE owner_user_id=? AND entity_type='DOCUMENT'
           AND operation_type='DOCUMENT_ORIGINAL_V21' AND status IN ('PENDING','PROCESSING','RETRYABLE')
           AND ((?=1 AND trip_id IS NULL) OR trip_id=?)`, scope.accountId, inbox ? 1 : 0, trip || null);
      const work = classifyLedgerQueueActivity(rows, now);
      actionableNow += work.actionableNow;
      if (work.nextActionableAt !== null)
        nextActionableAt = Math.min(nextActionableAt ?? Infinity, work.nextActionableAt);
    }
  }
  return { actionableNow, nextActionableAt };
}
