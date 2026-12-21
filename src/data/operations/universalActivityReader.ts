import { getAccountGeneration } from "../auth/accountGeneration";
import type { CaptureJobReadModel } from "@/domain/capture/captureSubmission";
import {
  captureAccountRequestContext,
  assertAccountRequestContext,
} from "../auth/accountRequestContext";
import type {
  UniversalTaskActivity,
  UniversalExecutionContext,
  UniversalImportResult,
} from "../api/universalImportContracts";

import {
  matchesRetainedUniversalV3Task,
  retainableUniversalV3Task,
  type UniversalV3ExecutionStatus,
} from "../api/universalV3Contracts";
import {
  projectUniversalV3Activity,
  readRetainedUniversalV3Results,
  readV3UnknownCandidates,
  type V3SaveObservation,
  projectV3ActivityFacts,
  projectPlannedV3Activity,
  pendingUniversalV3ConfirmationGroups,
} from "./universalV3Activity";
export type V3ActivityProgress = ReturnType<typeof projectUniversalV3Activity> & {
  resultCount?: number;
  confirmedItemCount?: number;
  candidateCount?: number;
  reviewableCount?: number;
  confirmationPending?: boolean;
  confirmationCandidateGroups?: string[][];
  verificationRepresentatives?: string[];
  failedCount?: number;
  updatedAt?: string;
  unavailable?: boolean;
};

// Reuse observations from the owning Activity screen. A widget never starts its own fetch.
type ActivityCandidates = Parameters<typeof readRetainedUniversalV3Results>[1];
const recentActivity = new Map<string, {
  accountId: string;
  tripId: string;
  jobId: string;
  progress: V3ActivityProgress;
  candidates: ActivityCandidates;
}>();
let activityGeneration: number | undefined;
const activityListeners = new Set<(scope: { accountId: string; tripId: string; generation: number }) => void>();
function activityKey(job: CaptureJobReadModel) {
  return JSON.stringify([
    job.batch.accountId,
    job.batch.context.tripPrior?.id ?? job.assignedTripId,
    job.batch.batchId,
  ]);
}
export function retainedImportActivity(job: CaptureJobReadModel, generation: number) {
  return generation === activityGeneration && generation === getAccountGeneration()
    ? recentActivity.get(activityKey(job))
    : undefined;
}
export function retainedActionableImportJobs(accountId: string, tripId: string, generation: number) {
  if (generation !== activityGeneration || generation !== getAccountGeneration()) return [];
  return [...recentActivity.values()].reverse().filter(entry =>
    entry.accountId === accountId && entry.tripId === tripId &&
    (entry.progress.state === "attention" || entry.progress.state === "confirmation"),
  ).slice(0, 6).map(entry => entry.jobId);
}
export function subscribeRetainedImportActivity(listener: (scope: {
  accountId: string;
  tripId: string;
  generation: number;
}) => void) {
  activityListeners.add(listener);
  return () => { activityListeners.delete(listener); };
}
function observeImportActivity(job: CaptureJobReadModel, progress: V3ActivityProgress, candidates: ActivityCandidates) {
  const generation = getAccountGeneration();
  const tripId = job.batch.context.tripPrior?.id ?? job.assignedTripId;
  if (!tripId) return;
  if (activityGeneration !== generation) {
    recentActivity.clear();
    activityGeneration = generation;
  }
  const key = activityKey(job);
  const old = recentActivity.get(key);
  if (progress.state === "checking" && old) return;
  if (JSON.stringify(progress) === JSON.stringify(old?.progress) &&
      JSON.stringify(candidates) === JSON.stringify(old?.candidates)) return;
  recentActivity.delete(key);
  recentActivity.set(key, { accountId: job.batch.accountId, tripId, jobId: job.batch.jobId, progress, candidates });
  if (recentActivity.size > 100) {
    const older = recentActivity.keys().next().value;
    if (older !== undefined) recentActivity.delete(older);
  }
  for (const listener of activityListeners) {
    try {
      listener({ accountId: job.batch.accountId, tripId, generation });
    } catch {
      // A secondary surface cannot interrupt the owning Activity read.
    }
  }
}

