import { readCoreLifecycleState } from "../tripCoreLifecycleState";
import { createHash } from "node:crypto";
import type { FileTools, Save, Status } from "../../../mcp/attachmentTools";
import type { McpAuthorization } from "../../../mcp/server";
import type { FileRef } from "../../../src/domain/attachmentPolicy";
import { coreHashValue } from "../../../src/domain/trip/tripCoreV2Read";
import { coreReceiptSchema } from "../../../src/domain/trip/tripCoreV2Receipt";
import { canonicalCoreJson, type Json } from "../../../src/domain/trip/tripCoreV2Json";
import type { CorePgLease } from "../tripCoreV2PgStorage";
import {
  createTripDocumentOriginalRead,
  type OriginalReadPorts,
  type OriginalCustodyScope,
} from "../tripDocumentOriginalRead";
import {
  intentDigest,
  type AttachmentCatalog,
  type Principal,
  type Upload,
} from "./catalog";
import type { Location } from "./volume";

type Destination = Pick<Save, "title" | "links"> & { expectedRevision?: number };
const binaryLimit = 12 * 1024 * 1024;
export function documentRef(
  environment: string,
  trip: string | undefined,
  account: string,
  resource: string,
  version = 1,
): FileRef {
  return {
    environment,
    kind: trip ? "TRIP" : "INBOX",
    id: trip ?? account,
    domain: "DOCUMENT",
    resource,
    version,
    role: "ORIGINAL",
    spec: "original",
  };
}
export function originalReader(
  catalog: AttachmentCatalog,
  environment: string,
  currentAccess: OriginalReadPorts["currentAccess"],
) {
  async function retained(scope: OriginalCustodyScope) {
    const actor = { account: scope.actorAccountId, client: "native", consent: 0 };
    const file = documentRef(
      environment,
      scope.tripId,
      actor.account,
      scope.documentId,
      scope.contentVersion,
    );
    const row = await catalog.resolve(actor, file);
    if (
      !row ||
      row.receipt_id !== scope.custodyReceiptId ||
      row.sha256 !== scope.sha256 ||
      row.size_bytes !== scope.byteSize ||
      row.size_bytes > scope.maxBytes
    )
      return null;
    return {
      ...scope,
      custody: "AUTHORIZED_COPY" as const,
      state: "BOUND" as const,
      right: "CURRENT_COPY_GRANT" as const,
      generation: row.generation,
    };
  }
  return createTripDocumentOriginalRead({
    currentAccess,
    currentRetention: retained,
    async readRetained(scope) {
      const before = await retained(scope);
      if (!before) return null;
      const actor = { account: scope.actorAccountId, client: "native", consent: 0 };
      const { bytes } = await catalog.read(
        actor,
        documentRef(
          environment,
          scope.tripId,
          actor.account,
          scope.documentId,
          scope.contentVersion,
        ),
      );
      return { ...before, bytes };
    },
  });
}
export async function saveDocument(
  db: CorePgLease,
  input: Upload,
  dest: Destination,
  object: Location,
  receipt: string,
) {
  const { actor, file, operation } = input;
  if (
    file.domain !== "DOCUMENT" ||
    !dest.title.trim() ||
    dest.title.length > 200 ||
    new Set(dest.links.map((l) => l.itemId)).size !== dest.links.length ||
    dest.links.length > 6
  )
    throw Error("INVALID_DOCUMENT");
  if (file.kind === "INBOX") {
    if (
      file.id !== actor.account ||
      dest.links.length ||
      dest.expectedRevision !== undefined
    )
      throw Error("INVALID_INBOX");
    await db.query(
      "insert into otr_attachment.inbox(id,account_id,object_id,title) values($1,$2,$3,$4)",
      [file.resource, actor.account, object.id, dest.title],
    );
    return;
  }
  const trip = file.id,
    document = file.resource;
  await db.query("SET LOCAL ROLE otr_trip_core_v2_gateway");
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
    "otr-core2-operation:" + actor.account + ":" + operation,
  ]);
  const collision = await db.query(
    "select 1 from public.trip_event_operation_receipts where actor_account_id=$1 and operation_key=$2 limit 1",
    [actor.account, operation],
  );
  if (collision.rows.length) throw Error("OPERATION_CONFLICT");
  const life = await readCoreLifecycleState(db, actor.account, trip);
  if (
    life.tripState !== "ACTIVE" ||
    dest.links.some(({ itemId }) => life.deletedItemIds.includes(itemId))
  )
    throw Error("ITEM_LINK_CONFLICT");
  await db.query("SET LOCAL ROLE otr_trip_core_v2_writer");
  const now = new Date().toISOString();
  const key = "attachment:" + receipt;
  await db.query(
    `select set_config('otr.core.operation',$1,true),set_config('otr.core.target_item',$2,true),
 set_config('otr.core.command','BIND_DOCUMENT_V21',true),set_config('otr.core.admission','MANUAL',true),
 set_config('otr.core.actor',$3,true),set_config('otr.core.trip',$4,true)`,
    [operation, document, actor.account, trip],
  );
  const identity = [
    receipt,
    document,
    trip,
    actor.account,
    object.sha256,
    object.size,
    object.mediaType,
    key,
  ];
  await db.query(
    `insert into public.trip_operational_document_custody(id,document_id,trip_id,actor_account_id,sha256,byte_size,media_type,storage_object_key,
 custody,explicit_copy_grant_receipt_id,state,verified_at)
 values ($1,$2,$3,$4,$5,$6,$7,$8,'AUTHORIZED_COPY',$1,'VERIFIED',clock_timestamp())`,
    identity,
  );
  const prior = dest.expectedRevision;
  if (prior !== undefined) {
    const { rows } = await db.query(
      `update public.trip_operational_documents set custody='AUTHORIZED_COPY',custody_receipt_id=$1,
 storage_object_key=$8,revision=revision+1,updated_at=clock_timestamp()
 where id=$2 and trip_id=$3 and owner_account_id=$4 and sha256=$5 and byte_size=$6 and media_type=$7 and revision=$9
 and content_version=$10 and hidden_at is null and custody='LOCAL_ONLY' and visibility='PRIVATE' returning id`,
      [...identity, prior, file.version],
    );
    if (!rows.length) throw Error("DOCUMENT_CONFLICT");
  } else {
    if (file.version !== 1) throw Error("INVALID_VERSION");
    await db.query(
      `insert into public.trip_operational_documents(custody_receipt_id,id,trip_id,owner_account_id,sha256,byte_size,media_type,storage_object_key,
 title,revision,content_version,visibility,custody,created_at,updated_at,field_state)
 values($1,$2,$3,$4,$5,$6,$7,$8,$9,1,1,'PRIVATE','AUTHORIZED_COPY',$10,$10,'{}')`,
      [...identity, dest.title, now],
    );
  }
  const vector = [
    {
      kind: "DOCUMENT",
      id: document,
      baseRevision: prior ?? null,
      committedRevision: (prior ?? 0) + 1,
    },
  ];
  for (const { itemId, revision } of [...dest.links].sort((a, b) =>
    a.itemId.localeCompare(b.itemId),
  )) {
    await db.query("select set_config('otr.attachment.link_item',$1,true)", [itemId]);
    const { rows } = await db.query(
      `update public.itinerary_events set semantic_revision=semantic_revision+1,updated_at=clock_timestamp()
 where trip_id=$1 and id=$2 and semantic_revision=$3 and owner_account_id=$4 and business_contract_version=2
 and hidden_at is null and experience_family in ('P1','P2','P3','P4','P5','P6') returning id`,
      [trip, itemId, revision, actor.account],
    );
    if (!rows.length) throw Error("ITEM_LINK_CONFLICT");
    await db.query(
      `insert into public.trip_item_document_links(trip_id,item_id,document_id,active,linked_by,linked_at)
 values($1,$2,$3,true,$4,clock_timestamp())`,
      [trip, itemId, document, actor.account],
    );
    vector.push({
      kind: "ITEM",
      id: itemId,
      baseRevision: revision,
      committedRevision: revision + 1,
    });
  }
  const intent = {
    version: "attachment/2.1",
    actor: actor.account,
    operation,
    file,
    stage: input.intent,
    sha256: object.sha256,
    destination: intentDigest(dest),
  };
  const body = {
    receiptVersion: 2,
    commandVersion: 2,
    intentVersion: 2,
    actorAccountId: actor.account,
    tripId: trip,
    operationId: operation,
    command: prior === undefined ? "CREATE_DOCUMENT" : "AUTHORIZE_DOCUMENT_COPY",
    intentSha256: intentDigest(intent),
    targetVector: vector,
    outcome: "APPLIED",
    result: {
      created: vector
        .filter((v) => v.baseRevision === null)
        .map(({ kind, id }) => ({ kind, id })),
      changed: vector
        .filter((v) => v.baseRevision !== null)
        .map(({ kind, id }) => ({ kind, id })),
      retiredEdges: [],
      replacement: null,
      custodyGrantId: receipt,
    },
    errorCode: null,
    committedAt: now,
    audit: {
      before: [],
      after: [],
      evidenceRefs: ["custody:" + receipt],
      authorizationRefs: [],
    },
  };
  const receiptSha256 = await coreHashValue("otr-trip-core-receipt-v2", body, async (b) =>
    createHash("sha256").update(b).digest("hex"),
  );
  const verified = coreReceiptSchema.parse({ ...body, receiptSha256 });
  await db.query(
    `insert into public.trip_core_command_receipts(id,actor_account_id,trip_id,operation_id,command_version,intent_version,receipt_version,canonical_intent_text,intent_sha256,receipt_sha256,outcome,body,committed_at)
 values($1,$2,$3,$4,2,2,2,$5,$6,$7,'APPLIED',$8,$9)`,
    [
      receipt,
      actor.account,
      trip,
      operation,
      canonicalCoreJson(intent),
      body.intentSha256,
      receiptSha256,
      JSON.stringify(verified),
      now,
    ],
  );
  const updated = await db.query(
    "update public.trip_core_read_state set revision=revision+1 where trip_id=$1 returning revision",
    [trip],
  );
  if (!updated.rows.length) throw Error("CORE_READ_STATE_REQUIRED");
}

