import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { captureAccountRequestContext } from "../../src/data/auth/accountRequestContext";
import { createIntelligenceContinuationRepository } from "../../src/data/repositories/intelligenceContinuationRepository";
import {
  createIntelligenceWakeQueue,
  createSyncOperationRepository,
} from "../../src/data/sync/syncOperationRepository";
import {
  universalV3Candidate,
  universalV3TaskBindingQuery,
  universalV3MaterialFailureQuery,
  type UniversalV3ExecutionStatus,
  type UniversalV3Form,
} from "../../src/data/api/universalV3Contracts";
import { createUniversalPersistenceHost } from "./universalPersistenceHost";
import { prepareUniversalV3Materials } from "./universalV3Materials";
import { buildUniversalV3TaskDraft } from "./universalV3TaskDraft";
import { createUniversalV3Intake, universalV3TaskId } from "./universalV3Intake";
import { runUniversalV3Wake } from "./universalV3Wake";
import { readExactTaskWake } from "./universalMixedBTaskReservation";
import { createFlightHttpsSend } from "./flightHttpsTransport";
import { createFlightPrivateCustody } from "./flightPrivateCustody";
import type { UniversalV3Intake } from "./universalV3Intake";
import {
  initializeUniversalTaskDatabase,
  type universalTaskDatabase,
} from "./universalTaskBootstrap";
import { readUniversalV3StoreConfig } from "./universalContinuousConfig";
import {
  extractUniversalV3Pdf,
  normalizeUniversalV3Image,
  universalV3DecodersPresent,
} from "./universalV3Decoders";
import { createSupabaseDevGateway } from "./supabaseGateway";
import { isNormalAccount } from "./authAccountQualification";
import { persistenceDigest } from "./externalIntegrationPersistence";
import { createModelTaskPgConnection, createSourcePgConnection } from "./tripCoreV2PgConnection";
import { createUniversalContinuousHost } from "./universalContinuousHost";
import type { UniversalPort } from "./universalImport";
import { createUniversalTaskPersistenceGateway, universalProviderPgTransaction } from "./universalPg";
import type { UniversalProviderCustody } from "./universalDeepSeekProvider";
import { universalContinuousSelectionSchema } from "./universalRegisteredTaskDraft";
import type { Task } from "../../src/domain/intelligence/persistence";

type Scope = { accountId: string; tripId: string; analysisId: string };
export type AuthorizeV3Form = (form: UniversalV3Form) => Promise<void>;

type Persistence = Parameters<typeof createUniversalPersistenceHost>[0];
const now = () => new Date().toISOString();
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

