import { createTripPersonManagementRepository } from "../repositories/tripPersonManagementRepository";
import { createTripPersonManagementTransport, createTripPersonManagementWorker } from "./tripPersonManagementSync";
import { tripPersonManageKind } from "./tripPersonManagementIntent";
import { coreCanManage } from "@/domain/trip/tripCoreV2Mutation";

import { createTripInstructionCorrectionLifecycle } from "./tripInstructionCorrectionLifecycle";
import { resolveCoreInstructionParentForSubmit } from "@/domain/trip/tripCoreInstructionParent";
import { createAccountProfileRepository } from "../auth/accountProfileRepository";
import type { AccountRequestContext } from "../auth/accountRequestContext";
import { hasAcceptedManualFlightCreate } from "../repositories/acceptedManualCreate";
import {
  isReviewedSourceCreate,
  isManualDocumentTitleEdit,
  isManualItemDelete,
  isManualP2DetailsPatch,
  isNormalManualCreate,
  isNormalImportCoreCommand,
} from "@/domain/trip/tripCoreV2Commands";
import { createTripPersonCloudCreateRepository, readExistingTravelerAuthority } from "../repositories/tripPersonCloudCreateRepository";
import {
  createPersonCloudSyncWorker,
  createPersonCloudTransport,
  reconcileRejectedPersonCreate,
  resumePersonCloudCreate,
} from "./tripPersonCloudCreateSync";
import { createSyncEngine, SyncDependencyError } from "./syncEngine";
import { personCloudCreateKind } from "@/domain/trip/tripPersonCloudCreate";
import { createUuid } from "@/domain/localId";
import { createTripNormalReadbackRepository } from "../repositories/tripNormalReadbackRepository";
import { structuredTripMetadataSnapshotSchema } from "@/domain/trip/tripStructuredDestinationContract";
import { createTripMetadataTransport } from "./tripMetadataTransport";
import {
  createTripMetadataRepository,
  readServerParentMetadataEditBase,
} from "../repositories/tripMetadataRepository";
import {
  normalTripReadbackTrigger,
  createNormalTripSyncWake,
  isManualAcceptedEditCommand,
  isManualInstructionEditCommand,
  isManualLocalDocumentCommand,
  cloudManualCreatePerson,
  acceptedEditFamilies,
  expenseRelationItem,
  type NormalTripSyncScope,
} from "./tripNormalSync";
import { createNativeTripCreateSyncRunner } from "./tripCreateCoordinator";
import { createNativeTripMetadataSyncRunner } from "./tripMetadataCoordinator";
import {
  createCoreV2SyncCoordinator,
  createCoreV2SyncWorker,
  assertCoreInstructionNewSubmit,
  acceptedManualDeleteTarget,
} from "./tripCoreV2SyncWorker";
import { createSyncOperationRepository } from "./syncOperationRepository";
import { createCoreV2Transport } from "../api/tripCoreV2Transport";
import { createTripCoreV2Repository } from "../repositories/tripCoreV2Repository";
import { acceptedEditableCoreItem } from "@/domain/trip/tripCoreV2Views";
import { createTripPersonRepository } from "../repositories/tripPersonRepository";
import { tripCoreSha256Hex } from "../repositories/tripCoreSha256";
import { manualP1ParticipantsReady } from "./p1SharedParticipantQualification";
import {
  captureAccountScope,
  assertAccountRequestContext,
} from "../auth/accountRequestContext";

import { createTripDeleteRepository } from "../repositories/tripDeleteRepository";
import { createGeneralInviteRepository } from "../repositories/generalInviteRepository";
import { createTripInvitationSharingCache } from "../repositories/tripInvitationSharingCache";
import { refreshTripInvitation } from "./tripInvitationReadback";

