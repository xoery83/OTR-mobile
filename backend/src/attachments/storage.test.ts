import { createHash, randomUUID } from "node:crypto";
import {
  realpath,
  mkdtemp,
  mkdir,
  writeFile,
  rm,
  rename,
  symlink,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import fixture from "./fixtures.json";
import { PrivateVolume, moveObject, scopeDigest, type Location } from "./volume";
import {
  authorizeDelivery,
  cacheDisposition,
  cacheKey,
  canFetch,
  sourceState,
  logicalKey,
  placement,
  requireRegistered,
  usage,
  type FileRef,
} from "../../../src/domain/attachmentPolicy";
const f = fixture.resource;
const scope = { environment: "test", kind: "TRIP" as const, id: fixture.scope };
const [original, preview, thumbnail] = f.renditions.map((r) => ({
  ...scope,
  resource: f.businessId,
  domain: f.kind,
  version: f.sourceVersion,
  role: r.role,
  spec: r.spec,
}));
const digest = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const bytes = Buffer.from(f.renditions[0].contentSeed);
const previewBytes = Buffer.from(f.renditions[1].contentSeed);
const payload = { file: preview, objectId: preview.role, bytes: previewBytes };
const ref = (r: FileRef) => ({
  objectId: r.role,
  sha256: digest(r.role === "PREVIEW" ? previewBytes : bytes),
  subject: "C",
  file: r,
  action: "VIEW",
  generation: 1,
  accountGeneration: 5,
  expires: 30,
});
let dir: string;
let stores: Record<string, PrivateVolume>;
beforeEach(async () => {
  dir = await mkdtemp(join(await realpath(tmpdir()), "tripxo-volume-"));
  stores = {};
  for (const [id, name] of Object.entries(fixture.stores)) {
    const root = join(dir, name);
    await mkdir(root, { mode: 0o700 });
    await writeFile(join(root, ".volume"), id);
    for (const sub of ["objects", "staging", "quarantine"])
      await mkdir(join(root, sub), { mode: 0o700 });
    stores[id] = new PrivateVolume({ root, id, reserveBytes: 1, reserveInodes: 1 });
  }
});
afterEach(() => rm(dir, { recursive: true, force: true }));
function put(store: string, b = bytes, id: string = randomUUID()) {
  return stores[store].publish({ scope: scopeDigest(scope), id }, [b], {
    max: 1024,
    sha256: digest(b),
    size: b.length,
    inspect: async () => "text/plain",
  });
}
it("X01 three immutable roles and idempotent replay", async () => {
  const keys = new Set<string>();
  for (const [i, r] of [original, preview, thumbnail, original].entries()) {
    keys.add(logicalKey(r));
    const rendition = f.renditions[i % 3];
    const loc = await put(
      rendition.volume,
      Buffer.from(rendition.contentSeed),
      i === 3 ? first : firstIds[i],
    );
    expect(await stores[rendition.volume].read(loc)).toEqual(
      Buffer.from(rendition.contentSeed),
    );
  }
  expect(keys.size).toBe(3);
});
const firstIds = f.renditions.map(() => randomUUID()),
  first = firstIds[0];
it("X02 pins by role, moves by CAS and verifies rollback", async () => {
  const policy = { default: "V1", domains: { [f.kind]: { roles: { ORIGINAL: "V2" } } } };
  expect(
    [original, preview, { ...original, domain: "DOCUMENT" }].map((r) =>
      placement(r, policy),
    ),
  ).toEqual(["V2", "V1", "V1"]);
  let current = await put("V2");
  const start = current;
  const cas = async (old: Location, next: Location) => {
    if (current.revision !== old.revision) return false;
    current = next;
    return true;
  };
  await moveObject(current, stores, "V1", cas);
  expect(current.store).toBe("V1");
  await expect(moveObject(start, stores, "V1", cas)).rejects.toThrow("STALE");
  await moveObject(current, stores, "V2", cas);
  expect(current).toEqual({ ...start, revision: 3 });
  expect(await stores.V2.read(current)).toEqual(bytes);
});
it("X03 no implicit fallback or extra rights", async () => {
  const loc = await put("V1", previewBytes);
  const source = await put("V2");
  const read = vi.fn(async (file: FileRef, objectId: string) => ({
    file,
    objectId,
    bytes: await stores.V1.read(loc),
  }));
  const decide = () => ref(preview);
  expect(await authorizeDelivery(ref(preview), decide, () => 1, read)).toEqual(
    previewBytes,
  );
  await expect(
    authorizeDelivery(
      ref(preview),
      decide,
      () => 1,
      async () => ({ ...payload, bytes: await stores.V2.read(source) }),
    ),
  ).rejects.toThrow();
  await expect(
    authorizeDelivery(
      ref(preview),
      decide,
      () => 1,
      async () => ({ ...payload, file: original }),
    ),
  ).rejects.toThrow();
  for (const request of [
    ref(original),
    { ...ref(preview), action: "EXPORT" },
    { ...ref(preview), action: "SHARE" },
  ])
    await expect(authorizeDelivery(request, decide, () => 1, read)).rejects.toThrow();
  await expect(
    authorizeDelivery(
      ref(preview),
      decide,
      () => 1,
      async () => null,
    ),
  ).rejects.toThrow();
  expect(read).toHaveBeenCalledTimes(1);
});
it("X04 late derivatives fail on source or spec change", async () => {
  for (const [file, next] of [
    [thumbnail, { ...thumbnail, version: 2 }],
    [preview, { ...preview, spec: "preview-2" }],
  ]) {
    expect(cacheKey(ref(file))).not.toBe(cacheKey(ref(next)));
    await expect(
      authorizeDelivery(
        ref(file),
        () => ref(next),
        () => 1,
        async () => payload,
      ),
    ).rejects.toThrow();
  }
  expect(logicalKey(original)).toBe(logicalKey({ ...original }));
});
it("X05 pin protects against pressure only", () => {
  expect(canFetch("AUTO", "wifi", false)).toBe(true);
  expect(canFetch("ON_DEMAND", "wifi", false)).toBe(false);
  expect(canFetch("WIFI", "cellular", false)).toBe(false);
  expect(cacheDisposition("PINNED", ref(preview), 20, true)).toBe("KEEP");
  expect(cacheDisposition("PINNED", ref(preview), 30, true)).toBe("PURGE");
  expect(cacheDisposition("SOURCE", null, 31, true)).toBe("KEEP");
  expect(cacheDisposition("CACHE", ref(preview), 20, true)).toBe("PURGE");
});
it("X06 re-evaluates independent grants and account switch after transfer", async () => {
  const grants = new Set(["a", "b"]);
  const decision = () => (grants.size ? ref(preview) : null);
  grants.delete("a");
  expect(
    await authorizeDelivery(
      ref(preview),
      decision,
      () => 1,
      async () => payload,
    ),
  ).toBe(previewBytes);
  await expect(
    authorizeDelivery(
      ref(preview),
      decision,
      () => 1,
      async () => {
        grants.clear();
        return payload;
      },
    ),
  ).rejects.toThrow();
  let current = ref(preview);
  await expect(
    authorizeDelivery(
      ref(preview),
      () => current,
      () => 1,
      async () => {
        current = { ...current, subject: "D", accountGeneration: 6 };
        return payload;
      },
    ),
  ).rejects.toThrow();
});
it("X07 meter by resource and location independent of links and payer", async () => {
  const asset = {
    file: original,
    location: await put("V2"),
    owner: f.owner,
    actor: f.actor,
    via: f.via,
    billingSubject: f.billingSubject,
  };
  expect(usage([asset, { ...asset, billingSubject: "D" }])).toEqual({
    logical: bytes.length,
    physical: bytes.length,
    objects: 1,
  });
  expect(asset.owner).toBe("B");
  expect(asset.via).toBe("agentB");
  await expect(
    authorizeDelivery(
      { ...ref(original), subject: "D" },
      () => null,
      () => 1,
      async () => payload,
    ),
  ).rejects.toThrow();
});
it("X08 unavailable source is never uploaded as empty", async () => {
  expect(sourceState(null, false)).toBe("UNAVAILABLE");
  await expect(put("V1", Buffer.alloc(0))).rejects.toThrow();
  expect(sourceState(bytes.length, false)).toBe("READY");
  const saved = await put("V1");
  expect(sourceState(saved.size, true)).toBe("BOUND");
});
it("X09 closed production registry, distinct domains", () => {
  const document = { ...original, domain: "DOCUMENT" },
    receipt = { ...original, domain: "RECEIPT" };
  requireRegistered(document);
  requireRegistered(receipt);
  expect(logicalKey(document)).not.toBe(logicalKey(receipt));
  for (const r of [original, preview, { ...document, role: "UNKNOWN" }])
    expect(() => requireRegistered(r)).toThrow();
});
it("rejects overwrite, traversal, symlink, missing mount and corrupted bytes", async () => {
  const loc = await put("V1");
  await expect(put("V1", Buffer.from("changed"), loc.id)).rejects.toThrow();
  await expect(put("V1", bytes, "../bad")).rejects.toThrow();
  const root = join(dir, fixture.stores.V1);
  await rename(join(root, "objects"), join(root, "old"));
  await symlink(join(root, "old"), join(root, "objects"));
  await expect(stores.V1.read(loc)).rejects.toThrow();
  await writeFile(join(root, ".volume"), "missing");
  await expect(put("V1")).rejects.toThrow();
});
