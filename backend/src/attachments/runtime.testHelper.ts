// Isolated PG17 fixture. Use the actual gateway session, catalog, Core reader,
// file authorization and conditional download. Only the platform, mount point,
// scanner and non-document parent schemas are synthetic.
import { randomUUID, createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Pool } from "pg";
import { expect, vi } from "vitest";
import { coreTableSchemas } from "../../../src/domain/trip/tripCoreV2";
import { authorizeFile } from "../../../mcp/managedAttachmentConsent";
import { createCorePgReader } from "../tripCoreV2PgRead";
import type { CorePgConnection } from "../tripCoreV2PgStorage";
import { tripDocumentOriginalBoundary } from "../tripDocumentOriginalHttp";
import { hotelPdf } from "./hotelFixture.testHelper";
import { PrivateVolume } from "./volume";

export async function exerciseAttachmentRuntime(pool: Pool, dir: string) {
  const accountId = randomUUID(),
    tripId = randomUUID(),
    sessionId = randomUUID(),
    evidenceId = randomUUID(),
    clientId = randomUUID();
  const store = "qa-" + randomUUID(),
    policyHash = "b".repeat(64),
    expiresAt = Date.now() + 60000;
  const sample = hotelPdf(),
    hash = createHash("sha256").update(sample).digest("hex");
  const root = join(dir, store);
  await mkdir(root, { mode: 0o700 });
  await writeFile(join(root, ".volume"), store);
  for (const sub of ["objects", "staging", "quarantine"])
    await mkdir(join(root, sub), { mode: 0o700 });
  const fixture = await pool.query(
    "select current_database() as db,inet_server_addr() as address",
  );
  expect(fixture.rows).toEqual([{ db: "otr_attachment_fixture_v21", address: null }]);
  await pool.query("insert into auth.users values($1)", [accountId]);
  await pool.query("insert into public.profiles values($1)", [accountId]);
  await pool.query("insert into public.trips values($1)", [tripId]);
  await pool.query("insert into public.trip_core_read_state(trip_id) values($1)", [
    tripId,
  ]);
  await pool.query("insert into otr_attachment.stores values($1,67108864,true)", [store]);
  for (const [name, schema] of Object.entries(coreTableSchemas)) {
    if (
      [
        "trip_operational_documents",
        "trip_item_document_links",
        "expense_links",
        "trip_flight_journeys",
      ].includes(name)
    )
      continue;
    const cols = Object.keys(schema.shape).filter((c) => c !== "trip_id");
    if (name !== "itinerary_events")
      await pool.query('create table public."' + name + '"(trip_id uuid)');
    const fields = cols.map(
      (c) =>
        'add column if not exists "' +
        c +
        '" ' +
        (c === "business_contract_version" ? "integer" : "text"),
    );
    if (fields.length)
      await pool.query('alter table public."' + name + '" ' + fields.join(","));
    await pool.query('grant select on public."' + name + '" to otr_trip_core_v2_writer');
  }
  await pool.query(`
 create function public.trip_core_finite_scope_allowed(uuid,uuid) returns boolean language sql as 'select true';
 create function public.trip_import_scope_lock(uuid,uuid) returns void language sql as 'select pg_advisory_xact_lock(hashtextextended($2::text,22))';
 create function public.trip_sustained_core_read_scope_allowed(uuid,uuid) returns boolean language sql as 'select true';
 create function public.trip_core_lock_actor_scope(uuid,uuid) returns jsonb language sql as
 $$select jsonb_build_object('accountId',$1,'tripId',$2,'active',true,'canManageShared',false,'personId',null,'personIds','[]'::jsonb)$$;
 create function public.trip_core_read_expense_relations(uuid,uuid) returns jsonb language sql as
 $$select '{"links":[],"authorizedExpenseIds":[]}'::jsonb$$;
 create function public.trip_core_read_person_bindings(uuid,uuid) returns jsonb language sql as $$select '[]'::jsonb$$;
 grant select on trip_core_read_state to otr_trip_core_v2_gateway;
 revoke execute on function public.trip_core_item_lifecycle_states(uuid,uuid),public.trip_import_scope_lock(uuid,uuid),public.trip_sustained_core_read_scope_allowed(uuid,uuid),public.trip_core_lock_actor_scope(uuid,uuid) from public;
 grant execute on function public.trip_core_item_lifecycle_states(uuid,uuid),public.trip_import_scope_lock(uuid,uuid),public.trip_sustained_core_read_scope_allowed(uuid,uuid),public.trip_core_lock_actor_scope(uuid,uuid) to otr_trip_core_v2_gateway;
 `);
  const issuer = "https://tuqigdxrvrerfewsxqgm.supabase.co/auth/v1";
  await pool.query(
    "insert into auth.sessions(id,user_id,oauth_client_id) values ($1,$2,$3)",
    [sessionId, accountId, clientId],
  );
  await pool.query(
    `insert into public.otr_mcp_managed_consents values
    ($1,$2,$3,'{}','SESSION_OPEN',now()),
    ($4,null,$5,$6,'APPROVED',now()+interval '2 minutes')`,
    [
      randomUUID(),
      accountId + ":" + sessionId,
      { accountId, sessionId },
      evidenceId,
      { accountId, sessionId, clientId, issuer, expiresAt },
      { policyHash },
    ],
  );
  const connection: CorePgConnection = {
    async withLease(work) {
      const db = await pool.connect();
      try {
        await db.query("set session authorization otr_trip_core_v2_gateway");
        return await work({
          query: (sql, params) => db.query(sql, params ? [...params] : []),
          retire() {},
        });
      } finally {
        db.release(true);
      }
    },
  };
  const input = {
    environment: "shared-dev",
    store,
    root: "/var/lib/tripxo/attachments/" + store,
    accounts: [accountId],
    trips: [tripId],
    reserveBytes: 32 * 1024 ** 3,
    reserveInodes: 1000000,
    sessionSeconds: 600,
    nativeWrites: true,
    managed: {
      accountId,
      tripId,
      clientId,
      policyHash,
      expiresAt,
      windowUnits: 5,
      origins: [{ host: "synthetic.invalid", pins: ["8.8.8.8"] }],
    },
  };
  const scanner = vi.fn(async (b: Buffer) => {
    expect(b).toEqual(sample);
  });
  const fetchBytes = vi.fn(async function* () {
    yield sample;
  });
  vi.doMock("./volume", async () => ({
    ...(await vi.importActual<typeof import("./volume")>("./volume")),
    PrivateVolume: class extends PrivateVolume {
      constructor(config: ConstructorParameters<typeof PrivateVolume>[0]) {
        super({ ...config, root, reserveBytes: 1, reserveInodes: 1 });
      }
    },
  }));
  vi.doMock("./platform", () => ({ createPlatformDownload: () => fetchBytes }));
  vi.doMock("../universalV3Decoders", () => ({ extractUniversalV3Pdf: scanner }));
  vi.resetModules();
  try {
    const { createPrivateAttachmentRuntime } = await import("./runtime");
    const runtime = createPrivateAttachmentRuntime(connection, JSON.stringify(input));
    const files = runtime.privateAttachmentCandidate!;
    const signal = new AbortController().signal;
    const subject = {
      accountId,
      clientId,
      resource: "https://api-dev.xoery.art/mcp",
      managedConsent: { evidenceId, sessionId, policyHash },
      scopes: ["otr.trips.read", "otr.trips.write"],
      expiresAt,
      read: async () => Response.json({}),
    };
    const approve = await files.firstParty!(
      new Request("https://api-dev.xoery.art/mcp/file-consent", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          version: "otr.mcp.attachments/2.1",
          operationId: randomUUID(),
          clientId,
          tripId,
          evidenceId,
          expectedGeneration: 0,
          scopes: ["otr.files.read", "otr.files.write"],
        }),
      }),
      {
        accountId,
        clientIds: [clientId],
        grantedAt: new Date(Date.now() - 60000).toISOString(),
      },
    );
    expect(approve.status).toBe(200);
    const writer = await authorizeFile(
      subject,
      "otr.files.write",
      signal,
      files.readDecision,
    );
    const reader = await authorizeFile(
      subject,
      "otr.files.read",
      signal,
      files.readDecision,
    );
    const operationId = randomUUID(),
      target = { kind: "TRIP" as const, tripId };
    const stage = {
      operationId,
      target,
      purpose: "ARCHIVE_SYNTHETIC_HOTEL_PDF" as const,
      file: { file_id: "synthetic", download_url: "https://synthetic.invalid/test" },
    };
    const uploaded = await files.tools.stage(writer, stage, signal);
    expect(uploaded).toMatchObject({
      state: "VERIFIED",
      byteSize: sample.length,
      sha256: hash,
    });
    const save = {
      operationId,
      target,
      title: "Synthetic Hotel.pdf",
      links: [],
      stagedRef: String(uploaded.stagedRef),
    };
    const preview = await files.tools.save(writer, { ...save, mode: "PREVIEW" }, signal);
    const bound = await files.tools.save(
      writer,
      { ...save, mode: "APPLY", previewDigest: String(preview.previewDigest) },
      signal,
    );
    expect(bound).toMatchObject({ state: "BOUND", sha256: hash });
    expect(scanner).toHaveBeenCalledTimes(1);
    expect(fetchBytes).toHaveBeenCalledTimes(1);
    const paused = createPrivateAttachmentRuntime(
      connection,
      JSON.stringify({ ...input, nativeWrites: false }),
    );
    const pausedTools = paused.privateAttachmentCandidate!.tools;
    expect(await pausedTools.status(reader, { operationId, target }, signal)).toEqual(
      bound,
    );
    await expect(
      pausedTools.stage(writer, { ...stage, operationId: randomUUID() }, signal),
    ).rejects.toThrow("ATTACHMENT_CLOSED");
    expect(fetchBytes).toHaveBeenCalledTimes(1);
    const core = createCorePgReader(
      connection,
      async (b) => createHash("sha256").update(b).digest("hex"),
      undefined,
      { sustainedDev: true, betaLifecycle: true },
      { attachmentDirectory: paused.directory },
    );
    const collection = await core.collection(
      accountId,
      tripId,
      1,
      true,
      undefined,
      signal,
      true,
    );
    expect(JSON.stringify(collection)).toContain(bound.documentId);
    expect(JSON.stringify(collection)).toContain(
      '"storage_object_key":"attachment:' + bound.receiptId + '"',
    );
    for (const privateValue of [
      store,
      root,
      input.root,
      uploaded.stagedRef,
      "https://synthetic.invalid/test",
    ])
      expect(JSON.stringify(collection)).not.toContain(privateValue);
    const legacy = await core.collection(
      accountId,
      tripId,
      1,
      true,
      undefined,
      signal,
      false,
    );
    expect(JSON.stringify(legacy)).not.toContain(bound.receiptId);
    const download = (actor: string) =>
      tripDocumentOriginalBoundary(
        new Request(
          "https://synthetic.invalid/v2/trips/" +
            tripId +
            "/documents/" +
            bound.documentId +
            "/original",
          { headers: { "If-Match": '"' + hash + '"', "X-OTR-Content-Version": "1" } },
        ),
        actor,
        async () => true,
        paused.documentOriginalReader,
      );
    expect((await download(randomUUID())).status).toBe(404);
    const received = await download(accountId);
    expect(received.status).toBe(200);
    expect(Buffer.from(await received.arrayBuffer())).toEqual(sample);
    await pool.query(
      "update otr_attachment.objects set state='REVOKED' where operation_id=$1",
      [operationId],
    );
    expect((await download(accountId)).status).toBe(404);
  } finally {
    vi.doUnmock("./volume");
    vi.doUnmock("./platform");
    vi.doUnmock("../universalV3Decoders");
    vi.resetModules();
  }
}
