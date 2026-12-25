import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { createUniversalV3Intake, universalV3IntakeBoundary } from "./universalV3Intake";
import { initializeUniversalTaskDatabase } from "./universalTaskBootstrap";
import { createUniversalV3Execution, type UniversalV3Execution } from "./universalV3Execution";
import { universalV3Manifest } from "../../src/data/api/universalV3Contracts";
import { createUniversalMaterialIntake } from "./universalMaterialIntake";

it("retains a verified PDF rejection before Task creation and preserves the legacy status shape", async () => {
  const root = await mkdtemp(join(tmpdir(), "otr-v3-rejection-"));
  const path = join(root, "task.sqlite");
  const spool = join(root, "spool");
  let sql = new DatabaseSync(path);
  try {
    const scope = { accountId: randomUUID(), tripId: randomUUID(), analysisId: randomUUID() };
    const bytes = Buffer.from("%PDF-1.7\nsynthetic truncated original");
    const manifest = universalV3Manifest.parse({
      version: "otr.import.local-first/1",
      tripId: scope.tripId,
      mode: "UNIVERSAL",
      files: [{
        fileId: randomUUID(), documentId: randomUUID(), mediaType: "application/pdf",
        length: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"),
      }],
    });
    let db = initializeUniversalTaskDatabase(sql);
    let intake = createUniversalV3Intake(db, spool);
    let decodes = 0;
    let decoderError = "UNIVERSAL_V3_DECODER_UNAVAILABLE";
    const execution = () => createUniversalV3Execution({
      intake, db,
      stores: {} as Parameters<typeof createUniversalV3Execution>[0]["stores"],
      ordinaryProvider: () => "synthetic",
      provision: async () => ({ assertCurrent: async () => {} }),
      validateImage: async () => { throw Error("UNEXPECTED_IMAGE"); },
      extractPdf: async () => { decodes++; throw Error(decoderError); },
    });
    const uri = "http://localhost/?execution=1";
    const request = new Request(uri);
    await intake.start(scope, manifest);
    expect(await intake.receive(scope, manifest.files[0].fileId, new Request(uri, {
      method: "PUT", body: bytes,
      headers: { "content-type": "application/octet-stream", "content-length": String(bytes.length) },
    }))).toBe(204);
    await expect(execution().start(scope, request)).rejects.toThrow(decoderError);
    expect(await intake.hasPdfRejection(scope)).toBe(false);
    decoderError = "UNIVERSAL_V3_PDF_REJECTED";
    await execution().start(scope, request);
    sql.close();
    sql = new DatabaseSync(path);
    db = initializeUniversalTaskDatabase(sql);
    intake = createUniversalV3Intake(db, spool);
    const current = execution();
    expect(await current.read(scope, request)).toEqual({ state: "NEEDS_ACTION" });
    expect(await current.read(scope, new Request(uri + "&materialFailure=1")))
      .toEqual({ state: "NEEDS_ACTION", materialFailure: "PDF_REJECTED" });
    expect(await current.read({ ...scope, tripId: randomUUID() }, new Request(uri + "&materialFailure=1"))).toBeNull();
    await current.start(scope, request);
    expect(decodes).toBe(2);
    expect(sql.prepare("SELECT count(*) AS count FROM intelligence_continuations").get()?.count).toBe(0);
    const retained = await intake.load(scope);
    expect(retained && retained.manifest.files).toEqual(manifest.files);
  } finally {
    sql.close();
    await rm(root, { recursive: true, force: true });
  }
});

