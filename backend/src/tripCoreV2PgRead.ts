import { localImportDocumentId } from "../../src/domain/trip/universalImportIdentity";
import {
  canWriteFlightJourney,
  readReviewedP1Gate,
  readCoreGate,
  type CoreGateMode,
} from "./tripSustainedGate";
import { isReviewedP1Gate, normalManualCapabilities } from "./tripNormalP1Policy";
import { z } from "zod";
import { coreUuid, itinerary_eventsSchema } from "../../src/domain/trip/tripCoreV2";
import { authorizedTripVersionFromCollection } from "../../src/domain/trip/tripAuthorizedVersion";
import {
  coreClosedCapabilities,
  coreCapabilitiesSchema,
  validateCoreCommand,
} from "../../src/domain/trip/tripCoreV2Commands";
import { corePersonBindingSchema } from "../../src/domain/trip/tripCoreV2Read";
import { coreMemberAccessInputSchema } from "../../src/domain/trip/tripCoreMemberAccess";
import { projectCoreItem } from "../../src/domain/trip/tripCoreV2Views";
import {
  coreCanManage,
  emptyCoreGraph,
  type CoreActor,
  type CoreGraph,
} from "../../src/domain/trip/tripCoreV2Mutation";
import {
  buildTripItemSnapshot,
  buildTripItemPage,
  type TripItemListQuery,
} from "./tripItemsRead";
import { parseCoreLifecycleState, readCoreLifecycleState } from "./tripCoreLifecycleState";
import { parseCoreExpenseRelations, readCoreExpenseRelations } from "./tripCoreExpenseRelations";
import { coreLifecycleGraphHash } from "../../src/domain/trip/tripCoreV2Lifecycle";
import { itemLifecycleBaseSchema } from "../../src/domain/trip/tripLifecycleContract";
import { readRosterRows, projectTripRoster } from "./tripPeopleRead";
import { tripActorRoleSchema } from "../../src/domain/trip/tripPersonCloudCreate";
import { tripMemberProfileDisplayNameRows } from "../../src/domain/trip/tripMemberProfileDisplayNames";
import { measureSourcePdfPhase } from "./sourcePdfTiming";
import { buildCoreActorCollection } from "./tripCoreV2Collection";
import {
  assertBoundCorePgActor,
  lockCorePgActor,
  projectCorePgItemOwner,
  readCorePgGraph,
  type CorePgConnection,
  type CorePgLease,
} from "./tripCoreV2PgStorage";
import type { ImportHash } from "../../src/domain/trip/flightImportReview";
import type {
  CurrentDocumentAccess,
  DocumentOriginalRequest,
} from "./tripDocumentOriginalRead";
export type CorePgReadAuthority = {
  authorize(
    lease: CorePgLease,
    actor: CoreActor,
    graph: CoreGraph,
  ): Promise<{
    originalDocumentIds: readonly string[];
    ledgerExpenseIds: readonly string[];
    sourceEvidenceRefs?: readonly string[];
  }>;
};
const bindCoreReadIdentity = `SELECT session_user AS principal,current_user AS role,
  set_config('otr.core.actor',$1,true) AS bound_actor,
  set_config('otr.core.trip',$2,true) AS bound_trip,
  CASE WHEN $3::boolean THEN set_config('otr.core.manual_compat','READ',true) END AS bound_compat,
  CASE WHEN $4::text IS NOT NULL THEN set_config('otr.core.operation',$4,true) END AS bound_operation
  WHERE session_user='otr_trip_core_v2_gateway' AND current_user='otr_trip_core_v2_gateway'`;

function assertCoreReadIdentity(identity?: Record<string, unknown>) {
  if (
    identity?.principal !== "otr_trip_core_v2_gateway" ||
    identity.role !== "otr_trip_core_v2_gateway"
  ) throw new Error("CORE_PRINCIPAL_UNAVAILABLE");
}

