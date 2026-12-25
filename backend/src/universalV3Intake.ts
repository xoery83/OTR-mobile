import { createHash, randomUUID } from "node:crypto";
import { constants, type Stats } from "node:fs";
import { link, lstat, mkdir, open, readdir, unlink } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { z } from "zod";
import { canonicalEventJson, type Json } from "../../src/domain/trip/eventIntentJson";
import {
  universalV3Manifest,
  universalV3RelativeInputHeader,
  universalV3TimeZoneHeader,
  universalV3Form,
  type UniversalV3Manifest,
} from "../../src/data/api/universalV3Contracts";
import type { AuthorizeV3Form, UniversalV3Execution } from "./universalV3Execution";
import type { Task } from "../../src/domain/intelligence/persistence";
import type { universalTaskDatabase } from "./universalTaskBootstrap";
import { universalBatchIdentity } from "./universalBatchSource";
import { civilDate } from "../../src/domain/intelligence/flightEnrichmentContracts";

const calendarSchema = z.strictObject({ startDate: civilDate, endDate: civilDate })
  .refine(({ startDate, endDate }) => startDate <= endDate);
const storedManifest = universalV3Manifest.safeExtend({
  interpretationCalendar: calendarSchema.optional(),
  interpretationProfile: z.union([z.literal(2), z.literal(3)]).optional(),
});
export type UniversalV3StoredManifest = z.infer<typeof storedManifest>;

export const universalV3IntakePath =
  /^\/v2\/import-batches\/([^/]+)\/interpretations\/intake(?:\/files\/([^/]+)|(\/capability))?$/;