// Read-only V3 history. Never use the V2 context endpoint for a V3 Batch.
export async function readV3Activities(
  jobs: readonly CaptureJobReadModel[],
  dependencies: {
    getAccountId(): Promise<string>;
    isCurrent(): boolean;
    execution(
      context: Awaited<ReturnType<typeof captureAccountRequestContext>>,
      job: CaptureJobReadModel,
    ): Promise<UniversalV3ExecutionStatus | null | undefined>;
    saves(
      job: CaptureJobReadModel,
      result: Extract<UniversalV3ExecutionStatus, { state: "REVIEW_READY" }>,
    ): Promise<Record<string, V3SaveObservation>>;
    onObservation(batchId: string, progress: V3ActivityProgress): void;
  },
) {
  const generation = getAccountGeneration();
  const current = () => dependencies.isCurrent() && generation === getAccountGeneration();
  const ready: {
    job: CaptureJobReadModel;
    context: Awaited<ReturnType<typeof captureAccountRequestContext>>;
    state: Extract<UniversalV3ExecutionStatus, { state: "REVIEW_READY" }>;
  }[] = [];
  for (const job of jobs) {
    if (!current()) break;
    const trip = job.batch.context.tripPrior?.id ?? job.assignedTripId;
    if (!trip || !job.allInputsAccepted) continue;
    try {
      const context = await captureAccountRequestContext(trip, dependencies.getAccountId);
      if (!current()) break;
      if (context.accountId !== job.batch.accountId) continue;
      const state = await dependencies.execution(context, job);
      if (!current()) break;
      if (state === undefined) continue;
      dependencies.onObservation(job.batch.batchId, {
        ...projectUniversalV3Activity(state),
        ...(state?.state === "REVIEW_READY" && state.candidates.length
          ? { candidateCount: state.candidates.length } : {}),
      });
      if (state?.state === "REVIEW_READY" && state.candidates.length)
        ready.push({ job, context, state });
    } catch {
      // No observation is safer than calling an unreachable task failed or complete.
    }
  }
  // Slow Core receipt reads must not hold back another Batch's Task status.
  for (const { job, context, state } of ready) {
    if (!current()) break;
    try {
      await assertAccountRequestContext(context, dependencies.getAccountId);
    } catch {
      break;
    }
    if (!current()) break;
    try {
      const saves = await dependencies.saves(job, state);
      if (current())
        dependencies.onObservation(job.batch.batchId, {
          ...projectUniversalV3Activity(state, saves), candidateCount: state.candidates.length,
        });
    } catch {
      if (current())
        dependencies.onObservation(job.batch.batchId, {
          ...projectUniversalV3Activity(state, {}, true),
          unavailable: true,
        });
    }
  }
}

