import { createUuid } from "@/domain/localId";
import { coreUuid } from "@/domain/trip/tripCoreV2";
import { validateCoreCommand } from "@/domain/trip/tripCoreV2Commands";
import { coreLifecycleGraphHash } from "@/domain/trip/tripCoreV2Lifecycle";
import { coreCanManage } from "@/domain/trip/tripCoreV2Mutation";
import { projectCoreItem } from "@/domain/trip/tripCoreV2Views";
import {
  assertAccountRequestContext,
  withAccountApplyGate,
  type AccountRequestContext,
} from "../auth/accountRequestContext";
import { tripCoreSha256Hex } from "./tripCoreSha256";
import { createTripCoreV2Repository, type CoreDatabase } from "./tripCoreV2Repository";
import { readLocalManualSnapshotWithinTransaction } from "./tripLocalManualReadRepository";

export type ItemDeletePreview = Readonly<{
  tripId: string;
  itemId: string;
  family: string;
  title: string;
  startDate: string | null;
  endDate: string | null;
  documentCount: number;
  bookingCount: number;
  expenseCount: number;
  shared: boolean;
  inFlightJourney: boolean;
  blocked: "PENDING" | "JOURNEY" | null;
}>;

type Core = ReturnType<typeof createTripCoreV2Repository>;
// Confirmation is transient. Never accept command payloads or a caller-selected principal from UI.
const confirmations = new WeakMap<
  ItemDeletePreview,
  {
    ctx: AccountRequestContext;
    pin: string;
    operationId: string;
    journalRevision?: number;
  }
>();

