import { z } from "zod";
import {
  describeUpload,
  uploadDescriptor,
  uploadRequest,
  uploadStatus,
} from "../../../src/data/api/documentUpload";
import { documentRef, saveDocument } from "./archive";
import { intentDigest, type AttachmentCatalog, type Reservation } from "./catalog";

export const uploadPath =
  /^\/v2\/(me|trips\/([^/]+))\/document-uploads\/([^/]+)(?:\/(content|commit))?$/;
const headers = { "Cache-Control": "private, no-store", Vary: "Authorization" };
export type NativeUploadPort = ReturnType<typeof createNativeUploadPort>;
export function createNativeUploadPort(
  catalog: AttachmentCatalog,
  environment: string,
  inspect: (bytes: Buffer, declared: string) => Promise<string>,
  allowPromotion = false,
) {
  return async (request: Request, account: string) => {
    const deny = (status = 404) =>
      Response.json(
        {
          error: {
            code:
              status === 409 ? "DOCUMENT_UPLOAD_CONFLICT" : "DOCUMENT_UPLOAD_UNAVAILABLE",
          },
        },
        { status, headers },
      );
    try {
      const url = new URL(request.url);
      const match = uploadPath.exec(url.pathname);
      if (!match || url.search || request.headers.has("content-encoding")) return deny();
      const trip = match[2] ? z.uuid().parse(match[2]) : undefined;
      const operation = z.uuid().parse(match[3]);
      const actor = { account: z.uuid().parse(account), client: "native", consent: 0 };
      const report = (row: Reservation) =>
        Response.json(
          uploadStatus.parse({
            state: row.state,
            operationId: operation,
            sessionId: row.id,
            documentId: row.resource_id,
            contentVersion: row.source_version,
            sha256: row.sha256,
            byteSize: row.size_bytes,
            receiptId: row.receipt_id,
          }),
          { headers },
        );
      if (request.method === "POST" && (!match[4] || match[4] === "commit")) {
        const raw = await request.text();
        if (Buffer.byteLength(raw) > 8192) return deny(413);
        const data = uploadRequest.parse(JSON.parse(raw));
        if (data.mediaType !== "application/pdf" || data.byteSize > 10 * 1024 * 1024)
          return deny(413);
        if (data.expectedRevision !== undefined && !allowPromotion) return deny();
        if (!trip && (data.links.length || data.expectedRevision)) return deny();
        const file = documentRef(
          environment,
          trip,
          actor.account,
          data.documentId,
          data.contentVersion,
        );
        const input = {
          actor,
          file,
          operation,
          max: data.byteSize,
          intent: intentDigest({ file, data: describeUpload(data) }),
        };
        if (!match[4]) return report(await catalog.reserve(input, true));
        const prior = await catalog.status(input);
        if (
          !prior ||
          prior.id !== request.headers.get("X-OTR-Upload") ||
          prior.size_bytes !== data.byteSize ||
          prior.sha256 !== data.sha256 ||
          prior.media_type !== data.mediaType
        )
          return deny(409);
        return report(
          await catalog.bind(input, input.intent, (db, obj, id) =>
            saveDocument(db, input, data, obj, id),
          ),
        );
      }
      if (
        (request.method === "GET" && !match[4]) ||
        (request.method === "PUT" && match[4] === "content")
      ) {
        const raw = request.headers.get("X-OTR-Document-Upload");
        if (!raw || raw.length > 8192) return deny();
        const data = uploadDescriptor.parse(JSON.parse(raw));
        if (request.method === "PUT" && data.promotion && !allowPromotion) return deny();
        const file = documentRef(
          environment,
          trip,
          actor.account,
          data.documentId,
          data.contentVersion,
        );
        const input = {
          actor,
          file,
          operation,
          max: data.byteSize,
          intent: intentDigest({ file, data }),
        };
        const prior = await catalog.status(input);
        if (!prior) return deny();
        if (request.method === "GET") return report(prior);
        if (
          prior.id !== request.headers.get("X-OTR-Upload") ||
          request.headers.get("Content-Type") !== data.mediaType ||
          !request.body
        )
          return deny();
        const body = request.body;
        const bytes = async function* (signal: AbortSignal) {
          const reader = body.getReader();
          const cancel = () => {
            void reader.cancel().catch(() => {});
          };
          signal.addEventListener("abort", cancel, { once: true });
          try {
            for (;;) {
              signal.throwIfAborted();
              const item = await reader.read();
              if (item.done) break;
              yield item.value;
            }
          } finally {
            signal.removeEventListener("abort", cancel);
            cancel();
            reader.releaseLock();
          }
        };
        const row = await catalog.receive(
          input,
          async (deadline) => bytes(AbortSignal.any([deadline, request.signal])),
          async (b) => {
            const media = await inspect(b, data.mediaType);
            if (media !== data.mediaType) throw Error("INVALID_MEDIA");
            return media;
          },
          { size: data.byteSize, sha256: data.sha256 },
        );
        return report(row);
      }
      return deny();
    } catch (error) {
      if (
        error instanceof Error &&
        "code" in error &&
        error.code === "23505" &&
        "constraint" in error &&
        [
          "unique_attachment_role",
          "trip_operational_documents_pkey",
          "inbox_pkey",
          "objects_actor_operation_id_key",
        ].includes(String(error.constraint))
      )
        return deny(409);
      if (
        error instanceof Error &&
        ["OPERATION_CONFLICT", "DOCUMENT_CONFLICT", "ITEM_LINK_CONFLICT"].includes(
          error.message,
        )
      )
        return deny(409);
      return deny(503);
    }
  };
}