export function createUniversalV3Execution(deps: {
  intake: UniversalV3Intake;
  db: ReturnType<typeof universalTaskDatabase>;
  stores: Awaited<ReturnType<typeof createFlightPrivateCustody>>;
  validateImage: Parameters<typeof prepareUniversalV3Materials>[2];
  extractPdf?: Parameters<typeof prepareUniversalV3Materials>[3];
  ordinaryProvider?: () => string | undefined;
  accountMetered?: true;
  // A rollout may select this only with the paired dual-profile SQL installed.
  newTaskProfile?: "structured";
  rentalEvidenceProfile?: boolean;
  provision(
    scope: Scope,
    request: Request,
    write: boolean,
  ): Promise<{
    assertCurrent(): Promise<void>;
    assertFormBillingCurrent?(): void;
    selectProvider?(): Promise<z.infer<typeof universalContinuousSelectionSchema>>;
    persistence?: Pick<
      Persistence,
      "gateway" | "connection" | "environment" | "costGuardEnabled" | "accountScope"
    >;
  }>;
  send?: ReturnType<typeof createFlightHttpsSend>;
}) {
  // Backpressure only. Durable claim and once-only authority stay with Task/Wake.
  const active = new Set<string>();
  const accountWork = new Set<string>();
  const acceptsIntake = () => Boolean(deps.ordinaryProvider?.());

  async function current(scope: Scope, request: Request, write = false) {
    const ownership = await deps.provision(scope, request, write);
    await ownership.assertCurrent();
    const getAccountId = async () => scope.accountId;
    const context = await captureAccountRequestContext(scope.tripId, getAccountId);
    const taskId = universalV3TaskId(scope);
    const repository = createIntelligenceContinuationRepository(deps.db, {
      getAccountId,
      now,
      sha256: async (bytes) => sha(bytes),
      async validateAdmission(task: Task) {
        if (
          task.task_id !== taskId ||
          task.account_id !== scope.accountId ||
          task.trip_id !== scope.tripId ||
          task.import_id !== scope.analysisId
        )
          throw Error("UNIVERSAL_V3_TASK_SCOPE");
      },
      validateImportIntakePins: deps.intake.validateImportIntakePins,
      async validateAttemptAdmission(task, attempt, previous) {
        if (
          previous ||
          task.task_id !== attempt.task_id ||
          attempt.attempt_sequence !== 1 ||
          !attempt.usage_correlation_id ||
          attempt.shadow
        )
          throw Error("UNIVERSAL_V3_ATTEMPT_SCOPE");
      },
      async eligibleWait() {
        return false;
      },
      async verifyRecovery() {
        throw Error("UNIVERSAL_V3_RECONCILE_ONLY");
      },
    });
    return { ownership, context, taskId, repository, getAccountId };
  }
  async function snapshot(owner: Awaited<ReturnType<typeof current>>) {
    try {
      return await owner.repository.snapshot(owner.context, owner.taskId);
    } catch (error) {
      if (error instanceof Error && error.message === "INTELLIGENCE_TASK_NOT_FOUND")
        return null;
      throw error;
    }
  }
  async function read(
    scope: Scope,
    request: Request,
  ): Promise<UniversalV3ExecutionStatus | null> {
    const owner = await current(scope, request);
    const value = await snapshot(owner);
    if (!value) {
      // An old V3 intake cannot shadow an exact retained Legacy Task.
      if (await deps.intake.hasLegacyTask(scope)) return null;
      if (await deps.intake.hasPdfRejection(scope)) {
        return new URL(request.url).searchParams.get(universalV3MaterialFailureQuery) === "1"
          ? { state: "NEEDS_ACTION", materialFailure: "PDF_REJECTED" }
          : { state: "NEEDS_ACTION" };
      }
      const intake = await deps.intake.read(scope);
      if (!intake) return null;
      return intake.missingFiles.length
        ? { state: "WAITING_INPUT", missingFiles: intake.missingFiles }
        : { state: "NEEDS_ACTION" };
    }
    const { task, attempts } = value;
    const attempt = attempts[0];
    const taskId = owner.taskId;
    if (task.work_disposition === "PUBLISHED") {
      if (
        !attempt ||
        attempt.result_install_disposition !== "INSTALLED" ||
        task.result_sha256 !== attempt.response_material_sha256
      )
        throw Error("UNIVERSAL_V3_PUBLICATION_INTEGRITY");
      const pin = await deps.stores.retained.read(attempt);
      if (
        !pin ||
        pin.reference !== attempt.response_material_reference ||
        pin.sha256 !== task.result_sha256
      )
        throw Error("UNIVERSAL_V3_PUBLICATION_INTEGRITY");
      const bytes = await deps.stores.custody.read({
        ...pin,
        accountId: scope.accountId,
      });
      if (sha(bytes) !== pin.sha256) throw Error("UNIVERSAL_V3_PUBLICATION_INTEGRITY");
      const candidates = z
        .object({ candidates: z.array(universalV3Candidate).max(32) })
        .parse(JSON.parse(Buffer.from(bytes).toString("utf8"))).candidates;
      await owner.ownership.assertCurrent();
      return { state: "REVIEW_READY", taskId, candidates };
    }
    if (active.has(taskId)) return { state: "PROCESSING", taskId };
    if (attempt || task.work_disposition === "UNKNOWN")
      return { state: "OUTCOME_UNKNOWN", taskId };
    const intake = await deps.intake.read(scope);
    const bindTask = new URL(request.url).searchParams.get(universalV3TaskBindingQuery) === "1";
    if (bindTask) await owner.ownership.assertCurrent();
    const binding = bindTask ? { taskId } : {};
    return intake?.missingFiles.length
      ? { state: "WAITING_INPUT", missingFiles: intake.missingFiles, ...binding }
      : { state: "NEEDS_ACTION", ...binding };
  }
  return {
    read,
    ordinary: deps.ordinaryProvider !== undefined,
    accountMetered: deps.accountMetered === true,
    structuredIntake: deps.newTaskProfile === "structured",
    rentalEvidenceIntake: deps.rentalEvidenceProfile === true,
    acceptsIntake,
    async available(scope: Scope, request: Request) {
      const owner = await current(scope, request, true);
      if (deps.ordinaryProvider && !acceptsIntake()) return false;
      if (deps.accountMetered) {
        if (!owner.ownership.assertFormBillingCurrent || !owner.ownership.selectProvider)
          return false;
        return Boolean((await owner.ownership.selectProvider()).priceScheduleId);
      }
      if (deps.ordinaryProvider) return true;
      await owner.ownership.selectProvider!();
      return true;
    },
    async formAvailable(scope: Scope, request: Request, form: UniversalV3Form, authorize: AuthorizeV3Form) {
      const { ownership } = await current(scope, request, true);
      if (ownership.persistence?.costGuardEnabled !== true ||
          !ownership.selectProvider || !ownership.assertFormBillingCurrent) return false;
      ownership.assertFormBillingCurrent();
      await authorize(form);
      return Boolean((await ownership.selectProvider()).priceScheduleId);
    },
    async start(scope: Scope, request: Request, authorizeForm?: AuthorizeV3Form) {
      const owner = await current(scope, request, true);
      if (deps.ordinaryProvider && !acceptsIntake()) return;
      if (
        active.has(owner.taskId) ||
        accountWork.has(scope.accountId) ||
        active.size >= 2
      )
        return;
      const previous = await snapshot(owner);
      if (previous?.attempts.length || previous?.task.work_disposition === "PUBLISHED")
        return;
      // A batch retained before the intake fence may already have a Legacy Task.
      if (await deps.intake.hasLegacyTask(scope)) return;
      if (await deps.intake.hasPdfRejection(scope)) return;
      const retained = await deps.intake.load(scope);
      if (!retained) return;
      const form = retained.manifest.form;
      const schemaVersion = previous?.task.schema_version ?? retained.manifest.interpretationProfile ?? 1;
      const metered = schemaVersion > 1 || form !== undefined || deps.accountMetered === true;
      const { persistence } = owner.ownership;
      if (
        metered &&
        (previous?.task.work_disposition === "UNKNOWN" ||
          persistence?.costGuardEnabled !== true ||
          !owner.ownership.selectProvider ||
          !owner.ownership.assertFormBillingCurrent ||
          (form && !authorizeForm))
      )
        return;
      const ordinaryProvider = metered ? undefined : deps.ordinaryProvider;
      const assertCurrent = async () => {
        await owner.ownership.assertCurrent();
        if (metered) {
          owner.ownership.assertFormBillingCurrent!();
          if (form) await authorizeForm!(form);
          owner.ownership.assertFormBillingCurrent!();
        }
      };
      const status = await deps.intake.read(scope);
      if (!status || status.missingFiles.length) return;
      if (
        active.has(owner.taskId) ||
        accountWork.has(scope.accountId) ||
        active.size >= 2
      )
        return;
      active.add(owner.taskId);
      accountWork.add(scope.accountId);
      let launched = false;
      const release = () => {
        active.delete(owner.taskId);
        accountWork.delete(scope.accountId);
      };
      try {
        if (metered) await assertCurrent();
        const selection = ordinaryProvider ? undefined : await owner.ownership.selectProvider!();
        if (metered && !selection?.priceScheduleId) return;
        const sources = await prepareUniversalV3Materials(
          retained.manifest,
          retained.readFile,
          deps.validateImage,
          deps.extractPdf,
        ).catch(async (error: unknown) => {
          if (!(error instanceof Error) || error.message !== "UNIVERSAL_V3_PDF_REJECTED" ||
              !deps.ordinaryProvider || form) throw error;
          await assertCurrent();
          await deps.intake.recordPdfRejection(scope);
          return null;
        });
        if (!sources) return;
        const draft = await buildUniversalV3TaskDraft(
          scope,
          retained.manifest,
          sources,
          selection,
          // Intake retention and Task execution have separate lifetimes; never renew an existing Task.
          previous?.task.created_at ?? now(),
          schemaVersion > 1 ? retained.acceptedAt : undefined,
          schemaVersion,
        );
        await assertCurrent();
        if (Date.parse(draft.task.policy_snapshot.deadline!) <= Date.now()) return;
        await owner.repository.create(owner.context, draft.task);
        let wake = await readExactTaskWake(deps.db, draft.wakeId);
        if (!wake) {
          await owner.repository.scheduleWake(owner.context, owner.taskId);
          wake = await readExactTaskWake(deps.db, draft.wakeId);
        }
        if (!wake) throw Error("UNIVERSAL_V3_WAKE_MISSING");
        if (
          wake.status === "PROCESSING" &&
          wake.leaseExpiresAt &&
          Date.parse(wake.leaseExpiresAt) <= Date.now()
        ) {
          await createSyncOperationRepository(deps.db, owner.getAccountId, now, {
            accountId: scope.accountId,
            tripId: scope.tripId,
            operationId: wake.id,
          }).recoverInterrupted();
          wake = await readExactTaskWake(deps.db, draft.wakeId);
        }
        if (!wake) return;
        const queue = createIntelligenceWakeQueue(deps.db, {
          getAccountId: owner.getAccountId,
          now,
          sha256: async (bytes) => sha(bytes),
        });
        if (!(await queue.claim(owner.context, wake, "universal-v3-" + randomUUID())))
          return;
        const operation = wake;
        launched = true;
        void (async () => {
          try {
            const lifecycle =
              selection &&
              createUniversalPersistenceHost({
                ...persistence!,
                stores: deps.stores,
                localFirst: true,
                continuous: {
                  priceScheduleId: selection.priceScheduleId,
                  providerRequestSha256: draft.requestSha256,
                },
                attempt: draft.attempt,
                requestMaterialByteCount: draft.marker.length,
                async currentTask() {
                  await assertCurrent();
                  const value = await snapshot(owner);
                  if (!value) throw Error("UNIVERSAL_V3_TASK_SCOPE");
                  return value.task;
                },
              });
            const priceSchedule = await lifecycle?.priceSchedule();
            if (metered && !priceSchedule) throw Error("UNIVERSAL_FORM_PRICE_UNAVAILABLE");
            const custody = lifecycle
              ? lifecycle.custody
              : ordinaryV3Custody(
                  deps.stores,
                  scope,
                  owner.taskId,
                  draft.attempt.usage_correlation_id!,
                  draft.requestSha256,
                  ordinaryProvider!,
                );
            const result = await runUniversalV3Wake({
              context: owner.context,
              repository: owner.repository,
              wake: operation,
              manifest: retained.manifest,
              draft,
              provider: {
                custody,
                allowMissingUsage: ordinaryProvider !== undefined,
                priceSchedule,
                costGuardDisabled:
                  ordinaryProvider !== undefined ||
                  persistence?.costGuardEnabled === false,
              },
              send: deps.send ?? createFlightHttpsSend(),
              assertCurrent,
              assertDurableStart:
                lifecycle?.assertDurableStart ??
                (async (attempt, task) => {
                  const retained = await snapshot(owner);
                  const claimed = await readExactTaskWake(deps.db, operation.id, {
                    ...scope,
                    taskId: task.task_id,
                  });
                  if (
                    !retained ||
                    retained.task.manifest_sha256 !== draft.task.manifest_sha256 ||
                    retained.task.publication_fence !== task.publication_fence ||
                    retained.task.current_attempt_id !== attempt.attempt_id ||
                    retained.attempts.length !== 1 ||
                    persistenceDigest(retained.attempts[0]) !==
                      persistenceDigest(attempt) ||
                    attempt.request_sha256 !== draft.requestSha256 ||
                    claimed?.status !== "PROCESSING" ||
                    !claimed.claimOwner ||
                    claimed.claimOwner !== operation.claimOwner
                  )
                    throw Error("UNIVERSAL_V3_START_NOT_DURABLE");
                }),
              ...(lifecycle && {
                assertCompletion(result, attempt, task) {
                  return lifecycle.assertCompletion(
                    {
                      providerOutcome: "SETTLED",
                      providerReceipt: {
                        requestId: result.providerReceipt.requestId,
                        requestSha256: result.providerReceipt.requestSha256 ?? null,
                        responseSha256: result.providerReceipt.responseSha256,
                        usage: result.providerReceipt.usage,
                        costNanos: result.providerReceipt.costNanos ?? null,
                      },
                    },
                    attempt,
                    task,
                  );
                },
              }),
              async retainPublication(attempt, bytes, digest) {
                const pin = {
                  reference: attempt.attempt_id,
                  sha256: digest,
                  byteCount: bytes.length,
                };
                await deps.stores.custody.put({
                  accountId: scope.accountId,
                  reservationId: pin.reference,
                  sha256: digest,
                  byteCount: bytes.length,
                  bytes,
                });
                await deps.stores.retained.put(attempt, pin);
              },
            });
            if (result === "PUBLISHED" || result === "RECONCILE_ONLY")
              await deps.intake.discardFiles(scope);
            await queue.settle(owner.context, operation);
          } catch {
            // Retain durable state and allow read-only inspection; never repeat an Attempt.
            await queue
              .settle(owner.context, operation, Error("UNIVERSAL_V3_EXECUTION_FAILED"))
              .catch(() => {});
          } finally {
            release();
          }
        })();
      } finally {
        if (!launched) release();
      }
    },
  };
}