export async function setCoreReadIdentity(
  lease: CorePgLease,
  actorAccountId: string,
  tripId: string,
  sustainedRead = false,
  operationId?: string,
) {
  const { rows } = await lease.query(bindCoreReadIdentity, [
    actorAccountId, tripId, sustainedRead, operationId ?? null,
  ]);
  assertCoreReadIdentity(rows[0]);
}

export async function assertCoreReadScope(lease: CorePgLease, actorAccountId: string, tripId: string, gateMode?: CoreGateMode) {
  const allowed = (
    await lease.query(
      gateMode?.sustainedDev
        ? "SELECT public.trip_sustained_core_read_scope_allowed($1::uuid,$2::uuid) AS allowed"
        : "SELECT public.trip_core_finite_scope_allowed($1::uuid,$2::uuid) AS allowed",
      [actorAccountId, tripId],
    )
  ).rows[0]?.allowed;
  if (allowed !== true) throw new Error("CORE_CAPABILITY_CLOSED");
}

export async function requireCoreReadActor(lease: CorePgLease, actorAccountId: string, tripId: string, gateMode?: CoreGateMode) {
  await assertCoreReadScope(lease, actorAccountId, tripId, gateMode);
  const actor = await lockCorePgActor(lease, actorAccountId, tripId);
  if (!actor.active) throw new Error("NOT_VISIBLE");
  if (
    !gateMode?.sustainedDev &&
    !(
      await readCoreGate(lease, actorAccountId, tripId, gateMode, "runtime_enabled")
    )?.runtime_enabled
  )
    throw new Error("CORE_CAPABILITY_CLOSED");
  return actor;
}

async function requireSustainedCollectionActor(lease: CorePgLease, actorAccountId: string, tripId: string) {
  // Scope may acquire locks of its own. The actor lock runs only after it returns true.
  const row = (await lease.query(
    `WITH identity AS MATERIALIZED (${bindCoreReadIdentity}),
     checked AS MATERIALIZED (
       SELECT principal,role,bound_actor,bound_trip,
         public.trip_sustained_core_read_scope_allowed(bound_actor::uuid,bound_trip::uuid) AS allowed
       FROM identity
     )
     SELECT principal,role,allowed,CASE WHEN allowed IS TRUE
       THEN public.trip_core_lock_actor_scope(bound_actor::uuid,bound_trip::uuid) END AS actor
     FROM checked`,
    [actorAccountId, tripId, true, null],
  )).rows[0];
  assertCoreReadIdentity(row);
  if (row?.allowed !== true) throw new Error("CORE_CAPABILITY_CLOSED");
  const actor = assertBoundCorePgActor(row.actor as CoreActor | undefined, actorAccountId, tripId);
  if (!actor.active) throw new Error("NOT_VISIBLE");
  return actor;
}

const advisoryItemSchema = itinerary_eventsSchema.pick({
  id: true, trip_id: true, owner_account_id: true, visibility: true, participation_mode: true,
  experience_family: true, semantic_revision: true,
});

const readStateSchema = z.object({
  epoch: coreUuid,
  revision: z.number().int().positive().safe(),
  access_revision: z.number().int().positive().safe(),
});

