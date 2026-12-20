import { openAdoptedEditorDraftRepository, type AdoptedEditorDraftSlot } from "./adoptedEditorDraftRepository";
import {
  readManualStayInstructions,
  prepareManualStayInstruction,
  type StayInstructionDraft,
} from "./manualStayInstructions";
import {
  guestP1DraftSnapshotSchema,
  type GuestP1DraftSnapshot,
} from "@/domain/auth/guestP1Draft";
import type { GuestDraftScope } from "../auth/guestDraftInventory";
import { assertGuestPublicationNotRequested } from "../auth/guestPublicationHold";
import { hasAcceptedItemCreate, hasFreshAcceptedItem } from "./acceptedManualCreate";
import { z } from "zod";
import { createUuid } from "@/domain/localId";
import {
  appleSelectedPlaceDraftSchema,
  type AppleSelectedPlaceDraft,
} from "../places/appleSelectedPlaceDraft";
import {
  coreParticipationSchema,
  corePlaceSchema,
  coreText,
  coreUuid,
} from "@/domain/trip/tripCoreV2";
import {
  coreBoundaryHasSourceEvidence,
  coreDateBoundary,
  coreStoredBoundary,
  type CoreBoundary,
} from "@/domain/trip/tripCoreV2Temporal";
import { validateCalendarDate } from "@/domain/trip/dayReadModel";
import { canonicalCoreJson, type Json } from "@/domain/trip/tripCoreV2Json";
import { validateCoreCommand } from "@/domain/trip/tripCoreV2Commands";
import { applyCoreCommand, coreCanManage } from "@/domain/trip/tripCoreV2Mutation";
import {
  assertAccountRequestContext,
  assertAccountRequestGeneration,
  withAccountApplyGate,
  type AccountRequestContext,
} from "../auth/accountRequestContext";
import {
  requireActiveUserId,
  requireCommittedGuestPrincipal,
} from "../auth/authRepository";
import { readInitializedDatabase } from "../db/database";
import { createTripCoreV2Repository, type CoreDatabase } from "./tripCoreV2Repository";
import {
  localManualDraftScope,
  readLocalManualSnapshotWithinTransaction,
  readManualCreateDefaultsWithinTransaction,
  readManualParticipantOptionsWithinTransaction,
  type ManualParticipantOption,
} from "./tripLocalManualReadRepository";
import { tripCoreSha256Hex } from "./tripCoreSha256";

const json = (value: unknown) => canonicalCoreJson(value as Json);
const minute = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
  .nullable();
export const manualPlanFieldsSchema = z
  .strictObject({
    title: z.string().trim().min(1).pipe(coreText(200)),
    startDate: z.string(),
    startTime: minute,
    endDate: z.string().nullable(),
    endTime: minute,
    location: z.string().trim().pipe(coreText(500)).nullable(),
    description: coreText(5000).nullable(),
    participation: coreParticipationSchema,
  })
  .superRefine((v, c) => {
    try {
      validateCalendarDate(v.startDate);
      if (v.endDate) validateCalendarDate(v.endDate);
      if (
        (v.endTime && !v.endDate) ||
        (v.endDate && v.endDate < v.startDate) ||
        (v.endDate === v.startDate && v.startTime && v.endTime && v.endTime < v.startTime)
      )
        throw new Error("PLAN_RANGE_INVALID");
    } catch {
      c.addIssue({ code: "custom", message: "PLAN_DATE_INVALID" });
    }
  });
export type ManualPlanFields = z.infer<typeof manualPlanFieldsSchema>;
export const manualStayDetailsSchema = z.strictObject({
  propertyName: z.string().max(500).nullable(),
  permittedCheckinFrom: minute,
  permittedCheckinUntil: minute,
  permittedCheckoutBy: minute,
});
export const manualStayFieldsSchema = manualPlanFieldsSchema.safeExtend({
  endDate: z.string().min(1),
  stayDetails: manualStayDetailsSchema,
  checkInInstruction: z.string().max(5000).optional(),
  checkOutInstruction: z.string().max(5000).optional(),
});
export type ManualStayFields = z.infer<typeof manualStayFieldsSchema>;
export const manualRentalDetailsSchema = z.strictObject({
  supplier: z.string().max(500).nullable(),
  reservedCategory: z.string().max(500).nullable(),
  orSimilar: z.boolean().nullable(),
  actualVehicleModel: z.string().max(500).nullable(),
  verifiedPlate: z.string().max(64).nullable(),
});
export const manualRentalFieldsSchema = manualPlanFieldsSchema.safeExtend({
  startTime: minute.unwrap(),
  endDate: z.string().min(1),
  endTime: minute.unwrap(),
  location: z.null(),
  pickupLocation: z.string().trim().min(1).max(500),
  returnLocation: z.string().trim().min(1).max(500),
  rentalDetails: manualRentalDetailsSchema,
});
export type ManualRentalFields = z.infer<typeof manualRentalFieldsSchema>;
// Existing date-only rentals may open an incomplete draft; Save still requires both clocks/places.
const rentalReadFieldsSchema = manualRentalFieldsSchema.safeExtend({
  startTime: z.union([minute.unwrap(), z.literal("")]),
  endTime: z.union([minute.unwrap(), z.literal("")]),
  pickupLocation: z.string().trim().max(500),
  returnLocation: z.string().trim().max(500),
});
export const manualActivityDetailsSchema = z.strictObject({
  sessionLabel: z.string().max(500).nullable(),
  admissionNote: z.string().max(2000).nullable(),
  entryLocation: z.string().trim().max(500).nullable(),
});
export const manualActivityFieldsSchema = manualPlanFieldsSchema.safeExtend({
  activityDetails: manualActivityDetailsSchema,
});
export type ManualActivityFields = z.infer<typeof manualActivityFieldsSchema>;
type ManualItemFields = ManualPlanFields & {
  activityDetails?: ManualActivityFields["activityDetails"];
  stayDetails?: ManualStayFields["stayDetails"];
  checkInInstruction?: string;
  checkOutInstruction?: string;
  pickupLocation?: string;
  returnLocation?: string;
  rentalDetails?: ManualRentalFields["rentalDetails"];
};

