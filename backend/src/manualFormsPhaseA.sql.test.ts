import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it, vi } from "vitest";
import { createCoreV2Transport } from "../../src/data/api/tripCoreV2Transport";
import { migrations } from "../../src/data/db/migrations";
import { serializeDatabaseTransactions } from "../../src/data/db/databaseConnection";
import {
  createTripCoreV2Repository,
  type CoreDatabase,
} from "../../src/data/repositories/tripCoreV2Repository";
import { readManualFormDocuments } from "../../src/data/repositories/manualFormDocuments";
import { requireActiveUserId } from "../../src/data/auth/authRepository";
import { getAccountGeneration } from "../../src/data/auth/accountGeneration";
import { readInitializedDatabase } from "../../src/data/db/database";
import { createTripRepository } from "../../src/data/repositories/tripRepository";
import { createLocalManualFlightRepository } from "../../src/data/repositories/localManualFlightRepository";
import { createManualStayRepository } from "../../src/data/repositories/manualStayRepository";
import { createManualRentalRepository } from "../../src/data/repositories/manualRentalRepository";
import { createManualTransportRepository } from "../../src/data/repositories/manualTransportRepository";
import { createSyncOperationRepository } from "../../src/data/sync/syncOperationRepository";
import {
  createCoreV2SyncCoordinator,
  createCoreV2SyncWorker,
} from "../../src/data/sync/tripCoreV2SyncWorker";
import { coreHttpBoundary } from "./tripCoreV2Http";
import { createCorePgStorage, readCorePgOperation } from "./tripCoreV2PgStorage";
import { createCorePgReader } from "./tripCoreV2PgRead";
import { normalP2SparseCommands } from "./tripNormalP1Policy";
import { session } from "./__fixtures__/tripCoreV2Sql";

vi.mock("../../src/data/auth/sessionAccessToken", () => ({
  sessionAccessToken: vi.fn(),
}));
vi.mock("../../src/data/auth/authRepository", () => ({ requireActiveUserId: vi.fn() }));
vi.mock("../../src/data/db/database", () => ({ readInitializedDatabase: vi.fn() }));
vi.mock("../../src/data/files/tripPhotoFileStore", () => ({
  retainTripPhoto: vi.fn(),
  resolveRetainedTripPhoto: vi.fn(),
  probeRetainedTripPhotoIdentity: vi.fn(),
  discardRetainedTripPhoto: vi.fn(),
}));

const files = vi.hoisted(() => ({
  retainImportOriginal: vi.fn(),
  readImportOriginal: vi.fn(),
}));
vi.mock("../../src/data/files/importOriginalFileStore", () => files);

