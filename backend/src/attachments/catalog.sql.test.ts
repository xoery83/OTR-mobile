import { exerciseManagedFiles } from "./managed.testHelper";
import { getAccountGeneration } from "../../../src/data/auth/accountGeneration";
import { createDocumentUploadWorker } from "../../../src/data/sync/documentUploadWorker";
import { createNativeUploadPort } from "./native";
import { hotelPdf } from "./hotelFixture.testHelper";
import { createFileTools, originalReader } from "./archive";
import { tripDocumentOriginalBoundary } from "../tripDocumentOriginalHttp";
import { emptyCoreGraph } from "../../../src/domain/trip/tripCoreV2Mutation";
import { validateCoreReceipt } from "../../../src/domain/trip/tripCoreV2Receipt";
import { Pool } from "pg";
import { randomUUID, createHash } from "node:crypto";
import { realpath, mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { it, expect, vi } from "vitest";
import { join } from "node:path";
import { PrivateVolume } from "./volume";
import { createAttachmentCatalog, intentDigest, type Transaction } from "./catalog";
import { receiptStorage } from "./receipts";

vi.mock("expo/fetch", () => ({ fetch: vi.fn() }));
vi.mock("../../../src/data/auth/sessionAccessToken", () => ({
  sessionAccessToken: vi.fn(),
}));

const host = process.env.OTR_ATTACHMENT_FIXTURE_SOCKET;
it.skipIf(!host)(
  "PG17 reservation, atomic binding, rollback, lost response, CAS, consent and balance",
  { timeout: process.env.OTR_ATTACHMENT_SSD_DRILL === "yes" ? 120000 : 15000 },
  async () => {
    if (
      !host ||
      !/^\/private\/tmp\/tripxo-attachments\.[a-zA-Z0-9]+$/.test(host) ||
      (await realpath(host)) !== host
    )
      throw Error("ISOLATED_SOCKET_REQUIRED");
    const pool = new Pool({
      host,
      port: 5432,
      user: "postgres",
      database: "otr_attachment_fixture_v21",
      max: 4,
    });
    const dir = await mkdtemp(join(host, "proof-"));
    const store = "test-" + randomUUID();
    const seeded = (
      await pool.query(
        "select trip_id,owner_account_id from itinerary_events where not exists(select 1 from profiles where id=owner_account_id) limit 1",
      )
    ).rows[0];
    const actor = {
      account: String(seeded.owner_account_id),
      client: "synthetic",
      consent: 1,
    };
    const file = {
      environment: "test",
      kind: "INBOX" as const,
      id: actor.account,
      domain: "DOCUMENT",
      resource: randomUUID(),
      role: "ORIGINAL",
      spec: "original",
      version: 1,
    };
    const input = {
      actor,
      file,
      operation: randomUUID(),
      intent: intentDigest(file),
      max: 1024,
    };
    const bytes = hotelPdf();
    const digest = createHash("sha256").update(bytes).digest("hex");
    const transaction: Transaction = async (run) => {
      const db = await pool.connect();
      try {
        await db.query("begin");
        await db.query("set local session authorization otr_trip_core_v2_gateway");
        await db.query("set local role otr_trip_core_v2_writer");
        const value = await run({
          query: (sql, params) => db.query(sql, params ? [...params] : []),
          retire: () => {},
        });
        await db.query("commit");
        return value;
      } catch (e) {
        await db.query("rollback");
        throw e;
      } finally {
        db.release();
      }
    };
    let active = true,
      generation = 1;
    try {
      await pool.query("insert into public.profiles(id) values ($1)", [actor.account]);
      await pool.query("insert into otr_attachment.stores values ($1,2048,true)", [
        store,
      ]);
      await writeFile(join(dir, ".volume"), store);
      for (const sub of ["objects", "staging", "quarantine"])
        await mkdir(join(dir, sub), { mode: 0o700 });
      const volumes = {
        [store]: new PrivateVolume({
          id: store,
          root: dir,
          reserveBytes: 100,
          reserveInodes: 10,
        }),
      };
      const catalog = createAttachmentCatalog({
        transaction,
        authorize: async (_, who) => {
          if (!active || who.account !== actor.account) throw Error("DENIED");
          return String(generation);
        },
        volumes,
        sessionSeconds: 1800,
        policy: { default: store, domains: {} },
      });
      const [a, b] = await Promise.all([catalog.reserve(input), catalog.reserve(input)]);
      expect(a.id).toEqual(b.id);
      await expect(catalog.reserve({ ...input, intent: "a".repeat(64) })).rejects.toThrow(
        "CONFLICT",
      );
      await expect(
        catalog.reserve({ ...input, file: { ...file, domain: "synthetic-photo" } }),
      ).rejects.toThrow("UNREGISTERED");
      await expect(
        catalog.reserve({ ...input, operation: randomUUID(), max: 2048 }),
      ).rejects.toThrow("CAPACITY");
      await pool.query("update otr_attachment.stores set writable=false where id=$1", [
        store,
      ]);
      await expect(
        catalog.receive(
          input,
          async () => [bytes],
          async () => "application/pdf",
        ),
      ).rejects.toThrow("CAPACITY");
      await pool.query("update otr_attachment.stores set writable=true where id=$1", [
        store,
      ]);
      await expect(
        catalog.receive(
          input,
          async () => [bytes],
          async () => {
            throw Error("SCAN_CLOSED");
          },
        ),
      ).rejects.toThrow("SCAN_CLOSED");
      expect((await catalog.status(input))?.state).toBe("RESERVED");
      const open = vi.fn(async () => [bytes]);
      const receive = () => catalog.receive(input, open, async () => "application/pdf");
      await catalog.receive(
        input,
        async () => {
          await expect(catalog.reserve(input, true)).rejects.toThrow("BUSY_OR_EXPIRED");
          return open();
        },
        async () => "application/pdf",
      );
      expect(await receive()).toMatchObject({ state: "VERIFIED", sha256: digest });
      await receive();
      expect(open).toHaveBeenCalledTimes(1);
      await expect(catalog.read(actor, file)).rejects.toThrow("UNAVAILABLE");
      await expect(
        catalog.bind(input, digest, async () => {
          throw Error("FAIL_BEFORE_COMMIT");
        }),
      ).rejects.toThrow("FAIL_BEFORE_COMMIT");
      expect((await catalog.status(input))?.state).toBe("VERIFIED");
      active = false;
      await expect(catalog.bind(input, digest, async () => {})).rejects.toThrow("DENIED");
      active = true;
      const bind = () =>
        catalog.bind(input, digest, async (db, object) => {
          await db.query(
            "insert into otr_attachment.inbox(id,account_id,object_id,title) values($1,$2,$3,$4)",
            [file.resource, actor.account, object.id, "Synthetic"],
          );
        });
      const [one, two] = await Promise.all([bind(), bind()]);
      expect(one.receipt_id).toBe(two.receipt_id);
      expect((await catalog.status(input))?.receipt_id).toBe(one.receipt_id);
      await expect(catalog.bind(input, "b".repeat(64), async () => {})).rejects.toThrow(
        "CONFLICT",
      );
      expect((await catalog.read(actor, file)).bytes).toEqual(bytes);
      await expect(
        catalog.read({ ...actor, account: randomUUID() }, file),
      ).rejects.toThrow("UNAVAILABLE");
      await expect(
        pool.query(
          "update otr_attachment.objects set sha256=repeat('c',64) where id=$1",
          [one.id],
        ),
      ).rejects.toThrow("ATTACHMENT_TRANSITION");
      await expect(
        pool.query("update otr_attachment.inbox set account_id=$1 where object_id=$2", [
          randomUUID(),
          one.id,
        ]),
      ).rejects.toThrow("INBOX_IDENTITY");
      const originalRead = volumes[store].read.bind(volumes[store]);
      vi.spyOn(volumes[store], "read").mockImplementationOnce(async (loc) => {
        const bytes = await originalRead(loc);
        generation++;
        return bytes;
      });
      await expect(catalog.read(actor, file)).rejects.toThrow("UNAVAILABLE");
      const trip = String(seeded.trip_id),
        id = randomUUID();
      await pool.query("insert into public.trips values ($1)", [trip]);
      await exerciseManagedFiles(pool, transaction, actor.account, trip);
      const key = trip + "/" + id + "/original";
      const receipt = receiptStorage(
        catalog,
        "test",
        async () => "application/pdf",
        "VOLUME",
      ).provider(actor.account, trip, id, {
        id,
        journey_id: trip,
        created_by: actor.account,
        mime_type: "application/pdf",
        object_path: key,
        size_bytes: bytes.length,
        sha256: digest,
      });
      await receipt.put(key, bytes, "application/pdf");
      expect(await receipt.stat(key)).toMatchObject({
        sha256: digest,
        byteCount: bytes.length,
      });
      expect(await receipt.read(key)).toEqual(bytes);
      expect(
        (
          await pool.query(
            "select count(*)::int as n from otr_attachment.objects where store=$1",
            [store],
          )
        ).rows[0].n,
      ).toBe(2);
      await pool.query("update otr_attachment.stores set budget=25000000 where id=$1", [
        store,
      ]);
      await pool.query("insert into auth.users values ($1)", [actor.account]);
      await pool.query("insert into public.trip_core_read_state(trip_id) values($1)", [
        trip,
      ]);
      const links = (
        await pool.query(
          'select id as "itemId",semantic_revision as revision from itinerary_events where trip_id=$1',
          [trip],
        )
      ).rows as { itemId: string; revision: number }[];
      expect(links).toHaveLength(6);
      const auth = {
        accountId: actor.account,
        clientId: "private-chat",
        resource: "https://synthetic.invalid/mcp",
        managedConsent: {
          evidenceId: randomUUID(),
          sessionId: randomUUID(),
          policyHash: "d".repeat(64),
        },
        scopes: ["otr.files.read", "otr.files.write", "otr.trips.read"],
        expiresAt: Date.now() + 60000,
        read: async () => Response.json({}),
      };
      const sample = hotelPdf();
      const hash = createHash("sha256").update(sample).digest("hex");
      let permission = 1,
        expireOnCheck = 0;
      const approvals = new Set<string>();
      let withdraw = false;
      let refuseStage = true,
        downloads = 0;
      const tools = createFileTools(catalog, "test", {
        authorize: async (subject) => {
          if (expireOnCheck && --expireOnCheck === 0) subject.expiresAt = Date.now() - 1;
          return permission;
        },
        async admit(_auth, mode, effect, digest, signal, tx) {
          signal.throwIfAborted();
          expect(intentDigest(effect)).toBe(digest);
          expect(JSON.stringify(effect)).not.toContain("https://");
          if (mode === "STAGE") {
            if (refuseStage) throw Error("STAGE_RISK_DENIED");
            return;
          }
          if (mode === "PREVIEW") approvals.add(digest);
          else if (!tx || !approvals.has(digest)) throw Error("NOT_PREVIEWED");
        },
        async *download(raw) {
          downloads++;
          if (raw.endsWith("/expired")) throw Error("PLATFORM_FILE_UNAVAILABLE");
          yield sample.subarray(0, 64);
          if (withdraw) permission++;
          yield sample.subarray(64);
        },
        inspectPdf: async (b) => b.equals(sample),
      });
      const target = { kind: "TRIP" as const, tripId: trip };
      const operationId = randomUUID();
      const signal = new AbortController().signal;
      await expect(
        tools.stage(
          auth,
          {
            operationId,
            target,
            purpose: "ARCHIVE_SYNTHETIC_HOTEL_PDF",
            file: { file_id: "one", download_url: "https://synthetic.invalid/rejected" },
          },
          signal,
        ),
      ).rejects.toThrow("STAGE_RISK_DENIED");
      expect(downloads).toBe(0);
      expect(
        (
          await pool.query("select 1 from otr_attachment.objects where operation_id=$1", [
            operationId,
          ])
        ).rows,
      ).toEqual([]);
      refuseStage = false;
      // Expiry while queued for the reserved transfer must still prevent any fetch.
      expireOnCheck = 3;
      await expect(
        tools.stage(
          { ...auth },
          {
            operationId,
            target,
            purpose: "ARCHIVE_SYNTHETIC_HOTEL_PDF",
            file: { file_id: "one", download_url: "https://synthetic.invalid/queued" },
          },
          signal,
        ),
      ).rejects.toThrow("STALE_CONSENT");
      expect(downloads).toBe(0);
      expect((await tools.status(auth, { operationId, target }, signal)).state).toBe(
        "RESERVED",
      );
      withdraw = true;
      await expect(
        tools.stage(
          auth,
          {
            operationId,
            target,
            purpose: "ARCHIVE_SYNTHETIC_HOTEL_PDF",
            file: {
              file_id: "one",
              download_url: "https://synthetic.invalid/revoke-stream",
            },
          },
          signal,
        ),
      ).rejects.toThrow("STALE_CONSENT");
      expect(
        (
          await pool.query(
            "select state from otr_attachment.objects where operation_id=$1",
            [operationId],
          )
        ).rows,
      ).toEqual([{ state: "RESERVED" }]);
      permission--;
      withdraw = false;
      const handoff = {
        operationId,
        target,
        purpose: "ARCHIVE_SYNTHETIC_HOTEL_PDF" as const,
        file: { file_id: "one", download_url: "https://synthetic.invalid/expired" },
      };
      await expect(tools.stage(auth, handoff, signal)).rejects.toThrow(
        "PLATFORM_FILE_UNAVAILABLE",
      );
      const original = await tools.status(auth, { operationId, target }, signal);
      expect(original.state).toBe("RESERVED");
      const refreshed = {
        ...handoff,
        file: { ...handoff.file, download_url: "https://synthetic.invalid/refreshed" },
      };
      await expect(
        tools.stage(
          auth,
          { ...refreshed, file: { ...refreshed.file, file_id: "changed" } },
          signal,
        ),
      ).rejects.toThrow("OPERATION_CONFLICT");
      expect(downloads).toBe(2);
      const staged = await tools.stage(auth, refreshed, signal);
      expect(staged).toMatchObject({
        state: "VERIFIED",
        stagedRef: original.stagedRef,
        sha256: hash,
        byteSize: sample.length,
      });
      expect(await tools.status(auth, { operationId, target }, signal)).toEqual(staged);
      expect(await tools.stage(auth, handoff, signal)).toEqual(staged);
      expect(downloads).toBe(3);
      const save = {
        operationId,
        target,
        stagedRef: String(staged.stagedRef),
        title: "Synthetic Hotel.pdf",
        links,
      };
      const preview = await tools.save(auth, { ...save, mode: "PREVIEW" }, signal);
      const apply = {
        ...save,
        mode: "APPLY" as const,
        previewDigest: String(preview.previewDigest),
      };
      await expect(tools.save(auth, { ...apply, links: [] }, signal)).rejects.toThrow(
        "STALE_PREVIEW",
      );
      permission++;
      await expect(tools.save(auth, apply, signal)).rejects.toThrow("STALE_FILE");
      permission--;
      await pool.query(
        "insert into public.trip_event_operation_receipts values ($1,$2)",
        [actor.account, operationId],
      );
      await expect(tools.save(auth, apply, signal)).rejects.toThrow("OPERATION_CONFLICT");
      await pool.query(
        "delete from public.trip_event_operation_receipts where actor_account_id=$1 and operation_key=$2",
        [actor.account, operationId],
      );
      approvals.clear();
      await expect(tools.save(auth, apply, signal)).rejects.toThrow("NOT_PREVIEWED");
      await tools.save(auth, { ...save, mode: "PREVIEW" }, signal);
      const saved = await tools.save(auth, apply, signal);
      expect(saved).toMatchObject({ state: "BOUND", sha256: hash });
      expect(await tools.status(auth, { operationId, target }, signal)).toEqual(saved);
      expect(await tools.save(auth, apply, signal)).toEqual(saved);
      expect(downloads).toBe(3);
      expect(
        (
          await pool.query(
            "select id from otr_attachment.objects where operation_id=$1",
            [operationId],
          )
        ).rows,
      ).toEqual([{ id: original.stagedRef }]);
      const documentId = String(saved.documentId);
      expect(
        (
          await pool.query(
            "select * from trip_item_document_links where document_id=$1",
            [documentId],
          )
        ).rows,
      ).toHaveLength(6);
      const committed = (
        await pool.query(
          "select body from trip_core_command_receipts where operation_id=$1",
          [operationId],
        )
      ).rows;
      expect(committed).toHaveLength(1);
      expect(
        await validateCoreReceipt(committed[0].body, async (b) =>
          createHash("sha256").update(b).digest("hex"),
        ),
      ).toMatchObject({ outcome: "APPLIED" });
      const graph = emptyCoreGraph();
      const doc = (
        await pool.query("select * from trip_operational_documents where id=$1", [
          documentId,
        ])
      ).rows[0];
      graph.trip_operational_documents.push({
        ...doc,
        revision: Number(doc.revision),
        created_at: doc.created_at.toISOString(),
        updated_at: doc.updated_at.toISOString(),
      });
      const reader = originalReader(catalog, "test", async (r) => ({
        graph,
        actor: {
          accountId: r.actorAccountId,
          tripId: trip,
          active: true,
          canManageShared: true,
          personId: null,
          personIds: [],
        },
        accessRevision: 1,
      }));
      const get = (account: string) =>
        tripDocumentOriginalBoundary(
          new Request(
            "https://synthetic.invalid/v2/trips/" +
              trip +
              "/documents/" +
              documentId +
              "/original",
            { headers: { "If-Match": '"' + hash + '"', "X-OTR-Content-Version": "1" } },
          ),
          account,
          async () => true,
          reader,
        );
      expect((await get(randomUUID())).status).toBe(404);
      const response = await get(actor.account);
      expect(response.status).toBe(200);
      const downloaded = Buffer.from(await response.arrayBuffer());
      expect(downloaded.length).toBe(sample.length);
      expect(createHash("sha256").update(downloaded).digest("hex")).toBe(hash);
      const port = createNativeUploadPort(catalog, "test", async (b) =>
        b.equals(sample) ? "application/pdf" : "invalid",
      );
      let drop = true;
      const nativeId = randomUUID();
      const readLocal = vi.fn(async () => sample);
      const requests: string[] = [];
      const worker = createDocumentUploadWorker(async () => actor.account, {
        baseUrl: "https://synthetic.invalid",
        tokenProvider: async () => ({ token: "synthetic", userId: actor.account }),
        fetchImplementation: async (url, init) => {
          const request = new Request(url, init);
          const path = new URL(request.url).pathname;
          requests.push(request.method + " " + path.split("/").at(-1));
          if (path.endsWith("/original")) {
            const row = (
              await pool.query("select * from trip_operational_documents where id=$1", [
                nativeId,
              ])
            ).rows[0];
            graph.trip_operational_documents.push({
              ...row,
              revision: Number(row.revision),
              created_at: row.created_at.toISOString(),
              updated_at: row.updated_at.toISOString(),
            });
            return tripDocumentOriginalBoundary(
              request,
              actor.account,
              async () => true,
              reader,
            );
          }
          const response = await port(request, actor.account);
          if (path.endsWith("/commit") && drop && response.ok) {
            drop = false;
            throw Error("RESPONSE_LOST");
          }
          return response;
        },
      });
      const job = {
        operationId: randomUUID(),
        scope: {
          accountId: actor.account,
          generation: getAccountGeneration(),
          tripId: trip,
        },
        request: {
          version: 1 as const,
          documentId: nativeId,
          contentVersion: 1,
          title: "Second hotel.pdf",
          mediaType: "application/pdf" as const,
          byteSize: sample.length,
          sha256: hash,
          links: [],
        },
      };
      await expect(worker(job, readLocal, async () => true)).rejects.toThrow(
        "RESPONSE_LOST",
      );
      expect((await worker(job, readLocal, async () => true)).state).toBe(
        "SERVER_VERIFIED",
      );
      expect(readLocal).toHaveBeenCalledTimes(1);
      expect(requests.filter((r) => r.startsWith("PUT"))).toHaveLength(1);
      expect(requests.slice(-2)).toEqual(["GET " + job.operationId, "GET original"]);
      await expect(worker(job, readLocal, async () => false)).rejects.toThrow(
        "UPLOAD_RETIRED",
      );
      const targetStore = "extra-" + randomUUID();
      const targetDir = join(dir, "secondary");
      await mkdir(targetDir, { mode: 0o700 });
      await writeFile(join(targetDir, ".volume"), targetStore);
      for (const name of ["objects", "staging", "quarantine"])
        await mkdir(join(targetDir, name), { mode: 0o700 });
      volumes[targetStore] = new PrivateVolume({
        id: targetStore,
        root: targetDir,
        reserveBytes: 100,
        reserveInodes: 10,
      });
      await pool.query("insert into otr_attachment.stores values ($1,$2,true)", [
        targetStore,
        bytes.length,
      ]);
      const candidate = String(saved.stagedRef);
      const crash = vi
        .spyOn(volumes[targetStore], "publish")
        .mockRejectedValueOnce(Error("COPY_INTERRUPTED"));
      await expect(catalog.relocate(candidate, 1, targetStore)).rejects.toThrow(
        "COPY_INTERRUPTED",
      );
      expect((await get(actor.account)).status).toBe(200);
      await expect(catalog.relocate(one.id, 1, targetStore)).rejects.toThrow("CAPACITY");
      crash.mockRestore();
      const moved = await catalog.relocate(candidate, 1, targetStore);
      expect(moved).toMatchObject({ sha256: hash, store: targetStore, revision: 2 });
      expect(Buffer.from(await (await get(actor.account)).arrayBuffer())).toEqual(sample);
      await expect(catalog.relocate(candidate, 1, store)).rejects.toThrow("STALE");
      expect(await catalog.relocate(candidate, 2, store)).toMatchObject({
        sha256: hash,
        store,
        revision: 3,
      });
      expect(await tools.status(auth, { operationId, target }, signal)).toEqual(saved);
      expect((await get(randomUUID())).status).toBe(404);
      expect(await volumes[targetStore].read(moved)).toEqual(bytes);
      if (process.env.OTR_ATTACHMENT_RESTORE_DRILL === "yes") {
        const { rehearse } = await import("./recovery.testHelper");
        await rehearse(pool, host, dir, volumes, one.id);
        await expect(catalog.read(actor, file)).rejects.toThrow("UNAVAILABLE");
      }
      const { exerciseAttachmentRuntime } = await import("./runtime.testHelper");
      await exerciseAttachmentRuntime(pool, dir);
    } finally {
      await pool.end();
      await rm(dir, { recursive: true, force: true });
    }
  },
);