// Sequential context GETs; completion reads are opt-in and never dispatch or mutate.
export async function readUniversalActivities(
  jobs: readonly CaptureJobReadModel[],
  dependencies: {
    getAccountId(): Promise<string>;
    isCurrent(): boolean;
    onObservation?(batchId: string, activity: UniversalTaskActivity): void;
    onReady?(
      job: CaptureJobReadModel,
      context: Awaited<ReturnType<typeof captureAccountRequestContext>>,
      binding: UniversalExecutionContext,
    ): Promise<void>;
    context(
      context: Awaited<ReturnType<typeof captureAccountRequestContext>>,
      batchId: string,
    ): Promise<UniversalExecutionContext>;
  },
): Promise<Record<string, UniversalTaskActivity>> {
  const generation = getAccountGeneration();
  const current = () => dependencies.isCurrent() && generation === getAccountGeneration();
  const observed: Record<string, UniversalTaskActivity> = {};
  const ready: {
    job: CaptureJobReadModel;
    context: Awaited<ReturnType<typeof captureAccountRequestContext>>;
    binding: UniversalExecutionContext;
  }[] = [];
  for (const job of jobs) {
    if (!current()) break;
    const tripId = job.batch.context.tripPrior?.id ?? job.assignedTripId;
    if (!tripId || !job.allInputsAccepted) continue;
    try {
      const context = await captureAccountRequestContext(
        tripId,
        dependencies.getAccountId,
      );
      if (!current()) break;
      if (context.accountId !== job.batch.accountId) continue;
      const binding = await dependencies.context(context, job.batch.batchId);
      if (!current()) break;
      if (
        binding.accountId !== context.accountId ||
        binding.actorId !== context.accountId ||
        binding.tripId !== tripId ||
        binding.batchId !== job.batch.batchId
      )
        continue;
      if (binding.activity) {
        observed[job.batch.batchId] = binding.activity;
        dependencies.onObservation?.(job.batch.batchId, binding.activity);
        if (
          binding.activity.state === "RESULTS_READY" &&
          dependencies.onReady &&
          current()
        )
          ready.push({ job, context, binding });
      }
    } catch {
      // Older/offline Hosts and unprepared Batches have no Task observation, never a fabricated failure.
    }
  }
  // Slow Results/receipt reads must not hold back another Batch's Task status.
  for (const { job, context, binding } of ready) {
    if (!current()) break;
    try {
      await assertAccountRequestContext(context, dependencies.getAccountId);
    } catch {
      return {};
    }
    if (!current()) break;
    try {
      await dependencies.onReady?.(job, context, binding);
    } catch {
      // A missing completion detail does not erase the valid Task observation.
    }
  }
  return current() ? observed : {};
}
export async function readDefaultUniversalActivities(
  jobs: readonly CaptureJobReadModel[],
  isCurrent: () => boolean,
  onObservation?: (batchId: string, activity: UniversalTaskActivity) => void,
  onResult?: (job: CaptureJobReadModel, result: UniversalImportResult) => Promise<void>,
  onV3Observation?: (batchId: string, progress: V3ActivityProgress) => void,
) {
  const baseUrl = process.env.EXPO_PUBLIC_OTR_API_BASE_URL;
  if (!baseUrl || !isCurrent()) return {};
  const [{ requireActiveUserId }, { createUniversalImportTransport }] = await Promise.all(
    [import("../auth/authRepository"), import("../api/universalImportTransport")],
  );
  if (!isCurrent()) return {};
  const transport = createUniversalImportTransport(requireActiveUserId, {
    baseUrl,
    assertCurrent: () => {
      if (!isCurrent()) throw Error("UNIVERSAL_ACTIVITY_STALE");
    },
  });
  let legacyJobs = jobs;
  if (onV3Observation) {
    const legacyIds = new Set<string>();
    const resultFacts = new Map<string, V3ActivityProgress>();
    const unresolvedSaves = new Map<string, Set<string>>();
    const verificationCandidates = new Map<string, ActivityCandidates>();
    const jobsByBatch = new Map(jobs.map((job) => [job.batch.batchId, job]));
    await readV3Activities(jobs, {
      getAccountId: requireActiveUserId,
      isCurrent,
      execution: async (context, job) => {
        const batchId = job.batch.batchId;
        const capability = await transport.localFirstCapability(context, batchId);
        const { readImportSubmission, retainImportTaskObservation } =
          await import("../repositories/importSubmissionRepository");
        if (!isCurrent()) return undefined;
        const pinned = await readImportSubmission(job);
        await assertAccountRequestContext(context, requireActiveUserId);
        if (!isCurrent() || !matchesRetainedUniversalV3Task(pinned?.analysisTask, capability.existing))
          return undefined;
        if (capability.existing) {
          if (pinned && retainableUniversalV3Task(capability.existing)) {
            await retainImportTaskObservation(job, capability.existing, () => {
              if (!isCurrent() || context.generation !== getAccountGeneration())
                throw Error("UNIVERSAL_ACTIVITY_STALE");
            });
          }
          return capability.existing;
        }
        // A missing V3 route permits Legacy history only for a Batch without a V3 owner pin.
        if (pinned?.analysisOwner !== "LOCAL_FIRST") legacyIds.add(batchId);
        return undefined;
      },
      saves: async (job, result) => {
        const retainedLocal = await readRetainedUniversalV3Results(
          job,
          result.candidates,
        );
        if (!isCurrent()) return {};
        if (
          retainedLocal &&
          result.candidates.every(
            (candidate) =>
              retainedLocal.observations[candidate.candidateId] === "VERIFIED",
          )
        ) {
          verificationCandidates.set(job.batch.batchId, result.candidates.map(({candidateId, documentIds}) =>
            ({candidateId, documentIds})));
          resultFacts.set(job.batch.batchId, {
            ...projectUniversalV3Activity(result, retainedLocal.observations),
            ...projectV3ActivityFacts(
              retainedLocal.snapshot,
              retainedLocal.operations,
              retainedLocal.observations,
            ),
          });
          return retainedLocal.observations;
        }
        const { openUniversalV3Review } = await import("./universalV3Review");
        const unknown = await readV3UnknownCandidates(
          job,
          result.candidates.map((c) => c.candidateId),
        );
        if (!isCurrent()) return {};
        if (unknown.size > 0) unresolvedSaves.set(job.batch.batchId, unknown);
        const owner = await openUniversalV3Review(job);
        const observations: Record<string, V3SaveObservation> = {};
        for (const candidate of result.candidates) {
          if (!isCurrent()) break;
          const observed = await owner.check(candidate);
          if (observed === "VERIFIED") unknown.delete(candidate.candidateId);
          observations[candidate.candidateId] = unknown.has(candidate.candidateId)
            ? "OUTCOME_UNKNOWN"
            : observed;
        }
        if (isCurrent()) {
          const retained = await owner.resultOperations(result.candidates);
          if (isCurrent()) {
            const { readImportSubmission } = await import("../repositories/importSubmissionRepository");
            const submission = await readImportSubmission(job).catch(() => null);
            if (!isCurrent()) return observations;
            const plan = owner.batch(result.candidates, submission?.version === 2 ? "CANDIDATE" : undefined);
            const progress = projectPlannedV3Activity(result, observations, plan);
            const confirmationCandidateGroups = progress.state === "confirmation" || progress.state === "attention"
              ? pendingUniversalV3ConfirmationGroups(plan, observations, submission) : [];
            const confirmationPending = confirmationCandidateGroups.length > 0;
            const active = plan.filter((row) => row.disposition !== "ABSTAIN");
            const representatives = new Map(active.map(({ candidate }) => [candidate.candidateId, candidate]));
            const verificationIds = new Set(active.flatMap(({ members }) => members));
            verificationCandidates.set(job.batch.batchId, result.candidates.flatMap((original) => {
              const { candidateId, documentIds } = representatives.get(original.candidateId) ?? original;
              return verificationIds.has(candidateId) ? [{ candidateId, documentIds }] : [];
            }));
            resultFacts.set(job.batch.batchId, {
              ...progress,
              state: progress.state === "confirmation" && !confirmationPending ? "checking" : progress.state,
              confirmationPending,
              confirmationCandidateGroups,
              verificationRepresentatives: [...representatives.keys()],
              reviewableCount: active.filter(({ candidate, disposition }) => {
                const state = observations[candidate.candidateId];
                return state === "REVIEW_REQUIRED" || state === "ITEM_VERIFIED_RELATION_REVIEW" ||
                  (disposition === "REVIEW" && state === "UNCONFIRMED");
              }).length,
              ...projectV3ActivityFacts(
                retained.snapshot,
                retained.operations,
                observations,
              ),
            });
          }
        }
        return observations;
      },
      onObservation: (batchId, progress) => {
        const facts = {
          ...progress,
          ...resultFacts.get(batchId),
          // A later read failure cannot erase the exact original save diagnostic.
          ...(progress.unavailable && unresolvedSaves.get(batchId)?.size
            ? { saveOutcomeUnknown: true }
            : {}),
        };
        const job = jobsByBatch.get(batchId);
        if (job && isCurrent())
          observeImportActivity(job, facts, verificationCandidates.get(batchId) ?? []);
        onV3Observation(batchId, facts);
      },
    });
    legacyJobs = jobs.filter((job) => legacyIds.has(job.batch.batchId));
  }
  return readUniversalActivities(legacyJobs, {
    getAccountId: requireActiveUserId,
    isCurrent,
    context: transport.context,
    onObservation,
    ...(onResult
      ? {
          onReady: async (
            job: CaptureJobReadModel,
            context: Awaited<ReturnType<typeof captureAccountRequestContext>>,
            binding: UniversalExecutionContext,
          ) => {
            const result = await transport.result(context, binding);
            if (isCurrent()) await onResult(job, result);
          },
        }
      : {}),
  });
}
