// Isolated rehearsal only. One new disposable database per run, no live credentials.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { Pool } from "pg";
import { expect } from "vitest";
import { PrivateVolume, type Location } from "./volume";

const run = promisify(execFile);
const inventory = `select id,scope,store,location_revision::int as revision,sha256,size_bytes as size,
 media_type as "mediaType",receipt_id as receipt from otr_attachment.objects
 where state='BOUND' order by id`;

export async function rehearse(
  pool: Pool,
  host: string,
  dir: string,
  volumes: Record<string, PrivateVolume>,
  revoked: string,
) {
  const key = randomBytes(32);
  const destination = join(dir, "encrypted");
  await mkdir(destination, { mode: 0o700 });
  async function seal(id: string, bytes: Buffer) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, nonce);
    cipher.setAAD(Buffer.from(id));
    const ciphertext = Buffer.concat([cipher.update(bytes), cipher.final()]);
    await writeFile(
      join(destination, id),
      Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]),
      { mode: 0o600, flag: "wx" },
    );
  }
  let restoreSource = destination;
  async function unseal(id: string) {
    const payload = await readFile(join(restoreSource, id));
    const decipher = createDecipheriv("aes-256-gcm", key, payload.subarray(0, 12));
    decipher.setAuthTag(payload.subarray(12, 28));
    decipher.setAAD(Buffer.from(id));
    return Buffer.concat([decipher.update(payload.subarray(28)), decipher.final()]);
  }
  const started = Date.now();
  const source = await pool.connect();
  const database = "restore_" + randomUUID().replaceAll("-", "");
  const flags = [
    "--host",
    host,
    "--port",
    "5432",
    "--username",
    "postgres",
    "--no-password",
  ];
  const env = { NODE_ENV: "test" as const, PATH: process.env.PATH, LC_ALL: "C" };
  try {
    await source.query("begin isolation level repeatable read read only");
    const snapshot = (await source.query("select pg_export_snapshot() as id")).rows[0].id;
    const rows = (await source.query<Location>(inventory)).rows;
    expect(rows.length).toBe(4);
    const { stdout } = await run(
      "pg_dump",
      [...flags, "--format=custom", "--snapshot", snapshot, "otr_attachment_fixture_v21"],
      { encoding: "buffer", env, maxBuffer: 8388608 },
    );
    await seal("database", stdout);
    await seal("manifest", Buffer.from(JSON.stringify(rows)));
    for (const row of rows) await seal(row.id, await volumes[row.store].read(row));
    await source.query("commit");
  } finally {
    source.release(true);
  }
  // Model an access removal after the restore point. No exposure before replay.
  const changes = (
    await pool.query(
      "update otr_attachment.objects set state='REVOKED' where id=$1 and state='BOUND' returning id",
      [revoked],
    )
  ).rows;
  expect(changes).toHaveLength(1);
  const restoreStart = Date.now();
  let imageProof: string | undefined;
  if (process.env.OTR_ATTACHMENT_SSD_DRILL === "yes") {
    const { stdout } = await run(
      "python3",
      ["-B", "scripts/attachments/ssd-drill.py", destination],
      { env },
    );
    restoreSource = join(dir, "reattached");
    imageProof = stdout.trim();
    expect(imageProof).toMatch(/^SSD_SEALED 6 [0-9.]+\nSSD_READ_ONLY 6 [0-9.]+$/);
  }
  await pool.query("create database " + database);
  const archive = join(dir, "restore.dump");
  await writeFile(archive, await unseal("database"), { flag: "wx", mode: 0o600 });
  await run(
    "pg_restore",
    [...flags, "--single-transaction", "--dbname", database, archive],
    { env },
  );
  const clean = new Pool({ database, host, user: "postgres", port: 5432 });
  try {
    const rows = (await clean.query<Location>(inventory)).rows;
    expect(rows).toEqual(JSON.parse((await unseal("manifest")).toString()));
    const root = join(dir, "restore");
    await mkdir(root, { mode: 0o700 });
    await writeFile(join(root, ".volume"), rows[0].store);
    for (const sub of ["objects", "staging", "quarantine"])
      await mkdir(join(root, sub), { mode: 0o700 });
    const volume = new PrivateVolume({
      id: rows[0].store,
      root,
      reserveBytes: 100,
      reserveInodes: 10,
    });
    for (const row of rows) {
      const content = await unseal(row.id);
      await volume.publish(row, [content], {
        max: row.size,
        size: row.size,
        sha256: row.sha256,
        inspect: async () => row.mediaType,
      });
      expect(await volume.read(row)).toEqual(content);
    }
    await clean.query("update otr_attachment.objects set state='REVOKED' where id=$1", [
      changes[0].id,
    ]);
    const allowed = (await clean.query<Location>(inventory)).rows;
    expect(allowed).toEqual((await pool.query(inventory)).rows);
    expect(allowed.some((r) => r.id === revoked)).toBe(false);
    for (const sql of [
      "select id,receipt_sha256 from trip_core_command_receipts order by id",
      "select item_id,document_id from trip_item_document_links order by item_id",
      "select operation_id,generation,valid_until,scopes from otr_attachment.file_decisions order by generation",
      "select operation_id,phase,digest from otr_attachment.file_admissions order by operation_id,phase",
    ]) {
      expect((await clean.query(sql)).rows).toEqual((await pool.query(sql)).rows);
    }
    if (imageProof)
      await writeFile(
        join(host, database + ".json"),
        JSON.stringify({
          imageProof,
          objects: rows.length,
          afterRevoke: allowed.length,
          snapshotMs: restoreStart - started,
          roundTripAndRestoreMs: Date.now() - restoreStart,
        }),
        { mode: 0o600, flag: "wx" },
      );
  } finally {
    await clean.end();
    key.fill(0);
  }
}