export type ManualPlanDraft = Readonly<{
  mode: "CREATE" | "EDIT";
  instructions?: StayInstructionDraft;
  itemId: string;
  baseRevision?: number | null;
  fields: ManualPlanFields;
  initialFields?: ManualPlanFields;
  participantOptions: readonly ManualParticipantOption[];
}>;
export type ManualPlanSaveResult = Readonly<{
  localStatus: "PENDING";
  itemId: string;
  operationIds: readonly string[];
}>;
type Core = ReturnType<typeof createTripCoreV2Repository>;
type Snapshot = NonNullable<
  Awaited<ReturnType<typeof readLocalManualSnapshotWithinTransaction>>
>;
type Command = ReturnType<typeof validateCoreCommand>;
type ManualItemDraft<F extends ManualPlanFields = ManualItemFields> = Omit<
  ManualPlanDraft,
  "fields"
> &
  Readonly<{ fields: F }>;
export type ManualPlaceAcceptance = Readonly<{
  intent: "ACCEPT_SELECTED_APPLE_PLACE_V1";
  draft: AppleSelectedPlaceDraft;
}>;
const manualPlaceAcceptanceSchema = z.strictObject({
  intent: z.literal("ACCEPT_SELECTED_APPLE_PLACE_V1"),
  draft: appleSelectedPlaceDraftSchema,
});
type ManualItemRepository<F extends ManualPlanFields> = {
  // Closed for every family except P1 CREATE.
  restoreGuestCreateDraft(
    scope: GuestDraftScope,
    snapshot: GuestP1DraftSnapshot,
  ): Promise<ManualPlanDraft>;
  restoreAdoptedEditDraft(tripId: string, itemId: string, slot: AdoptedEditorDraftSlot): Promise<ManualPlanDraft>;
  restoreAdoptedCreateDraft(tripId: string, slot: AdoptedEditorDraftSlot): Promise<ManualPlanDraft>;
  createDraft(tripId: string): Promise<ManualItemDraft<F>>;
  read(
    tripId: string,
    itemId: string,
    expectedRevision?: number,
  ): Promise<ManualItemDraft<F>>;
  saveParticipation(draft: ManualItemDraft<F>, participation: ManualPlanFields["participation"]): Promise<ManualPlanSaveResult>;
  save(
    draft: ManualItemDraft<F>,
    fields: F,
    placeDraft?: AppleSelectedPlaceDraft | ManualPlaceAcceptance,
    originals?: readonly import("./manualFormDocuments").ManualFormOriginal[],
  ): Promise<ManualPlanSaveResult>;
};
type DraftState = {
  guestRestoreScope?: GuestDraftScope;
  checkAdoptedDraft?: () => Promise<GuestP1DraftSnapshot>;
  context: AccountRequestContext;
  fingerprint: string;
  authorization: string;
  actor: string;
  createVisibility?: "GROUP" | "PRIVATE";
  revision: number | null;
  // Private pre-first-save evidence, never a persisted authority or certificate.
  firstCreateRead?: { graph: string; operations: string; personId: string };
  original: ManualItemFields;
  ids: string[];
  instructionRead?: {
    graph: Snapshot["graph"];
    actor: Snapshot["actor"];
    draft: StayInstructionDraft;
  };
  instructionIds?: { operationId: string; entryId: string }[];
  attempt?: {
    fields: string;
    placeDraft: string;
    place: z.infer<typeof corePlaceSchema>;
    commands: Command[];
  };
};
function fieldsFor(
  row: Record<string, unknown>,
  snapshot: Snapshot,
  family: "P1" | "P3" | "P4" | "P6",
  includeInstructions = false,
): ManualItemFields {
  const stay = snapshot.graph.trip_stay_details.find((r) => r.event_id === row.id);
  const clockLabel = (v: unknown) => (typeof v === "string" ? v.slice(0, 5) : null);
  const activity =
    family === "P6"
      ? snapshot.graph.trip_activity_details.find((r) => r.event_id === row.id)
      : undefined;
  const entry =
    family === "P6"
      ? snapshot.graph.trip_activity_entry_places.find((r) => r.event_id === row.id)
      : undefined;
  const rental = snapshot.graph.trip_rental_details.find((r) => r.event_id === row.id);
  const rentalLabel = (role: "PICKUP" | "RETURN") => {
    const place = snapshot.graph.trip_rental_places.find(
      (r) => r.event_id === row.id && r.role === role,
    );
    return (
      place?.authored_label ??
      place?.authored_text ??
      place?.authored_address ??
      place?.accepted_address ??
      ""
    );
  };
  return (
    family === "P4"
      ? rentalReadFieldsSchema
      : family === "P3"
        ? manualStayFieldsSchema
        : family === "P6"
          ? manualActivityFieldsSchema
          : manualPlanFieldsSchema
  ).parse({
    title: row.title,
    ...(family === "P6"
      ? {
          activityDetails: {
            sessionLabel: activity?.session_label ?? null,
            admissionNote: activity?.admission_note ?? null,
            entryLocation:
              entry?.authored_label ??
              entry?.authored_text ??
              entry?.authored_address ??
              entry?.accepted_address ??
              null,
          },
        }
      : {}),
    ...(family === "P3"
      ? {
          ...(includeInstructions
            ? (() => {
                const instructions = readManualStayInstructions(
                  snapshot.graph,
                  snapshot.actor,
                  String(row.id),
                );
                return {
                  checkInInstruction: instructions.checkInInstruction.value,
                  checkOutInstruction: instructions.checkOutInstruction.value,
                };
              })()
            : {}),
          stayDetails: {
            propertyName: stay?.property_name ?? null,
            permittedCheckinFrom: clockLabel(stay?.permitted_checkin_from),
            permittedCheckinUntil: clockLabel(stay?.permitted_checkin_until),
            permittedCheckoutBy: clockLabel(stay?.permitted_checkout_by),
          },
        }
      : {}),
    ...(family === "P4"
      ? {
          pickupLocation: rentalLabel("PICKUP"),
          returnLocation: rentalLabel("RETURN"),
          rentalDetails: {
            supplier: rental?.supplier ?? null,
            reservedCategory: rental?.reserved_category ?? null,
            orSimilar: rental?.or_similar ?? null,
            actualVehicleModel: rental?.actual_vehicle_model ?? null,
            verifiedPlate: rental?.verified_plate ?? null,
          },
        }
      : {}),
    startDate: row.start_local_date,
    startTime: clockLabel(row.start_local_time) ?? (family === "P4" ? "" : null),
    endDate: row.end_local_date,
    endTime: clockLabel(row.end_local_time) ?? (family === "P4" ? "" : null),
    location:
      family === "P4"
        ? null
        : (row.authored_label ?? row.authored_text ?? row.authored_address ?? null),
    description: row.description,
    participation: {
      mode: row.participation_mode,
      people: snapshot.graph.trip_item_participants
        .filter((p) => p.item_id === row.id && p.active)
        .map((p) => p.person_id)
        .sort(),
      selfPersonId: row.self_person_id,
    },
  });
}
function editable(
  snapshot: Snapshot,
  itemId: string,
  accountId: string,
  family: "P1" | "P3" | "P4" | "P6",
) {
  const row = snapshot.graph.itinerary_events.find((r) => r.id === itemId);
  if (
    !row ||
    (!snapshot.predictedIds.has(itemId) &&
      !(["P1", "P3", "P4", "P6"].includes(family) && snapshot.cert)) ||
    row.experience_family !== family ||
    row.owner_account_id !== accountId ||
    row.hidden_at !== null ||
    row.status === "cancelled" ||
    (["P3", "P4", "P6"].includes(family) && row.status === "skipped") ||
    !coreCanManage(snapshot.graph, snapshot.actor, "ITEM", row)
  )
    throw new Error("MANUAL_PLAN_UNAVAILABLE");
  return row;
}

