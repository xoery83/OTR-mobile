import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";
import { canonicalCoreJson } from "../../domain/trip/tripCoreV2Json";
import { z } from "zod";
const revision = z.number().int().positive().safe();
export const uploadRequest = z
  .strictObject({
    version: z.literal(1),
    documentId: z.uuid(),
    contentVersion: revision,
    expectedRevision: revision.optional(),
    title: z
      .string()
      .min(1)
      .max(200)
      .regex(/^[^/\\\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+$/)
      .refine((s) => !!s.trim() && s !== "." && s !== ".."),
    mediaType: z.enum(["application/pdf", "image/jpeg", "image/png", "text/plain"]),
    byteSize: z
      .number()
      .int()
      .positive()
      .max(12 * 1024 * 1024),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    links: z.array(z.strictObject({ itemId: z.uuid(), revision })).max(6),
  })
  .refine(
    (v) =>
      (v.mediaType !== "text/plain" || v.byteSize <= 1024 * 1024) &&
      (v.expectedRevision !== undefined || v.contentVersion === 1) &&
      new Set(v.links.map((l) => l.itemId)).size === v.links.length,
  );
export type DocumentUpload = z.infer<typeof uploadRequest>;
export const uploadStatus = z.strictObject({
  state: z.enum(["RESERVED", "RECEIVING", "VERIFIED", "BOUND"]),
  sessionId: z.uuid(),
  operationId: z.uuid(),
  documentId: z.uuid(),
  contentVersion: revision,
  sha256: z.string().nullable(),
  byteSize: z.number().nullable(),
  receiptId: z.uuid().nullable(),
});

// Keep names and link targets out of GET and binary PUT headers.
export const uploadDescriptor = z.strictObject({
  documentId: z.uuid(),
  contentVersion: revision,
  byteSize: z
    .number()
    .int()
    .positive()
    .max(12 * 1024 * 1024),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  mediaType: uploadRequest.shape.mediaType,
  promotion: z.boolean(),
  metadataDigest: z.string().regex(/^[a-f0-9]{64}$/),
});
export function describeUpload(data: DocumentUpload) {
  const { documentId, contentVersion, byteSize, sha256: hash, mediaType } = data;
  return {
    documentId,
    contentVersion,
    byteSize,
    sha256: hash,
    mediaType,
    promotion: data.expectedRevision !== undefined,
    metadataDigest: bytesToHex(sha256(canonicalCoreJson(data))),
  };
}
