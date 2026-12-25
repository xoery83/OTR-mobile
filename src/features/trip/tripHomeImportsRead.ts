import { captureAccountRequestContext, assertAccountRequestContext } from "@/data/auth/accountRequestContext";
import { requireAdoptedUserId } from "@/data/auth/authRepository";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { readLocalTripDiscoveryRepository } from "@/data/repositories/tripDiscoveryRepository";
import { readCaptureTripPrior } from "@/data/operations/captureTripPrior";
import { getDefaultCaptureSubmissionRepository, listDefaultCaptureJobs } from "@/data/operations/defaultCaptureSubmission";
import { readCaptureJobAssignment } from "@/data/operations/captureJobAssignment";
import { getDefaultLocalCaptureInboxRepository } from "@/data/repositories/defaultLocalCaptureInboxRepository";
import { getDefaultImportDocumentsRepository } from "@/data/operations/defaultImportDocuments";
import { localItemImportOriginals } from "@/data/operations/localItemImportOriginals";
import { readImportSubmission } from "@/data/repositories/importSubmissionRepository";
import {
  retainedActionableImportJobs, retainedImportActivity, type V3ActivityProgress,
} from "@/data/operations/universalActivityReader";
import { projectV3ActivityFacts, readRetainedUniversalV3Results } from "@/data/operations/universalV3Activity";
import type { CaptureJobReadModel } from "@/domain/capture/captureSubmission";
import type { ImportSubmission } from "@/data/repositories/importSubmissionRepository";
import type { ImportDocument } from "@/data/repositories/importDocumentsRepository";
import type { DocumentListEntry } from "@/features/documents/documentListPresentation";

export type TripHomeImportActivity = {
  job: CaptureJobReadModel;
  submission?: ImportSubmission | null;
  progress?: V3ActivityProgress;
};

async function readActivityProgress(job: CaptureJobReadModel, generation: number): Promise<V3ActivityProgress | undefined> {
  const cached = retainedImportActivity(job, generation);
  if (!cached) return undefined;
  const { candidates } = cached;
  const {
    saveOutcomeUnknown: previouslyUnknown, confirmationPending: wasPendingConfirmation,
    confirmationCandidateGroups = [], verificationRepresentatives, ...progress
  } = cached.progress;
  if (!previouslyUnknown && progress.state !== "attention" && progress.state !== "confirmation")
    return progress;
  if (!candidates.length || (!previouslyUnknown && !progress.reviewableCount && !wasPendingConfirmation))
    return previouslyUnknown ? cached.progress : { ...progress, state: "checking" as const };
  const retained = await readRetainedUniversalV3Results(job, candidates).catch(() => null);
  if (!retained) return previouslyUnknown ? cached.progress : { ...progress, state: "checking" as const };
  const { operations, observations, snapshot } = retained;
  const states = candidates.map(({ candidateId }) => observations[candidateId]);
  const representativeStates = verificationRepresentatives?.map((id) => observations[id]) ?? states;
  const facts = projectV3ActivityFacts(snapshot, operations, observations);
  const reviewable = representativeStates.filter(state => state === "REVIEW_REQUIRED" ||
    state === "ITEM_VERIFIED_RELATION_REVIEW" || (!previouslyUnknown && state === "UNCONFIRMED")).length;
  const saveOutcomeUnknown = states.includes("OUTCOME_UNKNOWN");
  const submission = wasPendingConfirmation ? await readImportSubmission(job).catch(() => null) : null;
  const confirmationPending = !!submission?.confirmBeforeSave && !submission.confirmed &&
    confirmationCandidateGroups.some((group) => group.every((id) => observations[id] === "UNCONFIRMED")) &&
    !states.some((state) => state === "PENDING" || state === "ITEM_VERIFIED_RELATION_PENDING");
  const reviewableCount = previouslyUnknown ? reviewable : Math.min(reviewable, progress.reviewableCount ?? 0);
  if ((reviewableCount || confirmationPending) && !saveOutcomeUnknown)
    return { ...progress, ...facts, state: reviewableCount ? "attention" : "confirmation",
      reviewableCount, confirmationPending };
  const state = saveOutcomeUnknown ? "uncertain"
    : states.includes("ITEM_VERIFIED_RELATION_PENDING") ? "association"
    : states.includes("PENDING") ? "applying"
    : representativeStates.length && representativeStates.every(value => value === "VERIFIED") ? "complete" : "checking";
  return { ...progress, ...facts, state, reviewableCount: 0,
    ...(saveOutcomeUnknown && { saveOutcomeUnknown: true }) };
}
export type TripHomeImportRead = {
  accountId: string;
  jobs: TripHomeImportActivity[];
  core: DocumentListEntry[];
  originals: ImportDocument[];
};

