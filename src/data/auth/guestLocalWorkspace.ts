import { createTripItemDeleteRepository } from "../repositories/tripItemDeleteRepository";
import { tripCoreDocumentDependencyMigration } from "../db/migrations/tripCoreDocumentDependency";
import { tripPersonManagementMigration } from "../db/migrations/tripPersonManagement";
import type { adoptCaptureDraftInventory, CaptureDraftInventory, readCaptureDraftInventory } from "../repositories/captureDraftRepository";
import type { SQLiteBindParams, SQLiteBindValue } from "expo-sqlite";
import { createPrivateProfileLocalStore, readGuestPrivateProfile, seedAdoptedPrivateProfile } from "./privateAccountProfileLocal";
import { isKnownGuestSqliteSchema } from "./guestSqliteSchema";
import { guestTripDraftInventory } from "./guestTripDraftInventory";
import { guestP1DraftInventory } from "./guestP1DraftInventory";
import type { EmptyGuestSessionPreparation, PrepareLocalGuestTarget } from "./authSessionRepository";
import { readGuestTripP1Source } from "./guestTripP1Source";
import { readGuestRegisteredFileQualification } from "./guestRegisteredFileQualification";
import {
  createGuestAdoptionRecovery,
  type GuestRecoveryFiles,
} from "./guestAdoptionRecovery";
import { createGuestRecoveryFiles } from "./guestRecoveryFiles";
import {
  assertGuestPublicationNotRequested,
  hasGuestComposerTarget,
  hasGuestPublicationHold,
} from "./guestPublicationHold";
import {
  createGuestDatasetCensus,
  guestExternalInventorySchema,
  inertCaptureTables,
} from "./guestDatasetCensus";
import { createGuestCaptureInventory } from "./guestCaptureInventory";
import { createGuestCaptureAdoptionCheckpoint } from "./guestCaptureAdoptionCheckpoint";
import { canonicalGuestCapture, guestCaptureBindingSchema, guestCaptureDigest, readGuestCapturePreparation } from "./guestCapturePartition";
import { assertGuestCaptureComposerTrips, guestCaptureComposerSha256, prepareGuestInertCapture, readGuestCaptureRegistry } from "./guestInertCapturePreparation";
import { guestTripP1ProjectionV2Schema } from "./guestTripP1ProjectionV2";
import { buildFrozenGuestCaptureManifest, buildGuestCaptureManifest } from "./guestCaptureManifest";
import { copyFrozenGuestSqlite } from "./guestCaptureRecoverySqlite";
import { guestCaptureHandoffSchema } from "@/domain/capture/guestCaptureHandoff";
import { restoreStandaloneGuestCapture } from "../repositories/guestCaptureRestore";
import { verifyFrozenGuestCaptureSource } from "../repositories/guestCaptureSourceProof";
import {
  createLocalCaptureInboxRepository,
  type LocalCaptureDatabase,
  type LocalCaptureDependencies,
} from "../repositories/localCaptureInboxRepository";
import { createCaptureSubmissionRepository } from "../repositories/captureSubmissionRepository";
import type { createScopedImportSubmissionReader } from "../repositories/importSubmissionRepository";
import type { LaunchIdentity } from "./guestPrincipalRepository";
import { getAccountGeneration } from "./accountGeneration";
import {
  assertAccountRequestGeneration,
  assertAccountTransitionLease,
  withAccountApplyGate,
  type AccountTransitionLease,
} from "./accountRequestContext";
import { requireCommittedGuestPrincipal } from "./authRepository";
import {
  createMigratedDatabaseOpener,
  serializeDatabaseTransactions,
} from "../db/databaseConnection";
import {
  getSchemaVersion,
  runMigrations,
  type MigrationDatabase,
} from "../db/migrationRunner";
import { migrations } from "../db/migrations";
import {
  tripInvitationCacheMigration,
  tripInvitationManagementCacheMigration,
} from "../db/migrations/tripInvitationCache";
import { coreUuid } from "@/domain/trip/tripCoreV2";
import {
  createTripCoreV2Repository,
  type CoreDatabase,
} from "../repositories/tripCoreV2Repository";
import { tripCoreSha256Hex } from "../repositories/tripCoreSha256";
import { createTripRepository } from "../repositories/tripRepository";
import { requireLocalTripPersonCreator } from "../repositories/localTripPersonRepository";
import { createTripPreparationReader } from "../repositories/tripPreparationRepository";
import { createJourneyRecapStore } from "../repositories/journeyRecapRepository";
import { createTripJourneySnapshotReader } from "../repositories/tripJourneySnapshotRepository";
import { createLedgerReportingRepository } from "../repositories/ledgerReportingRepository";
import { createGuestTripCurrencyRepository } from "../repositories/guestTripCurrencyRepository";
import { createTripPhotoRepository } from "../repositories/tripPhotoRepository";
import { createTripPersonalCoverRepository } from "../repositories/tripPersonalCoverRepository";
import { createManualStayRepository } from "../repositories/manualStayRepository";
import { createManualRentalRepository } from "../repositories/manualRentalRepository";
import { createManualTransportRepository } from "../repositories/manualTransportRepository";
import { createManualActivityRepository } from "../repositories/manualActivityRepository";
import { createLocalManualFlightRepository } from "../repositories/localManualFlightRepository";
import { createUuid } from "@/domain/localId";
import { createManualPlanRepository } from "../repositories/manualPlanRepository";
import { createTripLocalManualReader } from "../repositories/tripLocalManualReadRepository";
import { createTripDayFeedReader } from "../repositories/tripDayFeedRepository";

type GuestDatabase = CoreDatabase & MigrationDatabase;
type EmptySessionInstallMetadata = Readonly<{
  sqliteVersion: number;
  knownLayout: boolean;
  nonBookkeepingTableCount: number;
  anyNonempty: boolean;
  capture: Readonly<
    { status: "COUNTED"; inboxRows: number; payloadRows: number } | { status: "UNKNOWN" }
  >;
}>;

type ImportReaderFactory = typeof createScopedImportSubmissionReader;
type PublishedCaptureSource = {
  database: LocalCaptureDatabase;
  preparation: Awaited<ReturnType<typeof readGuestCapturePreparation>>["preparation"];
  scope: { kind: "GUEST"; localId: string; generation: number };
  files: GuestRecoveryFiles;
  assertCurrent(): Promise<void>;
  assertFilesCurrent(): Promise<CaptureDraftInventory | undefined>;
  readSubmissionIntent: Parameters<typeof verifyFrozenGuestCaptureSource>[3]["readSubmissionIntent"];
};
const activeCaptureRecoveryCopies = new Set<string>();