const fixture = process.env.OTR_PHASE_A_SQL_FIXTURE;
const hash = async (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
const accountId = "00000000-0000-4000-8000-000000000002";
const tripId = "10000000-0000-4000-8000-000000000001";
const account = async () => accountId;

it.skipIf(!fixture)(
  "saves multiple P2–P5 drafts through Client queue and real Backend PostgreSQL, then reopens",
  async () => {
    const pg = session(fixture!);
    const dir = mkdtempSync(join(tmpdir(), "otr-phase-a-sqlite-"));
    const path = join(dir, "client.sqlite");
    const source = {
      title: "Synthetic confirmation.txt",
      mediaType: "text/plain" as const,
      bytes: new TextEncoder().encode("Synthetic source used by multiple items"),
    };
    const sourcePath = join(dir, await hash(source.bytes));
    let failOriginal = false;
    files.retainImportOriginal.mockImplementation(
      async (owner: string, digest: string, bytes: Uint8Array) => {
        expect(owner).toBe(accountId);
        expect(digest).toBe(await hash(source.bytes));
        if (failOriginal) throw Error("SYNTHETIC_DOCUMENT_WRITE_FAILED");
        if (!existsSync(sourcePath)) writeFileSync(sourcePath, bytes);
      },
    );
    files.readImportOriginal.mockImplementation(async () =>
      existsSync(sourcePath) ? new Uint8Array(readFileSync(sourcePath)) : null,
    );
    vi.mocked(requireActiveUserId).mockResolvedValue(accountId);
    const documents = (itemId: string) =>
      readManualFormDocuments(tripId, itemId, getAccountGeneration());
    let sql: DatabaseSync | undefined;
    const open = (initialize: boolean) => {
      sql = new DatabaseSync(path);
      if (initialize) for (const migration of migrations) sql.exec(migration.sql);
      const database: CoreDatabase = serializeDatabaseTransactions({
        async getFirstAsync<T>(query: string, ...args: unknown[]) {
          return (sql!.prepare(query).get(...(args as never[])) ?? null) as T | null;
        },
        async getAllAsync<T>(query: string, ...args: unknown[]) {
          return sql!.prepare(query).all(...(args as never[])) as T[];
        },
        async runAsync(query, ...args) {
          return sql!.prepare(query).run(...(args as unknown as never[])) as never;
        },
        async withTransactionAsync(work) {
          sql!.exec("BEGIN");
          try {
            await work();
            sql!.exec("COMMIT");
          } catch (reason) {
            sql!.exec("ROLLBACK");
            throw reason;
          }
        },
      });
      vi.mocked(readInitializedDatabase).mockResolvedValue(
        database as Awaited<ReturnType<typeof readInitializedDatabase>>,
      );
      const core = createTripCoreV2Repository(database, account, hash);
      const options = {
        database,
        scope: () => ({ accountId, newTripsFrom: "2020-01-01T00:00:00Z" }),
      };
      return {
        database,
        core,
        flights: createLocalManualFlightRepository(core, account, randomUUID, options),
        stays: createManualStayRepository(database, account, core),
        rentals: createManualRentalRepository(database, account, core),
        transport: createManualTransportRepository(database, account, core),
      };
    };
    try {
      const other = String(
        (
          await pg.lease.query(
            "SELECT user_id FROM public.journey_members WHERE trip_id=$1::uuid AND user_id<>$2::uuid AND status='linked' LIMIT 1",
            [tripId, accountId],
          )
        ).rows[0].user_id,
      );
      await pg.lease.query(
        "ALTER TABLE public.trip_core_activation_gate DROP CONSTRAINT IF EXISTS finite_core_scope_contract",
      );
      const commands = normalP2SparseCommands.map((name) => "'" + name + "'").join(",");
      await pg.lease.query(
        `UPDATE public.trip_core_activation_gate SET runtime_enabled=true,enabled_commands=ARRAY[${commands}],enabled_families=ARRAY['P1','P2','P3','P4','P5','P6'],enabled_admission_modes=ARRAY['MANUAL'],scope_actor_account_id=$1::uuid,scope_trip_id=$2::uuid,scope_started_at=clock_timestamp()-interval '1 minute',scope_expires_at=clock_timestamp()+interval '10 minutes'`,
        [accountId, tripId],
      );
      await pg.lease.query(
        "INSERT INTO public.trip_core_read_state(trip_id) VALUES($1::uuid) ON CONFLICT DO NOTHING",
        [tripId],
      );
      await pg.lease.query("SET SESSION AUTHORIZATION otr_trip_core_v2_gateway");
      const connection = {
        withLease: async <T>(work: (lease: typeof pg.lease) => Promise<T>) =>
          work(pg.lease),
      };
      const gate = {
        flightJourney: true as const,
        flightJourneyWriteScope: { accountId, tripId, closesAt: Date.now() + 120_000 },
      };
      const storage = createCorePgStorage(connection, hash, undefined, gate);
      const reader = createCorePgReader(connection, hash, undefined, gate);
      const http = {
        read: reader,
        commands: storage,
        hash,
        readOperation: (actor: string, trip: string, operation: string) =>
          readCorePgOperation(storage, actor, trip, operation, hash),
      };
      let failNextPost = false;
      let lostPostCount = 0;
      let postCount = 0;
      const transport = createCoreV2Transport(
        account,
        hash,
        {
          baseUrl: "https://phase-a.fixture",
          fetchImplementation: async (url, init) => {
            const request = new Request(url, init);
            expect(request.headers.get("Authorization")).toBe("Bearer phase-a-fixture");
            if (request.method === "POST") postCount++;
            const response = await coreHttpBoundary(
              request,
              accountId,
              async () => true,
              http,
            );
            if (failNextPost && request.method === "POST" && response.ok) {
              failNextPost = false;
              lostPostCount++;
              throw new Error("synthetic response loss after PostgreSQL commit");
            }
            return response;
          },
        },
        async () => ({ token: "phase-a-fixture", userId: accountId }),
      );

      let client = open(true);
      const trip = createTripRepository(client.database, account, client.core);
      await trip.createTrip({
        tripId,
        operationId: randomUUID(),
        syncFormatVersion: 2,
        destinations: [],
        name: "Phase A fixture",
        destination: null,
        startDate: null,
        endDate: null,
      });
      let context = await client.core.captureContext(tripId);
      await client.core.refresh(context, transport);
      expect(await transport.capabilities(context)).toMatchObject({
        enabledCommands: expect.arrayContaining(["SET_FLIGHT_JOURNEY"]),
      });
      const group = (await client.flights.journeyDraft(tripId))!;
      expect(group.memberIds).toEqual([]);
      const flightIds: string[] = [];
      const records = new Map<string, string>();
      const when = "2027-03-01";
      for (const number of ["NZ9101", "NZ9102", "NZ9103"]) {
        const draft = await client.flights.createDraft(tripId);
        const saved = await client.flights.save(
          draft,
          { flightNumberLiteral: number, departureDate: when },
          () => true,
          [source],
        );
        flightIds.push(saved.itemId);
      }
      for (const index of [1, 2]) {
        const stay = await client.stays.createDraft(tripId);
        const stayFields = {
          ...stay.fields,
          title: "Stay " + index,
          startDate: when,
          endDate: "2027-03-02",
        };
        if (index === 2) {
          const originalOperations = await client.core.pending(context);
          failOriginal = true;
          await expect(
            client.stays.save(stay, stayFields, undefined, [source]),
          ).rejects.toThrow("SYNTHETIC_DOCUMENT_WRITE_FAILED");
          expect(await client.core.pending(context)).toEqual(originalOperations);
          expect(await (await documents(stay.itemId)).list()).toEqual([]);
          failOriginal = false;
        }
        await client.stays.save(stay, stayFields, undefined, [source]);
        records.set(stay.itemId, "Stay " + index);
        const rental = await client.rentals.createDraft(tripId);
        await client.rentals.save(
          rental,
          {
            ...rental.fields,
            title: "Rental " + index,
            startDate: when,
            endDate: when,
            startTime: "09:00",
            endTime: "13:00",
            pickupLocation: "Airport",
            returnLocation: "City",
          },
          undefined,
          [source],
        );
        records.set(rental.itemId, "Rental " + index);
        const segment = await client.transport.createDraft(tripId);
        await client.transport.save(
          segment,
          {
            ...segment.fields,
            title: "Train " + index,
            departureDate: when,
            departureLocation: "Central",
          },
          [source],
        );
        records.set(segment.itemId, "Train " + index);
      }
      await client.flights.saveJourney(group, flightIds, () => true);
      expect(
        (await client.flights.readJourney(tripId, flightIds[1]))?.items.map(
          (item) => item.itemId,
        ),
      ).toEqual(flightIds);
      sql!.close();
      client = open(false);
      context = await client.core.captureContext(tripId);
      expect(
        (await client.flights.readJourney(tripId, flightIds[2]))?.items.map(
          (item) => item.itemId,
        ),
      ).toEqual(flightIds);
      const scopedItems = [...flightIds, ...records.keys()];
      const sourceIds = new Set<string>();
      for (const itemId of scopedItems) {
        const reader = await documents(itemId);
        const attached = await reader.list();
        expect(attached).toHaveLength(1);
        sourceIds.add(attached[0].id);
        expect(await reader.original(attached[0].id)).toMatchObject({
          bytes: source.bytes,
        });
      }
      expect(sourceIds.size).toBe(1);
      expect(readdirSync(dir).filter((name) => /^[a-f0-9]{64}$/.test(name))).toHaveLength(
        1,
      );
      const operations = (await client.core.pending(context)).map((row) => row.command);
      expect(operations).toHaveLength(13);

      const sync = async (operationId: string, recovery = false) => {
        const now = recovery
          ? () => new Date(Date.now() + 10 * 60_000).toISOString()
          : undefined;
        const queue = createSyncOperationRepository(client.database, account, now, {
          accountId,
          tripId,
          operationId,
        });
        const worker = createCoreV2SyncWorker(client.core, transport, account, hash);
        return createCoreV2SyncCoordinator(
          queue,
          worker,
          client.core,
          tripId,
          operationId,
        ).run("AUTHENTICATED_ONLINE");
      };
      for (const command of operations) {
        if (command.command === "SET_FLIGHT_JOURNEY") failNextPost = true;
        await sync(command.operationId);
        const receipt = await transport.receipt(context, command.operationId);
        expect(receipt).toMatchObject({
          projection: "FULL",
          receipt: { operationId: command.operationId, outcome: "APPLIED" },
        });
        if (command.command === "SET_FLIGHT_JOURNEY") {
          expect(lostPostCount).toBe(1);
          expect(await client.core.retainedReceipt(context, command)).toBeNull();
          const priorPosts = postCount;
          await sync(command.operationId, true);
          expect(postCount).toBe(priorPosts);
          expect(await client.core.retainedReceipt(context, command)).toEqual(
            receipt?.projection === "FULL" ? receipt.receipt : null,
          );
        }
        await client.core.refresh(context, transport);
      }

      const legacy = await reader.collection(accountId, tripId);
      expect(legacy.manifest).not.toHaveProperty("flightJourneyVersion");
      expect(
        legacy.pages
          .flatMap((page) => page.records)
          .some((row) => row.kind === "FLIGHT_JOURNEY"),
      ).toBe(false);
      const server = await reader.collection(accountId, tripId, undefined, true, 1);
      const serverRecords = server.pages.flatMap((page) => page.records);
      expect(serverRecords.find((row) => row.id === group.id)).toMatchObject({
        kind: "FLIGHT_JOURNEY",
        revision: 1,
        body: { member_item_ids: flightIds },
      });
      for (const [id, title] of records)
        expect(serverRecords.find((row) => row.id === id)).toMatchObject({
          kind: "ITEM",
          body: { title },
        });
      expect(serverRecords.filter((row) => flightIds.includes(row.id))).toHaveLength(3);

      const original = operations.at(-1)!;
      expect(
        await transport.submit(context, { ...original, operationId: randomUUID() }),
      ).toMatchObject({
        receipt: { outcome: "CONFLICT", errorCode: "REVISION_CONFLICT" },
      });

      sql!.close();
      client = open(false);
      expect((await (await documents(flightIds[0])).list())[0].id).toBe(
        [...sourceIds][0],
      );
      const reopened = (await client.flights.readJourney(tripId, flightIds[0]))!;
      expect(reopened.items.map((item) => item.itemId)).toEqual(flightIds);
      const edit = (await client.flights.journeyDraft(tripId, flightIds[0]))!;
      await client.flights.saveJourney(edit, [flightIds[2], flightIds[0]], () => true);
      await sync(edit.operationId);
      await client.core.refresh(await client.core.captureContext(tripId), transport);
      expect(
        (await client.flights.readJourney(tripId, flightIds[0]))?.items.map(
          (item) => item.itemId,
        ),
      ).toEqual([flightIds[2], flightIds[0]]);
      expect(await client.flights.readJourney(tripId, flightIds[1])).toBeNull();
      expect((await client.flights.readForForm(tripId, flightIds[1])).itemId).toBe(
        flightIds[1],
      );
      const [stayId, rentalId, trainId] = records.keys();
      const stay = await client.stays.read(tripId, stayId);
      const rental = await client.rentals.read(tripId, rentalId);
      const train = await client.transport.read(tripId, trainId);
      const edits = [
        await client.stays.save(stay, { ...stay.fields, location: "New entrance" }),
        await client.rentals.save(rental, {
          ...rental.fields,
          rentalDetails: { ...rental.fields.rentalDetails, verifiedPlate: "QA-1121" },
        }),
        await client.transport.save(train, {
          ...train.fields,
          arrivalLocation: "South station",
          arrivalTime: "12:00",
        }),
      ];
      for (const saved of edits)
        for (const operationId of saved.operationIds) {
          await sync(operationId);
          expect(await transport.receipt(context, operationId)).toMatchObject({
            projection: "FULL",
            receipt: { outcome: "APPLIED" },
          });
          await client.core.refresh(context, transport);
        }
      expect((await client.stays.read(tripId, stayId)).fields.location).toBe(
        "New entrance",
      );
      expect(
        (await client.rentals.read(tripId, rentalId)).fields.rentalDetails?.verifiedPlate,
      ).toBe("QA-1121");
      expect((await client.transport.read(tripId, trainId)).fields).toMatchObject({
        arrivalLocation: "South station",
        arrivalTime: "12:00",
      });
      expect(other).not.toBe(accountId);
    } finally {
      pg.close();
      sql?.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
  45000,
);
