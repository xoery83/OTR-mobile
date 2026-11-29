import { createTripDiscoveryRepository } from "../repositories/tripDiscoveryRepository";
import {
  createTripCoreV2Repository,
  type CoreDatabase,
} from "../repositories/tripCoreV2Repository";
import { refreshTripDiscovery } from "../sync/tripDiscoveryTransport";
import { tripCoreSha256Hex } from "../repositories/tripCoreSha256";
import type { createGuestAdoptionTransport } from "./guestAdoptionTransport";
import { qualifyGuestAdoptionReceiptForRecovery } from "./guestAdoptionReceiptQualification";
import { guestAdoptionPreparationSchema, assertGuestAdoptionCreateDrafts } from "./guestAdoptionPreparation";
import {
  guestSourceCheckpointSchema,
  guestTripP1RecordsSchema,
  verifyGuestSourceCheckpoint,
} from "./guestTripP1SourceSchema";
import type { z } from "zod";
import type { GuestAdoptionReceipt } from "@/domain/auth/guestAdoptionReceipt";
import type { GuestAdoptionReceiptV2 } from "@/domain/auth/guestAdoptionReceiptV2";
import {
  qualifyGuestAdoptionReceiptV2ForRecovery,
  type GuestAdoptionV2RecoveryPorts,
} from "./guestAdoptionReceiptV2Qualification";
import { guestAdoptionStatusRequestSchema } from "@/domain/auth/guestAdoptionStatus";
import { prepareCoreCacheTransitionCheck } from "../repositories/tripCoreTransitionQualification";
import type { AccountTransitionLease } from "./accountRequestContext";
import type { createGuestCaptureAdoptionRecovery } from "./guestCaptureAdoptionRecovery";
import { canonicalGuestCapture, guestCaptureDigest, guestCaptureBindingSchema, readGuestCapturePreparation } from "./guestCapturePartition";

// The caller supplies the canonical Account database, never the Guest workspace.
// Owning caches only: this does not install a Session or release the Guest source.
export async function restoreGuestAdoption(
  database: CoreDatabase,
  transport: ReturnType<typeof createGuestAdoptionTransport>,
  rawExpected: unknown,
  checkpoint: unknown,
) {
  const expected = guestAdoptionStatusRequestSchema.parse(rawExpected);
  const pinnedCheckpoint = guestSourceCheckpointSchema.parse(checkpoint);
  const reads = transport.targetReads;
  if (reads.scope.accountId !== expected.targetAccountId)
    throw Error("GUEST_ADOPTION_TARGET_MISMATCH");
  const status = await transport.status(expected);
  if (status.status !== "PUBLISHED") throw Error("GUEST_ADOPTION_PUBLISHED_REQUIRED");
  const qualified = await qualifyGuestAdoptionReceiptForRecovery(
    await transport.receipt({ ...expected, ...status.receipt }),
    pinnedCheckpoint,
    expected,
    status,
    tripCoreSha256Hex,
  );
  const receipt = qualified.receipt;
  if (receipt.outcome !== "PUBLISHED") throw Error("GUEST_ADOPTION_PUBLISHED_REQUIRED");
  // Qualification has pinned this checkpoint's schema, bytes, digest and coverage.
  const preparation = guestAdoptionPreparationSchema.parse(
    JSON.parse(pinnedCheckpoint.canonicalText),
  );
  const source = await verifyGuestSourceCheckpoint(preparation.source!, preparation);
  return restorePublishedCore(database, reads, receipt, source);
}

export async function restoreGuestAdoptionV2(
  database: CoreDatabase,
  reads: ReturnType<typeof createGuestAdoptionTransport>["targetReads"],
  checkpoint: unknown,
  expected: unknown,
  original: { receipt: unknown; planSha256: string },
  ports: GuestAdoptionV2RecoveryPorts,
) {
  const { receipt, source } = await qualifyGuestAdoptionReceiptV2ForRecovery(
    original.receipt,
    checkpoint,
    expected,
    original.planSha256,
    tripCoreSha256Hex,
    ports,
  );
  return restorePublishedCore(database, reads, receipt, source);
}