export type UniversalV3Execution = ReturnType<typeof createUniversalV3Execution>;

function ordinaryV3Custody(
  stores: Awaited<ReturnType<typeof createFlightPrivateCustody>>,
  scope: Scope,
  taskId: string,
  callId: string,
  requestSha256: string,
  providerKey: () => string | undefined,
): UniversalProviderCustody {
  function matches(input: { accountId: string; taskId: string; requestSha256: string }) {
    return (
      input.accountId === scope.accountId &&
      input.taskId === taskId &&
      input.requestSha256 === requestSha256
    );
  }
  return {
    async acquire(input) {
      if (
        !matches(input) ||
        input.actorId !== scope.accountId ||
        input.tripId !== scope.tripId ||
        input.batchId !== scope.analysisId
      )
        return null;
      const secret = providerKey();
      if (!secret) return null;
      return {
        secret,
        async assertCurrent() {
          if (providerKey() !== secret) throw Error("UNIVERSAL_CREDENTIAL_CHANGED");
        },
      };
    },
    async retainResponse(input) {
      if (!matches(input) || sha(input.bytes) !== input.responseSha256)
        throw Error("UNIVERSAL_RAW_BINDING_INVALID");
      const pin = {
        reference: callId,
        sha256: input.responseSha256,
        byteCount: input.bytes.length,
      };
      await stores.custody.put({
        accountId: scope.accountId,
        reservationId: callId,
        sha256: pin.sha256,
        byteCount: pin.byteCount,
        bytes: input.bytes,
      });
      await stores.retainRaw(scope.accountId, callId, pin, {
        version: 1,
        taskId,
        requestSha256,
        httpStatus: input.httpStatus,
      });
    },
    async settle(input) {
      if (!matches(input) || input.costNanos !== null)
        throw Error("UNIVERSAL_RAW_BINDING_INVALID");
      const raw = await stores.readRaw(scope.accountId, callId);
      if (
        raw.pin.reference !== callId ||
        raw.pin.sha256 !== input.responseSha256 ||
        persistenceDigest(raw.binding) !==
          persistenceDigest({
            version: 1,
            taskId,
            requestSha256,
            httpStatus: 200,
          })
      )
        throw Error("UNIVERSAL_RAW_BINDING_INVALID");
      const bytes = await stores.custody.read({ ...raw.pin, accountId: scope.accountId });
      if (sha(bytes) !== input.responseSha256)
        throw Error("UNIVERSAL_RAW_BINDING_INVALID");
    },
  };
}