export function createTripItemDeleteRepository(
  database: CoreDatabase,
  account: () => Promise<string>,
  core: Core,
) {
  async function inspect(ctx: AccountRequestContext, itemId: string, family: string) {
    const accepted = await core.readAcceptedSnapshotWithinTransaction(ctx);
    const local = await readLocalManualSnapshotWithinTransaction(
      database,
      account,
      core,
      ctx,
      accepted,
    );
    if (!local) return null;
    const { graph, cert } = local;
    const row = graph.itinerary_events.find((r) => r.id === itemId);
    if (!row || row.experience_family !== family || row.hidden_at !== null) return null;
    const actor = await core.itemDeleteActorWithinTransaction(local.actor, cert);
    if (!coreCanManage(graph, actor, "ITEM", row)) return null;
    const item = projectCoreItem(graph, actor, itemId);
    if (!item) return null;
    const journey = graph.trip_flight_journeys.find((r) =>
      (r.member_item_ids as string[]).includes(itemId),
    );
    const predecessor = local.predictedManualItemOperationIds.get(itemId);
    // Legacy journal-only flights have no formal Item to target. Do not promote
    // them into the Account queue or synthesize an accepted base.
    const journalOnly =
      !predecessor && !accepted?.graph.itinerary_events.some((r) => r.id === itemId);
    if (
      journalOnly &&
      (family !== "P2" ||
        !local.predictedIds.has(itemId) ||
        row.owner_account_id !== ctx.accountId ||
        !graph.trip_flight_intents.some(
          (flight) => flight.event_id === itemId && flight.qualification === "SPARSE",
        ))
    )
      return null;
    // A successful predecessor can be chained. Never guess the result of a conflict,
    // unprojectable edit or a pending group change that still owns this flight.
    const pending = (await core.pending(ctx)).some(
      ({ command }) =>
        (command.target.kind === "ITEM" &&
          command.target.id === itemId &&
          !local.replayedManualItemOperationIds.has(command.operationId)) ||
        (["SET_FLIGHT_JOURNEY", "LINK_EXPENSE", "UNLINK_EXPENSE"].includes(
          command.command,
        ) &&
          command.baseVector.some((v) => v.kind === "ITEM" && v.id === itemId)),
    );
    const docs = new Set(item.documentSummaries.map((d) => String(d.sha256)));
    if (
      await database.getFirstAsync(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='manual_form_item_documents'",
      )
    ) {
      for (const doc of await database.getAllAsync<{ sha256: string }>(
        "SELECT sha256 FROM manual_form_item_documents WHERE account_id=? AND trip_id=? AND item_id=?",
        ctx.accountId,
        ctx.tripId,
        itemId,
      ))
        docs.add(doc.sha256);
    }
    const expenses = new Set(
      graph.expense_links
        .filter(
          (r) =>
            r.journey_id === ctx.tripId &&
            r.type === "ITINERARY_EVENT" &&
            r.target_id === itemId,
        )
        .map((r) => String(r.expense_id)),
    );
    for (const id of await core.pendingExpenseIdsWithinTransaction(ctx, itemId, accepted))
      expenses.add(id);
    const { schedule } = item;
    const preview: ItemDeletePreview = Object.freeze({
      tripId: ctx.tripId,
      itemId,
      family,
      title: String(item.title ?? ""),
      startDate: schedule.start?.localDate ?? schedule.origin?.time.localDate ?? null,
      endDate: schedule.end?.localDate ?? schedule.destination?.time.localDate ?? null,
      documentCount: docs.size,
      bookingCount: item.bookingSummaries.length,
      expenseCount: expenses.size,
      shared: !!cert && !journalOnly && item.visibility !== "PRIVATE",
      inFlightJourney: !!journey,
      blocked: journey ? "JOURNEY" : pending ? "PENDING" : null,
    });
    const pin = JSON.stringify([
      preview,
      item.itemRevision,
      actor.personId,
      cert?.epoch,
      cert?.access_revision,
      predecessor,
      [...docs].sort(),
      [...expenses].sort(),
      item.bookingSummaries.map((b) => b.id),
    ]);
    return {
      preview,
      pin,
      predecessor,
      graph,
      actor,
      certified: !!accepted,
      journalOnly,
      revision: item.itemRevision,
    };
  }

  async function preview(
    tripId: string,
    itemId: string,
    family: string,
  ): Promise<ItemDeletePreview | null> {
    if (!/^P[1-6]$/.test(family) || !coreUuid.safeParse(itemId).success) return null;
    const ctx = await core.captureContext(coreUuid.parse(tripId));
    return withAccountApplyGate(async () => {
      let result: ItemDeletePreview | null = null;
      await database.withTransactionAsync(async () => {
        const state = await inspect(ctx, itemId, family);
        await assertAccountRequestContext(ctx, account);
        if (!state) return;
        result = state.preview;
        if (!result.blocked)
          confirmations.set(result, {
            ctx,
            pin: state.pin,
            operationId: createUuid(),
            journalRevision: state.journalOnly ? Number(state.revision) : undefined,
          });
      });
      return result;
    });
  }

  async function commit(input: ItemDeletePreview) {
    const confirmation = confirmations.get(input);
    if (!confirmation) throw Error("ITEM_DELETE_STALE");
    const { ctx, pin, operationId } = confirmation;
    const { itemId, tripId, family } = input;
    const reason = "User confirmed Item deletion in Trip.XO";
    if (confirmation.journalRevision !== undefined) {
      const envelope = await core.prepareLocalManualSparse(ctx, {
        commitId: createUuid(),
        slotId: createUuid(),
        operationId,
        itemId,
        command: "DELETE_ITEM",
        expectedRevision: confirmation.journalRevision,
        payload: { reason },
      });
      const result = await core.commitLocal(ctx, envelope);
      if (
        !result.receipts.some(
          (r) => r.operationId === operationId && r.target.id === itemId,
        )
      )
        throw Error("ITEM_DELETE_READBACK_FAILED");
      confirmations.delete(input);
      return ctx;
    }
    await core.commitManualBatch(ctx, async () => {
      const state = await inspect(ctx, itemId, family);
      if (!state || state.journalOnly || state.preview.blocked || state.pin !== pin)
        throw Error("ITEM_DELETE_STALE");
      const intent = validateCoreCommand({
        contractVersion: 2,
        intentVersion: 2,
        tripId,
        operationId,
        command: "DELETE_ITEM",
        target: { kind: "ITEM", id: itemId },
        baseVector: [{ kind: "ITEM", id: itemId, revision: state.revision }],
        admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
        payload: {
          reason,
          graphHash: "0".repeat(64),
        },
      });
      const graphHash = await coreLifecycleGraphHash(
        state.graph,
        state.actor,
        intent,
        tripCoreSha256Hex,
      );
      return {
        commands: [{ ...intent, payload: { reason, graphHash } }],
        dependencies: state.predecessor
          ? new Map([[operationId, state.predecessor]])
          : undefined,
        async result() {
          const saved = await core.manualReadSnapshot(ctx, state.actor, state.certified);
          if (
            saved.predictedManualItemOperationIds.get(itemId) !== operationId ||
            !saved.graph.itinerary_events.some((r) => r.id === itemId && !!r.hidden_at)
          )
            throw Error("ITEM_DELETE_READBACK_FAILED");
        },
      };
    });
    confirmations.delete(input);
    return ctx;
  }
  return { preview, commit };
}

async function current() {
  const { readCommittedLocalPrincipal, requireActiveUserId } =
    await import("../auth/authRepository");
  const principal = await readCommittedLocalPrincipal();
  if (principal?.kind === "GUEST")
    return (await (await import("../auth/guestLocalWorkspace")).openGuestLocalWorkspace())
      .itemDelete;
  if (principal?.kind !== "ACCOUNT") throw Error("LOCAL_TRIP_PRINCIPAL_REQUIRED");
  const database = await (await import("../db/database")).readInitializedDatabase();
  return createTripItemDeleteRepository(
    database,
    requireActiveUserId,
    createTripCoreV2Repository(database, requireActiveUserId, tripCoreSha256Hex),
  );
}

export async function readItemDeletePreview(
  tripId: string,
  itemId: string,
  family: string,
): Promise<ItemDeletePreview | null> {
  return (await current()).preview(tripId, itemId, family);
}

export async function commitItemDelete(preview: ItemDeletePreview): Promise<void> {
  const ctx = await (await current()).commit(preview);
  void import("../sync/ledgerOperationalSync")
    .then(({ notifyLedgerReadCompletion }) =>
      notifyLedgerReadCompletion({ ...ctx, journeyIds: [ctx.tripId] }),
    )
    .catch(() => undefined);
  void import("../auth/localTripAccess")
    .then((m) => m.kickLocalTripSync())
    .catch(() => undefined);
}
