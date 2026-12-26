// Run only in a disposable Linux container with three dedicated tmpfs mounts.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, readdir, rm, statfs, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PrivateVolume, scopeDigest } from "../../backend/src/attachments/volume";
import { hotelPdf } from "../../backend/src/attachments/hotelFixture.testHelper";

const sample = hotelPdf();
const sha256 = createHash("sha256").update(sample).digest("hex");
const options = {
  id: "isolated-v21",
  reserveBytes: 4096,
  reserveInodes: 4,
};
const scope = scopeDigest({
  environment: "fault-drill",
  kind: "TRIP",
  id: randomUUID(),
});
const key = () => ({ scope, id: randomUUID() });
const mediaType = "application/pdf";
const limits = {
  size: sample.length,
  max: sample.length,
  sha256,
  inspect: async (bytes: Buffer) => (bytes.equals(sample) ? mediaType : ""),
};

async function prepare(root: string) {
  const fs = await statfs(root);
  assert.equal(fs.type, 0x01021994, "EXPECTED_LINUX_TMPFS");
  assert.ok(fs.blocks * fs.bsize <= 2 * 1024 * 1024, "EXPECTED_SMALL_TMPFS");
  assert.deepEqual(await readdir(root), []);
  for (const dir of ["objects", "staging", "quarantine"]) {
    await mkdir(join(root, dir), { mode: 0o700 });
  }
  await writeFile(join(root, ".volume"), options.id, {
    mode: 0o600,
    flag: "wx",
  });
  const volume = new PrivateVolume({ root, ...options });
  const prior = await volume.publish(key(), [sample], limits);
  assert.deepEqual(await volume.read(prior), sample);
  return { volume, prior };
}

async function checkCapacity(kind: "blocks" | "inodes", root: string) {
  const { volume, prior } = await prepare(root);
  const filler = join(root, "filler");
  await mkdir(filler, { mode: 0o700 });
  if (kind === "blocks") {
    const file = await open(join(filler, "payload"), "wx", 0o600);
    const block = Buffer.alloc(4096, 1);
    try {
      await assert.rejects(
        async () => {
          for (let page = 0; page < 1024; page++) await file.writeFile(block);
        },
        { code: "ENOSPC" },
      );
    } finally {
      await file.close();
    }
    assert.equal((await statfs(root)).bavail, 0);
  } else {
    await assert.rejects(
      async () => {
        for (let entry = 0; entry < 128; entry++) {
          await writeFile(join(filler, String(entry)), "", {
            mode: 0o600,
            flag: "wx",
          });
        }
      },
      { code: "ENOSPC" },
    );
    assert.equal((await statfs(root)).ffree, 0);
  }
  await assert.rejects(volume.publish(key(), [sample], limits), /VOLUME_FULL/);
  assert.deepEqual(await readdir(join(root, "staging")), []);
  assert.deepEqual(await volume.read(prior), sample);
  await rm(filler, { recursive: true });
  const recovered = await volume.publish(key(), [sample], limits);
  assert.deepEqual(await volume.read(recovered), sample);
  console.log(`${kind}: ENOSPC, bounded refusal, prior retained, recovered digest`);
}

async function main() {
  assert.equal(process.getuid?.(), 10001);
  await checkCapacity("blocks", "/fault-blocks");
  await checkCapacity("inodes", "/fault-inodes");
  const root = "/fault-scanner";
  const { volume, prior } = await prepare(root);
  const readOnly = new PrivateVolume({ root, ...options, readOnly: true });
  await assert.rejects(readOnly.publish(key(), [sample], limits), /WRITE_CLOSED/);
  assert.deepEqual(await readOnly.read(prior), sample);
  const afterMissingMount = new PrivateVolume({
    root: root + "/missing",
    ...options,
  });
  await assert.rejects(afterMissingMount.publish(key(), [sample], limits), {
    code: "ENOENT",
  });
  const requested = key();
  await assert.rejects(
    volume.publish(requested, [sample], {
      ...limits,
      async inspect() {
        throw Error("SCANNER_UNAVAILABLE");
      },
    }),
    /SCANNER_UNAVAILABLE/,
  );
  assert.deepEqual(await readdir(join(root, "staging")), []);
  assert.deepEqual(await volume.read(prior), sample);
  assert.deepEqual(
    await volume.read(await volume.publish(requested, [sample], limits)),
    sample,
  );
  console.log("readonly, missing mount, scanner failure and recovery: passed");
}

await main();