export async function loadUniversalV3Runtime(env: Record<string, string | undefined>) {
  if (env.OTR_DEV_UNIVERSAL_CONTINUOUS_HOST !== "v3") return undefined;
  const config = await readUniversalV3StoreConfig(env);
  const providerKey = () => {
    const value = env.OTR_DEV_DEEPSEEK_API_KEY;
    return value &&
      /^[\x21-\x7e]{1,8192}$/.test(value) &&
      (env.OTR_DEV_DEEPSEEK_MODEL ?? "deepseek-flash") === "deepseek-flash"
      ? value
      : undefined;
  };
  // The retained reader only needs the authenticated, pinned store.
  const decodersReady = Boolean(providerKey()) && await universalV3DecodersPresent();
  const accountBilling = decodersReady ? config.accountBilling : undefined;
  const readOnly = !accountBilling;
  const taskConnection = accountBilling && createModelTaskPgConnection(accountBilling.taskPg);
  const legacySource = "legacySource" in config ? config.legacySource : undefined;
  const sourceConnection = legacySource && createSourcePgConnection(legacySource.sourcePg);
  const gateway = createSupabaseDevGateway({
    url: env.OTR_DEV_SUPABASE_URL!,
    publishableKey: env.OTR_DEV_SUPABASE_PUBLISHABLE_KEY ?? "",
    secretKey: env.OTR_DEV_SUPABASE_SECRET_KEY ?? "",
  });
  const stores = await createFlightPrivateCustody(config.directory, config.identity, undefined, { readOnly });
  let sql: DatabaseSync | undefined;
  let closed = false;
  const check = async () => {
    const file = await lstat(config.taskDatabase);
    if (
      !file.isFile() ||
      file.uid !== process.getuid?.() ||
      (file.mode & 0o777) !== 0o600 ||
      file.nlink !== 1
    )
      throw Error("UNIVERSAL_TASK_DATABASE_CLOSED");
    return file;
  };
  async function close() {
    if (closed) return;
    closed = true;
    sql?.close();
    await sourceConnection?.close();
    await stores.close();
  }
  try {
    const before = await check();
    sql = new DatabaseSync(config.taskDatabase, { readOnly });
    const after = await check();
    if (before.ino !== after.ino || before.dev !== after.dev)
      throw Error("UNIVERSAL_TASK_DATABASE_CHANGED");
    const requiredTables = sql
      .prepare(
        "SELECT count(*) AS count FROM sqlite_schema WHERE type='table' AND name IN ('intelligence_continuations','intelligence_continuation_attempts','sync_operations')",
      )
      .get();
    if (requiredTables?.count !== 3) throw Error("UNIVERSAL_TASK_DATABASE_CLOSED");
    const db = initializeUniversalTaskDatabase(sql, { readOnly });
    const intake = createUniversalV3Intake(
      db,
      join(config.directory, "universal-v3-spool"),
      { readOnly },
    );
    function authorize(request: Request, scope: Pick<Scope, "accountId" | "tripId">, write: boolean) {
    const token = /^Bearer ([^\s]+)$/i.exec(
      request.headers.get("Authorization") ?? "",
    )?.[1];
    const assertCurrent = async () => {
      if (closed || !token || env.OTR_DEV_UNIVERSAL_CONTINUOUS_HOST !== "v3")
        throw Error("UNIVERSAL_AUTH_REQUIRED");
      const user = await gateway.validateAccessToken(token);
      const allowed = write ? gateway.canWriteTrip : gateway.canReadTrip;
      if (
        user?.id !== scope.accountId ||
        !isNormalAccount(user) ||
        !(await allowed.call(gateway, scope.accountId, scope.tripId)) ||
        closed
      )
        throw Error("UNIVERSAL_AUTH_REJECTED");
      const retained = await check();
      if (retained.ino !== before.ino || retained.dev !== before.dev)
        throw Error("UNIVERSAL_TASK_DATABASE_CHANGED");
    };
      return assertCurrent;
    }
    const execution = createUniversalV3Execution({
      intake,
      db,
      stores,
      validateImage: normalizeUniversalV3Image,
      extractPdf: extractUniversalV3Pdf,
      ordinaryProvider: () => accountBilling ? providerKey() : undefined,
      accountMetered: true,
      ...(accountBilling?.structuredProfileSha256 && { newTaskProfile: "structured" as const }),
      ...(accountBilling?.rentalEvidenceProfileSha256 && { rentalEvidenceProfile: true }),
      async provision(scope, request, write) {
        const assertCurrent = authorize(request, scope, write);
        if (!accountBilling || !taskConnection || !write) return { assertCurrent };
        const assertBilling = () => {
          accountBilling.assertCurrent();
          if (
            closed || env.OTR_DEV_UNIVERSAL_CONTINUOUS_HOST !== "v3" ||
            env.OTR_DEV_UNIVERSAL_REMOTE_TRANSPORT !== "enabled" || !providerKey()
          ) throw Error("UNIVERSAL_FORM_BILLING_CLOSED");
        };
        const assertBillableActor = async () => {
          await assertCurrent();
          assertBilling();
        };
        return {
          assertCurrent,
          assertFormBillingCurrent: assertBilling,
          async selectProvider() {
            await assertBillableActor();
            const raw = await universalProviderPgTransaction(taskConnection, true, async (lease) =>
              (await lease.query(
                "SELECT public.universal_import_select_v3($1::uuid,$2::uuid,$3) AS selection",
                [scope.accountId, scope.tripId, accountBilling.integrationId],
              )).rows[0]?.selection,
            scope);
            const selection = universalContinuousSelectionSchema.strip().parse(raw);
            if (!selection.priceScheduleId || selection.integrationId !== accountBilling.integrationId)
              throw Error("UNIVERSAL_FORM_PRICE_UNAVAILABLE");
            return selection;
          },
          persistence: {
            connection: taskConnection,
            gateway: createUniversalTaskPersistenceGateway(
              taskConnection, scope.accountId, assertBillableActor,
              { costGuardEnabled: true, assertOpen: assertBilling, accountScope: scope },
            ),
            costGuardEnabled: true,
            accountScope: scope,
            environment: (key: string) => {
              assertBilling();
              return env[key];
            },
          },
        };
      },
    });
    function legacyReadPort(request: Request, accountId: string, requestId?: string): UniversalPort | undefined {
      if (!legacySource || !sourceConnection || request.method !== "GET") return;
      const tripFromRequest = new URL(request.url).searchParams.get("tripId");
      const scoped = async (actor: string, tripId: string) => {
        if (actor !== accountId || tripId !== tripFromRequest) throw Error("UNIVERSAL_AUTH_REJECTED");
        const current = authorize(request, { accountId, tripId }, false);
        const context = await captureAccountRequestContext(tripId, async () => accountId);
        return createUniversalContinuousHost({
          enabled: true,
          context,
          db,
          sourceReadRequestId: requestId,
          retainedResultsEnabled: true,
          async assertCurrentAuth() {
            legacySource.assertCurrent();
            await current();
            legacySource.assertCurrent();
          },
          runtime: {
            sourceConnection,
            stores,
            readBinary: ({ accountId: owner, tripId: trip, representationId, sha256, byteCount }) => {
              if (owner !== accountId || trip !== tripId) throw Error("SOURCE_ACCESS_DENIED");
              return stores.custody.read({ accountId, reference: representationId, sha256, byteCount });
            },
          },
        });
      };
      return {
        async readContext(actor, batch, trip) {
          const reader = await scoped(actor, trip);
          try {
            return await reader.readContext(batch);
          } catch (error) {
            if (
              error instanceof Error &&
              error.message === "UNIVERSAL_BATCH_NOT_PREPARED" &&
              await intake.hasLegacyTask({ accountId, tripId: trip, analysisId: batch })
            ) throw Error("OWNING_TASK_READER_UNAVAILABLE");
            throw error;
          }
        },
        async read(actor, batch, task) {
          return (await scoped(actor, z.uuid().parse(tripFromRequest))).readResult(batch, task);
        },
        async execute() {
          throw Error("UNIVERSAL_READ_ONLY");
        },
      };
    }
    return { intake, execution, close, legacyReadPort };
  } catch (error) {
    await close();
    throw error;
  }
}
