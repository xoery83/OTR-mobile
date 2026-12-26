import { z } from "zod";
import { personalPage } from "../../../src/data/api/personalDocumentDirectory";
import type { CorePgLease } from "../tripCoreV2PgStorage";
import { documentRef } from "./archive";
import { scopeDigest } from "./volume";
import type { AttachmentCatalog, Transaction } from "./catalog";
export const personalPath = /^\/v2\/me\/documents(?:\/([^/]+)\/original)?$/;
const visible = `from otr_attachment.inbox i join otr_attachment.objects o
 on i.object_id=o.id and o.resource_id=i.id and o.owner_id=i.account_id and o.actor=i.account_id
 where i.account_id=$1 and i.hidden_at is null and o.scope=$2 and o.trip_id is null
 and o.domain='DOCUMENT' and o.file_role='ORIGINAL' and o.spec='original'
 and o.state='BOUND' and o.media_type='application/pdf'`;
function key(environment: string, account: string) {
  return [account, scopeDigest({ environment, kind: "INBOX", id: account })];
}
export async function inboxAccess(
  db: CorePgLease,
  environment: string,
  account: string,
  id: string,
  version: number,
) {
  const { rows } = await db.query(
    `select i.revision::text as revision ${visible} and i.id=$3 and o.source_version=$4`,
    [...key(environment, account), id, version],
  );
  if (rows.length !== 1) throw Error("UNAVAILABLE");
  return String(rows[0].revision);
}
export function createPersonalRead(
  catalog: AttachmentCatalog,
  environment: string,
  transaction: Transaction,
  enabled: (actor: string) => boolean,
) {
  return async (request: Request, actor: string) => {
    const headers = {
      "Cache-Control": "private, no-store",
      Vary: "Authorization",
      "X-Content-Type-Options": "nosniff",
    };
    const deny = (status = 404) => new Response(null, { status, headers });
    const url = new URL(request.url);
    const match = personalPath.exec(url.pathname);
    if (
      !match ||
      request.method !== "GET" ||
      !enabled(actor) ||
      !z.uuid().safeParse(actor).success
    )
      return deny();
    if (match[1]) {
      if (
        url.search ||
        !z.uuid().safeParse(match[1]).success ||
        request.headers.has("range")
      )
        return deny();
      const raw = request.headers.get("X-OTR-Content-Version");
      const version = Number(raw);
      const etag = request.headers.get("If-Match");
      if (
        !Number.isSafeInteger(version) ||
        version < 1 ||
        String(version) !== raw ||
        !etag ||
        !/^"[a-f0-9]{64}"$/.test(etag)
      )
        return deny();
      try {
        const { bytes, location } = await catalog.read(
          { account: actor, client: "native", consent: 0 },
          documentRef(environment, undefined, actor, match[1], version),
        );
        if (request.signal.aborted || etag !== '"' + location.sha256 + '"') return deny();
        return new Response(Uint8Array.from(bytes), {
          headers: {
            ...headers,
            "Content-Type": "application/octet-stream",
            "Content-Length": String(bytes.length),
            ETag: etag,
            "X-OTR-Content-Version": raw,
          },
        });
      } catch {
        return deny();
      }
    }
    const after = url.searchParams.get("after"),
      version = url.searchParams.get("version");
    if (
      url.search &&
      (url.searchParams.size !== 2 ||
        !z.uuid().safeParse(after).success ||
        !personalPage.shape.version.safeParse(version).success)
    )
      return deny();
    try {
      const { rows } = await transaction((db) =>
        db.query(
          `with directory as materialized (
     select i.id as "documentId",i.title,i.revision::float8 as revision,i.created_at as "createdAt",
       o.receipt_id as "receiptId",o.sha256,o.size_bytes as "byteSize",o.media_type as "mediaType",o.source_version as "contentVersion"
     ${visible}
   ), epoch as (
     select encode(sha256(convert_to(coalesce(string_agg(to_jsonb(d)::text,',' order by "documentId"),''),'UTF8')),'hex') as version from directory d
   ) select epoch.version,d.* from epoch left join lateral
   (select * from directory where $3::uuid is null or "documentId">$3 order by "documentId" limit 101) d on true order by "documentId"`,
          [...key(environment, actor), after],
        ),
      );
      if (!rows.length || request.signal.aborted) return deny(503);
      if (version && version !== rows[0].version) return deny(409);
      const documents = rows
        .filter((r) => r.documentId)
        .slice(0, 100)
        .map(({ version: _, createdAt, ...doc }) => ({
          ...doc,
          createdAt: z.date().parse(createdAt).toISOString(),
        }));
      return Response.json(
        personalPage.parse({
          version: rows[0].version,
          documents,
          after: rows.length > 100 ? rows[99].documentId : null,
        }),
        { headers },
      );
    } catch {
      return deny(503);
    }
  };
}