type FrozenOwner = Parameters<ImportReaderFactory>[0];

async function verifyInertCapture(
  database: LocalCaptureDatabase,
  owner: FrozenOwner,
  rawManifest: unknown,
  sourceGeneration: number,
  createReader: ImportReaderFactory,
) {
  const reader = createReader(owner);
  // Enumerating the namespace catches orphan and interrupted replacement files.
  // They are retained in place until their original Source/Task authority is supported.
  async function assertNoAttemptedWork() {
    if ((await reader.inventory()).length !== 0)
      throw Error("GUEST_CAPTURE_SOURCE_RECOVERY_REQUIRED");
  }
  const readOnly = async (): Promise<never> => { throw Error("GUEST_CAPTURE_SOURCE_READ_ONLY"); };
  await assertNoAttemptedWork();
  await verifyFrozenGuestCaptureSource({
    getFirstAsync: database.getFirstAsync.bind(database),
    getAllAsync: database.getAllAsync.bind(database),
    withTransactionAsync: database.withTransactionAsync.bind(database),
    runAsync: readOnly,
  }, {
    sha256: tripCoreSha256Hex,
    newId: () => { throw Error("GUEST_CAPTURE_SOURCE_READ_ONLY"); },
    now: () => { throw Error("GUEST_CAPTURE_SOURCE_READ_ONLY"); },
  }, rawManifest, {
    accountId: owner.accountId,
    generation: sourceGeneration,
    assertFrozen: owner.assertCurrent,
    async readSubmissionIntent(batch) {
      // The complete namespace sweep before and after this read also covers batches with no Trip.
      const tripId = batch.context.tripPrior?.id;
      return tripId ? reader.read({ tripId, batchId: batch.batchId }) : null;
    },
  });
  await assertNoAttemptedWork();
  await owner.assertCurrent();
}

async function listGuestBusinessTables(database: GuestDatabase) {
  const tables = await database.getAllAsync<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name",
  );
  return tables.filter(({ name }) => name !== "schema_migrations" && name !== "sqlite_sequence" && name !== "local_journey_recaps");
}

async function countGuestTableRows(database: GuestDatabase, name: string) {
  const quoted = '"' + name.replaceAll('"', '""') + '"';
  const row = await database.getFirstAsync<{ n: number }>(
    `SELECT count(*) AS n FROM ${quoted}`,
  );
  return row && Number.isSafeInteger(row.n) && row.n >= 0 ? row.n : null;
}

async function isEmptySessionGuestSchema(database: GuestDatabase, version: number) {
  if ([85, 86, 87, 88].includes(version)) {
    // The invitation cache can be recognized for local login without qualifying it for Adoption.
    if (!(await isKnownGuestSqliteSchema(database, 84))) return false;
    const registered = await database.getAllAsync<{ id: number; name: string }>(
      "SELECT id, name FROM schema_migrations WHERE id > 84 ORDER BY id",
    );
    const localCacheMigrations = [
      tripInvitationCacheMigration,
      tripInvitationManagementCacheMigration,
      tripPersonManagementMigration,
      tripCoreDocumentDependencyMigration,
    ].filter(({ id }) => id <= version);
    if (
      registered.length !== localCacheMigrations.length ||
      localCacheMigrations.some(
        ({ id, name }, index) => registered[index]?.id !== id || registered[index]?.name !== name,
      )
    )
      return false;
    const table = await database.getFirstAsync<{ sql: string }>(
      "SELECT sql FROM sqlite_master WHERE type='table' AND name='trip_invitation_sharing_cache'",
    );
    const migration = version === 85 ? tripInvitationCacheMigration : tripInvitationManagementCacheMigration;
    const definition = migration.sql.split(";", 1)[0].trim().replace(
      "CREATE TABLE trip_invitation_sharing_cache_next",
      "CREATE TABLE trip_invitation_sharing_cache",
    );
    const actual = table?.sql.replace(
      'CREATE TABLE "trip_invitation_sharing_cache"',
      "CREATE TABLE trip_invitation_sharing_cache",
    );
    if (actual !== definition) return false;
    if (version < 87) return true;
    const management = await database.getFirstAsync<{ sql: string }>(
      "SELECT sql FROM sqlite_master WHERE type='table' AND name='trip_person_management_context'",
    );
    if (management?.sql !== tripPersonManagementMigration.sql.split(";", 1)[0].trim())
      return false;
    if (version === 87) return true;
    const dependency = await database.getFirstAsync<{ valid: number }>(`
      SELECT 1 AS valid FROM pragma_table_info('trip_core_pending_intents')
      WHERE name='item_dependency_operation_id' AND type='TEXT' AND "notnull"=0 AND pk=0
        AND EXISTS (SELECT 1 FROM sqlite_master WHERE type='trigger'
          AND tbl_name='trip_core_pending_intents' AND name='trip_core_item_dependency_immutable')
    `);
    return dependency?.valid === 1;
  }
  if (version !== 76) return isKnownGuestSqliteSchema(database, version);
  // Migration 76 only changes two Photo75 triggers. This is not Adoption qualification.
  const registered = migrations.filter(({ id }) => id <= 76);
  const png = registered.at(-1);
  if (
    png?.id !== 76 ||
    png.name !== "capture_file_png_photo_decisions" ||
    !(await isKnownGuestSqliteSchema(database, 75))
  )
    return false;
  const applied = await database.getAllAsync<{ id: number; name: string }>(
    "SELECT id, name FROM schema_migrations ORDER BY id",
  );
  if (
    applied.length !== registered.length ||
    registered.some(({ id, name }, index) => {
      const entry = applied[index];
      return entry?.id !== id || entry.name !== name;
    })
  )
    return false;
  const expectedTriggers = png.sql
    .trim()
    .split(/\n(?=CREATE TRIGGER )/)
    .slice(1)
    .map((statement) => statement.trimEnd().replace(/;$/, ""));
  const actualTriggers = await database.getAllAsync<{ sql: string }>(
    "SELECT sql FROM sqlite_master WHERE type='trigger' AND tbl_name='capture_photo_import_decisions' AND name IN ('capture_photo_decision_scope_insert','capture_photo_decision_scope_update') ORDER BY name",
  );
  return (
    expectedTriggers.length === 2 &&
    actualTriggers.length === 2 &&
    expectedTriggers.every((sql, index) => actualTriggers[index]?.sql === sql)
  );
}
export async function preparePublishedGuestSession(
  localId: string,
  targetAccountId: string,
  signal?: AbortSignal,
) {
  const published = await import("./guestPublishedSession");
  return published.preparePublishedGuestSession(localId, targetAccountId, signal);
}
// One process-local fence across openers; publication recovery is a separate durable contract.
const inventoryFreezes = new Map<string, { token: symbol; generation: number }>();
export function hasActiveGuestInventory(localId: string) {
  return inventoryFreezes.has(localId) || hasGuestComposerTarget(localId);
}