function assertStayEditHasOrdinaryBase(snapshot: Snapshot, itemId: string) {
  if (snapshot.predictedIds.has(itemId) && !snapshot.predictedManualItemOperationIds.has(itemId))
    throw new Error("MANUAL_STAY_INSTRUCTION_STALE");
}

const authoredBoundary = (
  date: string | null,
  time: string | null,
  zone: string | null = null,
): CoreBoundary => ({
  ...coreDateBoundary(date ?? "2000-01-01"),
  local_date: date,
  local_time: time,
  clock_precision: time ? -1 : null,
  quality: time ? ("ESTIMATED" as const) : ("UNKNOWN" as const),
  zone_id: zone,
});

// Finite Forms share the already-qualified transaction and opaque retry boundary.
export function createManualItemRepository(
  family: "P1",
  database: CoreDatabase,
  account: () => Promise<string>,
  core: Core,
  clock?: () => string,
  newId?: () => string,
): ManualItemRepository<ManualPlanFields>;
export function createManualItemRepository(
  family: "P3",
  database: CoreDatabase,
  account: () => Promise<string>,
  core: Core,
  clock?: () => string,
  newId?: () => string,
): ManualItemRepository<ManualStayFields>;
export function createManualItemRepository(
  family: "P4",
  database: CoreDatabase,
  account: () => Promise<string>,
  core: Core,
  clock?: () => string,
  newId?: () => string,
): ManualItemRepository<ManualRentalFields>;
export function createManualItemRepository(
  family: "P6",
  database: CoreDatabase,
  account: () => Promise<string>,
  core: Core,
  clock?: () => string,
  newId?: () => string,
): ManualItemRepository<ManualActivityFields>;
export function createManualItemRepository(
  family: "P1" | "P3" | "P4" | "P6",
  database: CoreDatabase,
  account: () => Promise<string>,
  core: Core,
  clock = () => new Date().toISOString(),
  newId = createUuid,
) {
  const drafts = new WeakMap<ManualItemDraft, DraftState>();
  async function assertGuestRestore(scope: GuestDraftScope) {
    if (scope.kind !== "GUEST") throw Error("GUEST_P1_RESTORE_SCOPE");
    const pin = { accountId: scope.localId, generation: scope.generation };
    assertAccountRequestGeneration(pin);
    const principal = await requireCommittedGuestPrincipal();
    if (principal.kind !== "GUEST" || principal.localId !== scope.localId)
      throw Error("GUEST_P1_RESTORE_SCOPE");
    assertAccountRequestGeneration(pin);
    assertGuestPublicationNotRequested(scope.localId);
  }
  async function guestResult<T>(state: DraftState, work: () => Promise<T>) {
    if (state.guestRestoreScope) await assertGuestRestore(state.guestRestoreScope);
    const result = await work();
    if (state.guestRestoreScope) await assertGuestRestore(state.guestRestoreScope);
    return result;
  }
  async function current(context: AccountRequestContext, editingItemId?: string) {
    const accepted = await core.readAcceptedSnapshotWithinTransaction(context);
    const snapshot = await readLocalManualSnapshotWithinTransaction(
      database,
      account,
      core,
      context,
      accepted,
    );
    if (!snapshot) throw new Error("MANUAL_PLAN_UNAVAILABLE");
    return {
      ...snapshot,
      hasAcceptedEditedItem: !!editingItemId &&
        !!accepted?.graph.itinerary_events.some(({ id }) => id === editingItemId),
    };
  }
  async function open(
    tripId: string,
    itemId?: string,
    expectedRevision?: number,
    recovery?: { context: AccountRequestContext } & (
      { snapshot: GuestP1DraftSnapshot; guestScope: GuestDraftScope; readAdopted?: never } |
      { readAdopted(): Promise<GuestP1DraftSnapshot>; guestScope?: never; snapshot?: never }
    ),
  ): Promise<ManualItemDraft> {
    coreUuid.parse(tripId);
    if (itemId) coreUuid.parse(itemId);
    if (recovery?.guestScope) await assertGuestRestore(recovery.guestScope);
    const context = await core.captureContext(tripId);
    if (
      recovery &&
      (context.accountId !== recovery.context.accountId ||
        context.tripId !== recovery.context.tripId ||
        context.generation !== recovery.context.generation)
    )
      throw Error("GUEST_P1_RESTORE_SCOPE");
    return withAccountApplyGate(async () => {
      if (recovery?.guestScope) await assertGuestRestore(recovery.guestScope);
      const recoveredDraft = recovery?.readAdopted ? await recovery.readAdopted() : recovery?.snapshot;
      let draft!: ManualItemDraft;
      await database.withTransactionAsync(async () => {
        const snapshot = await current(context, itemId);
        if (recovery && !recovery.guestScope && !snapshot.cert)
          throw Error("ADOPTED_EDITOR_DRAFT_TARGET_UNVERIFIED");
        if (
          recoveredDraft?.mode === "CREATE" &&
          snapshot.graph.itinerary_events.some(
            (row) => row.id === recoveredDraft.itemId,
          )
        )
          throw Error("GUEST_P1_RESTORE_ITEM_EXISTS");
        const row = itemId ? editable(snapshot, itemId, context.accountId, family) : null;
        if (itemId && family === "P3" && snapshot.hasAcceptedEditedItem)
          assertStayEditHasOrdinaryBase(snapshot, itemId);
        // Exact receipted Create provenance is retained independently from accepted facts.
        if (
          row &&
          expectedRevision !== undefined &&
          row.semantic_revision !== expectedRevision
        )
          throw new Error("MANUAL_PLAN_CONFLICT");
        if (
          row &&
          !(await core.pending(context)).some(
            (p) =>
              snapshot.operations.some((o) => o.operationId === p.command.operationId) &&
              p.command.target.id === itemId &&
              p.command.command === "CREATE_ITEM" &&
              p.command.admission.mode === "MANUAL",
          ) &&
          !(
            ["P1", "P3", "P4", "P6"].includes(family) &&
            snapshot.cert &&
            ((await hasAcceptedItemCreate(database, context, itemId!, family)) ||
              (await hasFreshAcceptedItem(database, core, context, itemId!, (command) =>
                snapshot.replayedManualItemOperationIds.has(command.operationId) &&
                ([
                  "SET_ITEM_TEXT",
                  "SET_ITEM_SCHEDULE",
                  "SET_ITEM_PARTICIPATION",
                ].includes(command.command) ||
                  (family !== "P4" && command.command === "SET_ITEM_PLACE") ||
                  (family === "P3" && command.command === "SET_STAY_DETAILS") ||
                  (family === "P4" && command.command === "SET_RENTAL_DETAILS") ||
                  (family === "P6" && command.command === "SET_ACTIVITY_DETAILS")),
              )))
          )
        )
          throw new Error("MANUAL_PLAN_UNAVAILABLE");
        const createDefaults = row ? null :
          await readManualCreateDefaultsWithinTransaction(database, snapshot);
        const fields: ManualItemFields = row
          ? fieldsFor(row, snapshot, family, family === "P3")
          : {
              title: "",
              startDate: "",
              startTime: family === "P4" ? "" : null,
              endDate: family === "P3" || family === "P4" ? "" : null,
              ...(family === "P6"
                ? {
                    activityDetails: {
                      sessionLabel: null,
                      admissionNote: null,
                      entryLocation: null,
                    },
                  }
                : {}),
              ...(family === "P3"
                ? {
                    stayDetails: {
                      propertyName: null,
                      permittedCheckinFrom: null,
                      permittedCheckinUntil: null,
                      permittedCheckoutBy: null,
                    },
                  }
                : {}),
              ...(family === "P4"
                ? {
                    pickupLocation: "",
                    returnLocation: "",
                    rentalDetails: {
                      supplier: null,
                      reservedCategory: null,
                      orSimilar: null,
                      actualVehicleModel: null,
                      verifiedPlate: null,
                    },
                  }
                : {}),
              endTime: family === "P4" ? "" : null,
              location: null,
              description: null,
              participation: createDefaults!.participation,
            };
        if (recoveredDraft?.mode === "EDIT" && (
          itemId !== recoveredDraft.itemId ||
          json(fields) !== json(recoveredDraft.initialFields) ||
          (await core.pending(context)).some((entry) => entry.command.target.id === itemId)
        )) throw Error("ADOPTED_EDITOR_DRAFT_CONFLICT");
        draft = Object.freeze({
          mode: itemId ? "EDIT" : "CREATE",
          baseRevision: row ? Number(row.semantic_revision) : null,
          itemId: recoveredDraft?.itemId ?? itemId ?? newId(),
          fields: structuredClone(recoveredDraft?.fields ?? fields),
          ...(recoveredDraft
            ? { initialFields: structuredClone(recoveredDraft.initialFields) }
            : {}),
          participantOptions: family === "P4" && !row ? [] : await readManualParticipantOptionsWithinTransaction(
            database,
            context,
            snapshot,
            !!snapshot.cert,
            family === "P1" ? snapshot.localRoster.map(({ personId }) => personId) : [],
          ),
        });
        drafts.set(draft, {
          guestRestoreScope: recovery?.guestScope,
          checkAdoptedDraft: recovery?.readAdopted,
          context,
          fingerprint: snapshot.fingerprint,
          authorization: json(localManualDraftScope(snapshot)),
          actor: json(snapshot.actor),
          createVisibility: createDefaults?.acl.visibility,
          revision: row ? (row.semantic_revision as number) : null,
          ...(family === "P1" &&
          !itemId &&
          !recovery &&
          !snapshot.cert &&
          snapshot.actor.personId
            ? {
                firstCreateRead: {
                  graph: json(snapshot.graph),
                  operations: json(snapshot.operations),
                  personId: snapshot.actor.personId,
                },
              }
            : {}),
          ...(family === "P3" && row
            ? {
                instructionRead: {
                  graph: snapshot.graph,
                  actor: snapshot.actor,
                  draft: readManualStayInstructions(
                    snapshot.graph,
                    snapshot.actor,
                    String(row.id),
                  ),
                },
                instructionIds: Array.from({ length: 2 }, () => ({
                  operationId: newId(),
                  entryId: newId(),
                })),
              }
            : {}),
          original: structuredClone(fields),
          ids: Array.from({ length: family === "P3" || family === "P6" ? 5 : 4 }, () =>
            newId(),
          ),
        });
        await assertAccountRequestContext(context, account);
        if (recovery?.guestScope) await assertGuestRestore(recovery.guestScope);
      });
      await assertAccountRequestContext(context, account);
      if (recovery?.guestScope) await assertGuestRestore(recovery.guestScope);
      return draft;
    });
  }
  return {
    async restoreGuestCreateDraft(
      inputScope: GuestDraftScope,
      input: GuestP1DraftSnapshot,
    ) {
      const scope = Object.freeze(
        z
          .strictObject({
            kind: z.literal("GUEST"),
            localId: coreUuid,
            generation: z.number().int().nonnegative().safe(),
          })
          .parse(inputScope),
      );
      const snapshot = guestP1DraftSnapshotSchema.parse(input);
      // Edit v1 has no owning revision; never silently rebase it onto current state.
      if (family !== "P1" || snapshot.mode !== "CREATE")
        throw Error("GUEST_P1_RESTORE_CREATE_ONLY");
      return open(snapshot.tripId, undefined, undefined, {
        snapshot, guestScope: scope,
        context: { accountId: scope.localId, generation: scope.generation, tripId: snapshot.tripId },
      });
    },
    async restoreAdoptedCreateDraft(tripId: string, slot: AdoptedEditorDraftSlot) {
      if (family !== "P1") throw Error("ADOPTED_EDITOR_EDIT_DRAFT_UNSUPPORTED");
      const context = await core.captureContext(tripId);
      const retained = await openAdoptedEditorDraftRepository();
      const selected = Object.freeze({ ...slot });
      return open(tripId, undefined, undefined, {
        context,
        readAdopted: () => retained.readP1CreateWithinGate(context, tripId, selected),
      });
    },
    async restoreAdoptedEditDraft(tripId: string, itemId: string, slot: AdoptedEditorDraftSlot) {
      if (family !== "P1") throw Error("ADOPTED_EDITOR_EDIT_DRAFT_UNSUPPORTED");
      const context = await core.captureContext(tripId);
      const retained = await openAdoptedEditorDraftRepository();
      const selected = Object.freeze({ ...slot });
      return open(tripId, itemId, undefined, {
        context,
        readAdopted: () => retained.readP1EditWithinGate(context, tripId, selected),
      });
    },
    createDraft: (tripId: string) => open(tripId),
    read: async (tripId: string, itemId: string, expectedRevision?: number) => {
      const draft = await open(tripId, itemId, expectedRevision);
      const state = drafts.get(draft)!;
      if (!state.instructionRead) return draft;
      // Owning eligibility is read outside the existing account transaction; save
      // rechecks exact current origin/chain inside its own atomic owning batch.
      const read = state.instructionRead;
      const hints = new Map<
        string,
        Awaited<ReturnType<Core["manualInstructionEligibility"]>>
      >();
      for (const field of ["checkInInstruction", "checkOutInstruction"] as const) {
        const entries = read.draft[field].entries;
        if (entries.length === 1)
          hints.set(
            entries[0].entryId,
            await core.manualInstructionEligibility(
              state.context,
              itemId,
              entries[0].entryId,
            ),
          );
      }
      await assertAccountRequestContext(state.context, account);
      const instructions = readManualStayInstructions(
        read.graph,
        read.actor,
        itemId,
        hints,
      );
      state.instructionRead = { ...read, draft: instructions };
      const bound = Object.freeze({ ...draft, instructions });
      drafts.delete(draft);
      drafts.set(bound, state);
      return bound;
    },
    async saveParticipation(draft: ManualItemDraft, participation: ManualPlanFields["participation"]) {
      if (draft.mode !== "EDIT") throw Error("MANUAL_PLAN_UNAVAILABLE");
      return this.save(draft, { ...draft.fields, participation }, undefined, undefined, true);
    },
    async save(
      draft: ManualItemDraft,
      input: ManualItemFields,
      selectedPlaceDraft?: AppleSelectedPlaceDraft | ManualPlaceAcceptance,
      originals?: readonly import("./manualFormDocuments").ManualFormOriginal[],
      participantsOnly = false,
    ): Promise<ManualPlanSaveResult> {
      const state = drafts.get(draft);
      if (!state) throw new Error("MANUAL_PLAN_DRAFT_UNAVAILABLE");
      if (state.guestRestoreScope) await assertGuestRestore(state.guestRestoreScope);
      const fields: ManualItemFields = (
        family === "P4"
          ? manualRentalFieldsSchema
          : family === "P3"
            ? manualStayFieldsSchema
            : family === "P6"
              ? manualActivityFieldsSchema
              : manualPlanFieldsSchema
      ).parse(input);
      if (
        family === "P4" && !participantsOnly &&
        json(fields.participation) !== json(state.original.participation)
      )
        throw new Error("MANUAL_RENTAL_PARTICIPATION_UNAVAILABLE");
      if (participantsOnly && (draft.mode !== "EDIT" || selectedPlaceDraft || originals?.length ||
        json({ ...fields, participation: state.original.participation }) !== json(state.original)))
        throw Error("MANUAL_PLAN_UNAVAILABLE");
      if (family === "P3") {
        for (const field of ["checkInInstruction", "checkOutInstruction"] as const) {
          if (draft.mode === "CREATE") {
            if (fields[field]?.trim())
              throw new Error("MANUAL_STAY_INSTRUCTION_EDIT_ONLY");
            delete fields[field];
          } else if (!fields[field]?.trim()) {
            // Blank is Keep, never Clear/HIDE. The original is the exact read value.
            fields[field] = state.original[field] ?? "";
          }
        }
      }
      fields.participation.people.sort();
      fields.location = fields.location || null;
      const review =
        selectedPlaceDraft && "intent" in selectedPlaceDraft
          ? manualPlaceAcceptanceSchema.parse(selectedPlaceDraft)
          : null;
      const placeDraft =
        selectedPlaceDraft === undefined
          ? null
          : appleSelectedPlaceDraftSchema.parse(
              review ? review.draft : selectedPlaceDraft,
            );
      if (
        placeDraft &&
        (!["P1", "P3"].includes(family) ||
          placeDraft.binding.tripId !== state.context.tripId ||
          placeDraft.binding.itemId !== draft.itemId ||
          placeDraft.binding.accountGeneration !== state.context.generation ||
          placeDraft.binding.location !== fields.location)
      )
        throw new Error("MANUAL_PLACE_DRAFT_BINDING");
      const placeDraftText = json({ draft: placeDraft, reviewed: review !== null });
      if (state.attempt && state.attempt.placeDraft !== placeDraftText)
        throw new Error("MANUAL_PLAN_DRAFT_FROZEN");
      const fieldsText = json(fields);
      if (state.attempt && state.attempt.fields !== fieldsText)
        throw new Error("MANUAL_PLAN_DRAFT_FROZEN");
      return core.commitManualBatch(state.context, async () => {
        if (state.checkAdoptedDraft) await state.checkAdoptedDraft();
        const snapshot = await current(state.context, draft.itemId);
        // First normal Accepted read may replace LOCAL_CREATOR's presentation envelope.
        // Permit only that transition, with identical business graph/operations and Person
        // binding. The commands below are still validated by the current Accepted actor.
        const firstCreateRead = state.firstCreateRead;
        const acceptedCreatorRead = !!(
          family === "P1" &&
          draft.mode === "CREATE" &&
          !state.attempt &&
          firstCreateRead &&
          snapshot.cert &&
          snapshot.actor.active &&
          snapshot.actor.personId === firstCreateRead.personId &&
          snapshot.actor.canManageShared === false &&
          json({ ...snapshot.actor, canManageShared: true }) === state.actor &&
          json(snapshot.graph) === firstCreateRead.graph &&
          json(snapshot.operations) === firstCreateRead.operations &&
          !snapshot.graph.itinerary_events.some((item) => item.id === draft.itemId)
        );
        if (json(snapshot.actor) !== state.actor && !acceptedCreatorRead)
          throw new Error("MANUAL_PLAN_SCOPE_CHANGED");
        if (draft.mode === "EDIT")
          editable(snapshot, draft.itemId, state.context.accountId, family);
        const prior = state.attempt?.commands;
        if (prior?.length) {
          const rows = await database.getAllAsync<{
            operation_id: string;
            canonical_intent_text: string;
          }>(
            "SELECT operation_id,canonical_intent_text FROM trip_core_pending_intents WHERE account_id=? AND trip_id=?",
            state.context.accountId,
            state.context.tripId,
          );
          const found = prior.map((c) =>
            rows.find((r) => r.operation_id === c.operationId),
          );
          if (found.some(Boolean)) {
            if (
              !found.every(
                (r, i) =>
                  r?.canonical_intent_text === json(prior[i]) &&
                  snapshot.operations.some((o) => o.operationId === r.operation_id),
              )
            )
              throw new Error("MANUAL_PLAN_RETRY_MISMATCH");
            editable(snapshot, draft.itemId, state.context.accountId, family);
            return {
              commands: [],
              result: () =>
                guestResult(state, async () => ({
                  localStatus: "PENDING" as const,
                  itemId: draft.itemId,
                  operationIds: prior.map((c) => c.operationId),
                })),
            };
          }
        }
        const row =
          draft.mode === "EDIT"
            ? editable(snapshot, draft.itemId, state.context.accountId, family)
            : null;
        const createDefaults = draft.mode === "CREATE"
          ? await readManualCreateDefaultsWithinTransaction(database, snapshot)
          : null;
        if (createDefaults && createDefaults.acl.visibility !== state.createVisibility)
          throw new Error("MANUAL_PLAN_SCOPE_CHANGED");
        if (row && row.semantic_revision !== state.revision)
          throw new Error("MANUAL_PLAN_CONFLICT");
        if (row && family === "P3" && snapshot.hasAcceptedEditedItem)
          assertStayEditHasOrdinaryBase(snapshot, draft.itemId);
        // Another Item syncing does not change this draft's facts or authorization.
        const unchangedDraft =
          !state.attempt &&
          json(localManualDraftScope(snapshot)) === state.authorization &&
          (row
            ? json(fieldsFor(row, snapshot, family, family === "P3")) ===
              json(state.original)
            : !snapshot.graph.itinerary_events.some((item) => item.id === draft.itemId));
        if (
          snapshot.fingerprint !== state.fingerprint &&
          !acceptedCreatorRead &&
          !unchangedDraft
        )
          throw new Error("MANUAL_PLAN_CONFLICT");
        const instructionCommands: Command[] = [];
        if (state.instructionRead) {
          for (const [index, field] of (
            ["checkInInstruction", "checkOutInstruction"] as const
          ).entries()) {
            const command = prepareManualStayInstruction(
              state.instructionRead.draft,
              snapshot.graph,
              snapshot.actor,
              field,
              fields[field],
              state.instructionIds![index],
            );
            if (command) instructionCommands.push(command);
          }
          if (instructionCommands.length && snapshot.hasAcceptedEditedItem &&
              snapshot.predictedIds.has(draft.itemId))
            throw new Error("MANUAL_STAY_INSTRUCTION_STALE");
        }
        const payloads: {
          command: string;
          payload: unknown;
          target?: Command["target"];
          operationId?: string;
        }[] = [];
        const schedule = {
          start: authoredBoundary(
            fields.startDate,
            fields.startTime,
            row?.start_zone_id as string | null,
          ),
          end: authoredBoundary(
            fields.endDate,
            fields.endTime,
            row?.end_zone_id as string | null,
          ),
        };
        const place = corePlaceSchema.parse(
          state.attempt?.place ??
            Object.fromEntries(Object.keys(corePlaceSchema.shape).map((k) => [k, null])),
        );
        place.authored_label = fields.location || null;
        if (family === "P3") place.authored_address = fields.location || null;
        if (placeDraft && !state.attempt?.place) {
          const parts = placeDraft.addressComponents;
          place.authored_address = placeDraft.binding.location;
          place.authored_address_locality = parts?.locality ?? null;
          place.authored_address_region = parts?.administrativeArea ?? null;
          place.authored_address_country = parts?.country ?? null;
          const priorInput = row?.location_input_revision;
          place.location_input_revision =
            typeof priorInput === "number" ? priorInput + 1 : 1;
          place.spatial_provenance_refs = {
            source: "APPLE_USER_SELECTED_DRAFT",
            acceptance: "UNACCEPTED_PROVIDER_DRAFT",
            provider: "apple",
            input_revision: String(place.location_input_revision),
            ...(placeDraft.providerPlaceId
              ? { provider_place_id: placeDraft.providerPlaceId }
              : {}),
            ...(parts?.countryCode ? { provider_country_code: parts.countryCode } : {}),
          };
          if (review) {
            // Explicit reviewed Save at the owning mutation boundary; not provider auto-copy.
            place.accepted_address = placeDraft.binding.location;
            place.accepted_address_locality = parts?.locality ?? null;
            place.accepted_address_region = parts?.administrativeArea ?? null;
            place.accepted_address_country = parts?.country ?? null;
            place.accepted_latitude = placeDraft.point?.latitude ?? null;
            place.accepted_longitude = placeDraft.point?.longitude ?? null;
            place.spatial_provenance_refs = {
              ...place.spatial_provenance_refs,
              source: "MANUAL_USER_REVIEWED_APPLE_SELECTION_V1",
              acceptance: "USER_CONFIRMED_SAVE",
              reviewed_at: clock(),
            };
          }
          // accepted_place_id stays null: Apple references are not internal places.id UUIDs.
          // No timezone, schedule, participation or visibility is inferred from a Place.
        }
        const storedStay = snapshot.graph.trip_stay_details.find(
          (r) => r.event_id === draft.itemId,
        );
        const originalStay = state.original.stayDetails
          ? state.original.stayDetails
          : null;
        const selectedStay = fields.stayDetails;
        const stayDetails = selectedStay
          ? {
              property_name: selectedStay.propertyName,
              ...Object.fromEntries(
                [
                  ["permittedCheckinFrom", "permitted_checkin_from"],
                  ["permittedCheckinUntil", "permitted_checkin_until"],
                  ["permittedCheckoutBy", "permitted_checkout_by"],
                ].map(([key, column]) => [
                  column,
                  originalStay &&
                  selectedStay[key as keyof typeof selectedStay] ===
                    originalStay[key as keyof typeof originalStay]
                    ? (storedStay?.[column] ?? null)
                    : selectedStay[key as keyof typeof selectedStay],
                ]),
              ),
            }
          : undefined;
        const rentalDetails = fields.rentalDetails
          ? {
              supplier: fields.rentalDetails.supplier,
              reserved_category: fields.rentalDetails.reservedCategory,
              or_similar: fields.rentalDetails.orSimilar,
              actual_vehicle_model: fields.rentalDetails.actualVehicleModel,
              verified_plate: fields.rentalDetails.verifiedPlate,
            }
          : undefined;
        const activityDetails = fields.activityDetails
          ? {
              session_label: fields.activityDetails.sessionLabel,
              admission_note: fields.activityDetails.admissionNote,
            }
          : undefined;
        const storedEntry = snapshot.graph.trip_activity_entry_places.find(
          (r) => r.event_id === draft.itemId,
        );
        const entryPlace =
          draft.mode === "EDIT" &&
          fields.activityDetails?.entryLocation ===
            state.original.activityDetails?.entryLocation &&
          storedEntry
            ? corePlaceSchema.parse(
                Object.fromEntries(
                  Object.keys(corePlaceSchema.shape).map((key) => [
                    key,
                    storedEntry[key] ?? null,
                  ]),
                ),
              )
            : fields.activityDetails?.entryLocation
              ? corePlaceSchema.parse({
                  ...Object.fromEntries(
                    Object.keys(corePlaceSchema.shape).map((key) => [key, null]),
                  ),
                  authored_label: fields.activityDetails.entryLocation,
                })
              : null;
        const rentalPlaces: {
          pickup?: z.infer<typeof corePlaceSchema>;
          return?: z.infer<typeof corePlaceSchema>;
        } = {};
        for (const key of ["pickup", "return"] as const) {
          const field = key === "pickup" ? "pickupLocation" : "returnLocation";
          if (
            family === "P4" &&
            (draft.mode === "CREATE" || fields[field] !== state.original[field])
          )
            rentalPlaces[key] = { ...place, authored_label: fields[field] ?? null };
        }
        if (createDefaults)
          payloads.push({
            command: "CREATE_ITEM",
            payload: {
              family,
              ...(family === "P4"
                ? { details: rentalDetails, places: rentalPlaces }
                : {
                    ...(stayDetails ? { details: stayDetails, rooms: [] } : {}),
                    ...(activityDetails ? { details: activityDetails, entryPlace } : {}),
                    place,
                  }),
              core: { title: fields.title, description: fields.description },
              schedule,
              participation: fields.participation,
              acl: createDefaults.acl,
            },
          });
        else {
          if (
            fields.title !== state.original.title ||
            fields.description !== state.original.description
          )
            payloads.push({
              command: "SET_ITEM_TEXT",
              payload: { title: fields.title, description: fields.description },
            });
          if (
            ["startDate", "startTime", "endDate", "endTime"].some(
              (k) =>
                fields[k as keyof ManualPlanFields] !==
                state.original[k as keyof ManualPlanFields],
            )
          ) {
            // The full schedule write restamps both edges, even if one did not change.
            if (
              snapshot.cert && (["start", "end"] as const).some((edge) =>
                row?.[`${edge}_quality`] != null &&
                coreBoundaryHasSourceEvidence(coreStoredBoundary(row, edge)),
              )
            )
              throw Error("MANUAL_PLAN_TEMPORAL_AUTHORITY_REQUIRED");
            // Date changes invalidate resolution, not an unchanged authored clock's precision.
            if (fields.startTime === state.original.startTime) {
              schedule.start.local_time = row!.start_local_time as string | null;
              schedule.start.clock_precision = row!.start_clock_precision as
                number | null;
            }
            if (fields.endTime === state.original.endTime) {
              schedule.end.local_time = row!.end_local_time as string | null;
              schedule.end.clock_precision = row!.end_clock_precision as number | null;
            }
            // Unchanged boundaries retain their original precision/qualification and provenance.
            if (
              fields.startDate === state.original.startDate &&
              fields.startTime === state.original.startTime
            )
              schedule.start = coreStoredBoundary(row!, "start");
            if (
              fields.endDate !== null &&
              fields.endDate === state.original.endDate &&
              fields.endTime === state.original.endTime
            )
              schedule.end = coreStoredBoundary(row!, "end");
            payloads.push({ command: "SET_ITEM_SCHEDULE", payload: { schedule } });
          }
          if (fields.location !== state.original.location || placeDraft)
            payloads.push({ command: "SET_ITEM_PLACE", payload: { place } });
          if (json(fields.participation) !== json(state.original.participation))
            payloads.push({
              command: "SET_ITEM_PARTICIPATION",
              payload: { participation: fields.participation },
            });
        }
        if (
          draft.mode === "EDIT" &&
          fields.stayDetails &&
          json(fields.stayDetails) !== json(originalStay)
        ) {
          payloads.push({
            command: "SET_STAY_DETAILS",
            payload: {
              details: stayDetails,
              rooms: snapshot.graph.trip_stay_rooms
                .filter((r) => r.event_id === draft.itemId)
                .map((r) => ({
                  room_id: r.room_id,
                  category: r.category,
                  quantity: r.quantity,
                  capacity: r.capacity,
                })),
            },
          });
        }
        if (
          draft.mode === "EDIT" &&
          family === "P4" &&
          (json(fields.rentalDetails) !== json(state.original.rentalDetails) ||
            Object.keys(rentalPlaces).length)
        )
          payloads.push({
            command: "SET_RENTAL_DETAILS",
            payload: { details: rentalDetails, places: rentalPlaces },
          });
        if (
          draft.mode === "EDIT" &&
          family === "P6" &&
          json(fields.activityDetails) !== json(state.original.activityDetails)
        )
          payloads.push({
            command: "SET_ACTIVITY_DETAILS",
            payload: { details: activityDetails, entryPlace },
          });
        // Only after validating the original draft do we stage the mixed Header
        // Save. All bases are freshly constructed by this owning factory from the
        // previous exact Core preview in this transaction, never a UI rebase.
        payloads.push(
          ...instructionCommands.map((command) => ({
            command: command.command,
            payload: command.payload,
            target: command.target,
            operationId: command.operationId,
          })),
        );
        let graph = snapshot.graph;
        let predecessor = snapshot.predictedManualItemOperationIds.get(draft.itemId);
        const dependencies = new Map<string, string>();
        const commands = payloads.map((p, i) => {
          const revision =
            graph.itinerary_events.find((r) => r.id === draft.itemId)
              ?.semantic_revision ?? null;
          const target = p.target ?? { kind: "ITEM" as const, id: draft.itemId };
          const baseVector =
            target.kind === "ITEM"
              ? [{ kind: "ITEM", id: draft.itemId, revision }]
              : [
                  {
                    kind: "INSTRUCTION",
                    id: target.id,
                    revision:
                      graph.trip_instruction_entries.find((r) => r.id === target.id)
                        ?.revision ?? null,
                  },
                  ...(p.command === "CORRECT_INSTRUCTION"
                    ? [
                        {
                          kind: "INSTRUCTION",
                          id: (p.payload as { newEntryId: string }).newEntryId,
                          revision: null,
                        },
                      ]
                    : []),
                  { kind: "ITEM", id: draft.itemId, revision },
                ].sort((a, b) => `${a.kind}:${a.id}`.localeCompare(`${b.kind}:${b.id}`));
          const command = validateCoreCommand({
            contractVersion: 2,
            intentVersion: 2,
            operationId: p.operationId ?? state.ids[i],
            tripId: state.context.tripId,
            command: p.command,
            target,
            baseVector,
            admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
            payload: p.payload,
          });
          const predicted = applyCoreCommand(
            graph,
            command,
            snapshot.actor,
            clock(),
            false,
            undefined,
            true,
          );
          graph = predicted.graph;
          if (target.kind === "ITEM") {
            if (predecessor) dependencies.set(command.operationId, predecessor);
            if (predicted.changed.some(({ kind, id }) => kind === "ITEM" && id === draft.itemId))
              predecessor = command.operationId;
          }
          return command;
        });
        if (state.attempt && json(state.attempt.commands) !== json(commands))
          throw new Error("MANUAL_PLAN_RETRY_MISMATCH");
        if (acceptedCreatorRead) {
          state.actor = json(snapshot.actor);
          state.fingerprint = snapshot.fingerprint;
          state.firstCreateRead = undefined;
        }
        state.attempt = {
          fields: fieldsText,
          placeDraft: placeDraftText,
          // Exact Place/provenance is intent data; rollback retries must not regenerate its clock.
          place: structuredClone(place),
          commands,
        };
        return {
          commands,
          dependencies,
          result: () =>
            guestResult(state, async () => {
              const projected = await current(state.context);
              const saved = editable(
                projected,
                draft.itemId,
                state.context.accountId,
                family,
              );
              if (
                json(
                  fieldsFor(
                    saved,
                    projected,
                    family,
                    family === "P3" && draft.mode === "EDIT",
                  ),
                ) !== fieldsText
              )
                throw new Error("MANUAL_PLAN_PROJECTION_MISMATCH");
              await assertAccountRequestContext(state.context, account);
              return {
                localStatus: "PENDING" as const,
                itemId: draft.itemId,
                operationIds: commands.map((c) => c.operationId),
              };
            }),
        };
      }, originals);
    },
  };
}
export function createManualPlanRepository(
  database: CoreDatabase,
  account: () => Promise<string>,
  core: Core,
  clock?: () => string,
  newId?: () => string,
) {
  return createManualItemRepository("P1", database, account, core, clock, newId);
}
export async function createDefaultManualPlanRepository() {
  const database = await readInitializedDatabase();
  const core = createTripCoreV2Repository(
    database,
    requireActiveUserId,
    tripCoreSha256Hex,
  );
  return createManualPlanRepository(database, requireActiveUserId, core);
}
export type ManualPlanRepository = ReturnType<typeof createManualPlanRepository>;