export function createCorePgReader(
  connection: CorePgConnection,
  hash: ImportHash,
  authority?: CorePgReadAuthority,
  gateMode?: CoreGateMode,
  options: { publicMcpProjection?: true; attachmentDirectory?: ReturnType<typeof import("./attachments/runtime").createPrivateAttachmentRuntime>["directory"] } = {},
) {
  async function withCoreReadState<T>(
    actorAccountId: string,
    tripId: string,
    read: (lease: CorePgLease, actor: CoreActor, state: z.infer<typeof readStateSchema>) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    coreUuid.parse(actorAccountId);
    coreUuid.parse(tripId);
    return connection.withLease(async (lease) => {
      try {
        await lease.query(
          "BEGIN ISOLATION LEVEL REPEATABLE READ; SET LOCAL statement_timeout='5000ms'; SET LOCAL lock_timeout='1000ms'; SET LOCAL TIME ZONE 'UTC'",
        );
        if (!gateMode?.sustainedDev)
          await setCoreReadIdentity(lease, actorAccountId, tripId);
        const actor = gateMode?.sustainedDev
          ? await requireSustainedCollectionActor(lease, actorAccountId, tripId)
          : await requireCoreReadActor(lease, actorAccountId, tripId, gateMode);
        const row = (
          await lease.query(
            "SELECT epoch,revision::float8 AS revision,access_revision::float8 AS access_revision FROM public.trip_core_read_state WHERE trip_id=$1::uuid",
            [tripId],
          )
        ).rows[0];
        if (!row) throw new Error("CORE_READ_UNAVAILABLE");
        const state = readStateSchema.parse(row);
        const result = await read(lease, actor, state);
        await assertCoreReadScope(lease, actorAccountId, tripId, gateMode);
        await lease.query("COMMIT");
        return result;
      } catch (error) {
        // Setup may fail after BEGIN succeeded.
        try {
          await lease.query("ROLLBACK");
        } catch {
          lease.retire();
        }
        throw error;
      }
    }, { signal });
  }

  async function snapshot(
    actorAccountId: string,
    tripId: string,
    ordinaryOrderVersion?: 1,
    localDocumentMetadata = false,
    includeDeleted = false,
    includeCapabilities = false,
    flightJourneyVersion?: 1,
    signal?: AbortSignal,
    privateCopies = false,
  ) {
    return withCoreReadState(actorAccountId, tripId, async (lease, actor, state) => {
      const readFlightJourney =
        flightJourneyVersion === 1 &&
        (gateMode?.flightJourneyRead === true ||
          canWriteFlightJourney(gateMode, actorAccountId, tripId)) &&
        normalManualCapabilities(
          await readCoreGate(
            lease,
            actorAccountId,
            tripId,
            gateMode,
            "runtime_enabled,enabled_commands,enabled_families,enabled_admission_modes",
          ),
          gateMode?.betaLifecycle,
          gateMode?.candidateNativeManual,
        )?.families.includes("P2");
      await lease.query("SET LOCAL ROLE otr_trip_core_v2_writer");
      const graph = await measureSourcePdfPhase("core_graph", () =>
        readCorePgGraph(lease, tripId, readFlightJourney === true),
      );
      await lease.query("SET LOCAL ROLE otr_trip_core_v2_gateway");
      const batched = gateMode?.sustainedDev && gateMode.betaLifecycle;
      // Each materialized result feeds the next call to preserve the existing lock order.
      const metadata = batched ? (await lease.query(
        `WITH expenses AS MATERIALIZED (
           SELECT $1::uuid AS actor_id,$2::uuid AS trip_id,
             public.trip_core_read_expense_relations($1::uuid,$2::uuid) AS expense_relations
         ), lifecycle AS MATERIALIZED (
           SELECT expenses.*, public.trip_core_item_lifecycle_states(actor_id,trip_id) AS states
           FROM expenses
         )
         SELECT expense_relations,states,
           public.trip_core_read_person_bindings(actor_id,trip_id) AS bindings FROM lifecycle`,
        [actorAccountId, tripId],
        "collection_metadata",
      )).rows[0] : undefined;
      const expenseRelations = batched
        ? parseCoreExpenseRelations(metadata?.expense_relations, tripId)
        : gateMode?.betaLifecycle ? await readCoreExpenseRelations(lease, actorAccountId, tripId) : undefined;
      if (expenseRelations) graph.expense_links = expenseRelations.links;
      const lifecycle = batched
        ? parseCoreLifecycleState(metadata?.states)
        : gateMode?.betaLifecycle ? await readCoreLifecycleState(lease, actorAccountId, tripId) : undefined;
      const excluded = new Set(
        lifecycle?.deletedItemIds.filter((id) => {
          const row = graph.itinerary_events.find((row) => row.id === id);
          return !includeDeleted || !row || !coreCanManage(graph, actor, "ITEM", row);
        }) ?? [],
      );
      const bindings = z
        .array(
          corePersonBindingSchema.extend({
            revision: z.number().int().min(0).safe(),
          }),
        )
        .max(20000)
        .parse(batched ? metadata?.bindings : (
          await lease.query(
            "SELECT public.trip_core_read_person_bindings($1::uuid,$2::uuid) AS bindings",
            [actorAccountId, tripId],
          )
        ).rows[0]?.bindings);
      const rights = authority
        ? await authority.authorize(lease, actor, graph)
        : {
            originalDocumentIds: [],
            ledgerExpenseIds: [],
            sourceEvidenceRefs: [],
          };
      let projectedGraph = graph;
      if (localDocumentMetadata && !options.publicMcpProjection && options.attachmentDirectory) {
        const copies = await options.attachmentDirectory(lease, actor.accountId, actor.tripId);
        const ids = new Set(copies.map(row => coreUuid.parse(row.id)));
        if (privateCopies) {
          rights.originalDocumentIds = [...rights.originalDocumentIds, ...ids];
        } else if (ids.size) {
          // Preserve an older Native owner's established LOCAL_ONLY metadata and links.
          projectedGraph = { ...graph, trip_operational_documents: graph.trip_operational_documents.map(doc =>
            typeof doc.id === "string" && ids.has(doc.id) && doc.owner_account_id === actor.accountId &&
            doc.visibility === "PRIVATE" && typeof doc.sha256 === "string" &&
            doc.id === localImportDocumentId(actor.accountId, actor.tripId, doc.sha256)
              ? { ...doc, custody: "LOCAL_ONLY", custody_receipt_id: null, storage_object_key: null }
              : doc) };
        }
      }
      if (expenseRelations)
        rights.ledgerExpenseIds = expenseRelations.authorizedExpenseIds;
      const readGraph = options.publicMcpProjection === true
        ? {
            ...graph,
            itinerary_reservations: graph.itinerary_reservations.map((booking) => ({
              ...booking,
              confirmation_code: null,
              booking_url: null,
              contact: null,
              supplier_observation: null,
            })),
            trip_entitlements: graph.trip_entitlements.map((ticket) => ({
              ...ticket,
              provider_url: null,
              reference: null,
            })),
            trip_operational_documents: graph.trip_operational_documents.map((document) => ({
              ...document,
              storage_object_key: null,
            })),
          }
        : projectedGraph;
      const collection = await measureSourcePdfPhase("core_collection_projection", () =>
        buildCoreActorCollection(
          readGraph,
          actor,
          {
            epoch: state.epoch,
            revision: state.revision,
            accessRevision: state.access_revision,
            generatedAt: new Date().toISOString(),
          },
          options.publicMcpProjection === true
            ? bindings.map((binding) => binding.account_id === actorAccountId
              ? binding
              : { ...binding, account_id: null })
            : bindings,
          hash,
          rights.originalDocumentIds,
          rights.ledgerExpenseIds,
          rights.sourceEvidenceRefs,
          ordinaryOrderVersion,
          localDocumentMetadata,
          excluded,
          readFlightJourney ? 1 : undefined,
        ),
      );
      const gate = includeCapabilities
        ? await readCoreGate(
            lease,
            actorAccountId,
            tripId,
            gateMode,
            "runtime_enabled,enabled_commands,enabled_families,enabled_admission_modes",
          )
        : undefined;
      return { actor, graph, readGraph, collection, rights, bindings, lifecycle, gate };
    }, signal);
  }
  return {
    async advisoryAccess(actorAccountId: string, tripId: string, itemId?: string) {
      coreUuid.parse(actorAccountId);
      coreUuid.parse(tripId);
      if (itemId !== undefined) coreUuid.parse(itemId);
      if (!gateMode?.sustainedDev) throw new Error("CORE_ADVISORY_ACCESS_UNAVAILABLE");
      return connection.withLease(async (lease) => {
        try {
          await lease.query(
            "BEGIN ISOLATION LEVEL REPEATABLE READ; SET LOCAL statement_timeout='5000ms'; SET LOCAL lock_timeout='1000ms'",
          );
          await setCoreReadIdentity(lease, actorAccountId, tripId, true);
          // This read also checks ordinary actor/Trip scope, including removal.
          const lifecycle = await readCoreLifecycleState(lease, actorAccountId, tripId);
          let access: { item: { family: string; revision: number } | null } | null = null;
          if (lifecycle.tripState === "ACTIVE") {
            access = { item: null };
            if (itemId && !lifecycle.deletedItemIds.includes(itemId)) {
              const actor = await lockCorePgActor(lease, actorAccountId, tripId);
              const row = (
                await lease.query(
                  `SELECT i.id,i.trip_id,i.owner_account_id,i.visibility,i.participation_mode,
                     i.experience_family,i.semantic_revision::float8,
                     EXISTS(SELECT 1 FROM public.trip_item_visibility_people v
                       WHERE v.trip_id=i.trip_id AND v.item_id=i.id AND v.person_id=$3::uuid) AS selected
                   FROM public.itinerary_events i
                   WHERE i.trip_id=$1::uuid AND i.id=$2::uuid AND i.business_contract_version=2`,
                  [tripId, itemId, actor.personId],
                )
              ).rows[0];
              if (row) {
                const { selected, ...columns } = row;
                const item = advisoryItemSchema.parse(projectCorePgItemOwner(columns));
                const graph = emptyCoreGraph();
                if (selected === true && actor.personId)
                  graph.trip_item_visibility_people.push({ item_id: itemId, person_id: actor.personId });
                if (item.id === itemId && coreCanManage(graph, actor, "ITEM", item))
                  access.item = { family: item.experience_family, revision: item.semantic_revision };
              }
            }
          }
          await lease.query("COMMIT");
          return access;
        } catch (error) {
          try {
            await lease.query("ROLLBACK");
          } catch {
            lease.retire();
            throw new Error("CORE_ADVISORY_ACCESS_UNAVAILABLE");
          }
          if (error instanceof Error && error.message === "NOT_VISIBLE") return null;
          throw error;
        }
      });
    },
    async betaCapabilityContext(actorAccountId: string, tripId: string) {
      if (!gateMode?.betaLifecycle) throw new Error("CORE_CAPABILITY_CLOSED");
      return withCoreReadState(actorAccountId, tripId, async (lease, actor, state) => {
        const lifecycle = await readCoreLifecycleState(lease, actorAccountId, tripId);
        const gate = await readCoreGate(
          lease,
          actorAccountId,
          tripId,
          gateMode,
          "runtime_enabled,enabled_commands,enabled_families,enabled_admission_modes",
        );
        const manual = normalManualCapabilities(gate, true);
        return {
          actorAccountId,
          tripId,
          accessRevision: state.access_revision,
          epoch: state.epoch,
          observedAt: new Date().toISOString(),
          canManageTrip: actor.canManageShared,
          state: lifecycle.tripState,
          commands: manual?.commands ?? [],
          families: manual?.families ?? [],
        };
      });
    },
    async memberProfileDisplayNames(actorAccountId: string, tripId: string) {
      return withCoreReadState(actorAccountId, tripId, async (lease) => {
        const result = await lease.query(
          "SELECT public.trip_member_profile_display_names($1::uuid,$2::uuid) AS result",
          [actorAccountId, tripId],
        );
        return tripMemberProfileDisplayNameRows.parse(result.rows[0]?.result);
      });
    },
    async people(actorAccountId: string, tripId: string, memberAccessPersonId?: string, includeActorRole?: true) {
      if (!gateMode?.betaLifecycle && memberAccessPersonId === undefined) throw new Error("CORE_CAPABILITY_CLOSED");
      if (memberAccessPersonId !== undefined) coreUuid.parse(memberAccessPersonId);
      const { rows, memberAccess, actorRole } = await withCoreReadState(
        actorAccountId,
        tripId,
        async (lease, actor, state) => {
          const rows = await readRosterRows(lease, actorAccountId, tripId);
          const actorRole = includeActorRole ? tripActorRoleSchema.parse({
            actorAccountId,
            tripId,
            personId: actor.personId,
            epoch: state.epoch,
            accessRevision: state.access_revision,
            role: actor.canManageShared ? "OWNER" : actor.delegatedOrganizer ? "ORGANIZER" : "MEMBER",
          }) : undefined;
          if (memberAccessPersonId === undefined) return { rows, actorRole, memberAccess: undefined };
          const result = await lease.query(
            "SELECT public.trip_core_member_access($1::uuid,$2::uuid,'COMMAND_INPUT',$3::jsonb) AS result",
            [actorAccountId, tripId, JSON.stringify({ personId: memberAccessPersonId })],
          );
          const memberAccess = coreMemberAccessInputSchema.nullable().parse(result.rows[0]?.result);
          if (
            memberAccess &&
            (memberAccess.actorAccountId !== actorAccountId ||
              memberAccess.tripId !== tripId ||
              memberAccess.personId !== memberAccessPersonId ||
              memberAccess.targetAccountId === actorAccountId ||
              memberAccess.coreReference.epoch !== state.epoch ||
              memberAccess.coreReference.revision !== state.revision ||
              memberAccess.coreReference.accessRevision !== state.access_revision)
          )
            throw new Error("MEMBER_ACCESS_RESULT_BINDING");
          return { rows, actorRole, memberAccess };
        },
      );
      const roster = await measureSourcePdfPhase("roster_projection", () =>
        projectTripRoster(rows, actorAccountId, tripId, hash),
      );
      return {
        ...roster,
        ...(memberAccess !== undefined && { memberAccess }),
        ...(actorRole && { actorRole }),
      };
    },
    async itemLifecycle(
      actorAccountId: string,
      tripId: string,
      itemId: string,
      family: string,
    ) {
      if (!gateMode?.betaLifecycle) throw new Error("CORE_CAPABILITY_CLOSED");
      coreUuid.parse(itemId);
      const s = await snapshot(actorAccountId, tripId, undefined, false, true);
      const root = s.graph.itinerary_events.find((row) => row.id === itemId);
      if (
        !root ||
        root.experience_family !== family ||
        !coreCanManage(s.graph, s.actor, "ITEM", root)
      )
        throw new Error("NOT_VISIBLE");
      const command = validateCoreCommand({
        contractVersion: 2,
        intentVersion: 2,
        operationId: itemId,
        tripId,
        command: "HIDE_OBJECT",
        target: { kind: "ITEM", id: itemId },
        baseVector: [{ kind: "ITEM", id: itemId, revision: root.semantic_revision }],
        admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
        payload: {
          scope: "OBJECT_ONLY",
          affectedIds: [{ kind: "ITEM", id: itemId }],
          graphHash: "0".repeat(64),
        },
      });
      const hasFinancialReferences = s.graph.expense_links.some(
        (row) => row.type === "ITINERARY_EVENT" && row.target_id === itemId,
      );
      return itemLifecycleBaseSchema.parse({
        version: "otr.lifecycle.read/1",
        actorAccountId,
        tripId,
        itemId,
        family,
        itemRevision: root.semantic_revision,
        graphHash: await coreLifecycleGraphHash(s.graph, s.actor, command, hash),
        availableActions:
          s.lifecycle!.tripState !== "ACTIVE" ||
          s.lifecycle!.deletedItemIds.includes(itemId)
            ? []
            : [root.hidden_at ? "RESTORE" : "HIDE", "DELETE"],
        impact: {
          affectedItems: [{ itemId, revision: root.semantic_revision }],
          hasFinancialReferences,
          changesOriginalFiles: false,
          warnings: hasFinancialReferences ? ["FINANCIAL_REFERENCES_RETAINED"] : [],
        },
        observedAt: s.collection.manifest.generatedAt,
      });
    },
    async items(actorAccountId: string, tripId: string, query: TripItemListQuery) {
      if (!gateMode?.betaLifecycle) throw new Error("CORE_CAPABILITY_CLOSED");
      const s = await snapshot(actorAccountId, tripId);
      return buildTripItemPage(
        s.graph,
        s.actor,
        s.collection,
        new Set(s.lifecycle!.deletedItemIds),
        query,
        hash,
      );
    },
    async itemSnapshot(actorAccountId: string, tripId: string, itemId: string) {
      if (!gateMode?.betaLifecycle) throw new Error("CORE_CAPABILITY_CLOSED");
      coreUuid.parse(itemId);
      const s = await snapshot(
        actorAccountId,
        tripId,
        undefined,
        false,
        true,
        true,
      );
      const result = buildTripItemSnapshot(
        s.readGraph,
        s.actor,
        s.collection,
        itemId,
        {
          ...s.rights,
          rosterHash: s.collection.manifest.participatingRosterHash,
          participatingPersonIds: s.bindings
            .filter((b) => b.active && b.participating)
            .map((b) => b.person_id),
        },
        true,
        s.lifecycle!.deletedItemIds.includes(itemId),
      );
      const root = s.graph.itinerary_events.find((row) => row.id === itemId)!;
      const manual = normalManualCapabilities(s.gate, true);
      return {
        ...result,
        item: {
          ...result.item,
          capabilities: {
            ...result.item.capabilities,
            canEdit:
              s.gate?.runtime_enabled === true &&
              !!manual?.commands.includes("SET_ITEM_TEXT") &&
              manual.families.includes(String(root.experience_family)) &&
              s.lifecycle!.tripState === "ACTIVE" &&
              !s.lifecycle!.deletedItemIds.includes(itemId) &&
              coreCanManage(s.graph, s.actor, "ITEM", root),
          },
        },
      };
    },
    async capabilities(actorAccountId: string, tripId: string, operationId?: string) {
      coreUuid.parse(actorAccountId);
      coreUuid.parse(tripId);
      if (operationId !== undefined) coreUuid.parse(operationId);
      return connection.withLease(async (lease) => {
        let began = false;
        try {
          await lease.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
          began = true;
          await setCoreReadIdentity(lease, actorAccountId, tripId, gateMode?.sustainedDev, operationId);
          const scope = gateMode?.candidateNativeManual
            ? "public.trip_sustained_core_read_scope_allowed"
            : "public.trip_core_finite_scope_allowed";
          let enabled = (
            await lease.query(
              `SELECT ${scope}($1::uuid,$2::uuid) AS allowed`,
              [actorAccountId, tripId],
            )
          ).rows[0]?.allowed === true;
          if (enabled) {
            const actor = await lockCorePgActor(lease, actorAccountId, tripId);
            enabled = false;
            if (actor.active && actor.personId !== null) {
              const state = (
                await lease.query(
                  `SELECT epoch, ${scope}($1::uuid,$2::uuid) AS allowed FROM public.trip_core_read_state WHERE trip_id=$2::uuid`,
                  [actorAccountId, tripId],
                )
              ).rows[0];
              enabled = coreUuid.safeParse(state?.epoch).success && state?.allowed === true;
            }
          }
          const gate = enabled
            ? await readCoreGate(
                lease,
                actorAccountId,
                tripId,
                gateMode,
                gateMode?.flightJourney
                  ? "runtime_enabled,enabled_commands,enabled_families,enabled_admission_modes"
                  : undefined,
              )
            : undefined;
          const manual = normalManualCapabilities(gate, gateMode?.betaLifecycle, gateMode?.candidateNativeManual);
          const normal = manual !== null;
          const reviewedGate =
            enabled && gateMode?.sustainedDev && gateMode.reviewedP1
              ? await readReviewedP1Gate(lease, actorAccountId, tripId)
              : undefined;
          const reviewedP2 = isReviewedP1Gate(reviewedGate, "P2");
          const reviewedP3 = isReviewedP1Gate(reviewedGate, "P3");
          const reviewedP4 = isReviewedP1Gate(reviewedGate, "P4");
          const reviewedP5 = isReviewedP1Gate(reviewedGate, "P5");
          const reviewedP6 = isReviewedP1Gate(reviewedGate, "P6");
          const reviewed =
            enabled &&
            gateMode?.sustainedDev &&
            gateMode.reviewedP1 &&
            (isReviewedP1Gate(reviewedGate) ||
              reviewedP2 ||
              reviewedP3 ||
              reviewedP4 ||
              reviewedP5 ||
              reviewedP6);
          const result = enabled && (!gateMode?.candidateNativeManual || normal)
            ? coreCapabilitiesSchema.parse({
                ...coreClosedCapabilities,
                activationState: "ENABLED",
                enabledCommands: reviewedP2
                  ? ["CREATE_SPARSE_FLIGHT"]
                  : normal && !reviewedP3 && !reviewedP4 && !reviewedP5 && !reviewedP6
                    ? canWriteFlightJourney(gateMode, actorAccountId, tripId) && manual!.families.includes("P2")
                      ? [...manual!.commands, "SET_FLIGHT_JOURNEY"]
                      : manual!.commands
                    : ["CREATE_ITEM"],
                enabledFamilies: reviewedP2
                  ? ["P2"]
                  : reviewedP6
                    ? ["P6"]
                    : reviewedP5
                      ? ["P5"]
                      : reviewedP4
                        ? ["P4"]
                        : reviewedP3
                          ? ["P3"]
                          : normal
                            ? manual!.families
                            : ["P1", "P3"],
                enabledAdmissionModes:
                  reviewedP2 || reviewedP3 || reviewedP4 || reviewedP5 || reviewedP6
                    ? ["REVIEWED_SOURCE"]
                    : reviewed
                      ? ["MANUAL", "REVIEWED_SOURCE"]
                      : normal && manual!.importEnabled ? ["MANUAL", "IMPORT"] : ["MANUAL"],
                sourceEvidenceAvailable: !!reviewed,
              })
            : coreClosedCapabilities;
          await lease.query("COMMIT");
          began = false;
          return result;
        } catch (error) {
          if (began) {
            try {
              await lease.query("ROLLBACK");
            } catch {
              lease.retire();
            }
          }
          throw error;
        }
      });
    },
    // Internal ACL observation only; Source retention/copy rights remain independent.
    async currentDocumentAccess(
      request: DocumentOriginalRequest,
    ): Promise<CurrentDocumentAccess> {
      const current = await snapshot(request.actorAccountId, request.tripId);
      return {
        actor: current.actor,
        graph: current.graph,
        accessRevision: current.collection.manifest.accessRevision,
      };
    },
    async collection(
      actorAccountId: string,
      tripId: string,
      ordinaryOrderVersion?: 1,
      localDocumentMetadata = false,
      flightJourneyVersion?: 1,
      signal?: AbortSignal,
      privateCopies = false,
    ) {
      return (
        await snapshot(
          actorAccountId,
          tripId,
          ordinaryOrderVersion,
          localDocumentMetadata,
          false,
          false,
          flightJourneyVersion,
          signal,
          privateCopies,
        )
      ).collection;
    },
    async authorizedVersion(
      actorAccountId: string,
      tripId: string,
      ordinaryOrderVersion?: 1,
      localDocumentMetadata = false,
      flightJourneyVersion?: 1,
      privateCopies = false,
    ) {
      const { collection } = await snapshot(
        actorAccountId,
        tripId,
        ordinaryOrderVersion,
        localDocumentMetadata,
        false,
        false,
        flightJourneyVersion,
        undefined,
        privateCopies,
      );
      return authorizedTripVersionFromCollection(
        collection,
        actorAccountId,
        tripId,
        hash,
      );
    },
    async item(actorAccountId: string, tripId: string, itemId: string) {
      coreUuid.parse(itemId);
      const s = await snapshot(actorAccountId, tripId);
      return projectCoreItem(s.readGraph, s.actor, itemId, {
        ...s.rights,
        rosterHash: s.collection.manifest.participatingRosterHash,
        participatingPersonIds: s.bindings
          .filter((b) => b.active && b.participating)
          .map((b) => b.person_id),
      });
    },
  };
}
