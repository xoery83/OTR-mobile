import { z } from "zod";
import { coreHash, coreUuid } from "@/domain/trip/tripCoreV2";
import { validateCoreReadCollection } from "@/domain/trip/tripCoreV2Read";
import { validateCoreReceipt } from "@/domain/trip/tripCoreV2Receipt";
import { parseEventJson } from "@/domain/trip/eventIntentJson";
import {
  tripImportCatalogSchemas,
  universalImportSnapshotSchema,
} from "../api/tripImportCatalogContracts";
import type { createTripPublicationCatalogTransport } from "../api/tripPublicationCatalogTransport";
import { tripCoreSha256Hex as hash } from "../repositories/tripCoreSha256";
import {
  assertAccountRequestContext,
  type AccountRequestContext,
} from "./accountRequestContext";
import type { createGuestAdoptionTransport } from "./guestAdoptionTransport";

const retainedCoreSchema = z.strictObject({
  targetAccountId: coreUuid,
  tripId: coreUuid,
  ownerPersonId: coreUuid,
  operationId: coreUuid,
  intentSha256: coreHash,
  itemId: coreUuid,
  original: z
    .strictObject({
      documentId: coreUuid,
      sourceId: coreUuid,
      representationId: coreUuid,
      sha256: coreHash,
    })
    .optional(),
});

type TargetReads = ReturnType<typeof createGuestAdoptionTransport>["targetReads"];

// Call with the exact retained operation from the frozen source or verified
// mapping. The authenticated readers are the authority for all target facts.
export async function verifyGuestAdoptionRetainedCore(
  context: AccountRequestContext,
  retained: unknown,
  reads: Pick<TargetReads, "account" | "core">,
  sourceCatalog?: Pick<
    ReturnType<typeof createTripPublicationCatalogTransport>,
    "readUniversal"
  >,
) {
  const scope = Object.freeze({ ...context });
  const expected = retainedCoreSchema.parse(retained);
  if (scope.accountId !== expected.targetAccountId || scope.tripId !== expected.tripId)
    throw Error("GUEST_ADOPTION_TARGET_MISMATCH");
  await assertAccountRequestContext(scope, reads.account);
  const original = expected.original;
  const readCatalog = sourceCatalog?.readUniversal;
  if (original && !readCatalog) throw Error("GUEST_ADOPTION_SOURCE_READ_CLOSED");

  const recovered = await reads.core.receipt(scope, expected.operationId);
  await assertAccountRequestContext(scope, reads.account);
  if (!recovered || recovered.projection !== "FULL")
    throw Error("GUEST_ADOPTION_ORIGINAL_OUTCOME_UNCONFIRMED");
  const receipt = await validateCoreReceipt(recovered.receipt, hash);
  const item = receipt.targetVector.find(
    (row) => row.kind === "ITEM" && row.id === expected.itemId,
  );
  const committedRevision = item?.committedRevision;
  if (
    receipt.actorAccountId !== scope.accountId ||
    receipt.tripId !== scope.tripId ||
    receipt.operationId !== expected.operationId ||
    receipt.intentSha256 !== expected.intentSha256 ||
    (receipt.outcome !== "APPLIED" && receipt.outcome !== "NO_CHANGE") ||
    !committedRevision
  )
    throw Error("GUEST_ADOPTION_ORIGINAL_RECEIPT_MISMATCH");
  const domainReceiptId = coreUuid.parse(recovered.domainReceiptId);
  const bundle = await reads.core.collection(scope);
  const { bindings, graph } = await validateCoreReadCollection(
    bundle.manifest,
    bundle.pages,
    scope.accountId,
    scope.tripId,
    hash,
  );
  await assertAccountRequestContext(scope, reads.account);
  if (
    !bindings.some(
      (row) =>
        row.active &&
        row.account_id === scope.accountId &&
        row.person_id === expected.ownerPersonId,
    ) ||
    !graph.itinerary_events.some(
      (row) =>
        row.id === expected.itemId &&
        row.trip_id === scope.tripId &&
        row.owner_account_id === scope.accountId &&
        typeof row.semantic_revision === "number" &&
        row.semantic_revision >= committedRevision,
    )
  )
    throw Error("GUEST_ADOPTION_CORE_READBACK_MISMATCH");
  if (original && readCatalog) {
    if (
      !graph.trip_operational_documents.some(
        (row) =>
          row.id === original.documentId &&
          row.trip_id === scope.tripId &&
          row.owner_account_id === scope.accountId &&
          row.source_representation_id === original.representationId &&
          row.hidden_at === null &&
          row.sha256 === original.sha256,
      ) ||
      !graph.trip_item_document_links.some(
        (row) =>
          row.trip_id === scope.tripId &&
          row.item_id === expected.itemId &&
          row.document_id === original.documentId &&
          row.active === true,
      )
    )
      throw Error("GUEST_ADOPTION_DOCUMENT_READBACK_MISMATCH");

    const raw = await readCatalog(scope);
    await assertAccountRequestContext(scope, reads.account);
    const snapshot = universalImportSnapshotSchema.parse(parseEventJson(raw, 4194304));
    // The envelope's catalog fields are dynamically built; reuse the owning row codecs.
    const tables = snapshot as Record<string, unknown>;
    const sources = z
      .array(tripImportCatalogSchemas.trip_sources)
      .parse(tables.trip_sources);
    const representations = z
      .array(tripImportCatalogSchemas.trip_source_representations)
      .parse(tables.trip_source_representations);
    if (
      snapshot.actor_account_id !== scope.accountId ||
      snapshot.trip_id !== scope.tripId ||
      !sources.some(
        (row) =>
          row.id === original.sourceId &&
          row.trip_id === scope.tripId &&
          row.acquired_by === scope.accountId &&
          row.lifecycle === "ACTIVE" &&
          row.retention_state === "RETAINED",
      ) ||
      !representations.some(
        (row) =>
          row.id === original.representationId &&
          row.source_id === original.sourceId &&
          row.payload_sha256 === original.sha256 &&
          row.role === "ORIGINAL",
      )
    )
      throw Error("GUEST_ADOPTION_SOURCE_READBACK_MISMATCH");
  }
  return { domainReceiptId, receiptSha256: receipt.receiptSha256 };
}
