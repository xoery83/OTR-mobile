import { z } from "zod";
import type { AttachmentStorageProvider } from "../attachmentStorageProvider";
import type { FileRef } from "../../../src/domain/attachmentPolicy";
import { intentDigest, type AttachmentCatalog, type Principal } from "./catalog";

export type ReceiptStorage = {
  write: "VOLUME" | "PAUSED";
  provider: (
    account: string,
    trip: string,
    receipt: string,
    row: Record<string, unknown>,
  ) => AttachmentStorageProvider;
};
export function receiptStorage(
  catalog: AttachmentCatalog,
  environment: string,
  inspect: (bytes: Buffer, media: string) => Promise<string>,
  write: ReceiptStorage["write"],
): ReceiptStorage {
  return {
    write,
    provider(account, trip, receipt, row) {
      const actor: Principal = { account, client: "ledger", consent: 0 };
      const file: FileRef = {
        environment,
        id: trip,
        kind: "TRIP",
        resource: receipt,
        domain: "RECEIPT",
        version: 1,
        role: "ORIGINAL",
        spec: "original",
      };
      const expected = {
        size: z.coerce
          .number()
          .int()
          .min(1)
          .max(15 * 1024 * 1024)
          .parse(row.size_bytes),
        sha256: z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .parse(row.sha256),
      };
      const media = z
        .enum(["application/pdf", "image/jpeg", "image/png"])
        .parse(row.mime_type);
      const check = (key: string) => {
        if (
          key !== trip + "/" + receipt + "/original" ||
          key !== row.object_path ||
          trip !== row.journey_id ||
          receipt !== row.id ||
          row.deleted_at
        )
          throw Error("RECEIPT_SCOPE");
      };
      async function read(key: string) {
        check(key);
        const result = await catalog.read(actor, file);
        if (
          result.location.sha256 !== expected.sha256 ||
          result.location.size !== expected.size ||
          result.location.mediaType !== media
        )
          throw Error("RECEIPT_MISMATCH");
        return result.bytes;
      }
      return {
        read,
        async stat(key) {
          await read(key);
          return {
            byteCount: expected.size,
            contentType: media,
            sha256: expected.sha256,
          };
        },
        async put(key, bytes, type) {
          check(key);
          if (write !== "VOLUME" || row.created_by !== account || type !== media)
            throw Error("RECEIPT_WRITE_CLOSED");
          const intent = intentDigest({ file, media, ...expected });
          const input = { actor, file, operation: receipt, intent, max: expected.size };
          await catalog.reserve(input, true);
          await catalog.receive(
            input,
            async () => [bytes],
            async (b) => {
              if ((await inspect(b, media)) !== media) throw Error("RECEIPT_MEDIA");
              return media;
            },
            expected,
          );
          // The asset already exists. Ledger completion still controls availability.
          await catalog.bind(input, intent, async () => {});
        },
      };
    },
  };
}
