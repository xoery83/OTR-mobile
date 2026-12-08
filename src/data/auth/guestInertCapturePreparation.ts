import type { CaptureDraftInventory } from "../repositories/captureDraftRepository";
import { guestCaptureHandoffSchema } from "@/domain/capture/guestCaptureHandoff";
import { guestAdoptionPreflightV2RequestSchema } from "@/domain/auth/guestAdoptionPreflight";
import type { createGuestDatasetCensus } from "./guestDatasetCensus";
import type { createGuestCaptureInventory } from "./guestCaptureInventory";
import { guestCensusTablesSha256 } from "./guestRegisteredFileQualification";
import { inventoryGuestManualItems } from "@/domain/auth/guestAdoptionManualItems";
import { readGuestTripP1Records } from "./guestTripP1Source";
import { guestTripP1ProjectionV2Schema, type GuestTripP1ProjectionRegistryQualifier } from "./guestTripP1ProjectionV2";
import { buildFrozenGuestCaptureManifest } from "./guestCaptureManifest";
import {
  canonicalGuestCapture, guestCaptureBindingSchema, guestCaptureDigest,
  readGuestCapturePreparation, type GuestCapturePreparation, type GuestCapturePartitionQualifier,
} from "./guestCapturePartition";
import { migrations } from "../db/migrations";
import { withAccountApplyGate } from "./accountRequestContext";

async function seal(value: unknown) {
  const canonicalText = canonicalGuestCapture(value);
  return { canonicalText, sha256: await guestCaptureDigest(canonicalText),
    bytes: new TextEncoder().encode(canonicalText).byteLength };
}

type Records = Parameters<typeof readGuestTripP1Records>[0];

export async function readGuestCaptureRegistry(
  database: Pick<Records["database"], "getAllAsync">,
  sqliteVersion: number,
) {
  const registry = await database.getAllAsync<{ id: number; name: string }>(
    "SELECT id,name FROM schema_migrations ORDER BY id");
  const known = migrations.filter(({ id }) => id <= sqliteVersion).map(({ id, name }) => ({ id, name }));
  if (known.at(-1)?.id !== sqliteVersion || canonicalGuestCapture(registry) !== canonicalGuestCapture(known))
    throw Error("GUEST_CAPTURE_SCHEMA_UNSUPPORTED");
  return guestCaptureDigest(canonicalGuestCapture(registry));
}

