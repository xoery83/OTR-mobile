import { z } from "zod";
import { projectPublicCoreRecord, type PublicCoreAccountReference } from "./publicCoreCollection";
import type { CoreReadRecord } from "../src/domain/trip/tripCoreV2Read";
import { ledgerOperationStatusSchema } from "../backend/src/ledgerOperationRead";
import { projectPublicMcpLedgerResult } from "../backend/src/mcpPublicPaymentProjection";
import { tripItemSnapshotSchema } from "../backend/src/tripItemsRead";
import { betaUnknownOperationSchema } from "../backend/src/mcpBetaApiSchemas";
import { tripBetaCapabilitySnapshotSchema } from "../backend/src/tripBetaCapabilities";
import { canonicalCoreJson } from "../src/domain/trip/tripCoreV2Json";
import { tripCreateResultSchema } from "../src/domain/trip/tripCreateContract";
import { structuredTripCreateResultSchema, tripCreateWireResultSchema } from "../src/domain/trip/tripCreateWireContract";
import {
  structuredTripCreateRequestSchema,
  structuredTripMetadataReceiptSchema,
  structuredTripMetadataSnapshotSchema,
  structuredTripMetadataUpdateSchema,
} from "../src/domain/trip/tripStructuredDestinationContract";

const omitActor = { actorAccountId: true } as const;
const publicCreate = structuredTripCreateResultSchema.omit(omitActor);
const publicMetadata = structuredTripMetadataSnapshotSchema.omit(omitActor);
// Scope, revision and capability invariants are verified against the owning schemas first.
const publicMetadataReceipt = z.strictObject(structuredTripMetadataReceiptSchema.shape).omit(omitActor);
const publicCapabilitySnapshot = z.strictObject(tripBetaCapabilitySnapshotSchema.shape).omit(omitActor);

const publicItemSnapshot = tripItemSnapshotSchema.omit(omitActor);
const [rejectedLedgerOperation, resolvedLedgerOperation, pendingLedgerOperation] = ledgerOperationStatusSchema.options;
const publicLedgerOperation = z.union([
  rejectedLedgerOperation.omit(omitActor),
  resolvedLedgerOperation.omit(omitActor),
  pendingLedgerOperation.omit(omitActor),
]);

const tripResultSchemas = {
  TripCreateResult: [structuredTripCreateResultSchema, publicCreate],
  TripCreateResultOrUnknown: [tripCreateWireResultSchema, z.union([
    publicCreate, tripCreateResultSchema.omit(omitActor), betaUnknownOperationSchema,
  ])],
  TripMetadataSnapshot: [structuredTripMetadataSnapshotSchema, publicMetadata],
  StructuredMetadataReceipt: [structuredTripMetadataReceiptSchema, publicMetadataReceipt],
  StructuredMetadataReceiptOrUnknown: [structuredTripMetadataReceiptSchema, z.union([
    publicMetadataReceipt, betaUnknownOperationSchema,
  ])],
  CapabilitySnapshot: [tripBetaCapabilitySnapshotSchema, publicCapabilitySnapshot],
} as const;
const isTripAlias = (alias: string): alias is keyof typeof tripResultSchemas =>
  Object.hasOwn(tripResultSchemas, alias);

export function publicTripResultSchema(alias: string) {
  if (alias === "ItemSnapshot") return publicItemSnapshot;
  if (alias === "LedgerOperationStatus") return publicLedgerOperation;
  return isTripAlias(alias) ? tripResultSchemas[alias][1] : undefined;
}

type TripResultScope = {
  accountId: string;
  tripId: unknown;
  itemId?: unknown;
  itemFamily?: string | null;
  accountReference?: PublicCoreAccountReference;
  operationId: unknown;
  submitted: unknown;
};

export function projectPublicTripResult(alias: string, raw: unknown, scope: TripResultScope) {
  if (alias === "ItemSnapshot") {
    const { actorAccountId, ...snapshot } = tripItemSnapshotSchema.parse(raw);
    if (actorAccountId !== scope.accountId || snapshot.item.tripId !== scope.tripId ||
        snapshot.item.itemId !== scope.itemId || snapshot.item.family !== scope.itemFamily ||
        snapshot.record.id !== scope.itemId ||
        snapshot.record.revision !== snapshot.item.itemRevision)
      throw Error("MCP_TRIP_RESULT_SCOPE_MISMATCH");
    const { accountReference } = scope;
    if (!accountReference) throw Error("MCP_PUBLIC_CORE_REFERENCE_UNAVAILABLE");
    const projectRecord = (record: CoreReadRecord) => projectPublicCoreRecord(
      record, (accountId) => accountReference(snapshot.item.tripId, scope.accountId, accountId),
    );
    return publicItemSnapshot.parse({
      ...snapshot,
      record: projectRecord(snapshot.record),
      relations: {
        participation: snapshot.relations.participation.map(projectRecord),
        visibility: snapshot.relations.visibility.map(projectRecord),
        expenseLinks: snapshot.relations.expenseLinks.map(projectRecord),
      },
    });
  }
  if (alias === "LedgerOperationStatus") {
    const { actorAccountId, ...status } = ledgerOperationStatusSchema.parse(raw);
    if (actorAccountId !== scope.accountId || status.tripId !== scope.tripId ||
        status.operationId !== scope.operationId)
      throw Error("MCP_TRIP_RESULT_SCOPE_MISMATCH");
    return publicLedgerOperation.parse(projectPublicMcpLedgerResult(status));
  }
  if (!isTripAlias(alias)) throw Error("MCP_TRIP_RESULT_SCHEMA_MISSING");
  const [owningSchema, publicSchema] = tripResultSchemas[alias];
  if (alias === "TripCreateResultOrUnknown" || alias === "StructuredMetadataReceiptOrUnknown") {
    const pending = betaUnknownOperationSchema.safeParse(raw);
    if (pending.success) {
      if (pending.data.operationId !== scope.operationId) throw Error("MCP_TRIP_RESULT_SCOPE_MISMATCH");
      return pending.data;
    }
  }
  const { actorAccountId, ...result } = owningSchema.parse(raw);
  if (actorAccountId !== scope.accountId ||
      (scope.tripId !== undefined && result.tripId !== scope.tripId) ||
      ("operationId" in result && result.operationId !== scope.operationId))
    throw Error("MCP_TRIP_RESULT_SCOPE_MISMATCH");

  if (alias === "TripCreateResult") {
    const {
      ownerPersonId: _person, coreEpoch: _epoch, coreRevision: _core,
      coreAccessRevision: _access, metadataRevision: _metadata, ...intent
    } = publicCreate.parse(result);
    if (canonicalCoreJson(intent) !== canonicalCoreJson(structuredTripCreateRequestSchema.parse(scope.submitted)))
      throw Error("MCP_TRIP_RESULT_INTENT_MISMATCH");
  }
  if (alias === "StructuredMetadataReceipt") {
    const { resultMetadataRevision: _revision, ...intent } = publicMetadataReceipt.parse(result);
    if (canonicalCoreJson(intent) !== canonicalCoreJson(structuredTripMetadataUpdateSchema.parse(scope.submitted)))
      throw Error("MCP_TRIP_RESULT_INTENT_MISMATCH");
  }
  return publicSchema.parse(result);
}