it("accepts files under one immutable scoped identity, survives reopen, and expires temporary files", async () => {
  const root = await mkdtemp(join(tmpdir(), "otr-v3-intake-"));
  const path = join(root, "task.sqlite");
  const spool = join(root, "spool");
  let sql = new DatabaseSync(path);
  try {
    const actor = randomUUID();
    const tripId = randomUUID();
    const analysis = randomUUID();
    const base = `http://localhost/v2/import-batches/${analysis}/interpretations/intake`;
    const url = `${base}?tripId=${tripId}`;
    const data = "two days in Osaka";
    const fileId = randomUUID();
    const manifest = {
      version: "otr.import.local-first/1",
      tripId,
      mode: "UNIVERSAL",
      files: [
        {
          fileId,
          documentId: randomUUID(),
          mediaType: "text/plain",
          length: Buffer.byteLength(data),
          sha256: createHash("sha256").update(data).digest("hex"),
        },
      ],
    };
    let db = initializeUniversalTaskDatabase(sql);
    let intake = createUniversalV3Intake(db, spool);
    let calendarReads = 0;
    const firstCalendar = { startDate: "2026-12-01", endDate: "2026-12-10" };
    const call = (request: Request, who = actor) =>
      universalV3IntakeBoundary(request, who, async () => true, intake, undefined, undefined, undefined,
        async () => { calendarReads++; return firstCalendar; });
    const start = (value: unknown, advisoryHeaders: Record<string, string> = {}) =>
      new Request(url, {
        method: "POST",
        headers: { "Idempotency-Key": analysis, ...advisoryHeaders },
        body: JSON.stringify(value),
      });
    const upload = (body: string) =>
      new Request(`${base}/files/${fileId}?tripId=${tripId}`, {
        method: "PUT",
        body,
        headers: {
          "content-type": "application/octet-stream",
          "content-length": String(manifest.files[0].length),
        },
      });
    expect((await call(start({ ...manifest, requestTimeZone: "Mars/Olympus" }))).status).toBe(400);
    expect((await call(start({ ...manifest, interpretationCalendar: firstCalendar }))).status).toBe(400);
    expect((await call(start(manifest, { "X-OTR-Import-Relative-Input": fileId }))).status).toBe(400);
    expect((await call(start(manifest, { "X-OTR-Import-Time-Zone": "Mars/Olympus" }))).status).toBe(400);
    expect((await call(start({ ...manifest, requestTimeZone: "Pacific/Auckland" }, {
      "X-OTR-Import-Time-Zone": "America/Los_Angeles",
    }))).status).toBe(400);
    expect((await call(start({ ...manifest, requestTimeZone: "Pacific/Auckland" }))).status).toBe(202);
    const scope = { accountId: actor, tripId, analysisId: analysis };
    const first = await intake.load(scope);
    if (!first) throw Error("FIXTURE_INTAKE_MISSING");
    expect((await call(start({ ...manifest, requestTimeZone: "America/Los_Angeles" }))).status).toBe(202);
    expect((await call(start(manifest))).status).toBe(202);
    const repeated = await intake.load(scope);
    expect(repeated && repeated.manifest.requestTimeZone).toBe("Pacific/Auckland");
    expect(
      (await call(start({ ...manifest, mode: "TYPE_SCOPED", family: "P1" }))).status,
    ).toBe(409);
    expect(
      await createUniversalMaterialIntake(db).read(actor, tripId, analysis),
    ).toBeNull();
    expect((await call(new Request(url), randomUUID())).status).toBe(404);
    expect((await call(upload("a".repeat(data.length)))).status).toBe(422);
    expect((await call(start({
      ...manifest, mode: "TYPE_SCOPED", purpose: "FORM_ASSIST", family: "P1",
    }))).status).toBe(400);
    expect((await call(start({
      ...manifest, purpose: "FORM_ASSIST",
    }))).status).toBe(400);
    expect((await call(start({
      ...manifest, mode: "TYPE_SCOPED", purpose: "FORM_ASSIST", family: "P3",
      form: { family: "P3", formId: randomUUID(), draftSha256: "a".repeat(64),
        binding: { mode: "CREATE" } },
    }))).status).toBe(503);
    expect(await readdir(spool)).toEqual([]);
    expect((await call(upload(data))).status).toBe(204);
    expect((await call(upload(data))).status).toBe(204);
    const files = await readdir(spool);
    expect(files).toHaveLength(1);
    sql.close();
    sql = new DatabaseSync(path);
    db = initializeUniversalTaskDatabase(sql);
    intake = createUniversalV3Intake(db, spool);
    expect((await intake.load(scope))).toMatchObject({
      acceptedAt: first.acceptedAt,
      manifestSha256: first.manifestSha256,
      manifest: { requestTimeZone: "Pacific/Auckland", interpretationCalendar: firstCalendar },
    });
    expect(await (await call(new Request(url))).json()).toEqual({
      analysisId: analysis,
      missingFiles: [],
    });
    expect(calendarReads).toBe(1);
    const expired = new Date(Date.now() - 61 * 60_000);
    await utimes(join(spool, files[0]), expired, expired);
    expect(await (await call(new Request(url))).json()).toEqual({
      analysisId: analysis,
      missingFiles: [fileId],
    });
    await intake.cleanup();
    expect(await readdir(spool)).toEqual([]);
    expect((await call(upload(data))).status).toBe(204);
  } finally {
    sql.close();
    await rm(root, { recursive: true, force: true });
  }
});

it("filters a marked result that appears during an unbound original Task read", async () => {
  const root = await mkdtemp(join(tmpdir(), "otr-v3-form-race-"));
  const sql = new DatabaseSync(":memory:");
  try {
    const scope = { accountId: randomUUID(), tripId: randomUUID(), analysisId: randomUUID() };
    const form = { family: "P3", formId: randomUUID(), draftSha256: "b".repeat(64),
      binding: { mode: "CREATE" } } as const;
    const intake = createUniversalV3Intake(initializeUniversalTaskDatabase(sql), root);
    const manifest = universalV3Manifest.parse({
      version: "otr.import.local-first/1", tripId: scope.tripId,
      mode: "TYPE_SCOPED", purpose: "FORM_ASSIST", family: form.family, form,
      files: [{ fileId: randomUUID(), documentId: randomUUID(), length: 20,
        sha256: "a".repeat(64), mediaType: "text/plain" }],
    });
    const execution = {
      ordinary: false,
      accountMetered: false,
      structuredIntake: false,
      rentalEvidenceIntake: false,
      acceptsIntake: () => false,
      available: async () => false,
      formAvailable: async () => false,
      start: async () => {},
      async read() {
        await intake.start(scope, manifest);
        return { state: "REVIEW_READY", taskId: randomUUID(), candidates: [] };
      },
    } satisfies UniversalV3Execution;
    const rootUrl = `https://fixture.invalid/v2/import-batches/${scope.analysisId}/interpretations/intake`;
    const authorize = async () => {};
    const call = (path: string, query: string) => universalV3IntakeBoundary(
      new Request(`${rootUrl}${path}?tripId=${scope.tripId}${query}`),
      scope.accountId, async () => true, intake, execution, undefined, authorize,
    );
    expect((await call("", "&execution=1")).status).toBe(404);
    expect(await (await call("/capability", "")).json()).toEqual({ localFirst: false, existing: null });
    expect((await call("", "&execution=1&form=" + encodeURIComponent(JSON.stringify(form)))).status).toBe(200);
  } finally {
    sql.close();
    await rm(root, { recursive: true, force: true });
  }
});
