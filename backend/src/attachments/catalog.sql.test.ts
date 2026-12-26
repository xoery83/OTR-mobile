import { Pool } from "pg";
import { randomUUID, createHash } from "node:crypto";
import { realpath, mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { it, expect, vi } from "vitest";
import { join } from "node:path";
import { PrivateVolume } from "./volume";
import { createAttachmentCatalog, intentDigest, type Transaction } from "./catalog";
import { receiptStorage } from "./receipts";

const host = process.env.OTR_ATTACHMENT_FIXTURE_SOCKET;
it.skipIf(!host)(
  "PG17 reservation, atomic binding, rollback, lost response, CAS, consent and balance",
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
      database: "postgres",
      max: 4,
    });
    const dir = await mkdtemp(join(host, "proof-"));
    const store = "test-" + randomUUID();
    const actor = { account: randomUUID(), client: "synthetic", consent: 1 };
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
    const bytes = Buffer.from("Synthetic Sydney hotel");
    const digest = createHash("sha256").update(bytes).digest("hex");
    const transaction: Transaction = async (run) => {
      const db = await pool.connect();
      try {
        await db.query("begin");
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
    let active = true;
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
      const open = vi.fn(async () => [bytes]);
      const receive = () => catalog.receive(input, open, async () => "text/plain");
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
      const trip = randomUUID(),
        id = randomUUID();
      await pool.query("insert into public.trips values ($1)", [trip]);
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
    } finally {
      await pool.end();
      await rm(dir, { recursive: true, force: true });
    }
  },
);
