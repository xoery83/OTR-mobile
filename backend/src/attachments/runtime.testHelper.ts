import { describeUpload } from "../../../src/data/api/documentUpload";
import { seedFileIssuer } from "./issuer.testHelper";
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
        "trip_document_visibility_people",
        "trip_booking_document_links",
        "trip_entitlement_document_links",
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
  const authority = await seedFileIssuer(pool, {
    accountId,
    clientId,
    sessionId,
    evidenceId,
    policyHash,
    expiresAt,
  });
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
    const { createIssuerFileCandidate } = await import("../mcpIssuer/fileCandidate");
    const assembly = {
      authority,
      clientId,
      core: connection,
      state: pool,
      config: JSON.stringify(input),
    };
    const files = createIssuerFileCandidate(assembly);
    expect(() =>
      createIssuerFileCandidate({ ...assembly, clientId: randomUUID() }),
    ).toThrow("PRIVATE_FILES_CLOSED");
    expect(() =>
      createIssuerFileCandidate({
        ...assembly,
        authority: { ...authority, issuer: "https://mcp-auth.xoery.art" },
      }),
    ).toThrow("PRIVATE_FILES_CLOSED");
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
    const { createMcpIssuerResourceHost } = await import("../mcpIssuer/resourceHost");
    const authorize = vi.fn().mockResolvedValue(subject);
    const bindLogin = vi
      .fn()
      .mockImplementation(async (token: string) =>
        token === "native-test" ? { accountId, loginExpiresAt: expiresAt } : null,
      );
    const host = createMcpIssuerResourceHost({
      issuer: authority.issuer,
      resource: subject.resource,
      identity: { bindLogin },
      authorizer: Object.assign(authorize, { observeSuccessfulRead: vi.fn() }),
      connectionRevocation: { clients: { chatgpt: clientId }, revoke: vi.fn() },
      operationApproval: { prepare: vi.fn(), check: vi.fn() },
      riskAdmission: vi.fn(),
      enabled: () => true,
      readConnections: vi.fn(),
      privateFiles: files,
    });
    const rpc = async (name?: string, args?: object) => {
      const response = await host(
        new Request(subject.resource, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: name ? "tools/call" : "tools/list",
            params: name ? { name, arguments: args } : undefined,
          }),
        }),
      );
      expect(response?.status).toBe(200);
      const raw = await response!.text();
      const packet = JSON.parse(
        raw
          .split("\n")
          .find((line) => line.startsWith("data:"))
          ?.slice(5) ?? raw,
      );
      expect(packet.error).toBeUndefined();
      if (!name) return packet.result.tools.map((tool: { name: string }) => tool.name);
      return JSON.parse(packet.result.content[0].text);
    };
    expect(await rpc()).toContain("stage_trip_file");
    authorize.mockResolvedValueOnce({ ...subject, accountId: randomUUID() });
    expect(await rpc()).not.toContain("stage_trip_file");
    expect(
      (
        await host(
          new Request(subject.resource + "/file-consent", {
            headers: { authorization: "Bearer opaque-mcp" },
          }),
        )
      )?.status,
    ).toBe(401);
    const inspect = () =>
      host(
        new Request(subject.resource + "/file-consent", {
          headers: { authorization: "Bearer native-test" },
        }),
      );
    // An authorization code is not an issued Grant.
    expect((await inspect())?.status).toBe(403);
    await pool.query(`insert into mcp_oauth_state.artifacts
      select issuer,repeat('a',64),'RefreshToken',expires_at,null,null,lookup_key from mcp_oauth_state.artifacts where model='Grant'`);
    expect((await inspect())?.status).toBe(200);
    await pool.query(`update mcp_oauth_state.artifacts set issued_at=now() where model='Grant';
      insert into mcp_oauth_state.artifacts select issuer,repeat('d',64),model,expires_at,null,null,null from mcp_oauth_state.artifacts where model='Grant';
      insert into mcp_oauth_state.grant_bindings
      select issuer,resource,client_id,account_id,gen_random_uuid(),gen_random_uuid(),repeat('d',64),grant_model,policy_hash,scope,auth_issuer,auth_session_id,
      authenticated_at_ms,login_expires_at_ms,identity_expires_at_ms,expires_at_ms from mcp_oauth_state.grant_bindings`);
    expect((await inspect())?.status).toBe(200);
    await pool.query(
      "update mcp_oauth_state.artifacts set issued_at=now() where lookup_key=repeat('d',64)",
    );
    expect((await inspect())?.status).toBe(403);
    await pool.query(
      "update mcp_oauth_state.artifacts set revoked_at=now() where lookup_key=repeat('d',64)",
    );
    const approve = await host(
      new Request("https://api-dev.xoery.art/mcp/file-consent", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer native-test",
        },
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
    );
    expect(approve?.status).toBe(200);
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
    const uploaded = await rpc("stage_trip_file", stage);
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
    const preview = await rpc("save_trip_document", { ...save, mode: "PREVIEW" });
    const bound = await rpc("save_trip_document", {
      ...save,
      mode: "APPLY",
      previewDigest: preview.previewDigest,
    });
    expect(await rpc("get_file_operation", { operationId, target })).toEqual(bound);
    expect(bound).toMatchObject({ state: "BOUND", sha256: hash });
    expect(scanner).toHaveBeenCalledTimes(1);
    expect(fetchBytes).toHaveBeenCalledTimes(1);
    const paused = createPrivateAttachmentRuntime(
      connection,
      JSON.stringify({ ...input, nativeWrites: false }),
    );
    const pausedTools = createIssuerFileCandidate({
      ...assembly,
      config: JSON.stringify({ ...input, nativeWrites: false }),
    }).tools;
    expect(await pausedTools.status(reader, { operationId, target }, signal)).toEqual(
      bound,
    );
    await expect(
      pausedTools.stage(writer, { ...stage, operationId: randomUUID() }, signal),
    ).rejects.toThrow("ATTACHMENT_CLOSED");
    expect(fetchBytes).toHaveBeenCalledTimes(1);
    // An active OAuth Grant alone cannot outlive a withdrawn first-party Consent.
    await pool.query(
      "update public.otr_mcp_managed_consents set state='REVOKED' where id=$1",
      [evidenceId],
    );
    await expect(
      pausedTools.status(reader, { operationId, target }, signal),
    ).rejects.toThrow("PRIVATE_FILES_CLOSED");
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
    const uploads = createPrivateAttachmentRuntime(
      connection,
      JSON.stringify(input),
    ).documentUploads;
    const dest = {
      version: 1 as const,
      documentId: randomUUID(),
      contentVersion: 1,
      title: "Twin hotel.pdf",
      mediaType: "application/pdf" as const,
      sha256: hash,
      byteSize: sample.length,
      links: [],
    };
    const transfer = randomUUID();
    function send(
      method: string,
      path = "",
      sessionId?: string,
      operation = transfer,
      data = dest,
    ) {
      return uploads(
        new Request(
          subject.resource.replace("/mcp", "/v2/trips/" + tripId + "/document-uploads/") +
            operation +
            path,
          {
            method,
            headers: {
              "X-OTR-Document-Upload": JSON.stringify(describeUpload(data)),
              "Content-Type": method === "PUT" ? "application/pdf" : "application/json",
              ...(sessionId && { "X-OTR-Upload": sessionId }),
            },
            body:
              method === "GET"
                ? undefined
                : method === "PUT"
                  ? Uint8Array.from(sample).buffer
                  : JSON.stringify(data),
          },
        ),
        accountId,
      );
    }
    const peers = await Promise.all([send("POST"), send("POST")]);
    const sessions = await Promise.all(
      peers.map(async (r) => (await r.json()).sessionId),
    );
    expect(sessions[0]).toEqual(expect.any(String));
    expect(new Set(sessions).size).toBe(1);
    const sends = await Promise.all(sessions.map((s) => send("PUT", "/content", s)));
    expect(sends.some((r) => r.ok)).toBe(true);
    for (const r of sends) if (!r.ok) expect(r.status).toBe(503);
    expect((await (await send("GET")).json()).state).toBe("VERIFIED");
    const commits = await Promise.all(sessions.map((s) => send("POST", "/commit", s)));
    const proofs = await Promise.all(commits.map((r) => r.json()));
    expect(proofs[0]).toEqual(proofs[1]);
    expect(proofs[0]).toMatchObject({
      state: "BOUND",
      sha256: hash,
      receiptId: expect.any(String),
    });
    expect(
      (await send("POST", "", undefined, transfer, { ...dest, sha256: "a".repeat(64) }))
        .status,
    ).toBe(409);
    // A previous app version can have a different pending operation ID.
    const independent = randomUUID();
    const older = (await (await send("POST", "", undefined, independent)).json())
      .sessionId;
    expect((await send("PUT", "/content", older, independent)).status).toBe(200);
    expect((await send("POST", "/commit", older, independent)).status).toBe(409);
    expect((await (await send("GET")).json()).receiptId).toBe(proofs[0].receiptId);
    expect(
      (
        await pool.query(
          "select receipt_id from otr_attachment.objects where resource_id=$1 and state='BOUND'",
          [dest.documentId],
        )
      ).rows,
    ).toEqual([{ receipt_id: proofs[0].receiptId }]);
    const outsider = randomUUID();
    const personal = createPrivateAttachmentRuntime(
      connection,
      JSON.stringify({ ...input, personalInbox: true, accounts: [accountId, outsider] }),
    ).documentUploads;
    const base = "https://synthetic.invalid/v2/me/";
    const inbox = (path: string, user = accountId, headers?: HeadersInit) =>
      personal(new Request(base + path, { headers }), user);
    expect((await uploads(new Request(base + "documents"), accountId)).status).toBe(404);
    expect((await inbox("documents?accountId=" + accountId, outsider)).status).toBe(404);
    const before = await (await inbox("documents")).json();
    expect(before.documents).toEqual([]);
    const personalId = randomUUID();
    const data = { ...dest, documentId: personalId };
    const path = "document-uploads/" + randomUUID();
    const post = (commit?: string) =>
      personal(
        new Request(base + path + (commit ? "/commit" : ""), {
          method: "POST",
          headers: commit ? { "X-OTR-Upload": commit } : {},
          body: JSON.stringify(data),
        }),
        accountId,
      );
    const session = await (await post()).json();
    expect(session.state).toBe("RESERVED");
    const put = await personal(
      new Request(base + path + "/content", {
        method: "PUT",
        headers: {
          "Content-Type": data.mediaType,
          "X-OTR-Upload": session.sessionId,
          "X-OTR-Document-Upload": JSON.stringify(describeUpload(data)),
        },
        body: Uint8Array.from(sample).buffer,
      }),
      accountId,
    );
    expect((await put.json()).state).toBe("VERIFIED");
    const applied = await (await post(session.sessionId)).json();
    expect(applied.state).toBe("BOUND");
    const page = await (await inbox("documents")).json();
    expect(page.documents).toMatchObject([
      { documentId: personalId, sha256: hash, receiptId: applied.receiptId },
    ]);
    expect(page.version).not.toBe(before.version);
    expect(
      (await inbox("documents?after=" + personalId + "&version=" + before.version))
        .status,
    ).toBe(409);
    expect((await (await inbox("documents", outsider)).json()).documents).toEqual([]);
    const headers = { "If-Match": '"' + hash + '"', "X-OTR-Content-Version": "1" };
    const pathRead = "documents/" + personalId + "/original";
    expect((await inbox(pathRead, outsider, headers)).status).toBe(404);
    expect(
      (
        await inbox(pathRead, accountId, {
          ...headers,
          "If-Match": '"' + "f".repeat(64) + '"',
        })
      ).status,
    ).toBe(404);
    expect(
      Buffer.from(await (await inbox(pathRead, accountId, headers)).arrayBuffer()),
    ).toEqual(sample);
    await pool.query(
      "update otr_attachment.inbox set hidden_at=now(),revision=revision+1 where id=$1",
      [personalId],
    );
    expect((await inbox(pathRead, accountId, headers)).status).toBe(404);
    expect((await (await inbox("documents")).json()).documents).toEqual([]);
  } finally {
    vi.doUnmock("./volume");
    vi.doUnmock("./platform");
    vi.doUnmock("../universalV3Decoders");
    vi.resetModules();
  }
}