export async function readTripHomeImports(
  tripId: string,
  generation: number,
  localOnly: boolean,
  isCurrent: () => boolean,
): Promise<TripHomeImportRead | null> {
  if (localOnly) {
    const { openGuestLocalWorkspace } = await import("@/data/auth/guestLocalWorkspace");
    const workspace = await openGuestLocalWorkspace();
    const accountId = workspace.scope.localId;
    if (workspace.scope.generation !== generation || !isCurrent() ||
        !(await workspace.trips.getTrip(tripId))) return null;
    const jobs = await listDefaultCaptureJobs({ tripId, limit: 24 }, { accountId, generation });
    if (!isCurrent()) return null;
    return {
      accountId,
      jobs: jobs.filter(({ batch }) => batch.accountId === accountId &&
        batch.context.tripPrior?.id === tripId).map(job => ({ job })),
      core: [],
      originals: [],
    };
  }

  const context = await captureAccountRequestContext(tripId, requireAdoptedUserId);
  if (context.generation !== generation || !isCurrent()) return null;
  const discovery = await readLocalTripDiscoveryRepository();
  const accessible = async () =>
    isCurrent() && !(await discovery.readRevokedTripIds(context)).has(tripId);
  if (!(await accessible()) || !(await readCaptureTripPrior(tripId, context))) return null;
  if (!isCurrent()) return null;

  const batches = async () => {
    const repository = await getDefaultCaptureSubmissionRepository();
    const page = await repository.list({ tripId, limit: 24 }, context);
    if (!isCurrent()) return [];
    const pageIds = new Set(page.map(({ batch }) => batch.jobId));
    for (const id of retainedActionableImportJobs(context.accountId, tripId, generation)) {
      if (!isCurrent()) return [];
      if (pageIds.has(id)) continue;
      const job = await repository.reopen(id, context).catch(() => null);
      if (job) page.push(job);
    }
    const readJob = async (original: CaptureJobReadModel): Promise<TripHomeImportActivity | null> => {
      if (!isCurrent() || original.batch.accountId !== context.accountId) return null;
      let job = original;
      if (!job.batch.context.tripPrior) {
        const captures = await getDefaultLocalCaptureInboxRepository();
        const assignedTripId = await readCaptureJobAssignment(context, job, {
          captures, getAccountId: requireAdoptedUserId, isCurrent,
        }).catch(() => null);
        if (assignedTripId !== tripId) return null;
        job = { ...job, assignedTripId };
      }
      if (!isCurrent() || (job.batch.context.tripPrior?.id ?? job.assignedTripId) !== tripId) return null;
      const progress = await readActivityProgress(job, generation);
      return { job, progress, submission: progress ? undefined
        : await readImportSubmission(job).catch(() => undefined) };
    };
    const jobs: TripHomeImportActivity[] = [];
    const readBatchSize = 4;
    for (let start = 0; start < page.length; start += readBatchSize) {
      if (!isCurrent()) return [];
      const batch = await Promise.all(page.slice(start, start + readBatchSize).map(readJob));
      for (const job of batch) if (job) jobs.push(job);
    }
    return jobs;
  };
  const [jobs, originals, core] = await Promise.allSettled([
    batches(),
    getDefaultImportDocumentsRepository().then(repository => repository.list(context, "TRIP", { limit: 30 })),
    localItemImportOriginals(tripId, undefined, generation).then(reader => reader.metadata()),
  ]);
  await assertAccountRequestContext(context, requireAdoptedUserId);
  if (!(await accessible()) || !isCurrent() || generation !== getAccountGeneration()) return null;
  return {
    accountId: context.accountId,
    jobs: jobs.status === "fulfilled" ? jobs.value : [],
    originals: originals.status === "fulfilled" ? originals.value : [],
    core: core.status === "fulfilled" ? core.value.map(row => ({ ...row, origin: "CORE" })) : [],
  };
}