const coldReadbackSeen = new Set<string>();
// Host installs this single wake beside existing queue notifications. Default is CLOSED.
export function createNativeNormalTripSyncRunner(
  input: NormalTripSyncScope,
  enabled: () => boolean = () => false,
  manualRetry = false,
  instructionSubmissionEnabled: () => boolean = () => false,
) {
  return async (authState: string, shouldYieldIdleReads?: () => boolean) => {
    if (!enabled() || authState !== "AUTHENTICATED_ONLINE")
      return { status: "closed" as const, runnerCalls: 0 };
    const [
      { requireActiveUserId },
      { readInitializedDatabase },
      { readLocalTripRepository },
    ] = await Promise.all([
      import("../auth/authRepository"),
      import("../db/database"),
      import("../repositories/tripRepository"),
    ]);
    const account = await captureAccountScope(requireActiveUserId);
    if (account.accountId !== input.accountId) throw Error("TRIP_SYNC_ACCOUNT_MISMATCH");
    const database = await readInitializedDatabase();
    await assertAccountRequestContext(account, requireActiveUserId);
    const repository = await readLocalTripRepository();
    await assertAccountRequestContext(account, requireActiveUserId);
    if (process.env.EXPO_PUBLIC_OTR_TRIP_DELETE === "1")
      await createTripDeleteRepository(database, requireActiveUserId).resume(account);
    const invitationCache = createTripInvitationSharingCache(database, requireActiveUserId);
    const invitePort = createGeneralInviteRepository(requireActiveUserId);
    void invitationCache.openTrips(account).then(async tripIds => {
      for (const tripId of tripIds) {
        if (!enabled()) break;
        await refreshTripInvitation(invitationCache, invitePort.current, { ...account, tripId });
      }
    }).catch(() => { /* Optional readback cannot block the normal trip queue. */ });
    const core = createTripCoreV2Repository(
      database,
      requireActiveUserId,
      tripCoreSha256Hex,
    );
    if (process.env.EXPO_PUBLIC_OTR_ATTACHMENT_QA_INBOX === "1" && process.env.EXPO_PUBLIC_OTR_ATTACHMENT_QA_ACCOUNT === account.accountId)
      void import("./documentUploadQueue").then(async ({ nativePersonalTransfers }) =>
        (await nativePersonalTransfers({ ...account, tripId: "" }, enabled)).wake(),
      ).catch(() => { /* Inbox recovery shares the authenticated queue wake. */ });
    const attachmentTrip = process.env.EXPO_PUBLIC_OTR_ATTACHMENT_QA_TRIP;
    if (process.env.EXPO_PUBLIC_OTR_ATTACHMENT_QA_PROMOTION === "1" && attachmentTrip && process.env.EXPO_PUBLIC_OTR_ATTACHMENT_QA_ACCOUNT === account.accountId)
      void import("./documentUploadQueue").then(async ({ nativeTransfers }) =>
        (await nativeTransfers({ ...account, tripId: attachmentTrip }, enabled)).wake(),
      ).catch(() => { /* Durable claims recover on the next authorized wake. */ });
    const acceptedEditableItem = async (
      context: AccountRequestContext,
      itemId: string,
      family?: (typeof acceptedEditFamilies)[number],
    ) => {
      const snapshot = await core.acceptedSnapshot(context);
      await assertAccountRequestContext(account, requireActiveUserId);
      return acceptedEditableCoreItem(snapshot, context, itemId, family);
    };
    const ordinarySparseFlight = (
      snapshot: Awaited<ReturnType<typeof core.acceptedSnapshot>>,
      context: AccountRequestContext,
      itemId: string,
    ) => {
      const item = acceptedEditableCoreItem(snapshot, context, itemId, "P2");
      if (!snapshot || !item ||
        snapshot.graph.trip_flight_intents.find((intent) => intent.event_id === itemId)
          ?.qualification !== "SPARSE" ||
        snapshot.graph.itinerary_transport_services.some(service => service.event_id === itemId) ||
        snapshot.graph.trip_booking_item_links.some(link => link.item_id === itemId && link.active))
        return null;
      return item;
    };
    const instructionParent = async (
      tripId: string,
      command: Parameters<typeof isManualInstructionEditCommand>[0],
    ) => {
      if (!instructionSubmissionEnabled() || !isManualInstructionEditCommand(command))
        return null;
      const context = await core.captureContext(tripId);
      const accepted = await core.acceptedSnapshot(context);
      await assertAccountRequestContext(account, requireActiveUserId);
      if (
        !accepted ||
        accepted.actor.accountId !== context.accountId ||
        accepted.actor.tripId !== context.tripId
      )
        return null;
      const parent = resolveCoreInstructionParentForSubmit(
        accepted.graph,
        accepted.actor,
        command,
        new Date().toISOString(),
      );
      if (
        parent.family !== "P3" ||
        !["ARRIVAL", "DEPARTURE"].includes(parent.section) ||
        accepted.graph.itinerary_events.find((r) => r.id === parent.parentItemId)
          ?.owner_account_id !== context.accountId
      )
        return null;
      return parent;
    };
    const persons = createTripPersonRepository(database, requireActiveUserId);
    const readback = createTripNormalReadbackRepository(database, requireActiveUserId);
    const recoverReadback = async (tripId: string, createOperationId: string) => {
      const local = await repository.getTrip(tripId);
      await assertAccountRequestContext(account, requireActiveUserId);
      if (local && local.serverId !== tripId) return;
      const triggerVersion = await normalTripReadbackTrigger(
        database,
        account.accountId,
        tripId,
      );
      await assertAccountRequestContext(account, requireActiveUserId);
      const coldKey = `${account.generation}:${account.accountId}:${tripId}`;
      await readback.run(
        { ...account, tripId },
        createOperationId,
        async () => {
          if (!local) {
            await readServerParentMetadataEditBase({ ...account, tripId });
            await assertAccountRequestContext(account, requireActiveUserId);
            return;
          }
          const snapshot = await createTripMetadataTransport(
            requireActiveUserId,
            {},
            undefined,
            () => {
              if (!enabled()) throw Error("TRIP_SYNC_PORT_CLOSED");
            },
          ).snapshot(account, tripId, createOperationId, 3);
          await assertAccountRequestContext(account, requireActiveUserId);
          await createTripMetadataRepository(database, requireActiveUserId, () =>
            new Date().toISOString(),
          ).retainMetadataSnapshot(
            structuredTripMetadataSnapshotSchema.parse(snapshot),
            createUuid(),
          );
          const context = await core.captureContext(tripId);
          const transport = createCoreV2Transport(
            requireActiveUserId,
            tripCoreSha256Hex,
            { timeoutMs: 60_000 },
          );
          await core.recoverP1Receipts(context, transport);
          const pending = await core.pending(context);
          if (pending.some((i) => i.state === "APPLIED"))
            await core.refresh(
              context,
              createCoreV2Transport(requireActiveUserId, tripCoreSha256Hex, {
                timeoutMs: 60_000,
              }),
            );
        },
        triggerVersion,
        !coldReadbackSeen.has(coldKey),
      );
      coldReadbackSeen.add(coldKey);
    };
    return createNormalTripSyncWake(
      {
        database,
        account: requireActiveUserId,
        enabled,
        deferred: repository,
        recoverTripReadback: recoverReadback,
        recoverP1Readback: async (tripId) => {
          const row = await database.getFirstAsync<{
            create_operation_id: string;
          }>(
            "SELECT create_operation_id FROM local_trip_containers WHERE account_id=? AND id=?",
            account.accountId,
            tripId,
          );
          await assertAccountRequestContext(account, requireActiveUserId);
          if (row) await recoverReadback(tripId, row.create_operation_id);
        },
        runPersonManagement: async (target) => {
          await assertAccountRequestContext(account, requireActiveUserId);
          if (!enabled()) throw Error("PERSON_MANAGEMENT_PORT_CLOSED");
          const people = createTripPersonManagementRepository(database, requireActiveUserId);
          const transport = createTripPersonManagementTransport(requireActiveUserId, enabled, people.assertDispatchScope);
          const result = await createSyncEngine(
            createSyncOperationRepository(database, requireActiveUserId, undefined, target),
            createTripPersonManagementWorker(people, transport),
            undefined,
            (operation) => operation.id === target.operationId &&
              operation.entityType === "TRIP_PERSON" && operation.operationType === tripPersonManageKind,
          ).run("AUTHENTICATED_ONLINE");
          await assertAccountRequestContext(account, requireActiveUserId);
          const completed = result.processedCount > 0 && enabled() &&
            await database.getFirstAsync(
              `SELECT 1 FROM sync_operations
               WHERE owner_user_id=? AND trip_id=? AND id=? AND operation_type=? AND status='COMPLETED'`,
              account.accountId, target.tripId, target.operationId, tripPersonManageKind,
            );
          if (completed) {
            const context = { ...account, tripId: target.tripId };
            void core.refresh(context, createCoreV2Transport(requireActiveUserId, tripCoreSha256Hex))
              .catch(() => { /* The accepted receipt survives until the next ordinary refresh. */ });
          }
          return result;
        },
        runPerson: async (target) => {
          const context = { ...account, tripId: target.tripId };
          const people = createTripPersonCloudCreateRepository(
            database,
            requireActiveUserId,
          );
          await assertAccountRequestContext(account, requireActiveUserId);
          if (!enabled()) throw Error("PERSON_PORT_CLOSED");
          const transport = createPersonCloudTransport(requireActiveUserId, enabled, people.assertDispatchScope);
          const readAuthority = (personId: string) =>
            readExistingTravelerAuthority(database, context, requireActiveUserId, {
              refreshMissing: false, reuseReceipt: false, excludePersonId: personId, preferAdditive: true,
            });
          const operationId = target.reconcileRejected
            ? await reconcileRejectedPersonCreate(people, transport, context, target.operationId, async (personId) => {
              await core.refresh(context, createCoreV2Transport(requireActiveUserId, tripCoreSha256Hex, {
                timeoutMs: 60_000,
              }));
              if (target.shouldYieldRecovery?.()) return null;
              return readAuthority(personId);
            }, target.shouldYieldRecovery)
            : await resumePersonCloudCreate(people, context, target.operationId, readAuthority);
          if (!operationId || (target.reconcileRejected && !(await people.resume(context, operationId)))) return;
          const result = await createSyncEngine(
            createSyncOperationRepository(
              database,
              requireActiveUserId,
              undefined,
              { accountId: target.accountId, tripId: target.tripId, operationId },
            ),
            createPersonCloudSyncWorker(
              people,
              transport,
              requireActiveUserId,
            ),
            undefined,
            (op) =>
              op.id === operationId &&
              op.entityType === "TRIP_PERSON" &&
              op.operationType === personCloudCreateKind,
          ).run("AUTHENTICATED_ONLINE");
          await assertAccountRequestContext(account, requireActiveUserId);
          return result;
        },
        runCreate: async (target) => {
          const local = await repository.getTrip(target.tripId);
          await assertAccountRequestContext(account, requireActiveUserId);
          if (!enabled()) throw Error("TRIP_SYNC_PORT_CLOSED");
          if (!local) throw Error("TRIP_LOCAL_RECORD_MISSING");
          // Explicit Data Health retry preserves the original operation, payload and receipt-first worker.
          if (manualRetry) {
            await createSyncOperationRepository(
              database,
              requireActiveUserId,
              undefined,
              target,
            ).reactivateLongLivedFailures();
            await assertAccountRequestContext(account, requireActiveUserId);
            if (!enabled()) throw Error("TRIP_SYNC_PORT_CLOSED");
          }
          return createNativeTripCreateSyncRunner(
            target,
            enabled,
            undefined,
            local.serverId === target.tripId ? undefined : async (scope) => {
              await createAccountProfileRepository(requireActiveUserId, {
                timeoutMs: 20000,
              }).ensure(scope);
              await assertAccountRequestContext(scope, requireActiveUserId);
              if (!enabled()) throw Error("TRIP_SYNC_PORT_CLOSED");
            },
          )();
        },
        runMetadata: (target) => createNativeTripMetadataSyncRunner(enabled, target)(),
        runP1: async (target) => {
          const transport = createCoreV2Transport(
            requireActiveUserId,
            tripCoreSha256Hex,
            { timeoutMs: 60_000 },
          );
          const guardedTransport = {
            ...transport,
            validateSubmit: async (
              context: AccountRequestContext,
              command: Parameters<typeof transport.submit>[1],
            ) => {
              const local = await database.getFirstAsync<{ create_operation_id: string }>(
                "SELECT create_operation_id FROM local_trip_containers WHERE account_id=? AND id=?",
                context.accountId,
                context.tripId,
              );
              await assertAccountRequestContext(account, requireActiveUserId);
              const createPerson = cloudManualCreatePerson(command);
              const expenseItem = expenseRelationItem(command);
              const flightSnapshot = isManualP2DetailsPatch(command) ||
                command.command === "SET_ITEM_PARTICIPATION"
                ? await core.acceptedSnapshot(context)
                : null;
              const acceptedFlightParticipation = command.command === "SET_ITEM_PARTICIPATION" &&
                flightSnapshot?.graph.itinerary_events.some(item =>
                  item.id === command.target.id && item.experience_family === "P2");
              await assertAccountRequestContext(account, requireActiveUserId);
              if (expenseItem) {
                const item = await acceptedEditableItem(context, expenseItem);
                if (!item || !command.baseVector.some(
                  (base) => base.kind === "ITEM" && base.id === expenseItem &&
                    base.revision === item.semantic_revision,
                )) throw Error("CORE_FRESH_ACCEPTED_EDIT_UNAVAILABLE");
              } else if (isManualP2DetailsPatch(command) || acceptedFlightParticipation) {
                const item = ordinarySparseFlight(flightSnapshot, context, command.target.id);
                if (!item || !command.baseVector.some(base => base.kind === "ITEM" &&
                  base.id === item.id && base.revision === item.semantic_revision))
                  throw Error("CORE_FRESH_ACCEPTED_EDIT_UNAVAILABLE");
              } else if (isManualDocumentTitleEdit(command)) {
                const snapshot = await core.acceptedSnapshot(context);
                const document = snapshot?.graph.trip_operational_documents.find((row) => row.id === command.target.id);
                await assertAccountRequestContext(account, requireActiveUserId);
                if (!snapshot || !document || document.trip_id !== context.tripId ||
                    document.owner_account_id !== context.accountId || document.hidden_at !== null ||
                    !coreCanManage(snapshot.graph, snapshot.actor, "DOCUMENT", document) ||
                    document.revision !== command.baseVector[0].revision)
                  throw Error("CORE_DOCUMENT_TITLE_STALE");
              } else if (isManualInstructionEditCommand(command)) {
                const parent = await instructionParent(context.tripId, command);
                if (
                  !parent ||
                  !(await acceptedEditableItem(context, parent.parentItemId, "P3"))
                )
                  throw Error("CORE_INSTRUCTION_SCOPE_UNRESOLVED");
                if (!instructionSubmissionEnabled())
                  throw Error("CORE_INSTRUCTION_SYNC_CLOSED");
              } else if (command.command === "SET_FLIGHT_JOURNEY") {
                const snapshot = await core.acceptedSnapshot(context);
                await assertAccountRequestContext(account, requireActiveUserId);
                if (!snapshot || snapshot.certificate.flight_journey_version !== 1 ||
                    !snapshot.actor.active || !snapshot.actor.personId ||
                    snapshot.actor.accountId !== context.accountId ||
                    snapshot.actor.tripId !== context.tripId)
                  throw Error("CORE_FLIGHT_JOURNEY_DEPENDENCY_PENDING");
                // Worker and server validate service enablement and the full affected CAS vector.
              } else if (!local?.create_operation_id && isNormalManualCreate(command)) {
                const snapshot = await core.acceptedSnapshot(context);
                await assertAccountRequestContext(context, requireActiveUserId);
                if (
                  !snapshot?.certificate ||
                  !snapshot.actor.active ||
                  snapshot.actor.accountId !== context.accountId ||
                  snapshot.actor.tripId !== context.tripId ||
                  (createPerson !== null && snapshot.actor.personId !== createPerson)
                )
                  throw Error("CORE_FRESH_ACCEPTED_CREATE_UNAVAILABLE");
              } else if (
                !local?.create_operation_id &&
                !isManualItemDelete(command) &&
                !isReviewedSourceCreate(command) &&
                !isManualLocalDocumentCommand(command)
              ) {
                let item = null;
                for (const family of acceptedEditFamilies) {
                  if (isManualAcceptedEditCommand(command, family)) {
                    item = await acceptedEditableItem(context, command.target.id, family);
                    if (item) break;
                  }
                }
                if (
                  !item ||
                  !command.baseVector.some(
                    (base) =>
                      base.kind === "ITEM" &&
                      base.id === item.id &&
                      base.revision === item.semantic_revision,
                  )
                )
                  throw Error("CORE_FRESH_ACCEPTED_EDIT_UNAVAILABLE");
              }
            },
          };
          const claimContext = instructionSubmissionEnabled()
            ? await core.captureContext(target.tripId)
            : null;
          const selected = claimContext
            ? (await core.pending(claimContext, target.operationId)).find(
                (row) => row.command.operationId === target.operationId,
              )?.command
            : undefined;
          const baseQueue = createSyncOperationRepository(
            database,
            requireActiveUserId,
            undefined,
            target,
          );
          const correction =
            claimContext &&
            instructionSubmissionEnabled() &&
            selected?.command === "CORRECT_INSTRUCTION" &&
            selected.target.kind === "INSTRUCTION" &&
            selected.admission.mode === "MANUAL"
              ? createTripInstructionCorrectionLifecycle({
                  database,
                  core,
                  queue: baseQueue,
                  transport: guardedTransport,
                  account: requireActiveUserId,
                  hash: tripCoreSha256Hex,
                  operationId: target.operationId,
                  tripId: target.tripId,
                  context: claimContext,
                  preflight: async () => {
                    await assertCoreInstructionNewSubmit(
                      core,
                      guardedTransport,
                      claimContext,
                      selected,
                      requireActiveUserId,
                      instructionSubmissionEnabled,
                    );
                  },
                })
              : null;
          const result = await createCoreV2SyncCoordinator(
            correction?.queue ?? baseQueue,
            createCoreV2SyncWorker(
              core,
              guardedTransport,
              requireActiveUserId,
              tripCoreSha256Hex,
              instructionSubmissionEnabled,
              correction?.noteSubmit,
            ),
            core,
            target.tripId,
            target.operationId,
          ).run("AUTHENTICATED_ONLINE");
          const context = await core.captureContext(target.tripId);
          const intent = (await core.pending(context)).find(
            (item) => item.command.operationId === target.operationId,
          );
          if (intent && isManualItemDelete(intent.command) &&
              ["APPLIED", "CONFLICT", "REVIEW"].includes(intent.state)) {
            // The retained delete outcome owns the optimistic rollback and its readback.
            await core.refresh(context, transport);
            await assertAccountRequestContext(account, requireActiveUserId);
          } else if (intent?.state === "APPLIED") {
            const row = isManualDocumentTitleEdit(intent.command) ||
              intent.command.command === "SET_FLIGHT_JOURNEY"
              ? null
              : await database.getFirstAsync<{
                  create_operation_id: string;
                }>(
                  "SELECT create_operation_id FROM local_trip_containers WHERE account_id=? AND id=?",
                  account.accountId,
                  target.tripId,
                );
            await assertAccountRequestContext(account, requireActiveUserId);
            if (row?.create_operation_id)
              await recoverReadback(target.tripId, row.create_operation_id);
            else {
              const command = intent.command;
              if (
                !isReviewedSourceCreate(command) &&
                !isManualAcceptedEditCommand(command) &&
                command.command !== "SET_FLIGHT_JOURNEY" &&
                !isManualInstructionEditCommand(command) &&
                !isManualLocalDocumentCommand(command) &&
                !isNormalManualCreate(command) &&
                !isNormalImportCoreCommand(command)
              )
                throw Error("TRIP_CREATE_LOCAL_MISSING");
              // Owning Core readback installs the cloud Trip's accepted graph; no local Create is invented.
              await core.refresh(context, transport);
              await assertAccountRequestContext(account, requireActiveUserId);
            }
          }
          return result;
        },
        instructionSubmissionEnabled,
        resolveInstructionParent: async (tripId, command) => {
          if (!isManualInstructionEditCommand(command)) return null;
          const context = await core.captureContext(tripId);
          try {
            return await assertCoreInstructionNewSubmit(
              core,
              createCoreV2Transport(requireActiveUserId, tripCoreSha256Hex),
              context,
              command,
              requireActiveUserId,
              instructionSubmissionEnabled,
            );
          } catch (error) {
            if (error instanceof SyncDependencyError) return null;
            throw error;
          }
        },
        isManualItem: async (tripId, itemId, family, command) => {
          const context = await core.captureContext(tripId);
          if (family === "P2" && command &&
              (isManualP2DetailsPatch(command) || command.command === "SET_ITEM_PARTICIPATION")) {
            const snapshot = await core.acceptedSnapshot(context);
            await assertAccountRequestContext(account, requireActiveUserId);
            if (ordinarySparseFlight(snapshot, context, itemId)) return true;
            if (isManualP2DetailsPatch(command)) return false;
          }
          const itemDelete = command && isManualItemDelete(command);
          if (itemDelete) {
            const snapshot = await core.acceptedItemDeleteSnapshot(context);
            await assertAccountRequestContext(account, requireActiveUserId);
            const accepted = acceptedManualDeleteTarget(snapshot, context, command);
            if (accepted) return accepted.family === family;
            // An offline create can still be waiting for its first accepted collection.
            if (snapshot?.graph.itinerary_events.some(item => item.id === itemId))
              return false;
          }
          const pending = await core.pending(context);
          if (
            pending.some(
              ({ command }) =>
                (command.command === "CREATE_ITEM" ||
                  (family === "P2" && command.command === "CREATE_SPARSE_FLIGHT")) &&
                command.target.id === itemId &&
                (family !== "P2" || command.admission.mode === "MANUAL") &&
                (command.command === "CREATE_SPARSE_FLIGHT" ||
                  (command.payload as { family: string }).family === family),
            )
          )
            return true;
          if (itemDelete) return false;
          if (family !== "P2")
            return !!(await acceptedEditableItem(context, itemId, family));
          const graph = await core.readGraph(context);
          const item = graph.itinerary_events.find(
            (item) => item.id === itemId && item.experience_family === family,
          );
          if (family === "P2")
            return (
              !!item &&
              item.owner_account_id === context.accountId &&
              !graph.itinerary_transport_services.some(
                (service) => service.event_id === itemId,
              ) &&
              !graph.trip_booking_item_links.some(
                (link) => link.item_id === itemId && link.active,
              ) &&
              graph.trip_flight_intents.find((intent) => intent.event_id === itemId)
                ?.qualification === "SPARSE" &&
              (await hasAcceptedManualFlightCreate(
                database,
                context,
                itemId,
                item.field_state,
              ))
            );
          return !!item;
        },
        isAcceptedExpenseItem: async (tripId, itemId) =>
          !!(await acceptedEditableItem(await core.captureContext(tripId), itemId)),
        participantsReady: async (tripId, command) => {
          const context = await core.captureContext(tripId);
          const instruction = isManualInstructionEditCommand(command)
            ? await instructionParent(tripId, command)
            : null;
          if (isManualInstructionEditCommand(command) && !instruction) return false;
          const expenseItemId = expenseRelationItem(command);
          const pending = await core.pending(
            context,
            instruction || expenseItemId ? undefined : command.operationId,
          );
          const index = pending.findIndex(
            (intent) => intent.command.operationId === command.operationId,
          );
          const journeyItems =
            command.command === "SET_FLIGHT_JOURNEY"
              ? new Set(
                  command.baseVector
                    .filter(({ kind }) => kind === "ITEM")
                    .map(({ id }) => id),
                )
              : null;
          if (index < 0) return false;
          const blockers = pending.slice(0, index).filter((intent) =>
            intent.state !== "APPLIED" &&
            (intent.command.target.id === command.target.id ||
              journeyItems?.has(intent.command.target.id) ||
              (expenseItemId && intent.command.baseVector.some(
                (base) => base.kind === "ITEM" && base.id === expenseItemId,
              )) ||
              (instruction && intent.command.baseVector.some(
                (base) => base.kind === "ITEM" && base.id === instruction.parentItemId,
              ))),
          );
          if (blockers.length) {
            // A fresh command may use the accepted Item after an earlier edit's
            // receipted CAS loss. Its original base and dependencies still apply.
            const isManualDocumentRelation = (candidate: typeof command) =>
              candidate.command === "RECONCILE_ITEM_DOCUMENTS" &&
              candidate.admission.mode === "MANUAL" &&
              isManualLocalDocumentCommand(candidate);
            const manualDocumentRelation = isManualDocumentRelation(command);
            const itemEdit =
              command.target.kind === "ITEM" &&
              (isManualAcceptedEditCommand(command) || manualDocumentRelation);
            const instructionItemId =
              command.command === "APPEND_INSTRUCTION" ? instruction?.parentItemId : undefined;
            const itemId = instructionItemId ?? (itemEdit ? command.target.id : undefined);
            if (!itemId || pending[index].dependency_operation_id) return false;
            const accepted = await acceptedEditableItem(context, itemId);
            const acceptedRevision = command.baseVector.find(
              (base) => base.kind === "ITEM" && base.id === itemId,
            )?.revision;
            const currentRevision = accepted?.semantic_revision;
            if (typeof currentRevision !== "number" || acceptedRevision == null) return false;
            // R14's worker already admits an older observed base for server CAS.
            // A newer accepted read must not hide that original conflict outcome.
            if (manualDocumentRelation
              ? acceptedRevision > currentRevision
              : acceptedRevision !== currentRevision) return false;
            for (const blocker of blockers) {
              const losing = blocker.command;
              const losingRevision = losing.baseVector.find(
                (base) => base.kind === "ITEM" && base.id === itemId,
              )?.revision;
              if (blocker.state !== "CONFLICT" || losing.target.kind !== "ITEM" ||
                  losing.target.id !== itemId ||
                  !(isManualAcceptedEditCommand(losing) || isManualDocumentRelation(losing)) ||
                  losingRevision == null || losingRevision >= acceptedRevision) return false;
              const receipt = await core.retainedReceipt(context, losing);
              if (receipt?.outcome !== "CONFLICT" || receipt.errorCode !== "REVISION_CONFLICT")
                return false;
            }
          }
          // The private SELF create is bound to the accepted Person at submit.
          if (cloudManualCreatePerson(command) || isManualDocumentTitleEdit(command)) return true;
          return manualP1ParticipantsReady(
            command,
            context.accountId,
            persons,
            () => core.acceptedSnapshot(context),
          );
        },
      },
      input,
    )(authState, shouldYieldIdleReads);
  };
}
