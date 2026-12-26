import { Directory, File, Paths } from "expo-file-system";
import { z } from "zod";
import type { CacheFiles } from "../repositories/documentCache";
const root = new Directory(Paths.cache, "otr-document-copies");
const file = (id: string) => new File(root, z.uuid().parse(id));
export const documentCacheFiles: CacheFiles = {
  list() {
    if (!root.exists) return [];
    return root
      .list()
      .flatMap((entry) =>
        entry instanceof File && z.uuid().safeParse(entry.name).success
          ? [entry.name]
          : [],
      );
  },
  async save(id, bytes) {
    root.create({ intermediates: true, idempotent: true });
    const output = file(id);
    output.create({ overwrite: false });
    try {
      output.write(bytes);
    } catch (e) {
      if (output.exists) output.delete();
      throw e;
    }
  },
  async read(id, length) {
    const input = file(id);
    return input.exists && input.size === length ? input.bytes() : null;
  },
  exists(id, length) {
    const input = file(id);
    return input.exists && input.size === length;
  },
  remove(id) {
    const output = file(id);
    if (output.exists) output.delete();
  },
};
