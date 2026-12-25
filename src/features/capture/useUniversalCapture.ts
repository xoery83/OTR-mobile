import { isDevSyncTransport } from "@/data/operations/transportMode";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import type { CaptureJobReadModel } from "@/domain/capture/captureSubmission";
import type {
  UniversalTaskActivity,
  UniversalImportResult,
} from "@/data/api/universalImportContracts";

import type { ApiClientError } from "@/data/api/client";
import {
  matchesRetainedUniversalV3Task,
  retainableUniversalV3Task,
  type UniversalV3ExecutionStatus,
  type UniversalV3RetainedTask,
} from "@/data/api/universalV3Contracts";
import {
  captureAccountRequestContext,
  type AccountRequestContext,
} from "@/data/auth/accountRequestContext";
import { getAccountGeneration } from "@/data/auth/accountGeneration";

import { readLocalSession } from "@/data/auth/authRepository";
import {
  openUniversalCaptureBackend,
  isCaptureRequestError,
  parsePreparedUniversalBatch,
  type UniversalCaptureBackend,
} from "@/data/operations/universalCaptureConsumer";
import { createUniversalCaptureConsumer } from "@/data/operations/universalCaptureConsumer";

export function useUniversalCapture(
  model: CaptureJobReadModel,
  isCurrent: () => boolean,
  historical = false,
) {
  const localFirstEnabled = isDevSyncTransport();
  const [localFirst, setLocalFirst] = useState<UniversalV3ExecutionStatus | null>(null);
  const [analysisPath, setAnalysisPath] =
    useState<"LOCAL_FIRST" | "LEGACY_START" | "LEGACY_READ" | "LEGACY_ORIGINAL" | null>(null);
  const [activity, setActivity] = useState<UniversalTaskActivity | null>(null);
  const [result, setResult] = useState<UniversalImportResult | null>(null);
  const [busy, setBusy] = useState(false),
    [unavailable, setUnavailable] = useState(false);
  const [formatUnavailable, setFormatUnavailable] = useState(false);
  const [photoReviewRequired, setPhotoReviewRequired] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [canStart, setCanStart] = useState(true);
  const [canResumeUnstarted, setCanResumeUnstarted] = useState(false);
  const [queued, setQueued] = useState(false);
  const [startPending, setStartPending] = useState(false);
  const [reading, setReading] = useState(false);
  const deferredStart = useRef(false),
    executing = useRef(false);
  const resumeEligible = useRef(false);
  const generation = useRef(getAccountGeneration());
  const alive = useRef(true),
    running = useRef(false);
  const initialScope = useRef(
    `${model.batch.accountId}:${model.batch.batchId}:${model.batch.context?.tripPrior?.id ?? model.assignedTripId ?? ""}`,
  );
  const scope = useRef(
    `${model.batch.accountId}:${model.batch.batchId}:${model.batch.context?.tripPrior?.id ?? model.assignedTripId ?? ""}`,
  );
  const currentRef = useRef(isCurrent);
  useLayoutEffect(() => {
    const nextScope = `${model.batch.accountId}:${model.batch.batchId}:${model.batch.context?.tripPrior?.id ?? model.assignedTripId ?? ""}`;
    if (
      scope.current !== nextScope ||
      !isCurrent() ||
      generation.current !== getAccountGeneration()
    ) {
      deferredStart.current = false;
      setStartPending(false);
    }
    scope.current = nextScope;
    currentRef.current = isCurrent;
  }, [
    isCurrent,
    model.batch.accountId,
    model.batch.batchId,
    model.batch.context?.tripPrior?.id,
    model.assignedTripId,
  ]);
  const controller = useRef<AbortController | null>(null);
  const localFirstTransport = useRef<
    | {
        context: AccountRequestContext;
        transport: UniversalCaptureBackend;
        accountId(): Promise<string>;
        hasSubmission: boolean;
        unstartedSubmission: boolean;
      }
    | false
    | null
  >(null);
  const localFirstState = useRef<UniversalV3ExecutionStatus | null>(null);
  const originalTask = useRef<UniversalV3RetainedTask | undefined>(undefined);
  const taskWriteUnconfirmed = useRef(false);
  const retainedLegacy = useRef(false);
  const consumer = useRef<ReturnType<typeof createUniversalCaptureConsumer> | null>(null);
  const scopeCurrent = () =>
    alive.current &&
    initialScope.current === scope.current &&
    generation.current === getAccountGeneration();
  const current = () => scopeCurrent() && currentRef.current();
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      controller.current?.abort();
    };
  }, []);
  const retainedStartEnabled =
    process.env.EXPO_PUBLIC_OTR_UNIVERSAL_CONTINUOUS_ENABLED === "true" &&
    process.env.EXPO_PUBLIC_OTR_UNIVERSAL_PDF_ENABLED === "true" &&
    process.env.EXPO_PUBLIC_OTR_UNIVERSAL_PNG_ENABLED === "true";
  async function rememberOriginalTask(state: UniversalV3ExecutionStatus | null, hasSubmission: boolean) {
    const observed = retainableUniversalV3Task(state);
    if (!observed || !state) return;
    if (hasSubmission) {
      const { retainImportTaskObservation } =
        await import("@/data/repositories/importSubmissionRepository");
      try {
        await retainImportTaskObservation(model, state, () => {
          if (!current()) throw Error("UNIVERSAL_CAPTURE_STALE");
        });
      } catch (error) {
        if (current()) {
          taskWriteUnconfirmed.current = true;
          localFirstTransport.current = null;
        }
        throw error;
      }
    }
    if (current()) {
      originalTask.current = observed;
      taskWriteUnconfirmed.current = false;
    }
  }

  async function noHostedIntake(
    transport: UniversalCaptureBackend,
    context: AccountRequestContext,
    analysis: string,
  ) {
    // A pre-attempt status can describe retained intake. Require both owning stores to report absence.
    try {
      await transport.readLocalFirst(context, analysis);
      return false;
    } catch (error) {
      if (!isCaptureRequestError(error) || error.status !== 404 ||
          error.code !== "UNIVERSAL_V3_INTAKE_UNAVAILABLE") throw error;
    }
    if (!current()) return false;
    try {
      await transport.context(context, analysis);
      return false;
    } catch (error) {
      if (!isCaptureRequestError(error) || error.status !== 404 ||
          error.code !== "TASK_NOT_FOUND") throw error;
    }
    return current();
  }

  async function run(execute: boolean, resumeUnstarted = false) {
    if (!current() || (execute && !model.batch.context?.tripPrior?.id)) return;
    if (resumeUnstarted && (!historical || !localFirstEnabled || !resumeEligible.current ||
        running.current || !localFirstTransport.current)) return;
    if (execute && (retainedLegacy.current ||
      (!localFirstEnabled && localFirstTransport.current !== false))) return;
    if (running.current) {
      if (execute && !executing.current && !deferredStart.current) {
        deferredStart.current = true;
        setStartPending(true);
        if (
          retainedStartEnabled &&
          (!isDevSyncTransport() ||
            localFirstTransport.current === false)
        ) {
          controller.current?.abort();
        }
      }
      return;
    }
    executing.current = execute;
    setReading(!execute);
    running.current = true;
    setBusy(true);
    if (historical) {
      resumeEligible.current = false;
      setCanResumeUnstarted(false);
    }
    if (execute) setPhotoReviewRequired(false);
    setAttempted(true);
    try {
      const trip = model.batch.context?.tripPrior?.id ?? model.assignedTripId;
      let legacyMode: "start" | "resumeExisting" | "recover" =
        retainedLegacy.current ? "recover" : "start";
      if (
        trip &&
        (localFirstEnabled || !execute) &&
        localFirstTransport.current !== false &&
        (execute || !consumer.current?.taskObserved)
      ) {
        const analysis = model.batch.batchId;
        if (resumeUnstarted || !localFirstTransport.current) {
          const baseUrl = process.env.EXPO_PUBLIC_OTR_API_BASE_URL;
          if (!baseUrl) throw Error("UNIVERSAL_BACKEND_UNAVAILABLE");
          if (!controller.current || controller.current.signal.aborted)
            controller.current = new AbortController();
          const accountId = async () => {
            const id = (await readLocalSession())?.identity?.userId;
            if (!id) throw Error("UNIVERSAL_ACCOUNT_UNAVAILABLE");
            return id;
          };
          const context = await captureAccountRequestContext(trip, accountId);
          if (!current() || context.accountId !== model.batch.accountId)
            throw Error("UNIVERSAL_CAPTURE_STALE");
          const transport = openUniversalCaptureBackend(accountId, {
            signal: controller.current.signal,
            assertCurrent: () => {
              if (!current()) throw Error("UNIVERSAL_CAPTURE_STALE");
            },
          });
          const capability = await transport.localFirstCapability(context, analysis);
          if (!current()) return;
          const { readImportSubmission } =
            await import("@/data/repositories/importSubmissionRepository");
          const pinned = await readImportSubmission(model);
          if (!current()) return;
          originalTask.current ??= pinned?.analysisTask;
          let legacyTaskObserved = consumer.current?.taskObserved === true;
          const unboundSubmission = pinned?.analysisOwner === "LOCAL_FIRST" &&
            !pinned.confirmed && !originalTask.current && !taskWriteUnconfirmed.current &&
            !legacyTaskObserved && localFirstEnabled && !capability.existing;
          const unstartedSubmission = unboundSubmission && capability.localFirst;
          if (resumeUnstarted && !unstartedSubmission) {
            const state = await transport.readLocalFirstExecution(context, analysis);
            if (!current() || !matchesRetainedUniversalV3Task(originalTask.current, state)) return;
            await rememberOriginalTask(state, !!pinned);
            if (!current()) return;
            localFirstState.current = state;
            setLocalFirst(state);
            return;
          }
          if (!legacyTaskObserved && !capability.existing && !originalTask.current && !taskWriteUnconfirmed.current) {
            if (pinned?.analysisOwner === "LOCAL_FIRST") {
              if (!localFirstEnabled || !capability.localFirst) {
                setAnalysisPath("LOCAL_FIRST");
                if (historical && !execute && unboundSubmission) {
                  const proof = await transport.readLocalFirstExecution(context, analysis);
                  if (!current()) return;
                  if ((proof === null || (proof.state === "NEEDS_ACTION" && !proof.taskId)) &&
                      await noHostedIntake(transport, context, analysis) && current()) {
                    const { validateLocalFirstCaptureFormats } =
                      await import("@/data/operations/universalV3Capture");
                    await validateLocalFirstCaptureFormats(context, model, accountId);
                  }
                }
                throw Error("UNIVERSAL_BACKEND_UNAVAILABLE");
              }
            } else if (localFirstEnabled && capability.localFirst) {
              try {
                await transport.context(context, analysis);
                if (!current()) return;
                legacyTaskObserved = true;
                retainedLegacy.current = true;
                legacyMode = "recover";
                localFirstTransport.current = false;
              } catch (error) {
                if (!isCaptureRequestError(error) ||
                    error.status !== 404 || error.code !== "TASK_NOT_FOUND")
                  throw error;
              }
              if (!current()) return;
            }
          }
          const selected = !legacyTaskObserved &&
            (Boolean(originalTask.current || taskWriteUnconfirmed.current || capability.existing) || (localFirstEnabled && capability.localFirst));
          // A modern server's closed admission is not legacy preparation authority.
          // Recheck the same Batch on a later action, while still reading existing legacy history.
          // If both routes now have retained state, keep the first bound Task read-only.
          if (retainedLegacy.current || (legacyTaskObserved && capability.existing))
            legacyMode = "recover";
          else if (!selected && !("legacyEndpointMissing" in capability))
            legacyMode = "resumeExisting";
          if (legacyMode === "start")
            localFirstTransport.current = selected
              ? { context, transport, accountId, hasSubmission: !!pinned, unstartedSubmission }
              : false;
          setAnalysisPath(
            selected ? "LOCAL_FIRST"
              : retainedLegacy.current ? "LEGACY_ORIGINAL"
              : legacyMode === "start" ? "LEGACY_START" : "LEGACY_READ",
          );
          if (selected && matchesRetainedUniversalV3Task(originalTask.current, capability.existing)) {
            await rememberOriginalTask(capability.existing, !!pinned);
            if (!current()) return;
            localFirstState.current = capability.existing;
            setLocalFirst(capability.existing);
          }
        }
        const v3 = localFirstTransport.current;
        if (v3) {
          const readOriginal = async () => {
            const state = await v3.transport.readLocalFirstExecution(v3.context, analysis);
            if (!current()) return null;
            if (!matchesRetainedUniversalV3Task(originalTask.current, state))
              throw Error("UNIVERSAL_BACKEND_UNAVAILABLE");
            await rememberOriginalTask(state, v3.hasSubmission);
            return state;
          };
          if (resumeUnstarted) {
            const proof = await readOriginal();
            if (!current()) return;
            localFirstState.current = proof;
            setLocalFirst(proof);
            if (proof?.state !== "NEEDS_ACTION" || proof.taskId ||
                !(await noHostedIntake(v3.transport, v3.context, analysis)) || !current()) return;
          }
          let stageFailure: ApiClientError | undefined;
          let stage = localFirstState.current?.state;
          if (execute && (originalTask.current || taskWriteUnconfirmed.current) &&
              (!stage || stage === "WAITING_INPUT" || stage === "NEEDS_ACTION")) {
            const proof = await readOriginal();
            if (!current()) return;
            if (taskWriteUnconfirmed.current) throw Error("UNIVERSAL_BACKEND_UNAVAILABLE");
            localFirstState.current = proof;
            setLocalFirst(proof);
            stage = proof?.state;
          }
          if (
            execute &&
            !(localFirstState.current?.state === "NEEDS_ACTION" && localFirstState.current.materialFailure === "PDF_REJECTED") &&
            stage !== "PROCESSING" &&
            stage !== "REVIEW_READY" &&
            stage !== "OUTCOME_UNKNOWN"
          ) {
            if (!current()) return;
            const { stageLocalFirstCapture } =
              await import("@/data/operations/universalV3Capture");
            try {
              await stageLocalFirstCapture(v3.context, model, {
                ...v3,
                resumeRetained: stage === "WAITING_INPUT",
                assertCurrent: () => {
                  if (!current()) throw Error("UNIVERSAL_CAPTURE_STALE");
                },
              });
            } catch (error) {
              if (
                !current() ||
                !isCaptureRequestError(error) ||
                (error.kind === "http" && (error.status ?? 0) < 500)
              )
                throw error;
              // Reconcile a lost stage receipt through the original batch's owning GET.
              stageFailure = error;
            }
          }
          if (!current()) return;
          const state = await readOriginal().catch((error: unknown) => {
            throw stageFailure ?? error;
          });
          if (!current()) return;
          localFirstState.current = state;
          setLocalFirst(state);
          if (historical && !execute && v3.unstartedSubmission &&
              state?.state === "NEEDS_ACTION" && !state.taskId && !originalTask.current &&
              !taskWriteUnconfirmed.current &&
              await noHostedIntake(v3.transport, v3.context, analysis) && current()) {
            const { validateLocalFirstCaptureFormats } =
              await import("@/data/operations/universalV3Capture");
            await validateLocalFirstCaptureFormats(v3.context, model, v3.accountId);
            if (!current()) return;
            resumeEligible.current = true;
            setCanResumeUnstarted(true);
          }
          if (
            stageFailure &&
            (state === null || state.state === "WAITING_INPUT" || state.state === "NEEDS_ACTION")
          )
            throw stageFailure;
          if (current()) {
            setUnavailable(false);
            setFormatUnavailable(false);
          }
          return;
        }
      }
      if (!consumer.current) {
        const baseUrl = process.env.EXPO_PUBLIC_OTR_API_BASE_URL;
        if (!baseUrl) throw Error("UNIVERSAL_BACKEND_UNAVAILABLE");
        if (!controller.current || controller.current.signal.aborted)
          controller.current = new AbortController();
        const getAccountId = async () => {
          const id = (await readLocalSession())?.identity?.userId;
          if (!id) throw Error("UNIVERSAL_ACCOUNT_UNAVAILABLE");
          return id;
        };
        const transport = openUniversalCaptureBackend(getAccountId, {
          signal: controller.current.signal,
          assertCurrent: () => {
            if (!current()) throw Error("UNIVERSAL_CAPTURE_STALE");
          },
        });
        consumer.current = createUniversalCaptureConsumer({
          getAccountId,
          transport,
          isCurrent: current,
          continuous: process.env.EXPO_PUBLIC_OTR_UNIVERSAL_CONTINUOUS_ENABLED === "true",
          materialContinuation: {
            transport,
            verifyLocalSubmission: async (context, job) => {
              const [
                { assertDefaultUniversalPhotoConsent },
                { canonicalSubmission },
                { captureStorageDependencies },
              ] = await Promise.all([
                import("@/data/operations/defaultUniversalPhotoConsent"),
                import("@/domain/capture/captureSubmission"),
                import("@/data/repositories/defaultLocalCaptureInboxRepository"),
              ]);
              const assertCurrent = () => {
                if (!current()) throw Error("UNIVERSAL_CAPTURE_STALE");
              };
              assertCurrent();
              await assertDefaultUniversalPhotoConsent(context, job, {
                getAccountId,
                assertCurrent,
              });
              return captureStorageDependencies.sha256(
                new TextEncoder().encode(canonicalSubmission(job.batch)),
              );
            },
          },
          resumeTask: async (context, binding) => {
            const { assertDefaultUniversalPhotoConsent } =
              await import("@/data/operations/defaultUniversalPhotoConsent");
            await assertDefaultUniversalPhotoConsent(context, model, {
              getAccountId,
              assertCurrent: () => {
                if (!current()) throw Error("UNIVERSAL_CAPTURE_STALE");
              },
            });
            if (!current()) throw Error("UNIVERSAL_CAPTURE_STALE");
            await transport.resume(context, binding);
          },
          ...(retainedStartEnabled
            ? {
                startRetained: async (context, job) => {
                  const { prepareDefaultUniversalCaptureSources } =
                    await import("@/data/operations/defaultUniversalOriginalSource");
                  return parsePreparedUniversalBatch(
                    await prepareDefaultUniversalCaptureSources(context, job, {
                      baseUrl,
                      getAccountId,
                      assertCurrent: () => {
                        if (!current()) throw Error("UNIVERSAL_CAPTURE_STALE");
                      },
                      pendingPdfProfile: "OTR_PDF_CAPTURE_ORIGINAL_V1",
                      pendingPngProfile: "OTR_PNG_CAPTURE_ORIGINAL_V1",
                      startRetained: (input) => transport.prepareRetained(context, input),
                      readMaterialIntake: (batchId) =>
                        transport.materialIntake(context, batchId),
                    }),
                  );
                },
              }
            : {}),
          prepareSources: async (context, job) => {
            if (!current()) throw Error("UNIVERSAL_CAPTURE_STALE");
            const { prepareDefaultUniversalCaptureSources } =
              await import("@/data/operations/defaultUniversalOriginalSource");
            return prepareDefaultUniversalCaptureSources(context, job, {
              baseUrl,
              ...(process.env.EXPO_PUBLIC_OTR_UNIVERSAL_PDF_ENABLED === "true"
                ? {
                    pendingPdfProfile: "OTR_PDF_CAPTURE_ORIGINAL_V1" as const,
                  }
                : {}),
              ...(process.env.EXPO_PUBLIC_OTR_UNIVERSAL_PNG_ENABLED === "true"
                ? {
                    pendingPngProfile: "OTR_PNG_CAPTURE_ORIGINAL_V1" as const,
                    preparePngOriginal: async (
                      pngContext: import("@/data/auth/accountRequestContext").AccountRequestContext,
                      input: Parameters<
                        NonNullable<
                          Parameters<
                            typeof prepareDefaultUniversalCaptureSources
                          >[2]["preparePngOriginal"]
                        >
                      >[1],
                    ) => {
                      if (!current()) throw Error("UNIVERSAL_CAPTURE_STALE");
                      const { prepareAdmittedPngOriginal } =
                        await import("@/data/operations/universalPngOriginalPreparation");
                      const { openUniversalPngSourceBackend } =
                        await import("@/data/operations/universalCaptureConsumer");
                      const { captureStorageDependencies } =
                        await import("@/data/repositories/defaultLocalCaptureInboxRepository");
                      const assertCurrent = () => {
                        if (!current()) throw Error("UNIVERSAL_CAPTURE_STALE");
                      };
                      assertCurrent();
                      await prepareAdmittedPngOriginal(pngContext, input, {
                        getAccountId,
                        hash: captureStorageDependencies.sha256,
                        assertCurrent,
                        signal: controller.current?.signal,
                        port: await openUniversalPngSourceBackend(getAccountId, {
                          signal: controller.current?.signal,
                          assertRequestCurrent: assertCurrent,
                        }),
                      });
                    },
                  }
                : {}),
              ...(process.env.EXPO_PUBLIC_OTR_UNIVERSAL_CONTINUOUS_ENABLED === "true"
                ? {
                    prepareTask: async (
                      input: import("@/data/api/universalImportContracts").UniversalBatchPrepare,
                    ) => {
                      try {
                        return await transport.prepare(context, input);
                      } catch (error) {
                        if (
                          !current() ||
                          (isCaptureRequestError(error) &&
                            error.status !== undefined &&
                            [400, 401, 403, 404, 405, 413, 422].includes(error.status))
                        )
                          throw error;
                        // The owning GET reconciles a prepare whose receipt could not be confirmed.
                        return null;
                      }
                    },
                  }
                : {}),
              getAccountId: async () => {
                if (!current()) throw Error("UNIVERSAL_CAPTURE_STALE");
                return getAccountId();
              },
              assertCurrent: () => {
                if (!current()) throw Error("UNIVERSAL_CAPTURE_STALE");
              },
            });
          },
        });
      }
      const next = await consumer.current[
        execute ? legacyMode : "recover"
      ](model);
      if (current()) {
        setResult(next);
        if (next !== null) setPhotoReviewRequired(false);
        setUnavailable(next === null && !consumer.current.queued);
      }
    } catch (error) {
      // A failed status read cannot authorize its queued Analyze; keep intentional legacy read cancellation.
      if (!execute && !controller.current?.signal.aborted) deferredStart.current = false;
      const invalidFormat = error instanceof Error && error.message === "UNIVERSAL_V3_FILE_FORMAT";
      if (current()) setFormatUnavailable(invalidFormat);
      let code = "";
      try {
        code = isCaptureRequestError(error)
          ? (error.code ?? "")
          : error instanceof Error
            ? error.message
            : "";
      } catch {
        // Error metadata must not interrupt recovery.
      }
      const needsPhotoReview = code === "UNIVERSAL_PHOTO_REVIEW_REQUIRED";
      if (execute && current() && needsPhotoReview) setPhotoReviewRequired(true);
      if (execute && current()) {
        try {
          console.info(
            JSON.stringify({
              event: "universal_capture_failed",
              code: [
                "UNIVERSAL_PHOTO_REVIEW_REQUIRED",
                "UNIVERSAL_SOURCE_PREPARATION_BLOCKED",
                "SOURCE_NOT_ADMITTED",
                "SOURCE_PIN_STALE",
                "CAPTURE_SOURCE_TRIP_ACCESS",
                "UNIVERSAL_PREPARATION_UNAVAILABLE",
                "PUBLICATION_MEMBERSHIP_TRANSPORT_UNAVAILABLE",
                "TASK_NOT_FOUND",
                "UNIVERSAL_CAPTURE_NOT_QUALIFIED",
                "UNIVERSAL_CAPTURE_ORIGINALS_MISMATCH",
                "UNIVERSAL_CAPTURE_SCOPE_MISMATCH",
                "OWNING_TASK_READER_UNAVAILABLE",
                "INVALID_REQUEST",
              ].includes(code)
                ? code
                : "UNCLASSIFIED",
            }),
          );
        } catch {
          // Diagnostics cannot change the normal failure or recovery path.
        }
      }
      if (current())
        setUnavailable(
          !invalidFormat && !needsPhotoReview &&
            !(
              isCaptureRequestError(error) &&
              error.status === 404 &&
              error.code === "TASK_NOT_FOUND"
            ),
        );
    } finally {
      const continueExplicitStart = deferredStart.current && current();
      deferredStart.current = false;
      executing.current = false;
      running.current = false;
      if (scopeCurrent()) {
        setBusy(false);
        setReading(false);
        setStartPending(false);
      }
      if (current()) {
        setActivity(consumer.current?.activity ?? null);
        setQueued(consumer.current?.queued ?? false);
        setCanStart(consumer.current?.canDispatch ?? true);
      }
      // Coalesce only a user's click; invalidation above discards it without any retry timer.
      if (continueExplicitStart) {
        if (controller.current?.signal.aborted) consumer.current = null;
        void run(true);
      }
    }
  }
  useEffect(() => {
    if (
      model.allInputsAccepted &&
      (model.batch.context.tripPrior?.id ?? model.assignedTripId)
    )
      void run(false);
    // One read on reopen; only explicit Start may prepare or dispatch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model.assignedTripId, historical]);
  useEffect(() => {
    if (!model.allInputsAccepted || !(model.batch.context.tripPrior?.id ?? model.assignedTripId)) return;
    const pending = () => {
      if (localFirstTransport.current)
        return localFirstState.current?.state === "PROCESSING";
      const state = current() ? consumer.current?.activity?.state : activity?.state;
      if (state) return ["PENDING", "WAITING", "PROCESSING"].includes(state);
      // A QUEUED prepare receipt may bind the Task before activity is projected.
      return current() ? consumer.current?.queued : queued;
    };
    const foreground = () => AppState.currentState !== "background" && AppState.currentState !== "inactive";
    let canceled = false;
    let polling = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (!canceled && scopeCurrent() && foreground() && pending())
        timer = setTimeout(poll, 5000);
    };
    const poll = async () => {
      if (canceled || polling || !scopeCurrent() || !foreground()) return;
      polling = true;
      try {
        if (current()) await run(false);
      } finally {
        polling = false;
        schedule();
      }
    };
    schedule();
    const subscription = AppState.addEventListener("change", (state) => {
      clearTimeout(timer);
      if (state === "active" && (pending() || unavailable ||
        (localFirstTransport.current && localFirstState.current?.state !== "REVIEW_READY")))
        void poll();
    });
    return () => {
      canceled = true;
      clearTimeout(timer);
      subscription.remove();
    };
    // This timer only schedules an owning GET; it never invents progress or retries a paid call.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result, activity?.state, queued, localFirst?.state, unavailable, model.allInputsAccepted,
    model.batch.context.tripPrior?.id, model.assignedTripId]);
  return {
    formatUnavailable,
    localFirst,
    localFirstReadOnly: !localFirstEnabled,
    localFirstSelected: analysisPath !== null
      ? analysisPath === "LOCAL_FIRST"
      : (!localFirstEnabled &&
        (!model.allInputsAccepted || !(model.batch.context.tripPrior?.id ?? model.assignedTripId))
          ? false
          : null),
    activity,
    result,
    busy,
    unavailable,
    photoReviewRequired,
    attempted,
    canStart: analysisPath !== "LEGACY_ORIGINAL" && canStart && !!model.batch.context?.tripPrior?.id &&
      (localFirstEnabled || analysisPath === "LEGACY_START"),
    canResumeUnstarted: canResumeUnstarted && !busy && !unavailable && !!model.batch.context?.tripPrior?.id,
    resumeUnstarted: () => run(true, true),
    canStartDuringRead:
      analysisPath !== "LEGACY_ORIGINAL" && !!model.batch.context?.tripPrior?.id && busy && reading && !startPending &&
      (localFirstEnabled || analysisPath === "LEGACY_START"),
    queued,
    start: () => run(true),
    continueUpload: () => {
      if (!running.current && localFirstState.current?.state === "WAITING_INPUT")
        return run(true);
    },
    recover: () => run(false),
  };
}