type File = UniversalV3Manifest["files"][number];
type Scope = { accountId: string; tripId: string; analysisId: string };
type Db = ReturnType<typeof universalTaskDatabase>;
type Row = {
  trip_id: string;
  manifest_sha256: string;
  v3_manifest_json: string | null;
  v3_accepted_at: string | null;
};
const remove = (path: string) =>
  unlink(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
const maxManifestBytes = 65536;
const blobLifetimeMs = 60 * 60_000;
const intakeLifetimeMs = 2 * 60 * 60_000;
const partialLifetimeMs = 15 * 60_000;
const spoolLimit = 512 * 1024 * 1024;
const digest = (bytes: string | Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
const uuid = z.uuid();

export function universalV3TaskId({ accountId, tripId, analysisId }: Scope) {
  return universalBatchIdentity(accountId, tripId, analysisId, "local-first/task");
}

export function universalV3IntakePins(input: UniversalV3Manifest) {
  return input.files.map((file) => ({
    kind: "IMPORT_INTAKE" as const,
    file_id: file.fileId,
    document_id: file.documentId,
    payload_sha256: file.sha256,
    byte_count: file.length,
  }));
}

export function createUniversalV3Intake(db: Db, root: string, { readOnly = false } = {}) {
  if (!isAbsolute(root)) throw Error("UNIVERSAL_V3_PRIVATE_DIRECTORY");
  async function directory() {
    await mkdir(root, { mode: 0o700, recursive: true });
    const stat = await lstat(root);
    if (
      !stat.isDirectory() ||
      (stat.mode & 0o777) !== 0o700 ||
      stat.uid !== process.getuid?.()
    )
      throw Error("UNIVERSAL_V3_PRIVATE_DIRECTORY");
  }
  const active = new Map<
    string,
    { accountId: string; temporary: string; length: number }
  >();
  const materialFailureColumn = readOnly
    ? db.getFirstAsync<{ name: string }>("SELECT name FROM pragma_table_info('universal_material_intake') WHERE name='v3_material_failure'")
    : Promise.resolve({ name: "v3_material_failure" });
  let scanning: Promise<number> | undefined;
  async function sweep() {
    if (readOnly) return 0;
    await directory();
    const now = Date.now();
    let bytes = 0;
    for (const name of await readdir(root)) {
      const partial = name.startsWith(".partial-");
      if (!(partial ? /^\.partial-[a-f0-9-]{36}$/ : /^[a-f0-9]{64}$/).test(name))
        continue;
      const entry = join(root, name);
      if ([...active.values()].some((upload) => upload.temporary === entry)) continue;
      try {
        const stat = await lstat(entry);
        if (!stat.isFile() || stat.uid !== process.getuid?.()) continue;
        if (now - stat.mtimeMs >= (partial ? partialLifetimeMs : blobLifetimeMs))
          await remove(entry);
        else bytes += stat.size;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    return bytes;
  }
  function cleanup() {
    scanning ??= sweep().finally(() => {
      scanning = undefined;
    });
    return scanning;
  }
  const row = ({ accountId, analysisId }: Scope) =>
    db.getFirstAsync<Row>(
      "SELECT trip_id,manifest_sha256,v3_manifest_json,v3_accepted_at FROM universal_material_intake WHERE account_id=? AND batch_id=?",
      accountId,
      analysisId,
    );
  async function retained(scope: Scope) {
    const found = await row(scope);
    if (
      !found ||
      found.trip_id !== scope.tripId ||
      !found.v3_manifest_json ||
      !found.v3_accepted_at
    )
      return null;
    const acceptedAt = z.iso.datetime().parse(found.v3_accepted_at);
    if (digest(found.v3_manifest_json) !== found.manifest_sha256)
      throw Error("UNIVERSAL_V3_MANIFEST_INTEGRITY");
    return {
      input: storedManifest.parse(JSON.parse(found.v3_manifest_json)),
      acceptedAt,
      manifestSha256: found.manifest_sha256,
    };
  }
  const path = (scope: Scope, file: File) =>
    join(
      root,
      digest(
        [scope.accountId, scope.tripId, scope.analysisId, file.fileId, file.sha256].join(
          "/",
        ),
      ),
    );
  function valid(stat: Stats, file: File) {
    return (
      stat.isFile() &&
      (stat.mode & 0o777) === 0o400 &&
      stat.uid === process.getuid?.() &&
      stat.size === file.length
    );
  }
  async function readFile(scope: Scope, file: File) {
    await directory();
    const handle = await open(
      path(scope, file),
      constants.O_RDONLY | constants.O_NOFOLLOW,
    );
    try {
      const stat = await handle.stat();
      if (!valid(stat, file) || Date.now() - stat.mtimeMs >= blobLifetimeMs)
        throw Error("UNIVERSAL_V3_FILE_MISMATCH");
      const bytes = await handle.readFile();
      if (bytes.length !== file.length || digest(bytes) !== file.sha256)
        throw Error("UNIVERSAL_V3_FILE_MISMATCH");
      return bytes;
    } finally {
      await handle.close();
    }
  }
  async function hasFile(scope: Scope, file: File) {
    try {
      const stat = await lstat(path(scope, file));
      if (!valid(stat, file)) throw Error("UNIVERSAL_V3_FILE_MISMATCH");
      return Date.now() - stat.mtimeMs < blobLifetimeMs;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw error;
    }
  }
  async function hasLegacyTask(scope: Scope) {
    return Boolean(await db.getFirstAsync(
      `SELECT 1 FROM intelligence_continuations
       WHERE account_id=? AND trip_id=? AND import_id=? AND stage='INTERPRETATION'
         AND consumer_id='import' AND schema_id='UNIVERSAL_IMPORT_V1' LIMIT 1`,
      scope.accountId, scope.tripId, scope.analysisId,
    ));
  }
  async function hasAcceptedAttempt(scope: Scope) {
    return Boolean(
      await db.getFirstAsync<{ accepted: number }>(
        `SELECT 1 AS accepted FROM intelligence_continuations
       WHERE account_id=? AND task_id=? AND trip_id=? AND import_id=?
         AND (current_attempt_id IS NOT NULL OR work_disposition IN ('PUBLISHED','UNKNOWN'))`,
        scope.accountId,
        universalV3TaskId(scope),
        scope.tripId,
        scope.analysisId,
      ),
    );
  }
  async function status(scope: Scope, input: UniversalV3Manifest) {
    // After admission, deleting temporary bytes cannot reopen this analysis for upload.
    if (await hasAcceptedAttempt(scope))
      return { analysisId: scope.analysisId, missingFiles: [] };
    const present = await Promise.all(input.files.map((file) => hasFile(scope, file)));
    return {
      analysisId: scope.analysisId,
      missingFiles: input.files
        .filter((_, index) => !present[index])
        .map(({ fileId }) => fileId),
    };
  }
  return {
    cleanup,
    hasLegacyTask,
    async hasPdfRejection(scope: Scope) {
      if (!(await materialFailureColumn)) return false;
      return Boolean(await db.getFirstAsync(
        `SELECT 1 FROM universal_material_intake
         WHERE account_id=? AND trip_id=? AND batch_id=? AND v3_material_failure='PDF_REJECTED'`,
        scope.accountId, scope.tripId, scope.analysisId,
      ));
    },
    async recordPdfRejection(scope: Scope) {
      if (readOnly) return;
      await db.runAsync(
        `UPDATE universal_material_intake SET v3_material_failure='PDF_REJECTED'
         WHERE account_id=? AND trip_id=? AND batch_id=? AND v3_accepted_at IS NOT NULL
           AND v3_material_failure IS NULL
           AND NOT EXISTS (
             SELECT 1 FROM intelligence_continuations
             WHERE account_id=? AND trip_id=? AND import_id=?
           )`,
        scope.accountId, scope.tripId, scope.analysisId,
        scope.accountId, scope.tripId, scope.analysisId,
      );
    },
    async discardFiles(scope: Scope) {
      const item = await retained(scope);
      if (!item) return;
      await Promise.all(item.input.files.map((file) => remove(path(scope, file))));
    },
    async load(scope: Scope) {
      const item = await retained(scope);
      return (
        item &&
        Date.now() - Date.parse(item.acceptedAt) < intakeLifetimeMs && {
          manifest: item.input,
          acceptedAt: item.acceptedAt,
          manifestSha256: item.manifestSha256,
          readFile: (file: File) => readFile(scope, file),
        }
      );
    },
    async validateImportIntakePins(task: Task) {
      if (!task.trip_id) throw Error("UNIVERSAL_V3_TASK_SCOPE");
      const item = await retained({
        accountId: task.account_id,
        tripId: task.trip_id,
        analysisId: task.import_id,
      });
      if (
        !item ||
        task.manifest_sha256 !== item.manifestSha256 ||
        canonicalEventJson(task.input_pins as Json) !==
          canonicalEventJson(universalV3IntakePins(item.input))
      )
        throw Error("UNIVERSAL_V3_TASK_SCOPE");
    },
    async start(
      scope: Scope,
      input: UniversalV3Manifest,
      readCalendar?: (scope: Scope) => Promise<unknown>,
      useStructuredProfile = false,
      useRentalEvidenceProfile = false,
    ) {
      const calendar = readCalendar && !(await row(scope)) &&
        calendarSchema.safeParse(await readCalendar(scope).catch(() => null));
      const interpretationProfile = useRentalEvidenceProfile && input.purpose === "FORM_ASSIST" &&
        input.family === "P4" ? 3 : useStructuredProfile ? 2 : undefined;
      const encoded = canonicalEventJson({ ...input,
        ...(calendar && calendar.success && { interpretationCalendar: calendar.data }),
        ...(interpretationProfile && { interpretationProfile }),
      } as Json);
      const sha = digest(encoded);
      let accepted: UniversalV3Manifest | undefined;
      await db.withImmediateTransactionAsync(async () => {
        if (!(await hasLegacyTask(scope))) {
          await db.runAsync(
            `INSERT INTO universal_material_intake
               (account_id,trip_id,batch_id,manifest_sha256,state,input_id,owner_run,v3_manifest_json,v3_accepted_at)
             VALUES(?,?,?,?,'PREPARING',NULL,?,?,?) ON CONFLICT DO NOTHING`,
            scope.accountId,
            scope.tripId,
            scope.analysisId,
            sha,
            randomUUID(),
            encoded,
            new Date().toISOString(),
          );
        }
        const current = await retained(scope);
        if (!current) return;
        // The first accepted timezone is contextual metadata. Material and form
        // identity stay exact and an old intake never gains a new timezone.
        const { requestTimeZone: _incoming, relativeDateInputId: _incomingInlineNote, ...intent } = input;
        const { requestTimeZone: _original, relativeDateInputId: _originalInlineNote, interpretationCalendar: _calendar, interpretationProfile: _profile, ...retainedIntent } = current.input;
        if (canonicalEventJson(intent as Json) === canonicalEventJson(retainedIntent as Json))
          accepted = current.input;
      });
      return accepted ? status(scope, accepted) : null;
    },
    async matchesForm(scope: Scope, form: z.infer<typeof universalV3Form>) {
      const value = (await retained(scope))?.input.form;
      return !!value && canonicalEventJson(value) === canonicalEventJson(form);
    },
    async readForm(scope: Scope) {
      return (await retained(scope))?.input.form;
    },
    async read(scope: Scope) {
      const item = await retained(scope);
      return item && status(scope, item.input);
    },
    async receive(scope: Scope, fileId: string, request: Request,
      canReceiveForm?: (form: z.infer<typeof universalV3Form>) => Promise<boolean> | boolean | undefined) {
      const item = await retained(scope);
      if (item && Date.now() - Date.parse(item.acceptedAt) >= intakeLifetimeMs)
        return 410;
      if (item?.input.form && !(await canReceiveForm?.(item.input.form))) return 503;
      const file = item?.input.files.find((entry) => entry.fileId === fileId);
      if (!file) return 404;
      const body = request.body;
      if (
        !body ||
        request.headers.get("content-length") !== String(file.length) ||
        request.headers.get("content-type") !== "application/octet-stream"
      )
        return 400;
      if (await hasAcceptedAttempt(scope)) {
        await body.cancel().catch(() => {});
        return 204;
      }
      const target = path(scope, file);
      const uploads = [...active.values()];
      if (
        active.has(target) ||
        uploads.length >= 8 ||
        uploads.filter((item) => item.accountId === scope.accountId).length >= 2
      ) {
        await body.cancel().catch(() => {});
        return 429;
      }
      const temporary = join(root, ".partial-" + randomUUID());
      active.set(target, { accountId: scope.accountId, temporary, length: file.length });
      try {
        const stored = await cleanup();
        if (await hasFile(scope, file)) return 204;
        if (
          stored + [...active.values()].reduce((total, item) => total + item.length, 0) >
          spoolLimit
        )
          return 429;
        const handle = await open(temporary, "wx", 0o600);
        const reader = body.getReader();
        const hash = createHash("sha256");
        try {
          let size = 0;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > file.length) return 413;
            hash.update(value);
            await handle.writeFile(value);
          }
          if (size !== file.length || hash.digest("hex") !== file.sha256) return 422;
          if (await hasAcceptedAttempt(scope)) return 204;
          await handle.chmod(0o400);
          await handle.sync();
          await link(temporary, target).catch((error: NodeJS.ErrnoException) => {
            if (error.code !== "EEXIST") throw error;
          });
          const folder = await open(root, constants.O_RDONLY | constants.O_NOFOLLOW);
          try {
            await folder.sync();
          } finally {
            await folder.close();
          }
          await readFile(scope, file);
          return 204;
        } finally {
          await reader.cancel().catch(() => {});
          reader.releaseLock();
          await handle.close();
        }
      } finally {
        await body.cancel().catch(() => {});
        try {
          await remove(temporary);
        } finally {
          active.delete(target);
        }
      }
    },
  };
}

export type UniversalV3Intake = ReturnType<typeof createUniversalV3Intake>;

export async function universalV3IntakeBoundary(
  request: Request,
  actor: string,
  canReadTrip: (account: string, trip: string) => Promise<boolean>,
  intake?: UniversalV3Intake,
  execution?: UniversalV3Execution,
  canWriteTrip?: typeof canReadTrip,
  authorizeForm?: AuthorizeV3Form,
  readCalendar?: Parameters<UniversalV3Intake["start"]>[2],
) {
  const headers = { "Cache-Control": "private, no-store", Vary: "Authorization" };
  const reply = (status: number) =>
    status === 204
      ? new Response(null, { status, headers })
      : Response.json(
          { error: { code: "UNIVERSAL_V3_INTAKE_UNAVAILABLE" } },
          { status, headers },
        );

  const url = new URL(request.url);
  const ids = universalV3IntakePath.exec(url.pathname);
  const analysisId = uuid.safeParse(ids?.[1]);
  const tripId = uuid.safeParse(url.searchParams.get("tripId"));
  if (!analysisId.success || !tripId.success) return reply(400);
  if (!intake && !ids?.[3]) return reply(503);
  const writes = request.method === "POST" || request.method === "PUT";
  if (writes && canWriteTrip) {
    if (!(await canWriteTrip(actor, tripId.data))) return reply(403);
  } else if (!(await canReadTrip(actor, tripId.data))) return reply(404);
  if (writes && execution?.ordinary && !execution.acceptsIntake()) return reply(503);
  const scope = { accountId: actor, tripId: tripId.data, analysisId: analysisId.data };
  const advance = (form: boolean) =>
    (form || execution?.ordinary
      ? execution?.start(scope, request, authorizeForm)
      : execution?.available(scope, request).then(async (allowed) => {
          if (allowed) await execution.start(scope, request);
        })
    )?.catch(() => {
      console.info(
        JSON.stringify({
          event: "universal_v3_start_unavailable",
          analysisId: scope.analysisId,
        }),
      );
    });
  const checkForm = (form: z.infer<typeof universalV3Form>) =>
    execution && authorizeForm
      ? execution.formAvailable(scope, request, form, authorizeForm).catch(() => false)
      : false;
  const checkMeteredIntake = () => execution?.available(scope, request).catch(() => false);
  const rawForm = url.searchParams.get("form");
  let formQuery: z.infer<typeof universalV3Form> | undefined;
  if (request.method === "GET" && rawForm !== null) {
    let raw: unknown;
    try { raw = rawForm.length <= 1024 ? JSON.parse(rawForm) : null; }
    catch { return reply(400); }
    const parsed = universalV3Form.safeParse(raw);
    if (!parsed.success) return reply(400);
    formQuery = parsed.data;
  }
  if (request.method === "GET" && ids?.[3]) {
    if (formQuery)
      return Response.json({ available: await checkForm(formQuery) }, { headers });
    const existing = intake ? await execution?.read(scope, request) : null;
    const unbound = await intake?.readForm(scope) ? null : existing;
    if (unbound && execution?.accountMetered && !(await canReadTrip(actor, tripId.data)))
      return reply(404);
    const available =
      unbound || (await execution?.available(scope, request).catch(() => false));
    return Response.json(
      { localFirst: Boolean(available), existing: unbound ?? null },
      { headers },
    );
  }
  if (!intake || ids?.[3]) return reply(405);
  if (ids?.[2]) {
    const fileId = uuid.safeParse(ids[2]);
    if (request.method !== "PUT") return reply(405);
    if (!fileId.success) return reply(400);
    const form = await intake.readForm(scope);
    if (execution?.accountMetered && !form && !(await checkMeteredIntake())) return reply(503);
    const code = await intake.receive(scope, fileId.data, request, checkForm);
    if (code === 204) await advance(Boolean(await intake.readForm(scope)));
    return reply(code);
  }
  if (request.method === "GET") {
    const readsExecution = url.searchParams.get("execution") === "1";
    if (readsExecution) {
      if (formQuery && (!authorizeForm || !(await intake.matchesForm(scope, formQuery))))
        return reply(404);
    }
    const found = readsExecution
      ? await execution?.read(scope, request)
      : await intake.read(scope);
    if (readsExecution) {
      if (!formQuery && await intake.readForm(scope)) return reply(404);
      if (formQuery && !(await authorizeForm!(formQuery).then(() => true, () => false)))
        return reply(403);
      if (found && !formQuery && execution?.accountMetered &&
          !(await canReadTrip(actor, tripId.data)))
        return reply(404);
    }
    if (found) return Response.json(found, { headers });
    // The installed client cannot distinguish the empty execution 404 from an API failure.
    if (readsExecution && execution?.ordinary &&
        canWriteTrip && await canWriteTrip(actor, tripId.data))
      return Response.json({ state: "NEEDS_ACTION" }, { headers });
    return reply(404);
  }
  if (request.method !== "POST") return reply(405);
  if (request.headers.get("Idempotency-Key") !== scope.analysisId) return reply(400);
  if (!request.body) return reply(400);
  const reader = request.body.getReader();
  const chunks: Buffer[] = [];
  let bytes = 0;
  let json: unknown;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > maxManifestBytes) return reply(413);
      chunks.push(Buffer.from(value));
    }
    json = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return reply(400);
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  // Old servers ignore these headers. Keep accepting the Build736 body shape.
  const body = universalV3Manifest.safeParse(json);
  if (!body.success || body.data.tripId !== scope.tripId) return reply(400);
  const zone = request.headers.get(universalV3TimeZoneHeader);
  const relativeInput = request.headers.get(universalV3RelativeInputHeader);
  if (
    (zone !== null && body.data.requestTimeZone !== undefined && zone !== body.data.requestTimeZone) ||
    (relativeInput !== null && body.data.relativeDateInputId !== undefined &&
      relativeInput !== body.data.relativeDateInputId)
  ) return reply(400);
  const parsed = universalV3Manifest.safeParse({
    ...body.data,
    ...(zone !== null && { requestTimeZone: zone }),
    ...(relativeInput !== null && { relativeDateInputId: relativeInput }),
  });
  if (!parsed.success) return reply(400);
  if (parsed.data.form && !(await checkForm(parsed.data.form))) return reply(503);
  if (execution?.accountMetered && !parsed.data.form && !(await checkMeteredIntake())) return reply(503);
  const accepted = await intake.start(scope, parsed.data, readCalendar,
    execution?.structuredIntake, execution?.rentalEvidenceIntake);
  if (accepted && !accepted.missingFiles.length) await advance(Boolean(parsed.data.form));
  return accepted ? Response.json(accepted, { status: 202, headers }) : reply(409);
}
