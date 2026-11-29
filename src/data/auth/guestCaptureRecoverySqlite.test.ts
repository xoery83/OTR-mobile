import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { copyFrozenGuestSqlite } from "./guestCaptureRecoverySqlite";

const name = "guest.db";

function isolated() {
  const root = mkdtempSync(join(tmpdir(), "otr-guest-copy-"));
  const source = join(root, "source");
  const scratch = join(root, "scratch");
  mkdirSync(source);
  mkdirSync(scratch);
  const fingerprint = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");
  return {
    path: join(source, name),
    destination: join(scratch, name),
    files: {
      listSource: () => readdirSync(source),
      sourceFingerprint: (file: string) => fingerprint(join(source, file)),
      async copy(file: string) {
        await new Promise<void>(resolve => setImmediate(resolve));
        copyFileSync(join(source, file), join(scratch, file));
      },
      copyFingerprint: (file: string) => fingerprint(join(scratch, file)),
      readCopiedJournalTail: (file: string) => readFileSync(join(scratch, file)).subarray(-8),
    },
    sourceSnapshot: () => readdirSync(source).map(file => [file, fingerprint(join(source, file))]),
    copiedFiles: () => readdirSync(scratch).sort(),
    cleanup: () => rmSync(root, { recursive: true }),
  };
}

it.each(["DELETE", "WAL"] as const)("reads committed rows from a %s copy and leaves the original directory byte-for-byte unchanged", async (mode) => {
  const f = isolated();
  const writer = new DatabaseSync(f.path);
  try {
    writer.exec(`PRAGMA journal_mode=${mode}; CREATE TABLE retained (id INTEGER); INSERT INTO retained VALUES (42)`);
    const before = f.sourceSnapshot();
    await copyFrozenGuestSqlite(name, f.files);
    expect(f.copiedFiles()).toEqual(mode === "WAL" ? [name, name + "-wal"] : [name]);
    const reader = new DatabaseSync(f.destination);
    try {
      reader.exec("PRAGMA query_only=ON");
      expect(reader.prepare("SELECT * FROM retained").all()).toEqual([{ id: 42 }]);
    } finally { reader.close(); }
    expect(f.sourceSnapshot()).toEqual(before);
  } finally {
    writer.close();
    f.cleanup();
  }
});

it("recovers a hot rollback journal only in the copy", async () => {
  const f = isolated();
  try {
    execFileSync(process.execPath, ["-e", `
      const { DatabaseSync } = require("node:sqlite");
      const db = new DatabaseSync(process.argv[1]);
      db.exec("PRAGMA journal_mode=DELETE; CREATE TABLE retained (n INTEGER, value BLOB)");
      let insert = db.prepare("INSERT INTO retained VALUES (?, zeroblob(4096))");
      db.exec("BEGIN");
      for (let n = 0; n < 64; n++) insert.run(n);
      db.exec("COMMIT; PRAGMA cache_size=4; BEGIN; UPDATE retained SET n=n+1000, value=randomblob(4096)");
      process.exit(0);
    `, f.path]);
    const before = f.sourceSnapshot();
    expect(before.map(([file]) => file)).toContain(name + "-journal");
    await copyFrozenGuestSqlite(name, f.files);
    const reader = new DatabaseSync(f.destination);
    try {
      reader.exec("PRAGMA query_only=ON");
      expect(reader.prepare("SELECT count(*) AS n, max(n) AS max FROM retained").get())
        .toEqual({ n: 64, max: 63 });
    } finally { reader.close(); }
    expect(f.sourceSnapshot()).toEqual(before);
  } finally { f.cleanup(); }
});

it("rejects a changing source or a journal that may reference a super-journal", async () => {
  const f = isolated();
  try {
    writeFileSync(f.path, "database fixture");
    await expect(copyFrozenGuestSqlite(name, {
      ...f.files,
      async copy(file) {
        await f.files.copy(file);
        writeFileSync(f.path, "database changed");
      },
    })).rejects.toThrow("GUEST_CAPTURE_SOURCE_SQLITE_CHANGED");
    writeFileSync(f.path + "-journal", Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 1, 0xd9, 0xd5, 0x05, 0xf9, 0x20, 0xa1, 0x63, 0xd7]));
    await expect(copyFrozenGuestSqlite(name, f.files))
      .rejects.toThrow("GUEST_CAPTURE_SOURCE_SQLITE_SUPER_JOURNAL");
  } finally { f.cleanup(); }
});