export function createGuestLocalWorkspaceOpener(deps: {
  // Read committed state only; never call the startup principal chooser here.
  readPrincipal(): Promise<LaunchIdentity | null>;
  open(name: string): Promise<GuestDatabase>;
  recoveryFiles(localId: string): GuestRecoveryFiles;
  openCaptureRecoveryReadOnly?(name: string): Promise<LocalCaptureDatabase & { closeAsync(): Promise<void> }>;
  submissionReader?: ImportReaderFactory;
  assertNoGuestExternalFiles?(localId: string): Promise<void>;
  readCaptureDraftInventory?: typeof readCaptureDraftInventory;
  adoptCaptureDraftInventory?: typeof adoptCaptureDraftInventory;
  openCaptureTarget?(): Promise<LocalCaptureDatabase>;
  verifyCaptureRecoveryTarget?(scope: { kind: "GUEST"; localId: string; generation: number }, binding: ReturnType<typeof guestCaptureBindingSchema.parse>): Promise<string>;
}) {
  async function submissionReader() {
    return deps.submissionReader ??
      (await import("../repositories/importSubmissionRepository")).createScopedImportSubmissionReader;
  }
  async function withCaptureSourceForPublicationRecovery<T>(
    input: unknown,
    work: (source: PublishedCaptureSource) => Promise<T>,
  ) {
    const binding = guestCaptureBindingSchema.parse(input);
    const { sourceGuestLocalId: localId } = binding;
    const generation = getAccountGeneration();
    async function assertCurrent() {
      assertAccountRequestGeneration({ accountId: localId, generation });
      const guest = await deps.readPrincipal();
      if (guest?.kind !== "GUEST" || guest.localId !== localId)
        throw Error("GUEST_LOCAL_SCOPE_CHANGED");
      assertAccountRequestGeneration({ accountId: localId, generation });
    }
    const scope = { kind: "GUEST" as const, localId, generation };
    const files = deps.recoveryFiles(localId);
    const checkpoint = createGuestCaptureAdoptionCheckpoint({ binding, files, assertCurrent });
    // Check the original durable request before even opening the SQLite file.
    await assertCurrent();
    const marker = await files.read(binding.adoptionId, "publish-requested");
    if (marker === null || !await checkpoint.publicationRequest())
      throw Error("GUEST_CAPTURE_PUBLICATION_REQUIRED");
    const rawPreparation = await files.read(binding.adoptionId, "prepared");
    const { preparation } = await checkpoint.read();
    const { manifest, projection } = await readGuestCapturePreparation(preparation);
    const source = guestTripP1ProjectionV2Schema.parse(projection);
    const captured = guestCaptureHandoffSchema.parse(manifest);
    if (captured.sourceGuestLocalId !== localId ||
        captured.targetAccountId !== binding.targetAccountId ||
        captured.adoptionId !== binding.adoptionId)
      throw Error("GUEST_CAPTURE_SOURCE_SCOPE");
    const open = deps.openCaptureRecoveryReadOnly;
    if (!open) throw Error("GUEST_CAPTURE_SOURCE_READ_ONLY_UNAVAILABLE");
    const targetAccount = deps.verifyCaptureRecoveryTarget
      ? () => deps.verifyCaptureRecoveryTarget!(scope, binding)
      : (await import("./guestAdoptionTransport")).createGuestAdoptionTransport(scope, binding).targetReads.account;
    async function verifyTarget() {
      if (await targetAccount() !== binding.targetAccountId) throw Error("GUEST_CAPTURE_RECOVERY_TARGET_MISMATCH");
    }
    await verifyTarget();
    const createReader = await submissionReader();
    let copy: Awaited<ReturnType<NonNullable<typeof deps.openCaptureRecoveryReadOnly>>> | undefined;
    let reserved = false;
    let active = true;
    const guard = async () => {
      await assertCurrent();
      if (!active) throw Error("GUEST_CAPTURE_PUBLICATION_MISMATCH");
    };
    const check = async () => {
      await guard();
      if (await files.read(binding.adoptionId, "publish-requested") !== marker ||
          await files.read(binding.adoptionId, "prepared") !== rawPreparation)
        throw Error("GUEST_CAPTURE_PUBLICATION_MISMATCH");
      await guard();
    };
    const reader = createReader({ accountId: localId, generation, assertCurrent: check });
    try {
      const database = await withAccountApplyGate(async () => {
        await check();
        // Native's scratch path is per Guest. Keep a single owner until it is closed.
        if (activeCaptureRecoveryCopies.has(localId)) throw Error("GUEST_CAPTURE_RECOVERY_IN_PROGRESS");
        activeCaptureRecoveryCopies.add(localId);
        reserved = true;
        copy = await open(`otr-guest-${localId}.db`);
        if (source.registrySha256 !== captured.registryQualificationSha256 ||
            source.registrySha256 !== await readGuestCaptureRegistry(copy, source.sqliteVersion))
          throw Error("GUEST_CAPTURE_SCHEMA_UNSUPPORTED");
        // Stored generation identifies the old manifest. The guard checks today's process generation.
        await verifyInertCapture(copy, { accountId: localId, generation, assertCurrent: check },
          captured, captured.sourceGeneration, createReader);
        const handle = copy;
        return {
          async getFirstAsync<T>(sql: string, ...params: SQLiteBindValue[] | [SQLiteBindParams]) {
            await guard();
            const row = await handle.getFirstAsync<T>(sql, ...(params as SQLiteBindValue[]));
            await guard();
            return row;
          },
          async getAllAsync<T>(sql: string, ...params: SQLiteBindValue[] | [SQLiteBindParams]) {
            await guard();
            const rows = await handle.getAllAsync<T>(sql, ...(params as SQLiteBindValue[]));
            await guard();
            return rows;
          },
          async runAsync(): Promise<never> { throw Error("GUEST_CAPTURE_SOURCE_READ_ONLY"); },
          async withTransactionAsync(task: () => Promise<void>) {
            await check();
            await handle.withTransactionAsync(task);
            await check();
          },
        };
      });
      await verifyTarget();
      const result = await work({
        database, preparation, scope, files, assertCurrent: check,
        async assertFilesCurrent() {
          await check();
          if (!deps.assertNoGuestExternalFiles) throw Error("GUEST_CAPTURE_FILE_CENSUS_UNAVAILABLE");
          await deps.assertNoGuestExternalFiles(localId);
          const composer = await deps.readCaptureDraftInventory?.({ accountId: localId, generation, assertCurrent: check });
          if ((await reader.inventory()).length !== 0)
            throw Error("GUEST_CAPTURE_SOURCE_RECOVERY_REQUIRED");
          await check();
          return composer;
        },
        async readSubmissionIntent(batch) {
          const tripId = batch.context.tripPrior?.id;
          await check();
          return tripId ? reader.read({ batchId: batch.batchId, tripId }) : null;
        },
      });
      await check();
      await verifyTarget();
      return result;
    } finally {
      active = false;
      try { await copy?.closeAsync(); }
      finally { if (reserved) activeCaptureRecoveryCopies.delete(localId); }
    }
  }
  function verifyCaptureSourceForPublicationRecovery(input: unknown) {
    return withCaptureSourceForPublicationRecovery(input, async ({ preparation }) => preparation);
  }
  const databases = new Map<
    string,
    ReturnType<typeof createMigratedDatabaseOpener<GuestDatabase>>
  >();
  async function openGuestLocalWorkspace() {
    const generation = getAccountGeneration();
    const principal = await deps.readPrincipal();
    if (principal?.kind !== "GUEST") throw new Error("GUEST_LOCAL_SCOPE_REQUIRED");
    const localId = coreUuid.parse(principal.localId);
    const scope = Object.freeze({ kind: "GUEST" as const, localId, generation });
    async function localOwner() {
      assertAccountRequestGeneration({ accountId: localId, generation });
      const current = await deps.readPrincipal();
      if (current?.kind !== "GUEST" || current.localId !== localId)
        throw new Error("GUEST_LOCAL_SCOPE_CHANGED");
      assertAccountRequestGeneration({ accountId: localId, generation });
      return localId;
    }
    await localOwner();
    const recovery = createGuestAdoptionRecovery({
      scope,
      files: deps.recoveryFiles(localId),
      assertGuest: async () => {
        await localOwner();
      },
    });
    await recovery.inspectPublicationRequests();
    await localOwner();
    // Do not migrate or open the original dataset while server publication status is unknown.
    assertGuestPublicationNotRequested(localId);
    let open = databases.get(localId);
    if (!open) {
      open = createMigratedDatabaseOpener(
        () => deps.open(`otr-guest-${localId}.db`),
        async (database) => {
          await runMigrations(database);
          serializeDatabaseTransactions(database);
          // A retained composer binding blocks writes while Guest reads remain available.
          const run = database.runAsync.bind(database);
          const guardedRun = (...args: Parameters<GuestDatabase["runAsync"]>) => {
            if (hasGuestComposerTarget(localId)) return Promise.reject(Error("GUEST_INVENTORY_FROZEN"));
            return run(...args);
          };
          database.runAsync = guardedRun as GuestDatabase["runAsync"];
        },
      );
      databases.set(localId, open);
    }
    const database = await withAccountApplyGate(async () => {
      await localOwner();
      assertGuestPublicationNotRequested(localId);
      const database = await open();
      await localOwner();
      assertGuestPublicationNotRequested(localId);
      const prior = inventoryFreezes.get(localId);
      // Only a newly verified current Guest scope may discard an obsolete inventory lease.
      if (prior && prior.generation !== generation && !hasGuestPublicationHold(localId))
        inventoryFreezes.delete(localId);
      return database;
    });
    async function repositoryOwner() {
      assertGuestPublicationNotRequested(localId);
      if (inventoryFreezes.has(localId)) throw Error("GUEST_INVENTORY_FROZEN");
      const owner = await localOwner();
      assertGuestPublicationNotRequested(localId);
      if (inventoryFreezes.has(localId)) throw Error("GUEST_INVENTORY_FROZEN");
      return owner;
    }
    const profile = createPrivateProfileLocalStore(database, async () => {
      const owner = await localOwner();
      assertGuestPublicationNotRequested(owner);
      await readGuestPrivateProfile(database, owner);
      return owner;
    }, undefined, repositoryOwner);
    const readCensus = createGuestDatasetCensus(database, localOwner, scope);
    const readCaptureInventory = createGuestCaptureInventory(database, localOwner, scope);
    const core = createTripCoreV2Repository(database, repositoryOwner, tripCoreSha256Hex);
    // A Guest has no Account profile name; explicit local creator input stays local.
    const repository = createTripRepository(
      database,
      repositoryOwner,
      core,
      undefined,
      async () => "",
    );
    const localManual = createTripLocalManualReader(database, repositoryOwner, core);
    const currency = createGuestTripCurrencyRepository(database, repositoryOwner);
    const ledger = createLedgerReportingRepository(database, repositoryOwner);
    const trips = {
      createTrip: repository.createTrip,
      getTrip: repository.getTrip,
      listTrips: repository.listTrips,
      async deleteLocalTrip(tripId: string) {
        coreUuid.parse(tripId);
        const context = { accountId: localId, tripId, generation };
        await withAccountApplyGate(async () => {
          await repositoryOwner();
          await database.withTransactionAsync(async () => {
            const creator = await requireLocalTripPersonCreator(
              database, context, repositoryOwner,
            );
            if (creator.acceptedAt !== null)
              throw Error("GUEST_TRIP_DELETE_LOCAL_CREATOR_REQUIRED");
            await database.runAsync(
              `INSERT INTO trip_deletion_tombstones(account_id,trip_id,deleted_at)
               VALUES(?,?,?) ON CONFLICT(account_id,trip_id) DO NOTHING`,
              localId, tripId, new Date().toISOString(),
            );
            await repositoryOwner();
          });
        });
      },
      canUpdateMetadata: repository.canUpdateMetadata,
      readMetadataEditBase: repository.readMetadataEditBase,
      readDeferredMetadataEditBase: repository.readDeferredMetadataEditBase,
      deferMetadataUpdate: (
        input: Parameters<typeof repository.deferMetadataUpdate>[0],
      ) => {
        if (input.cover !== undefined)
          throw new Error("GUEST_PHOTO_STORAGE_NOT_AVAILABLE");
        return repository.deferMetadataUpdate(input);
      },
      updateMetadata: (...args: Parameters<typeof repository.updateMetadata>) => {
        if (args[1] !== undefined) throw new Error("GUEST_PHOTO_STORAGE_NOT_AVAILABLE");
        return repository.updateMetadata(...args);
      },
      selectBuiltInCover: repository.selectBuiltInCover,
    };
    return Object.freeze({
      kind: "GUEST_LOCAL" as const,
      scope,
      syncAllowed: false as const,
      profile: { read: profile.read, saveDraft: profile.saveDraft },
      readCensus,
      readCaptureInventory,
      capture(dependencies: LocalCaptureDependencies) {
        return {
          getActiveUserId: repositoryOwner,
          repository: createCaptureSubmissionRepository(database, repositoryOwner, dependencies),
          originals: createLocalCaptureInboxRepository(database, repositoryOwner, dependencies),
        };
      },
      inspectPublicationRequests: recovery.inspectPublicationRequests,
      // The private install path accepts an empty workspace or only unassigned, inert Capture.
      async prepareEmptySessionInstall(target?: PrepareLocalGuestTarget): Promise<EmptyGuestSessionPreparation> {
        const frozen = await withAccountApplyGate(async () => {
          await localOwner();
          assertGuestPublicationNotRequested(localId);
          if (inventoryFreezes.has(localId)) throw Error("GUEST_INVENTORY_FREEZE_ACTIVE");
          const tripDrafts = guestTripDraftInventory.freezeEmpty();
          let p1Drafts: ReturnType<typeof guestP1DraftInventory.freezeEmpty> | undefined;
          const token = Symbol("Empty Guest Session install");
          let released = false;
          const release = () => {
            if (released) return;
            released = true;
            p1Drafts?.release();
            tripDrafts.release();
            if (inventoryFreezes.get(localId)?.token === token)
              inventoryFreezes.delete(localId);
          };
          async function assertFrozen(lease?: AccountTransitionLease) {
            if (released || inventoryFreezes.get(localId)?.token !== token)
              throw Error("GUEST_LOCAL_SCOPE_CHANGED");
            if (!lease) {
              await localOwner();
            } else {
              assertAccountTransitionLease(lease);
              if (lease.generation !== generation + 1)
                throw Error("GUEST_LOCAL_SCOPE_CHANGED");
              const principal = await deps.readPrincipal();
              if (principal?.kind !== "GUEST" || principal.localId !== localId)
                throw Error("GUEST_LOCAL_SCOPE_CHANGED");
              assertAccountTransitionLease(lease);
            }
            if (released || inventoryFreezes.get(localId)?.token !== token)
              throw Error("GUEST_LOCAL_SCOPE_CHANGED");
          }
          async function assertLocalOnly(lease?: AccountTransitionLease) {
            await assertFrozen(lease);
            tripDrafts.assertCurrent();
            p1Drafts?.assertCurrent();
            assertGuestPublicationNotRequested(localId);
            if ((await deps.recoveryFiles(localId).listAttempts()).length !== 0)
              throw Error("GUEST_ADOPTION_PREFLIGHT_REQUIRED");
            const createReader = await submissionReader();
            const intents = await createReader({
              accountId: localId,
              generation,
              assertCurrent: () => assertFrozen(lease),
            }).inventory();
            if (intents.length) throw Error("GUEST_ADOPTION_PREFLIGHT_REQUIRED");
            let savedCapture = false;
            let profile: Awaited<ReturnType<typeof readGuestPrivateProfile>> = null;
            await database.withTransactionAsync(async () => {
              const version = await getSchemaVersion(database);
              if (!(await isEmptySessionGuestSchema(database, version)))
                throw Error("GUEST_ADOPTION_PREFLIGHT_REQUIRED");
              for (const { name } of await listGuestBusinessTables(database)) {
                if ((await countGuestTableRows(database, name)) === 0) continue;
                if (name === "account_private_profile_local") {
                  if (!target || !deps.openCaptureTarget) throw Error("GUEST_ADOPTION_PREFLIGHT_REQUIRED");
                  try { profile = await readGuestPrivateProfile(database, localId); }
                  catch { throw Error("GUEST_ADOPTION_PREFLIGHT_REQUIRED"); }
                  continue;
                }
                if (!target || !deps.openCaptureTarget || !inertCaptureTables.has(name))
                  throw Error("GUEST_ADOPTION_PREFLIGHT_REQUIRED");
                savedCapture = true;
              }
            });
            tripDrafts.assertCurrent();
            p1Drafts?.assertCurrent();
            return { savedCapture, profile };
          }
          try {
            p1Drafts = guestP1DraftInventory.freezeEmpty();
            inventoryFreezes.set(localId, { token, generation });
            const { savedCapture, profile } = await assertLocalOnly();
            await localOwner();
            return {
              release, assertFrozen, savedCapture, profile,
              async qualify(lease: AccountTransitionLease) {
                async function assertCurrent() {
                  if (canonicalGuestCapture(await assertLocalOnly(lease)) !== canonicalGuestCapture({ savedCapture, profile }))
                    throw Error("GUEST_CAPTURE_WORKSPACE_CHANGED");
                  assertGuestPublicationNotRequested(localId);
                  await assertFrozen(lease);
                }
                await assertCurrent();
                return { assertCurrent };
              },
            };
          } catch (error) {
            release();
            throw error;
          }
        });
        try {
          await deps.assertNoGuestExternalFiles?.(localId);
          const inventory = await deps.readCaptureDraftInventory?.({
            accountId: localId, generation, assertCurrent: frozen.assertFrozen,
          });
          assertGuestCaptureComposerTrips(inventory, []);
          const composerSha = await guestCaptureComposerSha256(inventory, scope, 0);
          let captureCensus: { inventorySha256: string; sqliteVersion: number } | undefined;
          if (frozen.savedCapture) {
            if (!deps.assertNoGuestExternalFiles || !deps.readCaptureDraftInventory)
              throw Error("GUEST_ADOPTION_PREFLIGHT_REQUIRED");
            const capture = await readCaptureInventory();
            if (capture.status !== "CAPTURE_COMPLETE") throw Error("GUEST_CAPTURE_WORKSPACE_UNSUPPORTED");
            const census = await readCensus({
              sourceGuestLocalId: localId, generation,
              files: { status: "COMPLETE", entries: capture.entries.map(({ id, sha256, bytes }) => ({ id, sha256, bytes })) },
              liveDrafts: { status: "COMPLETE", entries: [] },
            }, "INERT_CAPTURE", composerSha);
            if (!census.readyForServerPreflight || !census.inventorySha256 || census.tripIds.length ||
                census.tables.some(({ name, rows }) => rows && !inertCaptureTables.has(name) &&
                  name !== "schema_migrations" && name !== "sqlite_sequence" && name !== "account_private_profile_local"))
              throw Error("GUEST_CAPTURE_WORKSPACE_UNSUPPORTED");
            captureCensus = { inventorySha256: census.inventorySha256, sqliteVersion: census.sqliteVersion };
          }
          const captureSha = captureCensus?.inventorySha256 ?? composerSha;
          const inventorySha256 = frozen.profile && !captureCensus
            ? await guestCaptureDigest(canonicalGuestCapture({ captureSha: captureSha ?? null, profile: frozen.profile }))
            : captureSha;
          if (inventorySha256) {
            if (!target || (composerSha && (!inventory || !deps.adoptCaptureDraftInventory)))
              throw Error("GUEST_ADOPTION_PREFLIGHT_REQUIRED");
            const createReader = await submissionReader();
            const savedCensus = captureCensus;
            const source = { accountId: localId, generation, assertCurrent: frozen.assertFrozen };
            let manifest: Awaited<ReturnType<typeof buildGuestCaptureManifest>> | undefined;
            const reservation = await target.reserveComposer(inventorySha256, savedCensus
              ? async adoptionId => {
                async function assertNoSubmissionFiles() {
                  if ((await createReader(source).inventory()).length)
                    throw Error("GUEST_CAPTURE_SOURCE_RECOVERY_REQUIRED");
                  const latest = await deps.readCaptureDraftInventory?.(source);
                  if (await guestCaptureComposerSha256(latest, scope, 0) !== composerSha)
                    throw Error("GUEST_CAPTURE_WORKSPACE_CHANGED");
                }
                const binding = { sourceGuestLocalId: localId, targetAccountId: target.accountId, adoptionId };
                const registrySha256 = await readGuestCaptureRegistry(database, savedCensus.sqliteVersion);
                const sourceSha = await guestCaptureDigest(canonicalGuestCapture({
                  kind: "LOCAL_CAPTURE_CUSTODY", ...binding, inventorySha256,
                }));
                manifest = await buildGuestCaptureManifest(database, { ...source, assertNoSubmissionFiles },
                  { ...binding, ...savedCensus, registrySha256, trips: [] }, sourceSha);
                await verifyInertCapture(database, source, manifest, generation, createReader);
              } : undefined);
            const binding = { sourceGuestLocalId: localId, targetAccountId: target.accountId, adoptionId: reservation.operationId };
            const context = { accountId: target.accountId, generation, tripId: "" };
            const current = async () => {
              await frozen.assertFrozen();
              await reservation.assertCurrent();
              await frozen.assertFrozen();
            };
            const account = async () => {
              await current();
              return target.accountId;
            };
            if (savedCensus) {
              if (!manifest || !deps.openCaptureTarget) throw Error("GUEST_ADOPTION_PREFLIGHT_REQUIRED");
              const accountDatabase = await deps.openCaptureTarget();
              const targetReader = createReader({ ...context, assertCurrent: current });
              await restoreStandaloneGuestCapture({
                database: accountDatabase, context, getAccountId: account, assertCurrent: current,
                storage: {
                  sha256: tripCoreSha256Hex,
                  newId() { throw Error("GUEST_CAPTURE_RECOVERY_FIXED_ID_REQUIRED"); },
                  now() { throw Error("GUEST_CAPTURE_RECOVERY_ORIGINAL_TIMESTAMP_REQUIRED"); },
                },
                async sourceBytes(payloadId) {
                  const row = await database.getFirstAsync<{ bytes: Uint8Array }>(
                    "SELECT bytes FROM local_capture_payloads WHERE account_id=? AND id=?", localId, payloadId);
                  if (!(row?.bytes instanceof Uint8Array)) throw Error("GUEST_CAPTURE_ORIGINAL_MISSING");
                  return row.bytes;
                },
                async readSubmissionIntent(batch) {
                  return (await targetReader.inventory()).find(entry => entry.batchId === batch.batchId)?.record ?? null;
                },
              }, manifest);
            }
            if (frozen.profile && deps.openCaptureTarget) {
              const accountDatabase = await deps.openCaptureTarget();
              await seedAdoptedPrivateProfile(accountDatabase, target.accountId, frozen.profile, current);
            }
            if (composerSha && inventory && deps.adoptCaptureDraftInventory) {
              await deps.adoptCaptureDraftInventory(inventory, {
                binding, context, account, assertSourceGuest: current,
                async assertSourceAuthorized(proof) {
                  await current();
                  if (await guestCaptureComposerSha256(proof, scope, 0) !== composerSha)
                    throw Error("GUEST_CAPTURE_WORKSPACE_CHANGED");
                },
                async assertTripReadable() { throw Error("GUEST_CAPTURE_COMPOSER_TRIP_SCOPE"); },
              });
            }
            await current();
          }
          return { release: frozen.release, qualify: frozen.qualify };
        } catch (error) {
          frozen.release();
          throw error;
        }
      },
      async freezeForInventory() {
        return withAccountApplyGate(async () => {
          await localOwner();
          if (hasActiveGuestInventory(localId)) throw Error("GUEST_INVENTORY_FREEZE_ACTIVE");
          const token = Symbol("Guest inventory freeze");
          inventoryFreezes.set(localId, { token, generation });
          let released = false;
          async function assertCurrent() {
            await localOwner();
            if (released || inventoryFreezes.get(localId)?.token !== token)
              throw Error("GUEST_INVENTORY_FREEZE_RELEASED");
          }
          return Object.freeze({
            schemaId: "otr.auth.guest-inventory-freeze/1" as const,
            scope,
            assertCurrent,
            async readCensus(external?: Parameters<typeof readCensus>[0]) {
              const snapshot =
                external === undefined
                  ? undefined
                  : guestExternalInventorySchema.parse(external);
              await assertCurrent();
              const result = await readCensus(snapshot);
              await assertCurrent();
              return result;
            },
            readTripP1Source() {
              return readGuestTripP1Source({
                database,
                scope,
                owner: localOwner,
                assertCurrent,
                readCensus,
                readCaptureInventory,
              });
            },
            readRegisteredFileQualification() {
              return readGuestRegisteredFileQualification({
                scope,
                assertCurrent,
                readCensus,
                readCaptureInventory,
              });
            },
            async readSubmissionInventory() {
              const createReader = await submissionReader();
              return withAccountApplyGate(() => createReader({
                accountId: localId, generation, assertCurrent,
              }).inventory());
            },
            async prepareInertCapture(
              target: Parameters<typeof prepareGuestInertCapture>[1],
              drafts: Parameters<typeof prepareGuestInertCapture>[2],
              originalPreparation?: Parameters<typeof prepareGuestInertCapture>[3],
            ) {
              const checkFiles = deps.assertNoGuestExternalFiles;
              if (!checkFiles) throw Error("GUEST_CAPTURE_FILE_CENSUS_UNAVAILABLE");
              const createReader = await submissionReader();
              const reader = createReader({ accountId: localId, generation, assertCurrent });
              const assertBeforePublication = async () => {
                await assertCurrent();
                assertGuestPublicationNotRequested(localId);
              };
              return prepareGuestInertCapture({
                database, scope, owner: localOwner, assertCurrent: assertBeforePublication,
                readCensus, readCaptureInventory,
                async readExternalFiles() {
                  await assertCurrent();
                  await checkFiles(localId);
                  const composer = await deps.readCaptureDraftInventory?.({ accountId: localId, generation, assertCurrent });
                  if ((await reader.inventory()).length !== 0)
                    throw Error("GUEST_CAPTURE_SOURCE_RECOVERY_REQUIRED");
                  await assertCurrent();
                  return composer;
                },
              }, target, drafts, originalPreparation);
            },
            async buildCaptureManifest(projection: unknown) {
              const createReader = await submissionReader();
              const owner = { accountId: localId, generation, assertCurrent };
              const reader = createReader(owner);
              return withAccountApplyGate(() => buildFrozenGuestCaptureManifest(database, {
                ...owner,
                async assertNoSubmissionFiles() {
                  if ((await reader.inventory()).length !== 0)
                    throw Error("GUEST_CAPTURE_SOURCE_RECOVERY_REQUIRED");
                },
              }, projection));
            },
            async verifyCaptureSource(manifest: unknown) {
              const createReader = await submissionReader();
              await withAccountApplyGate(() => verifyInertCapture(
                database, { accountId: localId, generation, assertCurrent },
                manifest, generation, createReader,
              ));
            },
            async readCaptureInventory() {
              await assertCurrent();
              const result = await readCaptureInventory();
              await assertCurrent();
              return result;
            },
            // Internal UI resumes only; never network or business writes under this gate.
            async release(resumeEditors?: () => Promise<void>) {
              return withAccountApplyGate(async () => {
                if (released) return false;
                await assertCurrent();
                assertGuestPublicationNotRequested(localId);
                let resumeError: unknown;
                try {
                  await resumeEditors?.();
                } catch (error) {
                  resumeError = error;
                }
                await assertCurrent();
                assertGuestPublicationNotRequested(localId);
                released = true;
                inventoryFreezes.delete(localId);
                if (resumeError) throw resumeError;
                return true;
              });
            },
          });
        });
      },
      trips,
      journeyRecap: createJourneyRecapStore(database, repositoryOwner),
      journeySnapshot: createTripJourneySnapshotReader(core, trips.getTrip, repositoryOwner, localManual),
      preparation: createTripPreparationReader(
        core,
        async (tripId) => {
          const local = await trips.getTrip(tripId);
          return local ? { ...local, canPlan: await trips.canUpdateMetadata(tripId) } : null;
        },
        repositoryOwner,
        localManual,
      ),
      currency,
      async readLedger(tripId: string) {
        // The Guest workspace has a local Ledger actor, bound to the creator Person.
        const setup = await currency.readSetup(tripId);
        if (setup.members.state !== "AVAILABLE" || setup.currency.state !== "AVAILABLE")
          throw Error("GUEST_LEDGER_CONTEXT_REQUIRED");
        const actor = await ledger.getActorContext(tripId);
        const owner = setup.members.people.find((person) => person.isCurrentActor);
        if (!actor?.memberId || owner?.personId !== actor.memberId)
          throw Error("GUEST_LEDGER_CONTEXT_REQUIRED");
        const expenses = await ledger.listExpenses(
          { journeyId: tripId, memberId: actor.memberId, scope: "GROUP", order: "UPDATED" },
          12,
        );
        await repositoryOwner();
        return { currency: setup.currency.code, people: setup.members.people, expenses };
      },
      photos: createTripPhotoRepository(database, repositoryOwner),
      personalCover: createTripPersonalCoverRepository(database, repositoryOwner),
      itemDelete: createTripItemDeleteRepository(database, repositoryOwner, core),
      plan: createManualPlanRepository(database, repositoryOwner, core),
      stay: createManualStayRepository(database, repositoryOwner, core),
      rental: createManualRentalRepository(database, repositoryOwner, core),
      transport: createManualTransportRepository(database, repositoryOwner, core),
      activity: createManualActivityRepository(database, repositoryOwner, core),
      flight: createLocalManualFlightRepository(core, repositoryOwner, createUuid, {
        database,
        scope: (accountId) => accountId === localId
          ? { accountId, newTripsFrom: new Date(0).toISOString(), journeyEnabled: false, allowLegacyGuestParent: true }
          : null,
      }),
      days: createTripDayFeedReader({
        account: localOwner,
        localManual,
        projection: async () => null,
        candidates: async () =>
          (await trips.listTrips()).map((trip) => ({
            journeyId: trip.id,
            title: trip.name,
          })),
        services: async () => ({}),
      }),
    });
  }

  // Observe only this opener's existing initialization; never create/recover a workspace.
  async function readInitializedGuestOwner(): Promise<
    Pick<Awaited<ReturnType<typeof openGuestLocalWorkspace>>,
      "scope" | "readCensus" | "readCaptureInventory"> & {
        readEmptySessionInstallMetadata(): Promise<EmptySessionInstallMetadata>;
      }
  > {
    const generation = getAccountGeneration();
    const principal = await deps.readPrincipal();
    if (principal?.kind !== "GUEST") throw new Error("GUEST_LOCAL_SCOPE_REQUIRED");
    const localId = coreUuid.parse(principal.localId);
    const scope = Object.freeze({ kind: "GUEST" as const, localId, generation });
    async function localOwner() {
      assertAccountRequestGeneration({ accountId: localId, generation });
      const current = await deps.readPrincipal();
      if (current?.kind !== "GUEST" || current.localId !== localId)
        throw new Error("GUEST_LOCAL_SCOPE_CHANGED");
      assertAccountRequestGeneration({ accountId: localId, generation });
      assertGuestPublicationNotRequested(localId);
      if (inventoryFreezes.has(localId)) throw Error("GUEST_INVENTORY_FROZEN");
      return localId;
    }
    await localOwner();
    const existing = databases.get(localId);
    if (!existing) throw new Error("DATABASE_NOT_INITIALIZED");
    const database = await existing.readInitialized();
    await localOwner();
    return Object.freeze({
      scope,
      readCensus: createGuestDatasetCensus(database, localOwner, scope),
      readCaptureInventory: createGuestCaptureInventory(database, localOwner, scope),
      async readEmptySessionInstallMetadata() {
        await localOwner();
        let metadata!: EmptySessionInstallMetadata;
        await database.withTransactionAsync(async () => {
          const sqliteVersion = await getSchemaVersion(database);
          const knownLayout = await isEmptySessionGuestSchema(database, sqliteVersion);
          const tables = await listGuestBusinessTables(database);
          let anyNonempty = false;
          let inboxRows: number | undefined;
          let payloadRows: number | undefined;
          for (const { name } of tables) {
            const count = await countGuestTableRows(database, name);
            if (count === null) throw Error("GUEST_EMPTY_SESSION_COUNT_UNAVAILABLE");
            if (count > 0) anyNonempty = true;
            if (name === "local_capture_inbox") inboxRows = count;
            if (name === "local_capture_payloads") payloadRows = count;
          }
          const capture =
            inboxRows === undefined || payloadRows === undefined
              ? ({ status: "UNKNOWN" } as const)
              : ({ status: "COUNTED", inboxRows, payloadRows } as const);
          metadata = Object.freeze({
            sqliteVersion,
            knownLayout,
            nonBookkeepingTableCount: tables.length,
            anyNonempty,
            capture: Object.freeze(capture),
          });
        });
        await localOwner();
        return metadata;
      },
    });
  }
  return Object.assign(openGuestLocalWorkspace, { readInitializedGuestOwner, verifyCaptureSourceForPublicationRecovery,
    withCaptureSourceForPublicationRecovery });
}

