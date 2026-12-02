import { imagePasteItemSchema } from "@/native/imagePasteContract";
import { randomUUID } from "expo-crypto";
import { AppState } from "react-native";
import {
  captureAccountRequestContext,
  assertAccountRequestContext,
  type AccountRequestContext,
  type AccountScope,
} from "@/data/auth/accountRequestContext";
import { pickCaptureMaterial } from "@/native/capturePicker";
import { requireActiveUserId } from "@/data/auth/authRepository";
import { openDatabase } from "@/data/db/database";
import { captureStorageDependencies } from "@/data/repositories/defaultLocalCaptureInboxRepository";
import { createCaptureSubmissionRepository } from "@/data/repositories/captureSubmissionRepository";
import type { createCaptureProcessingRepository } from "@/data/repositories/captureProcessingRepository";
import { openCaptureUriReader } from "@/native/captureUriReader";
import { subscribeAccountGeneration } from "@/data/auth/accountGeneration";
import { announceCaptureProcessingActivity } from "./captureProcessingActivity";
import { captureProcessingDevConfig } from "./captureProcessingDevConfig";
import {
  createCaptureSubmissionSession,
  createCaptureRecoveryAction,
} from "./captureSubmission";

export async function getDefaultCaptureSubmissionRepository() {
  return createCaptureSubmissionRepository(
    await openDatabase(),
    requireActiveUserId,
    captureStorageDependencies,
  );
}
async function openGuestCapture(scope: AccountScope) {
  const { openGuestLocalWorkspace } = await import("@/data/auth/guestLocalWorkspace");
  const workspace = await openGuestLocalWorkspace();
  if (workspace.scope.localId !== scope.accountId || workspace.scope.generation !== scope.generation)
    throw Error("GUEST_LOCAL_SCOPE_CHANGED");
  return workspace.capture(captureStorageDependencies);
}
let foreground: { generation: number; refresh(): void; stop(): void } | null = null;
let foregroundSetup: Promise<void> | null = null;
async function ensureForeground(
  context: AccountRequestContext,
  processing: ReturnType<typeof createCaptureProcessingRepository>,
  jobId: string,
) {
  if (foregroundSetup) await foregroundSetup;
  if (foreground?.generation === context.generation) {
    foreground.refresh();
    return;
  }
  const setup = (async () => {
    const { createCaptureProcessingForeground } =
      await import("@/data/sync/captureProcessingForeground");
    await assertAccountRequestContext(context, requireActiveUserId);
    foreground?.stop();
    const controller = createCaptureProcessingForeground({
      isActive: () => AppState.currentState === "active",
      now: Date.now,
      subscribeAppState: (listener) => {
        const subscription = AppState.addEventListener("change", (state) =>
          listener(state === "active"),
        );
        return () => subscription.remove();
      },
      subscribeAccountChange: subscribeAccountGeneration,
      run: async () => {
        const first = await processing.run(context);
        await processing.scheduleLocal(context, jobId);
        const second = await processing.run(context);
        return { processedCount: first.processedCount + second.processedCount };
      },
      nextWake: () => processing.nextWake(context),
      changed: () => announceCaptureProcessingActivity(context.accountId, jobId),
    });
    foreground = { generation: context.generation, ...controller };
    controller.start();
  })();
  foregroundSetup = setup;
  try {
    await setup;
  } finally {
    if (foregroundSetup === setup) foregroundSetup = null;
  }
}
async function withLocalProcessing(
  context: AccountRequestContext,
  jobs: Awaited<ReturnType<ReturnType<typeof createCaptureSubmissionRepository>["list"]>>,
) {
  const config =
    typeof __DEV__ !== "undefined" && __DEV__ ? captureProcessingDevConfig : null;
  const { createCaptureProcessingRepository } =
    await import("@/data/repositories/captureProcessingRepository");
  const processing = createCaptureProcessingRepository(
    await openDatabase(),
    requireActiveUserId,
    captureStorageDependencies,
  );
  if (
    config &&
    context.accountId === config.accountId &&
    jobs.some(
      (job) => job.batch.batchId === config.batchId && job.batch.jobId === config.jobId,
    )
  ) {
    await processing.schedule(context, config.jobId);
    const validated = await processing.run(context);
    await processing.scheduleLocal(context, config.jobId);
    const interpreted = await processing.run(context);
    if (validated.processedCount || interpreted.processedCount)
      announceCaptureProcessingActivity(context.accountId, config.jobId);
    await ensureForeground(context, processing, config.jobId);
  }
  const results = [];
  // Original verification reads and hashes payload bytes; keep it bounded across jobs.
  for (const job of jobs) {
    let assignedTripId: string | null = null;
    if (job.allInputsAccepted && !job.batch.context.tripPrior) {
      try {
        const { readCaptureJobAssignment } = await import("./captureJobAssignment");
        const { getDefaultLocalCaptureInboxRepository } =
          await import("../repositories/defaultLocalCaptureInboxRepository");
        const captures = await getDefaultLocalCaptureInboxRepository();
        assignedTripId = await readCaptureJobAssignment(context, job, {
          captures,
          getAccountId: requireActiveUserId,
          isCurrent: () => true,
        });
      } catch {
        // Missing local originals cannot assert a recovered Journey attribution.
      }
    }
    const processingEvents = await processing.events(context, job.batch.jobId);
    const localInterpretationEvents = await processing.localEvents(
      context,
      job.batch.jobId,
    );
    const localInterpretationResults = await processing.localResults(
      context,
      job.batch.jobId,
    );
    results.push({
      ...job,
      assignedTripId,
      processing: {
        ...job.processing,
        capability: processingEvents.length
          ? ("LOCAL_VALIDATION" as const)
          : job.processing.capability,
      },
      processingEvents,
      localInterpretationEvents,
      localInterpretationResults,
    });
  }
  return results;
}
export async function getDefaultCaptureSubmissionDependencies(guest?: AccountScope): Promise<
  Omit<
    Parameters<typeof createCaptureSubmissionSession>[0],
    "context" | "lineageRevisions"
  >
