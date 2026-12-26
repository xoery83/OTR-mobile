import { createPersonalRead, inboxAccess, personalPath } from "./inbox";
import { z } from "zod";
import type { CorePgConnection, CorePgLease } from "../tripCoreV2PgStorage";
import {
  createCorePgReader,
  requireCoreReadActor,
  setCoreReadIdentity,
} from "../tripCoreV2PgRead";
import { readCoreLifecycleState } from "../tripCoreLifecycleState";
import { createHash } from "node:crypto";
import { PrivateVolume, scopeDigest } from "./volume";
import { createAttachmentCatalog, type Transaction } from "./catalog";
import { managedFileConfig, managedFileAuthority } from "./managed";
import { createFileTools, originalReader } from "./archive";
import { createNativeUploadPort } from "./native";

// A bounded private DEV rollout. No default volume or implicit production path.
const configSchema = z.strictObject({
  environment: z.literal("shared-dev"),
  store: z.string().regex(/^[a-zA-Z0-9-]{1,64}$/),
  root: z
    .string()
    .startsWith("/var/lib/tripxo/attachments/")
    .regex(/^\/var\/lib\/tripxo\/attachments\/[a-zA-Z0-9-]+$/),
  accounts: z.array(z.uuid()).min(1).max(16),
  trips: z.array(z.uuid()).min(1).max(16),
  reserveBytes: z
    .number()
    .int()
    .min(32 * 1024 ** 3)
    .safe(),
  reserveInodes: z.number().int().min(1000000).safe(),
  sessionSeconds: z.number().int().positive().max(3600),
  nativeWrites: z.boolean(),
  personalInbox: z.boolean().default(false),
  managed: managedFileConfig.optional(),
  importPromotion: z.boolean().default(false),
});
export function attachmentTransaction(connection: CorePgConnection): Transaction {
  return (run) =>
    connection.withLease(async (db) => {
      try {
        await db.query("BEGIN");
        await db.query("SET LOCAL statement_timeout='5000ms'");
        await db.query("SET LOCAL lock_timeout='1000ms'");
        await db.query("SET LOCAL ROLE otr_trip_core_v2_writer");
        const value = await run(db);
        await db.query("COMMIT");
        return value;
      } catch (error) {
        try {
          await db.query("ROLLBACK");
        } catch {
          db.retire();
        }
        throw error;
      }
    });
}
export function createPrivateAttachmentRuntime(
  connection: CorePgConnection,
  raw: string,
  issuerGrant?: import("./managed").IssuerFileGrant,
) {
  const config = configSchema.parse(JSON.parse(raw));
  const { store, environment } = config;
  if (config.root !== "/var/lib/tripxo/attachments/" + store)
    throw Error("VOLUME_IDENTITY");
  const volume = new PrivateVolume({
    ...config,
    id: store,
    readOnly: !config.nativeWrites,
  });
  const active = (actor: string, trip: string) =>
    config.accounts.includes(actor) && config.trips.includes(trip);
  const scope = (id: string) => scopeDigest({ environment, kind: "TRIP", id });
  // One set query, no per-item storage reads. This first rollout admits private owners only.
  async function directory(db: CorePgLease, actor: string, trip: string) {
    if (!active(actor, trip)) return [];
    await db.query("SET LOCAL ROLE otr_trip_core_v2_writer");
    try {
      const { rows } = await db.query(
        `select d.id,d.revision::text as revision,s.access_revision::text as access
 from public.trip_operational_documents d
 join public.trip_operational_document_custody c on c.id=d.custody_receipt_id and c.trip_id=d.trip_id and c.document_id=d.id
 join otr_attachment.objects o on o.receipt_id=c.id and o.trip_id=d.trip_id and o.resource_id=d.id
 join public.trip_core_read_state s on s.trip_id=d.trip_id
 where d.owner_account_id=$1 and d.trip_id=$2 and d.visibility='PRIVATE' and d.hidden_at is null
 and c.actor_account_id=$1 and c.state='BOUND' and c.custody='AUTHORIZED_COPY'
 and o.owner_id=$1 and o.scope=$3 and o.domain='DOCUMENT' and o.state='BOUND' and o.source_version=d.content_version
 and d.custody='AUTHORIZED_COPY' and d.storage_object_key='attachment:'||c.id::text
 and d.media_type=o.media_type and d.sha256=o.sha256 and d.byte_size=o.size_bytes`,
        [actor, trip, scope(trip)],
      );
      return rows;
    } finally {
      await db.query("SET LOCAL ROLE otr_trip_core_v2_gateway");
    }
  }
  const qa = config.managed;
  if (qa && !active(qa.accountId, qa.tripId)) throw Error("ATTACHMENT_SCOPE");
  const allowInbox = (account: string) =>
    config.personalInbox && config.accounts.includes(account);
  const catalog = createAttachmentCatalog({
    transaction: attachmentTransaction(connection),
    sessionSeconds: config.sessionSeconds,
    volumes: { [store]: volume },
    policy: { default: store, domains: {} },
    async authorize(db, who, file, action) {
      if (file.kind === "INBOX") {
        if (
          file.environment !== environment ||
          file.domain !== "DOCUMENT" ||
          who.client !== "native" ||
          file.id !== who.account ||
          !allowInbox(who.account) ||
          (action === "WRITE" && !config.nativeWrites)
        )
          throw Error("ATTACHMENT_CLOSED");
        if (action === "READ")
          return inboxAccess(db, environment, who.account, file.resource, file.version);
        return "native";
      }
      if (
        file.environment !== environment ||
        file.domain !== "DOCUMENT" ||
        file.kind !== "TRIP" ||
        (who.client !== "native" &&
          (!qa ||
            who.client !== qa.clientId ||
            who.account !== qa.accountId ||
            file.id !== qa.tripId ||
            !who.consent ||
            action === "READ")) ||
        !active(who.account, file.id) ||
        (action === "WRITE" && !config.nativeWrites)
      )
        throw Error("ATTACHMENT_CLOSED");
      await db.query("SET LOCAL ROLE otr_trip_core_v2_gateway");
      await setCoreReadIdentity(db, who.account, file.id, true);
      if (action === "WRITE") {
        const args = [who.account, file.id];
        const gate = await db.query(
          "SELECT public.trip_core_finite_scope_allowed($1::uuid,$2::uuid) as allowed",
          args,
        );
        if (gate.rows[0]?.allowed !== true) throw Error("CORE_CAPABILITY_CLOSED");
        await db.query("SELECT public.trip_import_scope_lock($1::uuid,$2::uuid)", args);
      }
      await requireCoreReadActor(db, who.account, file.id, { sustainedDev: true });
      const life = await readCoreLifecycleState(db, who.account, file.id);
      if (
        life.tripState === "DELETED" ||
        (action === "WRITE" && life.tripState !== "ACTIVE")
      )
        throw Error("TRIP_CLOSED");
      if (action === "READ") {
        const row = (await directory(db, who.account, file.id)).find(
          (r) => r.id === file.resource,
        );
        if (!row) throw Error("UNAVAILABLE");
        await db.query("SET LOCAL ROLE otr_trip_core_v2_writer");
        return String(row.access) + "." + String(row.revision);
      }
      await db.query("SET LOCAL ROLE otr_trip_core_v2_writer");
      if (action === "WRITE") {
        const gate = await db.query(
          "select public.trip_sustained_dev_scope_allowed($1::uuid,$2::uuid,null,'CORE') as allowed",
          [who.account, file.id],
        );
        if (gate.rows[0]?.allowed !== true) throw Error("CORE_CAPABILITY_CLOSED");
      }
      return "native";
    },
  });
  const current = createCorePgReader(
    connection,
    async (b) => createHash("sha256").update(b).digest("hex"),
    undefined,
    { sustainedDev: true, betaLifecycle: true },
  );
  const managed =
    qa && managedFileAuthority(attachmentTransaction(connection), qa, issuerGrant);
  const privateAttachmentCandidate =
    managed && qa
      ? {
          audience: { accountId: qa.accountId, clientId: qa.clientId },
          readDecision: managed.readDecision,
          firstParty: managed.firstParty,
          tools: createFileTools(catalog, environment, {
            authorize: (auth, step, signal, tx) => {
              if (step !== "STATUS" && !config.nativeWrites)
                throw Error("ATTACHMENT_CLOSED");
              return managed.authorize(auth, step, signal, tx);
            },
            statusGeneration: managed.statusGeneration,
            admit: managed.admit,
            download: managed.download,
            async inspectPdf(bytes) {
              if (bytes.length > 10 * 1024 * 1024) return false;
              const { extractUniversalV3Pdf } = await import("../universalV3Decoders");
              await extractUniversalV3Pdf(bytes);
              return true;
            },
          }),
        }
      : undefined;
  const personalRead = createPersonalRead(
    catalog,
    environment,
    attachmentTransaction(connection),
    allowInbox,
  );
  const uploads = createNativeUploadPort(
    catalog,
    environment,
    async (bytes, media) => {
      if (media !== "application/pdf" || bytes.length > 10 * 1024 * 1024)
        throw Error("FORMAT_CLOSED");
      const { extractUniversalV3Pdf } = await import("../universalV3Decoders");
      await extractUniversalV3Pdf(bytes);
      return media;
    },
    config.importPromotion,
  );
  return {
    privateAttachmentCandidate,
    directory,
    active,
    standbyTripIds: config.trips,
    documentOriginalReader: originalReader(
      catalog,
      environment,
      current.currentDocumentAccess,
    ),
    documentUploads: (request: Request, account: string) =>
      personalPath.test(new URL(request.url).pathname)
        ? personalRead(request, account)
        : uploads(request, account),
  };
}