// Revalidate managed consent, client, full effect and cumulative risk at each step.
// The owning admission port must also fence APPLY inside the committing transaction.
export function createFileTools(
  catalog: AttachmentCatalog,
  environment: string,
  ports: {
    authorize: (
      auth: McpAuthorization,
      step: "STAGE" | "STATUS" | "PREVIEW" | "APPLY",
      signal: AbortSignal,
      db?: CorePgLease,
    ) => Promise<number>;
    admit: (
      auth: McpAuthorization,
      mode: "STAGE" | "PREVIEW" | "APPLY",
      effect: Json,
      digest: string,
      signal: AbortSignal,
      transaction?: CorePgLease,
    ) => Promise<void>;
    download: (
      url: string,
      signal: AbortSignal,
      max: number,
      recheck: (signal: AbortSignal) => Promise<void>,
      expiresAt: number,
    ) => AsyncIterable<Uint8Array>;
    statusGeneration?: (
      auth: McpAuthorization,
      operation: string,
      signal: AbortSignal,
    ) => Promise<number>;
    inspectPdf: (bytes: Buffer) => Promise<boolean>;
  },
): FileTools {
  async function identify(
    auth: McpAuthorization,
    input: Status,
    step: "STAGE" | "STATUS" | "PREVIEW" | "APPLY",
    signal: AbortSignal,
  ) {
    signal.throwIfAborted();
    if (
      !auth.clientId ||
      !auth.managedConsent ||
      auth.expiresAt <= Date.now() ||
      !auth.scopes.includes(step === "STATUS" ? "otr.files.read" : "otr.files.write")
    )
      throw Error("CONSENT");
    const actor: Principal = {
      account: auth.accountId,
      client: auth.clientId,
      consent: await ports.authorize(auth, step, signal),
    };
    signal.throwIfAborted();
    if (
      auth.expiresAt <= Date.now() ||
      (auth.fileConsentGeneration !== undefined &&
        auth.fileConsentGeneration !== actor.consent)
    )
      throw Error("STALE_CONSENT");
    const trip = input.target.kind === "TRIP" ? input.target.tripId : undefined;
    const hex = intentDigest([environment, actor.account, input.operationId]);
    const resource = [
      hex.slice(0, 8),
      hex.slice(8, 12),
      "4" + hex.slice(13, 16),
      "a" + hex.slice(17, 20),
      hex.slice(20, 32),
    ].join("-");
    return {
      actor,
      file: documentRef(environment, trip, actor.account, resource),
      operation: input.operationId,
      max: binaryLimit,
    };
  }
  function projection(row: Awaited<ReturnType<AttachmentCatalog["reserve"]>>) {
    return {
      state: row.state,
      stagedRef: row.id,
      byteSize: row.size_bytes,
      sha256: row.sha256,
      mediaType: row.media_type,
      expiresAt: row.expires_at.toISOString(),
      ...(row.state === "BOUND" && {
        documentId: row.resource_id,
        receiptId: row.receipt_id,
      }),
    };
  }
  return {
    async stage(auth, input, signal) {
      const base = await identify(auth, input, "STAGE", signal);
      const upload = {
        ...base,
        intent: intentDigest({
          purpose: input.purpose,
          fileId: input.file.file_id,
          subject: base.actor,
          target: input.target,
        }),
      };
      // Use the immutable platform identity digest. URLs and names never enter risk evidence.
      const effect = {
        ...base,
        stage: upload.intent,
        purpose: input.purpose,
        mediaType: "application/pdf",
      };
      await ports.admit(
        auth,
        "STAGE",
        structuredClone(effect),
        intentDigest(effect),
        signal,
      );
      const recheck = async (boundary: AbortSignal, db?: CorePgLease) => {
        boundary.throwIfAborted();
        const current = await ports.authorize(auth, "STAGE", boundary, db);
        boundary.throwIfAborted();
        if (auth.expiresAt <= Date.now() || base.actor.consent !== current)
          throw Error("STALE_CONSENT");
      };
      await recheck(signal);
      await catalog.reserve(upload);
      const row = await catalog.receive(
        upload,
        async (deadline) => {
          const boundary = AbortSignal.any([signal, deadline]);
          await recheck(boundary);
          return ports.download(
            input.file.download_url,
            boundary,
            binaryLimit,
            recheck,
            auth.expiresAt,
          );
        },
        async (bytes) => {
          if (
            bytes.subarray(0, 5).toString() !== "%PDF-" ||
            !(await ports.inspectPdf(bytes))
          )
            throw Error("INVALID_PDF");
          return "application/pdf";
        },
        undefined,
        (db) => recheck(signal, db),
      );
      await recheck(signal);
      return projection(row);
    },
    async status(auth, input, signal) {
      const base = await identify(auth, input, "STATUS", signal);
      const consent =
        (await ports.statusGeneration?.(auth, input.operationId, signal)) ??
        base.actor.consent;
      const row = await catalog.recover({ ...base, actor: { ...base.actor, consent } });
      if (
        (await ports.authorize(auth, "STATUS", signal)) !== base.actor.consent ||
        auth.expiresAt <= Date.now()
      )
        throw Error("STALE_CONSENT");
      return row ? projection(row) : { state: "UNKNOWN" };
    },
    async save(auth, input, signal) {
      const base = await identify(auth, input, input.mode, signal);
      const row = await catalog.recover(base);
      if (
        !row ||
        row.id !== input.stagedRef ||
        !["VERIFIED", "BOUND"].includes(row.state) ||
        (row.state !== "BOUND" && row.expires_at.getTime() <= Date.now())
      )
        throw Error("STALE_FILE");
      if (base.file.kind === "INBOX" && input.links.length) throw Error("INVALID_INBOX");
      const dest = { title: input.title, links: input.links };
      const effect = {
        ...base,
        stagedRef: row.id,
        sha256: row.sha256,
        dest,
        visibility: "PRIVATE",
        byteSize: row.size_bytes,
        mediaType: row.media_type,
      };
      const previewDigest = intentDigest(effect);
      if (input.mode === "PREVIEW")
        await ports.admit(
          auth,
          "PREVIEW",
          structuredClone(effect),
          previewDigest,
          signal,
        );
      if (input.mode === "PREVIEW")
        return {
          previewDigest,
          visibility: "PRIVATE",
          byteSize: row.size_bytes,
          sha256: row.sha256,
          executed: false,
        };
      if (input.previewDigest !== previewDigest) throw Error("STALE_PREVIEW");
      const upload = { ...base, intent: row.intent };
      return projection(
        await catalog.bind(upload, previewDigest, async (db, object, id) => {
          if ((await ports.authorize(auth, "APPLY", signal, db)) !== base.actor.consent)
            throw Error("STALE_CONSENT");
          await ports.admit(
            auth,
            "APPLY",
            structuredClone(effect),
            previewDigest,
            signal,
            db,
          );
          signal.throwIfAborted();
          if (auth.expiresAt <= Date.now() || intentDigest(effect) !== previewDigest)
            throw Error("STALE_PREVIEW");
          await saveDocument(db, upload, dest, object, id);
        }),
      );
    },
  };
}