// Owning v2 login preparation. Complete all authenticated and destination
// reads before the Account coordinator acquires its Session transition lease.
export async function preparePublishedGuestCaptureSession(
  bindingInput: z.input<typeof guestCaptureBindingSchema>,
  database: CoreDatabase,
  reads: ReturnType<typeof createGuestAdoptionTransport>["targetReads"],
  capture: Pick<ReturnType<typeof createGuestCaptureAdoptionRecovery>, "read" | "publication" | "resume">,
  ports: GuestAdoptionV2RecoveryPorts,
  bindCreateDrafts?: (
    lease: AccountTransitionLease,
    targetAccountId: string,
    restored: Awaited<ReturnType<ReturnType<typeof createGuestCaptureAdoptionRecovery>["resume"]>>["restored"],
  ) => Promise<void>,
  restoreComposerDrafts?: (receipt: Extract<GuestAdoptionReceiptV2, { outcome: "PUBLISHED" }>) => Promise<void>,
) {
  const binding = guestCaptureBindingSchema.parse(bindingInput);
  await ports.assertCurrent();
  const { preparation } = await capture.read();
  if (reads.scope.accountId !== binding.targetAccountId ||
      preparation.sourceGuestLocalId !== binding.sourceGuestLocalId ||
      preparation.targetAccountId !== binding.targetAccountId ||
      preparation.adoptionId !== binding.adoptionId)
    throw Error("GUEST_ADOPTION_TARGET_MISMATCH");
  const hasDrafts = preparation.drafts.length > 0;
  if (hasDrafts && !bindCreateDrafts) throw Error("GUEST_ADOPTION_DRAFT_RESTORE_REQUIRED");
  assertGuestAdoptionCreateDrafts(preparation.drafts);
  if (!capture.publication) throw Error("GUEST_ADOPTION_ORIGINAL_PUBLICATION_REQUIRED");
  const { partition } = await readGuestCapturePreparation(preparation);
  const receipt = await capture.publication.recover();
  const canonicalText = canonicalGuestCapture(preparation);
  const sha256 = await guestCaptureDigest(canonicalText);
  if (receipt.preparationSha256 !== sha256)
    throw Error("GUEST_CAPTURE_PUBLICATION_MISMATCH");
  const { restored } = await capture.resume();
  await ports.assertCurrent();
  if (restored.sourceGuestLocalId !== binding.sourceGuestLocalId ||
      restored.targetAccountId !== binding.targetAccountId ||
      restored.adoptionId !== binding.adoptionId ||
      restored.preparationSha256 !== sha256 ||
      restored.partitionSha256 !== preparation.partition.sha256 ||
      restored.manifestSha256 !== partition.captureManifest.sha256 ||
      restored.planSha256 !== receipt.planSha256 ||
      restored.receiptId !== receipt.receiptId ||
      restored.receiptSha256 !== receipt.receiptSha256)
    throw Error("GUEST_CAPTURE_PUBLICATION_MISMATCH");
  const core = await restoreGuestAdoptionV2(database, reads,
    { canonicalText, sha256, bytes: new TextEncoder().encode(canonicalText).byteLength },
    { contractVersion: 2, ...binding, inventorySha256: preparation.inventorySha256 },
    { receipt, planSha256: receipt.planSha256 }, ports);
  await ports.assertCurrent();
  await restoreComposerDrafts?.(receipt);
  await ports.assertCurrent();
  return Object.freeze({
    binding,
    async qualifyLocalCache(lease: AccountTransitionLease) {
      await core.qualifyLocalCache(lease);
      if (hasDrafts) await bindCreateDrafts!(lease, binding.targetAccountId, restored);
    },
  });
}

async function restorePublishedCore(
  database: CoreDatabase,
  reads: ReturnType<typeof createGuestAdoptionTransport>["targetReads"],
  receipt: Extract<GuestAdoptionReceipt | GuestAdoptionReceiptV2, { outcome: "PUBLISHED" }>,
  source: z.infer<typeof guestTripP1RecordsSchema>,
) {
  if (reads.scope.accountId !== receipt.targetAccountId)
    throw Error("GUEST_ADOPTION_TARGET_MISMATCH");
  await reads.ensureProfile();
  const discovery = createTripDiscoveryRepository(database, reads.account);
  await refreshTripDiscovery(reads.account, reads.discovery, {
    async replaceSnapshot(scope, trips) {
      if (receipt.trips.some((trip) => !trips.some((row) => row.id === trip.tripId)))
        throw Error("GUEST_ADOPTION_TRIP_READBACK_MISSING");
      await discovery.replaceSnapshot(scope, trips);
    },
  });
  const core = createTripCoreV2Repository(database, reads.account, tripCoreSha256Hex);
  const checks: ((lease: AccountTransitionLease) => Promise<void>)[] = [];
  for (const trip of receipt.trips) {
    const context = { ...reads.scope, tripId: trip.tripId };
    await core.refresh(context, reads.core);
    const snapshot = await core.acceptedSnapshot(context);
    const original = source.trips.find((row) => row.create.tripId === trip.tripId)!;
    const requiredPeople = trip.personMappings.map(({ targetPersonId }) => targetPersonId);
    if (
      !snapshot ||
      snapshot.actor.personId !== trip.ownerPersonId ||
      requiredPeople.some((id) => !snapshot.actor.personIds.includes(id)) ||
      original.coreIntents.some(
        ({ command }) =>
          command.target.kind !== "ITEM" ||
          !snapshot.graph.itinerary_events.some(
            (row) =>
              row.id === command.target.id &&
              row.owner_account_id === receipt.targetAccountId,
          ),
      )
    )
      throw Error("GUEST_ADOPTION_CORE_READBACK_MISMATCH");
    checks.push(
      prepareCoreCacheTransitionCheck(
        database,
        reads.scope,
        snapshot,
        original.coreIntents.map(({ command }) => command.target.id),
        requiredPeople,
      ),
    );
  }
  await reads.account();
  return Object.freeze({
    receipt,
    authority: "NONE" as const,
    async qualifyLocalCache(lease: AccountTransitionLease) {
      for (const check of checks) await check(lease);
    },
  });
}