// Production source builder for the inert Capture + Trip/P1 partition.
// Auth owns the freeze and the registered directory checks.
export async function prepareGuestInertCapture(
  deps: Omit<Records, "readCensus"> & {
    readCensus: ReturnType<typeof createGuestDatasetCensus>;
    readCaptureInventory: ReturnType<typeof createGuestCaptureInventory>;
    readExternalFiles(): Promise<CaptureDraftInventory | undefined>;
  },
  target: { adoptionId: string; targetAccountId: string },
  drafts: GuestCapturePreparation["drafts"],
  originalPreparation?: GuestCapturePreparation,
) {
  const { scope, database, assertCurrent } = deps;
  const binding = guestCaptureBindingSchema.parse({ ...target, sourceGuestLocalId: scope.localId });
  if (binding.targetAccountId === scope.localId) throw Error("GUEST_CAPTURE_SOURCE_SCOPE");
  await assertCurrent();
  const retainedDrafts = structuredClone(drafts.length ? drafts : originalPreparation?.drafts ?? []);
  const originalManifest = originalPreparation
    ? guestCaptureHandoffSchema.parse((await readGuestCapturePreparation(originalPreparation)).manifest)
    : undefined;
  const sourceGeneration = originalManifest?.sourceGeneration ?? scope.generation;
  const external = await deps.readExternalFiles();
  const externalSha = await guestCaptureComposerSha256(external, scope, sourceGeneration);
  async function assertFilesCurrent() {
    const latest = await deps.readExternalFiles();
    if (await guestCaptureComposerSha256(latest, scope, sourceGeneration) !== externalSha)
      throw Error("GUEST_CAPTURE_WORKSPACE_CHANGED");
  }
  const capture = await deps.readCaptureInventory();
  if (capture.status !== "CAPTURE_COMPLETE") throw Error("GUEST_CAPTURE_ORPHAN_PAYLOAD");
  const originalCoverage = originalPreparation
    ? guestTripP1ProjectionV2Schema.parse(JSON.parse(originalPreparation.source.canonicalText)).coverage
    : undefined;
  const allManualFamilies = originalCoverage !== "SERVER_TRIP_PERSON_P1_ONLY";
  const readCensus = () => deps.readCensus({
    sourceGuestLocalId: scope.localId, generation: scope.generation,
    files: { status: "COMPLETE", entries: capture.entries.map(({ id, sha256, bytes }) => ({ id, sha256, bytes })) },
    liveDrafts: {
      status: "COMPLETE",
      entries: retainedDrafts.map(({ id, sha256, bytes }) => ({ id, sha256, bytes })),
    },
  }, "INERT_CAPTURE", externalSha, allManualFamilies);
  const initial = await readCensus();
  if (!initial.readyForServerPreflight || !initial.inventorySha256 ||
      initial.sqliteVersion !== migrations.at(-1)?.id || initial.sqliteVersion !== capture.sqliteVersion)
    throw Error("GUEST_CAPTURE_WORKSPACE_UNSUPPORTED");
  const { census, trips, totals } = await readGuestTripP1Records({ ...deps, readCensus },
    await guestCensusTablesSha256(initial.tables));
  if (census.inventorySha256 !== initial.inventorySha256)
    throw Error("GUEST_CAPTURE_WORKSPACE_CHANGED");

  assertGuestCaptureComposerTrips(external, census.tripIds);
  const registrySha256 = await readGuestCaptureRegistry(database, initial.sqliteVersion);
  const includesTypedItems = trips.some(({ coreIntents }) =>
    inventoryGuestManualItems(coreIntents.map(({ command }) => command), true).includesTypedItems);
  const coverage = originalCoverage ?? (includesTypedItems
    ? "SERVER_TRIP_PERSON_MANUAL_P1_P6"
    : "SERVER_TRIP_PERSON_P1_ONLY");
  const source = await seal(guestTripP1ProjectionV2Schema.parse({
    ...binding, schemaId: "otr.auth.guest-trip-p1-source/2", sourceKind: "GUEST",
    coverage, capabilityVersion: "otr.auth.guest-trip-p1-partition/1",
    inventorySha256: initial.inventorySha256, sqliteVersion: initial.sqliteVersion,
    registrySha256, totals, trips, cloudAuthority: false,
  }));
  const manifest = await withAccountApplyGate(() => buildFrozenGuestCaptureManifest(database, {
    accountId: scope.localId, generation: scope.generation,
    assertCurrent, assertNoSubmissionFiles: assertFilesCurrent,
  }, source, sourceGeneration));
  const pin = (values: { id: string; sha256: string; bytes: number }[]) =>
    canonicalGuestCapture(values.map(({ id, sha256, bytes }) => ({ id, sha256, bytes }))
      .sort((a, b) => a.id.localeCompare(b.id)));
  if (pin(capture.entries) !== pin(manifest.payloads.map(p => ({
    id: p.sourcePayloadId, sha256: p.sha256, bytes: p.byteCount,
  })))) throw Error("GUEST_CAPTURE_WORKSPACE_CHANGED");
  const inventorySha256 = initial.inventorySha256;
  const partition = await seal({
    ...binding, schemaId: "otr.auth.guest-adoption-partition/1", inventorySha256,
    serverProjection: source, captureManifest: await seal(manifest),
  });
  const { preparation, expected } = await readGuestCapturePreparation({
    ...binding, schemaId: "otr.auth.guest-adoption-recovery/4", sourceKind: "GUEST",
    checkpoint: "PREPARED", inventorySha256, tripIds: census.tripIds,
    source, partition, drafts: retainedDrafts,
  });
  if (!totals.trips && !retainedDrafts.length && externalSha)
    throw Error("GUEST_CAPTURE_WORKSPACE_UNSUPPORTED");
  const preflight = guestAdoptionPreflightV2RequestSchema.parse({
    ...binding, contractVersion: 2, inventorySha256,
    resources: { trips: totals.trips, people: totals.people, items: totals.p1Items,
      files: manifest.payloads.length, fileBytes: capture.verifiedBytes, liveDrafts: retainedDrafts.length },
  });
  const canonicalPreparation = canonicalGuestCapture(preparation);
  if (originalPreparation && canonicalPreparation !== canonicalGuestCapture(originalPreparation))
    throw Error("GUEST_CAPTURE_ORIGINAL_CHANGED");
  const qualifyPartition: GuestCapturePartitionQualifier = async (candidate) => {
    await assertCurrent();
    await assertFilesCurrent();
    if (canonicalGuestCapture(candidate.preparation) !== canonicalPreparation)
      throw Error("GUEST_CAPTURE_PARTITION_PROOF_MISMATCH");
    await assertCurrent();
    return structuredClone(expected);
  };
  const qualifyRegistry: GuestTripP1ProjectionRegistryQualifier = async (candidate) => {
    await assertCurrent();
    if (canonicalGuestCapture(candidate) !== source.canonicalText ||
        registrySha256 !== await readGuestCaptureRegistry(database, initial.sqliteVersion))
      throw Error("GUEST_CAPTURE_SCHEMA_UNSUPPORTED");
    await assertCurrent();
    return { ...binding, inventorySha256, registrySha256, sqliteVersion: initial.sqliteVersion,
      projectionSha256: source.sha256 };
  };
  await assertCurrent();
  return { preparation, preflight, assertFilesCurrent,
    prepublishQualification: { qualifyPartition, qualifyRegistry } };
}

// Runtime generation fences the read. The original manifest generation makes the
// same frozen bytes comparable after process restart.
export async function guestCaptureComposerSha256(
  proof: CaptureDraftInventory | undefined,
  scope: { localId: string; generation: number },
  sourceGeneration: number,
) {
  if (!proof) return;
  if (proof.accountId !== scope.localId || proof.generation !== scope.generation || proof.uncovered.length)
    throw Error("GUEST_CAPTURE_COMPOSER_SCOPE");
  if (proof.files.length)
    return guestCaptureDigest(canonicalGuestCapture({ ...proof, generation: sourceGeneration }));
}

export function assertGuestCaptureComposerTrips(proof: CaptureDraftInventory | undefined, tripIds: readonly string[]) {
  for (const { draft } of proof?.files ?? []) {
    if ([draft?.owner.tripPrior, draft?.tripTarget?.id].some(id => id && !tripIds.includes(id)))
      throw Error("GUEST_CAPTURE_COMPOSER_TRIP_SCOPE");
  }
}