> {
  return {
    ...(guest ? await openGuestCapture(guest) : {
      repository: await getDefaultCaptureSubmissionRepository(),
      getActiveUserId: requireActiveUserId,
    }),
    newId: randomUUID,
    now: () => new Date().toISOString(),
    open: async (selection, context) => {
      if (!selection.draftOriginal)
        return { reader: await openCaptureUriReader(selection.temporaryUri) };
      const { readImportOriginal } = await import("@/data/files/importOriginalFileStore");
      const { sha256, byteCount } = selection.draftOriginal;
      const bytes = await readImportOriginal(context.accountId, sha256, byteCount);
      if (!bytes) throw Error("CAPTURE_DRAFT_FILE_UNAVAILABLE");
      return { bytes };
    },
    openClipboard: async (selection) => {
      const verified = imagePasteItemSchema.parse({
        token: selection.token,
        uri: selection.temporaryUri,
        byteSize: selection.size,
        mimeType: selection.typeHint,
        source: "clipboard",
        representation: "item-provider",
      });
      return { reader: await openCaptureUriReader(verified.uri) };
    },
  };
}

export async function createDefaultCaptureSubmissionSession(
  context?: AccountRequestContext,
  lineageRevisions?: Readonly<Record<string, number>>,
) {
  return createCaptureSubmissionSession({
    ...(await getDefaultCaptureSubmissionDependencies()),
    context,
    lineageRevisions,
  });
}

export async function createLocalCaptureSubmissionSession(scope: AccountScope) {
  return createCaptureSubmissionSession({
    ...(await getDefaultCaptureSubmissionDependencies(scope)),
    context: { ...scope, tripId: "" },
  });
}

export async function createDefaultCaptureRecoveryAction(
  jobId: string,
  inputId: string,
  expectedRevision: number,
  guest?: AccountScope,
) {
  const context = guest ? { ...guest, tripId: "" } : await captureAccountRequestContext("", requireActiveUserId);
  return createCaptureRecoveryAction(
    {
      ...(await getDefaultCaptureSubmissionDependencies(guest)),
      context,
      pick: (source, current) => pickCaptureMaterial(source, current, Boolean(guest)),
    },
    jobId,
    inputId,
    expectedRevision,
  );
}

// Bind the Account before database initialization; never recapture after an await.
export async function listDefaultCaptureJobs(
  options: Parameters<
    ReturnType<typeof createCaptureSubmissionRepository>["list"]
  >[0] = {},
  guest?: AccountScope,
) {
  if (guest) return (await openGuestCapture(guest)).repository.list(options, { ...guest, tripId: "" });
  const context = await captureAccountRequestContext("", requireActiveUserId);
  const jobs = await (
    await getDefaultCaptureSubmissionRepository()
  ).list(options, context);
  return withLocalProcessing(context, jobs);
}
export async function reopenDefaultCaptureJob(jobId: string, guest?: AccountScope) {
  if (guest) return (await openGuestCapture(guest)).repository.reopen(jobId, { ...guest, tripId: "" });
  const context = await captureAccountRequestContext("", requireActiveUserId);
  const job = await (
    await getDefaultCaptureSubmissionRepository()
  ).reopen(jobId, context);
  return (await withLocalProcessing(context, [job]))[0];
}

export async function readLocalCaptureOriginal(scope: AccountScope, jobId: string, captureId: string) {
  const { repository, originals } = await openGuestCapture(scope);
  const job = await repository.reopen(jobId, { ...scope, tripId: "" });
  if (!job.inputs.some((input) => input.state === "ACCEPTED" && input.captureId === captureId))
    throw Error("CAPTURE_ORIGINAL_UNAVAILABLE");
  const { capture, bytes } = await originals.getForSourceHandoff(captureId);
  return { document: capture, bytes };
}
