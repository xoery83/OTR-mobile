import { upgradeLegacyP5Identity } from "../../../src/domain/trip/p5Identity";
import { createCorePgStorage } from "../tripCoreV2PgStorage";
import { executeCoreCommandV2 } from "../tripCoreV2Commands";
import { createCorePgReader } from "../tripCoreV2PgRead";
import { validateCoreReadCollection } from "../../../src/domain/trip/tripCoreV2Read";
import { coreDateBoundary } from "../../../src/domain/trip/tripCoreV2Temporal";
import {
  corePlaceSchema,
  itinerary_transport_servicesSchema,
  coreDefaults,
} from "../../../src/domain/trip/tripCoreV2";
import { Pool } from "pg";
import { randomUUID, createHash } from "node:crypto";
import { realpath, mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { describeUpload, uploadRequest } from "../../../src/data/api/documentUpload";
import type { CorePgConnection } from "../tripCoreV2PgStorage";
import { tripDocumentOriginalBoundary } from "../tripDocumentOriginalHttp";
import { PrivateVolume } from "./volume";
import { hotelPdf } from "./hotelFixture.testHelper";

// Independent RLS control using the installed predicates and a deliberately
// permissive baseline in a rollback-only schema. No changes to Core grants.
async function verifyDirectPolicies(pool: Pool) {
  const db = await pool.connect();
  const tables = [
    "trip_operational_documents",
    "trip_item_document_links",
    "trip_booking_document_links",
    "trip_entitlement_document_links",
    "trip_document_visibility_people",
  ];
  try {
    await db.query("begin");
    await db.query("create schema attachment_scope_control");
    await db.query("grant usage on schema attachment_scope_control to authenticated");
    await db.query("set local search_path=attachment_scope_control,pg_catalog");
    await db.query(`create table trip_operational_documents(
       id uuid primary key,trip_id uuid,custody text,source_representation_id uuid,storage_object_key text
     );
     insert into trip_operational_documents values
       (gen_random_uuid(),gen_random_uuid(),'AUTHORIZED_COPY',null,'attachment:'||gen_random_uuid()),
       (gen_random_uuid(),gen_random_uuid(),'PRIVATE_SOURCE_REFERENCE',gen_random_uuid(),'legacy'),
       (gen_random_uuid(),gen_random_uuid(),'LOCAL_ONLY',null,null)`);
    for (const table of tables) {
      if (table !== tables[0])
        await db.query(`
        create table ${table} as select id as document_id,trip_id,gen_random_uuid() as person_id
        from trip_operational_documents`);
      const policy = await db.query(
        `select qual from pg_catalog.pg_policies where schemaname='public' and tablename=$1
         and policyname in ('attachment_backend_only','attachment_visible_document') and cmd='SELECT'
         and roles='{authenticated}' and permissive='RESTRICTIVE'`,
        [table],
      );
      expect(policy.rows).toHaveLength(1);
      const predicate = policy.rows[0].qual.replaceAll(
        "public.trip_operational_documents",
        "attachment_scope_control.trip_operational_documents",
      );
      await db.query(`alter table ${table} enable row level security;
        grant select on ${table} to authenticated;
        create policy baseline on ${table} for select to authenticated using(true);
        create policy candidate on ${table} as restrictive for select to authenticated using(${predicate})`);
    }
    const expected = await db.query(
      "select id from trip_operational_documents where custody <> 'AUTHORIZED_COPY' order by id",
    );
    expect(expected.rows).toHaveLength(2);
    await db.query("set local role authenticated");
    for (const table of tables) {
      const visible = await db.query(
        `select ${table === tables[0] ? "id" : "document_id"} as id from ${table} order by id`,
      );
      expect(visible.rows, table).toEqual(expected.rows);
    }
  } finally {
    await db.query("rollback");
    db.release(true);
  }
}

const host = process.env.OTR_ATTACHMENT_SCHEMA_SOCKET;
const database = process.env.OTR_ATTACHMENT_SCHEMA_DATABASE;
it.skipIf(!host)(
  "ordinary member binds one verified copy to P1–P6 with role, lifecycle and revocation guards",
  async () => {
    if (
      !host ||
      !/^\/private\/tmp\/tripxo-attachments\.[a-zA-Z0-9]+\/fullpg$/.test(host) ||
      (await realpath(host)) !== host ||
      !database ||
      !/^isolated_[0-9]+$/.test(database)
    )
      throw Error("ISOLATED_SOCKET_REQUIRED");
    const pool = new Pool({ host, port: 5432, user: "postgres", database, max: 2 });
    const root = await mkdtemp(join(host, "objects-"));
    const actor = randomUUID(),
      owner = randomUUID(),
      trip = randomUUID(),
      store = "test-" + randomUUID(),
      op = randomUUID();
    const sample = hotelPdf();
    try {
      const evidence = await pool.query(
        "select current_database() as db,inet_server_addr() as addr,current_setting('data_directory') as dir",
      );
      expect(evidence.rows).toEqual([
        { db: database, addr: null, dir: join(host, "data") },
      ]);
      await verifyDirectPolicies(pool);
      await writeFile(join(root, ".volume"), store);
      for (const sub of ["objects", "staging", "quarantine"])
        await mkdir(join(root, sub), { mode: 0o700 });
      await pool.query("insert into auth.users(id) values($1),($2)", [owner, actor]);
      await pool.query(
        "insert into public.profiles(id,display_name) values($1,'QA owner'),($2,'QA member')",
        [owner, actor],
      );
      await pool.query(
        "insert into public.trips(id,name,created_by) values($1,'QA Synthetic',$2)",
        [trip, owner],
      );
      await pool.query(
        `insert into public.trip_create_receipts(operation_id,trip_id,actor_account_id,request_payload)
 values(gen_random_uuid(),$1,$2,jsonb_build_object('formatVersion',2,'tripId',$1::uuid,'name','QA Synthetic','destinations','[]'::jsonb,'destination',null,'startDate',null,'endDate',null))`,
        [trip, owner],
      );
      await pool.query(
        "insert into public.trip_members(trip_id,user_id,role) values($1,$2,'member')",
        [trip, actor],
      );
      await pool.query(
        "insert into public.journey_members(trip_id,user_id,display_name,status,role) values($1,$2,'QA member','linked','group_member')",
        [trip, actor],
      );
      await pool.query(
        "insert into public.trip_core_read_state(trip_id) values($1) on conflict do nothing",
        [trip],
      );
      await pool.query("insert into otr_attachment.stores values($1,67108864,true)", [
        store,
      ]);
      vi.doMock("./volume", async () => ({
        ...(await vi.importActual<typeof import("./volume")>("./volume")),
        PrivateVolume: class extends PrivateVolume {
          constructor(config: ConstructorParameters<typeof PrivateVolume>[0]) {
            super({ ...config, root, reserveBytes: 1, reserveInodes: 1 });
          }
        },
      }));
      vi.doMock("../universalV3Decoders", () => ({
        extractUniversalV3Pdf: (b: Uint8Array) =>
          expect(Buffer.from(b)).toEqual(Buffer.from(sample)),
      }));
      vi.resetModules();
      const { createPrivateAttachmentRuntime } = await import("./runtime");
      const connection: CorePgConnection = {
        async withLease(work) {
          const db = await pool.connect();
          try {
            await db.query("set session authorization otr_trip_core_v2_gateway");
            return await work({
              query: (sql, params) => db.query(sql, params ? [...params] : []),
              retire() {},
            });
          } finally {
            db.release(true);
          }
        },
      };
      const input = {
        environment: "shared-dev",
        store,
        root: "/var/lib/tripxo/attachments/" + store,
        accounts: [owner, actor],
        trips: [trip],
        reserveBytes: 32 * 1024 ** 3,
        reserveInodes: 1000000,
        sessionSeconds: 600,
        nativeWrites: true,
      };
      const runtime = createPrivateAttachmentRuntime(connection, JSON.stringify(input));
      const account = actor,
        id = randomUUID();
      const links = [{ itemId: id, revision: 1 }];
      const hash = async (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
      const command = {
        contractVersion: 2,
        intentVersion: 2,
        operationId: randomUUID(),
        tripId: trip,
        command: "CREATE_SPARSE_FLIGHT",
        target: { kind: "ITEM", id },
        baseVector: [{ kind: "ITEM", id, revision: null }],
        admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
        payload: {
          flightNumberLiteral: "NZ5069",
          departureDate: "2026-12-14",
          ...coreDefaults("member"),
        },
      };

      const storage = createCorePgStorage(connection, hash, undefined, {
        sustainedDev: true,
        betaLifecycle: true,
        candidateNativeManual: true,
      });
      const flight = await executeCoreCommandV2(storage, account, trip, command, hash);
      expect(flight).toMatchObject({
        projection: "FULL",
        receipt: { outcome: "APPLIED" },
      });
      const place = {
        ...Object.fromEntries(
          Object.keys(corePlaceSchema.shape).map((key) => [key, null]),
        ),
        authored_label: "Synthetic pier",
        accepted_latitude: -36.8485,
        accepted_longitude: 174.7633,
      };
      const service = {
        ...Object.fromEntries(
          Object.keys(itinerary_transport_servicesSchema.shape)
            .filter((key) => !["event_id", "trip_id", "identity_state"].includes(key))
            .map((key) => [key, null]),
        ),
        service_key: "water.main",
        transport_subtype: "WATER_TAXI",
        attribution: "UNSPECIFIED",
        operator_namespace: "NAME",
        operator_issuer: "SUPPLIER",
        operator_value: "Taxi",
        operator_literal: "Taxi",
        service_number: "1",
        service_literal: "Water Taxi 1",
      };
      for (const family of ["P1", "P3", "P4", "P5", "P6"]) {
        const itemId = randomUUID();
        links.push({ itemId, revision: 1 });
        const payload = {
          family,
          core: { title: family + " synthetic" },
          ...coreDefaults("member"),
          ...(family === "P5"
            ? {
                endpoints: {
                  origin: { time: coreDateBoundary("2026-12-14"), place },
                  destination: { time: coreDateBoundary("2026-12-14"), place },
                },
                service: upgradeLegacyP5Identity(service),
              }
            : {
                schedule: {
                  start: coreDateBoundary("2026-12-14"),
                  ...(family === "P3" || family === "P4"
                    ? { end: coreDateBoundary("2026-12-17") }
                    : {}),
                },
              }),
          ...(family === "P3"
            ? {
                details: { property_name: "Synthetic lodge" },
                rooms: [
                  {
                    room_id: randomUUID(),
                    category: "Double",
                    quantity: 1,
                    capacity: null,
                  },
                ],
              }
            : {}),
          ...(family === "P4"
            ? { details: { reserved_category: "SUV" }, places: { pickup: place } }
            : {}),
          ...(family === "P6"
            ? { details: { session_label: "Morning" }, entryPlace: place }
            : {}),
        };
        const created = await executeCoreCommandV2(
          storage,
          account,
          trip,
          {
            ...command,
            operationId: randomUUID(),
            command: "CREATE_ITEM",
            target: { kind: "ITEM", id: itemId },
            baseVector: [{ kind: "ITEM", id: itemId, revision: null }],
            payload,
          },
          hash,
        );
        expect(created.projection).toBe("FULL");
        if (created.projection === "FULL")
          expect(created.receipt.outcome, family).toBe("APPLIED");
      }

      const data = uploadRequest.parse({
        version: 1,
        documentId: randomUUID(),
        title: "Hotel.pdf",
        contentVersion: 1,
        mediaType: "application/pdf",
        byteSize: sample.length,
        sha256: createHash("sha256").update(sample).digest("hex"),
        links,
      });
      const base =
        "https://synthetic.invalid/v2/trips/" + trip + "/document-uploads/" + op;
      const post = (sessionId?: string) =>
        runtime.documentUploads(
          new Request(base + (sessionId ? "/commit" : ""), {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...(sessionId ? { "X-OTR-Upload": sessionId } : {}),
            },
            body: JSON.stringify(data),
          }),
          actor,
        );
      const response = await post();
      expect(response.status).toBe(200);
      const reservation = await response.json();
      const put = await runtime.documentUploads(
        new Request(base + "/content", {
          method: "PUT",
          headers: {
            "Content-Type": data.mediaType,
            "X-OTR-Upload": reservation.sessionId,
            "X-OTR-Document-Upload": JSON.stringify(describeUpload(data)),
          },
          body: Uint8Array.from(sample).buffer,
        }),
        actor,
      );
      expect(put.status).toBe(200);
      const applied = await post(reservation.sessionId);
      expect(applied.status).toBe(200);
      const result = await applied.json();
      expect(result.state).toBe("BOUND");
      const reader = createCorePgReader(
        connection,
        hash,
        undefined,
        { sustainedDev: true, betaLifecycle: true },
        { attachmentDirectory: runtime.directory },
      );
      const collection = await reader.collection(
        actor,
        trip,
        1,
        true,
        undefined,
        undefined,
        true,
      );
      expect(JSON.stringify(collection)).toContain("attachment:" + result.receiptId);
      const verified = await validateCoreReadCollection(
        collection.manifest,
        collection.pages,
        actor,
        trip,
        hash,
      );
      expect(verified.graph.trip_item_document_links).toHaveLength(links.length);

      const download = (account: string) =>
        tripDocumentOriginalBoundary(
          new Request(
            "https://synthetic.invalid/v2/trips/" +
              trip +
              "/documents/" +
              data.documentId +
              "/original",
            {
              headers: {
                "If-Match": '"' + data.sha256 + '"',
                "X-OTR-Content-Version": "1",
              },
            },
          ),
          account,
          async () => true,
          runtime.documentOriginalReader,
        );
      expect((await download(owner)).status).toBe(404);
      const read = await download(actor);
      expect(read.status).toBe(200);
      const received = Buffer.from(await read.arrayBuffer());
      expect(received.byteLength).toBe(sample.byteLength);
      expect(await hash(received)).toBe(data.sha256);
      expect(received).toEqual(sample);
      const direct = async (id: string) => {
        const db = await pool.connect();
        try {
          await db.query("begin");
          await db.query("set local role authenticated");
          await db.query("select set_config('request.jwt.claim.sub',$1,true)", [id]);
          return (
            await db.query(
              "select (select count(*)::int from public.trip_operational_documents where id=$1) docs,(select count(*)::int from public.trip_item_document_links where document_id=$1) links",
              [data.documentId],
            )
          ).rows[0];
        } finally {
          await db.query("rollback");
          db.release(true);
        }
      };
      expect(await direct(owner)).toEqual({ docs: 0, links: 0 });
      expect(await direct(actor)).toEqual({ docs: 0, links: 0 });
      const repeated = await post(reservation.sessionId);
      expect((await repeated.json()).receiptId).toBe(result.receiptId);
      const stored = await pool.query(
        `select count(*)::int as count from public.trip_core_command_receipts
        where operation_id=$1 and actor_account_id=$2 and trip_id=$3 and outcome='APPLIED'`,
        [op, actor, trip],
      );
      expect(stored.rows).toEqual([{ count: 1 }]);
      await pool.query(
        "insert into public.journey_removed_users(trip_id,user_id,removed_by_user_id) values($1,$2,$3)",
        [trip, actor, owner],
      );
      expect((await download(actor)).status).toBe(404);
      await expect(
        reader.collection(actor, trip, 1, true, undefined, undefined, true),
      ).rejects.toThrow();
      expect(await direct(actor)).toEqual({ docs: 0, links: 0 });
    } finally {
      vi.doUnmock("./volume");
      vi.doUnmock("../universalV3Decoders");
      vi.resetModules();
      await pool.end();
      await rm(root, { recursive: true, force: true });
    }
  },
);
