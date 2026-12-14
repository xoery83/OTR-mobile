import { createHash } from "node:crypto";
import { z } from "zod";
import {
  coreHashValue,
  coreReadManifestSchema,
  coreReadPageSchema,
  type CoreReadRecord,
  makeCoreReadCollection,
  validateCoreReadCollection,
} from "../src/domain/trip/tripCoreV2Read";
import type { ImportHash } from "../src/domain/trip/flightImportReview";

export type PublicCoreAccountReference = (
  tripId: string,
  readerAccountId: string,
  accountId: string,
) => string;

const collectionSchema = z.strictObject({
  manifest: coreReadManifestSchema,
  pages: z.array(coreReadPageSchema),
});

const hash: ImportHash = async (bytes) => createHash("sha256").update(bytes).digest("hex");
const accountFields = ["account_id", "owner_account_id", "linked_by", "created_by"] as const;

export function projectPublicCoreRecord(
  record: CoreReadRecord,
  accountReference: (id: string) => string,
): CoreReadRecord {
  const projectRow = (row: Record<string, unknown>) => {
    const projected = { ...row };
    for (const field of accountFields) {
      const value = row[field];
      if (typeof value === "string") projected[field] = accountReference(value);
    }
    return projected;
  };
  const body = record.body as Record<string, unknown>;
  return {
    ...record,
    body: record.kind === "RELATION"
      ? { ...body, row: projectRow(body.row as Record<string, unknown>) }
      : projectRow(body),
  };
}

export async function projectPublicCoreCollection(
  raw: unknown,
  readerAccountId: string,
  tripId: string,
  reference: PublicCoreAccountReference,
) {
  const { manifest, pages } = collectionSchema.parse(raw);
  const source = await validateCoreReadCollection(manifest, pages, readerAccountId, tripId, hash);

  const accountReference = (id: string) => reference(tripId, readerAccountId, id);
  const readerReference = accountReference(readerAccountId);
  const records = source.records.map((record) => projectPublicCoreRecord(record, accountReference));
  const callerBindings = source.bindings
    .filter((binding) => binding.account_id === readerAccountId)
    .map((binding) => ({ ...binding, account_id: readerReference }));
  const {
    readVersion: _readVersion, projectionVersion: _projectionVersion, complete: _complete,
    rosters: _rosters, pages: _pages, manifestSha256: _manifestHash, ...header
  } = source.manifest;
  return makeCoreReadCollection(records, {
    ...header,
    actorAccountId: readerReference,
    actorPersonBindingHash: await coreHashValue("otr-trip-core-person-bindings-v2", callerBindings, hash),
  }, hash);
}
