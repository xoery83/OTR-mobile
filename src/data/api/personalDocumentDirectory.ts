import { z } from "zod";
import { uploadRequest } from "./documentUpload";
const { documentId, title, contentVersion, sha256, byteSize } = uploadRequest.shape;
export const personalDocument = z.strictObject({
  documentId,
  title,
  contentVersion,
  sha256,
  byteSize: byteSize.max(10 * 1024 ** 2),
  mediaType: z.literal("application/pdf"),
  revision: z.number().int().positive().safe(),
  createdAt: z.iso.datetime(),
  receiptId: z.uuid(),
});
export type PersonalDocument = z.infer<typeof personalDocument>;
export const personalPage = z.strictObject({
  version: z.string().regex(/^[a-f0-9]{64}$/),
  documents: z.array(personalDocument).max(100),
  after: z.uuid().nullable(),
});