export type GuestLocalWorkspace = Awaited<
  ReturnType<ReturnType<typeof createGuestLocalWorkspaceOpener>>
>;

export const openGuestLocalWorkspace = createGuestLocalWorkspaceOpener({
  readPrincipal: requireCommittedGuestPrincipal,
  recoveryFiles: createGuestRecoveryFiles,
  async openCaptureTarget() {
    return (await import("../db/database")).openDatabase();
  },
  async adoptCaptureDraftInventory(...args) {
    return (await import("../repositories/captureDraftRepository")).adoptCaptureDraftInventory(...args);
  },
  async readCaptureDraftInventory(scope) {
    return (await import("../repositories/captureDraftRepository")).readCaptureDraftInventory(scope);
  },
  async assertNoGuestExternalFiles(localId) {
    const { Directory, Paths } = await import("expo-file-system");
    const roots = new Directory(Paths.document).list();
    // Existing per-account producers. Originals supported here are in Guest SQLite.
    // Never inspect other accounts or treat an unreadable scope as empty.
    for (const name of ["trip-photos", "ledger-receipt-drafts"]) {
      const root = roots.find((entry) => entry.name === name);
      if (!root) continue;
      if (!(root instanceof Directory)) throw Error("GUEST_CAPTURE_FILE_CENSUS_UNAVAILABLE");
      const account = root.list().find((entry) => entry.name === localId);
      if (account && (!(account instanceof Directory) || account.list().length > 0))
        throw Error("GUEST_CAPTURE_EXTERNAL_FILES_REQUIRE_RESTORE");
    }
  },
  async openCaptureRecoveryReadOnly(name) {
    const [SQLite, { Directory, File, FileMode, Paths }] = await Promise.all([
      import("expo-sqlite"),
      import("expo-file-system"),
    ]);
    const directory = new Directory(SQLite.defaultDatabaseDirectory);
    const scratch = new Directory(Paths.cache, "guest-publication-sqlite-check", name);
    const original = (file: string) => new File(directory, file);
    const copy = (file: string) => new File(scratch, file);
    const discard = () => { if (scratch.exists) scratch.delete(); };
    const fingerprint = (file: InstanceType<typeof File>) => {
      // Expo hashes in chunks. This checks snapshot stability; original payload
      // integrity still uses the existing manifest SHA-256 verification.
      const digest = file.md5;
      const size = file.size;
      if (!digest || size === null) throw Error("GUEST_CAPTURE_SOURCE_SQLITE_UNREADABLE");
      return `${size}:${digest}`;
    };
    // Reclaim the same Guest's private scratch after an interrupted process.
    discard();
    try {
      scratch.create({ intermediates: true });
      if ((original(name).size ?? 0) < 100)
        throw Error("GUEST_CAPTURE_SOURCE_SQLITE_UNREADABLE");
      await copyFrozenGuestSqlite(name, {
        listSource: () => directory.list().map((entry) => entry.name),
        sourceFingerprint: file => fingerprint(original(file)),
        copy: file => original(file).copy(copy(file)),
        copyFingerprint: file => fingerprint(copy(file)),
        readCopiedJournalTail(file) {
          const handle = copy(file).open(FileMode.ReadOnly);
          try {
            const size = handle.size;
            if (size === null) throw Error("GUEST_CAPTURE_SOURCE_SQLITE_UNREADABLE");
            if (size < 16) return new Uint8Array();
            handle.offset = size - 8;
            const tail = handle.readBytes(8);
            if (tail.length !== 8) throw Error("GUEST_CAPTURE_SOURCE_SQLITE_UNREADABLE");
            return tail;
          } finally { handle.close(); }
        },
      });
      const database = await SQLite.openDatabaseAsync(name, { useNewConnection: true }, scratch.uri);
      try {
        await database.execAsync("PRAGMA query_only=ON");
      } catch (error) {
        await database.closeAsync();
        throw error;
      }
      return {
        getFirstAsync: database.getFirstAsync.bind(database),
        getAllAsync: database.getAllAsync.bind(database),
        runAsync: database.runAsync.bind(database),
        withTransactionAsync: database.withTransactionAsync.bind(database),
        async closeAsync() {
          try { await database.closeAsync(); } finally { discard(); }
        },
      };
    } catch (error) {
      discard();
      throw error;
    }
  },
  async open(name) {
    // Defer Native module evaluation for headless repository tests.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const SQLite = require("expo-sqlite") as typeof import("expo-sqlite");
    return SQLite.openDatabaseAsync(name);
  },
});

// Same process-local owner/map as normal opening; no new opener or database.
export const readInitializedGuestOwner =
  openGuestLocalWorkspace.readInitializedGuestOwner;

export const verifyGuestCaptureSourceForPublicationRecovery =
  openGuestLocalWorkspace.verifyCaptureSourceForPublicationRecovery;

export const withGuestCaptureSourceForPublicationRecovery = openGuestLocalWorkspace.withCaptureSourceForPublicationRecovery;
