import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { open, link, unlink, mkdir, lstat, realpath, statfs } from "node:fs/promises";
import { join, isAbsolute } from "node:path";
import type { AttachmentScope } from "../../../src/domain/attachmentPolicy";

export type ObjectKey = { scope: string; id: string };
export type Location = ObjectKey & {
  store: string;
  revision: number;
  sha256: string;
  size: number;
  mediaType: string;
};
type Limits = {
  max: number;
  size?: number;
  sha256?: string;
  inspect: (bytes: Buffer) => Promise<string>;
  signal?: AbortSignal;
  beforeLink?: () => void | Promise<void>;
};
const fail = () => {
  throw Error("ATTACHMENT_INTEGRITY");
};
const hash = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const maximum = 15 * 1024 * 1024;
export function scopeDigest({ environment, kind, id }: AttachmentScope) {
  return hash(Buffer.from(JSON.stringify(["v1", environment, kind, id])));
}
async function syncDir(path: string) {
  const h = await open(
    path,
    constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
  );
  try {
    await h.sync();
  } finally {
    await h.close();
  }
}
async function bounded(path: string, size: number) {
  const h = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const s = await h.stat();
    if (!s.isFile() || s.size !== size || size < 1 || size > maximum) fail();
    const bytes = Buffer.alloc(size);
    let offset = 0;
    while (offset < size) {
      const { bytesRead } = await h.read(bytes, offset, size - offset, offset);
      if (!bytesRead) fail();
      offset += bytesRead;
    }
    if ((await h.stat()).size !== size) fail();
    return bytes;
  } finally {
    await h.close();
  }
}
export class PrivateVolume {
  constructor(
    private readonly config: {
      root: string;
      id: string;
      reserveBytes: number;
      reserveInodes: number;
      readOnly?: boolean;
    },
  ) {
    if (
      !isAbsolute(config.root) ||
      !/^[-a-zA-Z0-9]{1,64}$/.test(config.id) ||
      ![config.reserveBytes, config.reserveInodes].every(
        (v) => Number.isSafeInteger(v) && v > 0,
      )
    )
      throw Error("VOLUME_CONFIG");
  }
  private async directory(path: string, device: number) {
    const s = await lstat(path);
    if (
      !s.isDirectory() ||
      s.dev !== device ||
      (s.mode & 0o077) !== 0 ||
      s.uid !== process.getuid?.()
    )
      throw Error("PRIVATE_VOLUME_REQUIRED");
  }
  async assertCapacity(reserved: number, count: number) {
    const { root, reserveBytes, reserveInodes, readOnly } = this.config;
    await this.check();
    const space = await statfs(root);
    if (
      readOnly ||
      !Number.isSafeInteger(reserved) ||
      !Number.isSafeInteger(count) ||
      space.bavail * space.bsize < reserved + reserveBytes ||
      space.ffree < reserveInodes + 6 * count
    )
      throw Error("VOLUME_FULL");
  }
  private async check() {
    const { root, id } = this.config;
    const s = await lstat(root);
    if ((await realpath(root)) !== root) throw Error("VOLUME_IDENTITY");
    await this.directory(root, s.dev);
    if ((await bounded(join(root, ".volume"), id.length)).toString() !== id)
      throw Error("VOLUME_IDENTITY");
    return s.dev;
  }
  private async resolve(key: ObjectKey, write = false) {
    if (
      !/^[a-f0-9]{64}$/.test(key.scope) ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
        key.id,
      )
    )
      fail();
    const dev = await this.check();
    let parent = join(this.config.root, "objects");
    await this.directory(parent, dev);
    for (const segment of [
      "v1",
      key.scope.slice(0, 2),
      key.scope.slice(2, 4),
      key.scope,
    ]) {
      const path = join(parent, segment);
      if (write) {
        try {
          await mkdir(path, { mode: 0o700 });
          await syncDir(parent);
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
        }
      }
      await this.directory(path, dev);
      parent = path;
    }
    return { parent, path: join(parent, key.id) };
  }
  async read(loc: Location) {
    if (loc.store !== this.config.id) fail();
    const { path } = await this.resolve(loc);
    const bytes = await bounded(path, loc.size);
    if (hash(bytes) !== loc.sha256) fail();
    return bytes;
  }
  // Caller holds a durable budget reservation, never a database lock across I/O.
  async publish(
    key: ObjectKey,
    source: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
    limits: Limits,
  ): Promise<Location> {
    const { root, id, readOnly } = this.config;
    if (
      readOnly ||
      !Number.isSafeInteger(limits.max) ||
      limits.max < 1 ||
      limits.max > maximum
    )
      throw Error("WRITE_CLOSED");
    const dev = await this.check();
    const staging = join(root, "staging");
    await this.directory(staging, dev);
    await this.directory(join(root, "quarantine"), dev);
    await this.assertCapacity(limits.max, 1);
    const temp = join(staging, randomUUID());
    const handle = await open(temp, "wx", 0o600);
    let size = 0;
    const digest = createHash("sha256");
    try {
      try {
        for await (const chunk of source) {
          limits.signal?.throwIfAborted();
          if (!(chunk instanceof Uint8Array) || (size += chunk.byteLength) > limits.max)
            fail();
          digest.update(chunk);
          await handle.writeFile(chunk);
        }
        await handle.sync();
      } finally {
        await handle.close();
      }
      const sha256 = digest.digest("hex");
      if (
        !size ||
        (limits.size !== undefined && limits.size !== size) ||
        (limits.sha256 !== undefined && limits.sha256 !== sha256)
      )
        fail();
      const bytes = await bounded(temp, size);
      if (hash(bytes) !== sha256) fail();
      const mediaType = await limits.inspect(bytes);
      if (!mediaType) fail();
      limits.signal?.throwIfAborted();
      const { path, parent } = await this.resolve(key, true);
      const result = {
        id: key.id,
        scope: key.scope,
        store: id,
        revision: 1,
        mediaType,
        sha256,
        size,
      };
      // link is atomic and fails on an existing destination, including racing publishers.
      await limits.beforeLink?.();
      limits.signal?.throwIfAborted();
      try {
        await link(temp, path);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      }
      await syncDir(parent);
      await this.read(result);
      return result;
    } finally {
      await unlink(temp);
    }
  }
}

export async function moveObject(
  old: Location,
  stores: Record<string, PrivateVolume>,
  target: string,
  compareAndSwap: (from: Location, to: Location) => Promise<boolean>,
) {
  if (!stores[target] || old.store === target) throw Error("INVALID_TARGET");
  const bytes = await stores[old.store].read(old);
  const next = await stores[target].publish(old, [bytes], {
    max: old.size,
    size: old.size,
    sha256: old.sha256,
    inspect: async () => old.mediaType,
  });
  next.revision = old.revision + 1;
  if (!(await compareAndSwap(old, next))) throw Error("STALE_LOCATION");
  await stores[target].read(next);
  return next;
}
