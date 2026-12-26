import { isDevSyncTransport } from "@/data/operations/transportMode";
import type { ImportManualRequest } from "./hostedImportManual";
import { LocalItemImportOriginals } from "@/features/day-feed/LocalItemImportOriginals";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { subscribeLedgerOperationalSyncCompletion } from "@/data/operations/ledgerActivity";
import { readLocalTripDiscoveryRepository } from "@/data/repositories/tripDiscoveryRepository";
import type { AccountScope } from "@/data/auth/accountRequestContext";
import { ImportDocumentsPanel } from "@/features/documents/ImportDocumentsPanel";
import type { ImportDocumentScope } from "@/data/repositories/importDocumentsRepository";
import { universalQaFixture } from "@/data/operations/universalQaFixture";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { UiButton, UiSection, UiText } from "@/ui/controls";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import type { RelatedImportActivity } from "./importSheetNavigation";
import { useThemedStyles } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";
import { pickCaptureMaterial } from "@/native/capturePicker";
import type { CaptureJobReadModel } from "@/domain/capture/captureSubmission";
import type {
  createDefaultCaptureSubmissionSession,
  createDefaultCaptureRecoveryAction,
} from "@/data/operations/defaultCaptureSubmission";
import { CaptureActivity, captureJobTitle } from "./CaptureActivity";
import { CaptureProgress } from "./CaptureProgress";
import type { ImportProgressAction } from "./UniversalCaptureResults";
import type { OpenAcceptedImportItem } from "./useUniversalP1Admission";
import { CaptureComposer } from "./CaptureComposer";
import { createCaptureStaging, type CaptureStagingSnapshot } from "./captureStaging";
import { subscribeCaptureProcessingActivity } from "@/data/operations/captureProcessingActivity";
import { verifyUtf8TextFile } from "@/domain/capture/utf8TextFile";

let pasteInvocation = 0;
// Hosts remount on invocation-context change. Context is a prior, never assignment.
export function CaptureContent({
  isCurrent,
  tripName,
  tripPrior = null,
  validateTripPrior,
  readTripTargets,
  onCancel,
  jobId,
  draftStaging,
  draftPersistenceError = false,
  onReopenJob,
  onStartReplacement,
  onOpenActivityJob,
  onOpenAcceptedItem,
  onOpenReview,
  progressFocused,
  onOpenRelatedUpdates,
  onReturnToTrip,
  activityPositionsRef,
  activityScope,
  embeddedComposer = false,
  hostedComposer = false,
  onOpenManualFallback,
  hostedChild = false,
  onHostedBack,
  accountId,
  localScope,
  onSignInForConnections,
}: {
  isCurrent: () => boolean;
  tripName?: string;
  tripPrior?: string | null;
  validateTripPrior?: (id: string) => Promise<boolean>;
  readTripTargets?: () => Promise<readonly { id: string; name: string }[]>;
  onCancel: () => void;
  jobId?: string;
  draftStaging?: ReturnType<typeof createCaptureStaging>;
  draftPersistenceError?: boolean;
  onReopenJob?: (id: string) => void;
  onStartReplacement?(tripId: string): void;
  onOpenActivityJob?(id: string): void;
  onOpenAcceptedItem?: OpenAcceptedImportItem;
  onOpenReview?(jobId: string): void;
  progressFocused?: boolean;
  onOpenRelatedUpdates?(activity: RelatedImportActivity): void;
  onReturnToTrip?(view: "home" | "day", tripId: string, jobId: string, itemIds?: string[]): void;
  activityPositionsRef?: { current: Record<string, number> };
  activityScope?: () => boolean;
  embeddedComposer?: boolean;
  hostedComposer?: boolean;
  onOpenManualFallback?(request: ImportManualRequest): void;
  hostedChild?: boolean;
  onHostedBack?: () => void;
  accountId?: string;
  localScope?: AccountScope;
  onSignInForConnections?: () => void;
}) {
  useUiLocale();
  const [{ staging, invocationTripName, invocationTripPrior }] = useState(() => ({
    staging: draftStaging ?? createCaptureStaging(pickCaptureMaterial, isCurrent),
    invocationTripName: tripName,
    invocationTripPrior: tripPrior,
  }));
  const snapshot = useSyncExternalStore(
    staging.subscribe,
    staging.getSnapshot,
    staging.getSnapshot,
  );
  const draft = useSyncExternalStore(
    staging.subscribe,
    staging.getDraftSnapshot,
    staging.getDraftSnapshot,
  );
  const selectedTripPrior =
    draft.tripTarget === undefined ? invocationTripPrior : (draft.tripTarget?.id ?? null);
  const selectedTripName =
    draft.tripTarget === undefined ? invocationTripName : draft.tripTarget?.name;
  const submittedTripPrior = useRef<string | null>(null);
  const [reviewJob, setReviewJob] = useState<string | null>(null);
  const [pasteSession] = useState(
    () => `import-paste:${Date.now()}:${++pasteInvocation}`,
  );
  const pasteRevision = draft.targetRevision ?? 0;
  const pasteRequestId = `${pasteSession}:${pasteRevision}`;
  const [pasteFailure, setPasteFailure] = useState<
    "PASTE_UNSUPPORTED" | "PASTE_LIMIT" | "PASTE_FAILED" | null
  >(null);
  const [duplicate, setDuplicate] = useState(false);
  const [model, setModel] = useState<CaptureJobReadModel | null>(null);
  const [progressAction, setProgressAction] = useState<ImportProgressAction | null>(null);
  const modelRef = useRef<CaptureJobReadModel | null>(null);
  useEffect(() => {
    modelRef.current = model;
  }, [model]);
  const [busy, setBusy] = useState(false);
  const [submitError, setSubmitError] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [submittedSelections, setSubmittedSelections] = useState<
    readonly import("./captureStaging").CaptureDraftItem[] | null
  >(null);
  const [reopening, setReopening] = useState(!!jobId);
  const [activity, setActivity] = useState(false);
  const [resultDocument, setResultDocument] = useState<{
    tripId: string;
    itemId: string;
    documentId: string;
  }>();
  const localPositions = useRef<Record<string, number>>({});
  const positionsRef = activityPositionsRef ?? localPositions;
  const [documentLocation, setDocuments] = useState<{
    scope: ImportDocumentScope;
    captureId?: string;
    historyTripId?: string;
    historyBatchId?: string;
    fromHistory?: boolean;
  } | null>(null);
  const documents = documentLocation?.fromHistory && documentLocation.historyBatchId !== model?.batch.batchId
    ? null : documentLocation;
  const [reading, setReading] = useState(!!jobId);
  const [readError, setReadError] = useState(false);
  const readEpoch = useRef(0);
  const active = useRef(false);
  const running = useRef(false);
  const session = useRef<Promise<
    Awaited<ReturnType<typeof createDefaultCaptureSubmissionSession>>
  > | null>(null);
  const recoveryActions = useRef(
    new Map<
      string,
      Promise<Awaited<ReturnType<typeof createDefaultCaptureRecoveryAction>>>
    >(),
  );
  const current = () => active.current && isCurrent();
  const generation = getAccountGeneration();
  const historyTripId = accountId && reopening && !attempted && !localScope && model?.batch.accountId === accountId
    ? model.batch.context.tripPrior?.id ?? model.assignedTripId ?? undefined
    : undefined;
  const historyScope = historyTripId && model
    ? JSON.stringify([accountId, generation, historyTripId, model.batch.jobId, model.batch.batchId])
    : null;
  const historyVisit = useMemo(() => historyScope ? Symbol(historyScope) : undefined, [historyScope]);
  const historyView = useRef<{ visit: symbol; denied: boolean } | undefined>(undefined);
  const [historyAccess, setHistoryAccess] = useState<{ view: NonNullable<typeof historyView.current>; denied: boolean }>();
  useLayoutEffect(() => {
    if (!historyVisit || !accountId || !historyTripId) return;
    const view = { visit: historyVisit, denied: false };
    historyView.current = view;
    const currentView = () => historyView.current === view && !view.denied &&
      generation === getAccountGeneration();
    const check = async () => {
      try {
        const reader = await readLocalTripDiscoveryRepository();
        const revoked = await reader.readRevokedTripIds({ accountId, generation });
        if (currentView() && revoked.has(historyTripId)) {
          view.denied = true;
          setHistoryAccess({ view, denied: true });
        }
      } catch {
        // An unavailable local read is not a confirmed revocation.
      } finally {
        if (currentView()) setHistoryAccess((previous) =>
          previous?.view === view && !previous.denied
            ? previous : { view, denied: false },
        );
      }
    };
    const stop = subscribeLedgerOperationalSyncCompletion((event) => {
      if (event.accountId === accountId && event.generation === generation &&
          event.journeyIds.includes(historyTripId) && currentView()) void check();
    });
    void check();
    return () => {
      historyView.current = undefined;
      stop();
    };
  }, [accountId, generation, historyVisit, historyTripId]);
  const owningHistoryView = historyAccess?.view;
  const historyQualified = historyAccess !== undefined && historyAccess.view.visit === historyVisit;
  const historyDenied = historyQualified && historyAccess.denied;
  const historyBlocked = !!historyScope && (!historyQualified || historyDenied);
  const historyEpoch = readEpoch.current;
  const historyAuthorized = () => !historyScope ||
    (!historyBlocked && owningHistoryView !== undefined && !owningHistoryView.denied &&
      historyView.current === owningHistoryView && historyEpoch === readEpoch.current &&
      generation === getAccountGeneration());
  const historyCurrent = () => current() && historyAuthorized();
  const progress = (next: CaptureJobReadModel) => {
    if (current()) setModel(next);
  };
  const hide = () => {
    if (draftStaging && !current()) return;
    if (onHostedBack) {
      onHostedBack();
      return;
    }
    if (hostedComposer && !hostedChild) {
      onCancel();
      return;
    }
    active.current = false;
    ++readEpoch.current;
    if (draftStaging) staging.hide();
    else staging.cancel();
    onCancel();
  };
  const openJob = async (id: string) => {
    if (!current() || running.current) return;
    if (draftStaging && onReopenJob && !accountId) {
      onReopenJob(id);
      return;
    }
    const request = ++readEpoch.current;
    const stillCurrent = () => current() && request === readEpoch.current;
    if (!accountId) staging.cancel();
    setSubmittedSelections(null);
    session.current = null;
    recoveryActions.current.clear();
    setDocuments(null);
    setResultDocument(undefined);
    setActivity(false);
    setModel(null);
    setReopening(true);
    setReading(true);
    setReadError(false);
    setSubmitError(false);
    try {
      const api = await import("@/data/operations/defaultCaptureSubmission");
      if (!stillCurrent()) return;
      const next = localScope
        ? await api.reopenDefaultCaptureJob(id, localScope)
        : await api.reopenDefaultCaptureJob(id);
      if (stillCurrent()) {
        setModel(next);
        if (next && jobId !== id) onReopenJob?.(id);
      }
    } catch {
      if (stillCurrent()) setReadError(true);
    } finally {
      if (stillCurrent()) setReading(false);
    }
  };
  useEffect(() => {
    active.current = true;
    const detach = staging.attach();
    const reads = readEpoch;
    const setup = ++reads.current;
    void Promise.resolve().then(() => {
      if (jobId && active.current && setup === reads.current) void openJob(jobId);
    });
    return () => {
      active.current = false;
      ++reads.current;
      detach();
    };
    // The draft attachment belongs to the mounted invocation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [staging]);
  useEffect(() => {
    if (localScope) return;
    let listening = true;
    let newest = 0;
    const qualified = () => listening && active.current && (activityScope ?? isCurrent)();
    const refresh = (account: string, job: string) => {
      const sameJob = () =>
        modelRef.current?.batch.accountId === account && modelRef.current.batch.jobId === job;
      if (!qualified() || !sameJob()) return;
      const epoch = readEpoch.current;
      const read = ++newest;
      void import("@/data/operations/defaultCaptureSubmission")
        .then((api) => qualified() && sameJob() ? api.reopenDefaultCaptureJob(job) : undefined)
        .then((next) => {
          if (next !== undefined && qualified() && sameJob() && read === newest && epoch === readEpoch.current)
            setModel(next);
        })
        .catch(() => undefined);
    };
    const unsubscribe = subscribeCaptureProcessingActivity(refresh);
    const retained = modelRef.current;
    if (activityScope && retained) refresh(retained.batch.accountId, retained.batch.jobId);
    return () => {
      listening = false;
      unsubscribe();
    };
    // The hosted reader requalifies when the same screen regains focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [staging, activityScope]);
  const retryAcceptedSubmission = submitError && !!submittedSelections &&
    !!model?.allInputsAccepted && !localScope && isDevSyncTransport() &&
    !!(model.batch.context.tripPrior?.id ?? model.assignedTripId);
  const localFirstSubmission = useRef<string | null>(null);
  const submit = async () => {
    if (!current() || running.current || snapshot.selecting) return;
    const roster =
      submittedSelections ?? (draftStaging ? staging.prepareSubmit() : snapshot.items);
    if (!roster?.length) return;
    const selected = roster.map((item) => ({ ...item }));
    const submitPrior = submittedSelections
      ? submittedTripPrior.current
      : selectedTripPrior;
    running.current = true;
    setBusy(true);
    setSubmitError(false);
    try {
      if (!submittedSelections && submitPrior) {
        if (!validateTripPrior || !(await validateTripPrior(submitPrior)))
          throw new Error("CAPTURE_PRIOR_UNAVAILABLE");
        if (!current()) return;
      }
      setAttempted(true);
      session.current ??= import("@/data/operations/defaultCaptureSubmission")
        .then((api) => localScope
          ? api.createLocalCaptureSubmissionSession(localScope)
          : api.createDefaultCaptureSubmissionSession())
        .catch((error) => {
          session.current = null;
          throw error;
        });
      const owner = await session.current;
      if (!current()) return;
      if (draftStaging && !submittedSelections) {
        // Keep transient paste leases until C3 has actually retained every original.
        submittedTripPrior.current = submitPrior;
        setSubmittedSelections(selected);
      }
      const needsImportIntent = (value: CaptureJobReadModel) =>
        !localScope && value.allInputsAccepted &&
        !!(value.batch.context.tripPrior?.id ?? value.assignedTripId) &&
        isDevSyncTransport();
      const reportProgress = (value: CaptureJobReadModel) => {
        if (!reopening && !jobId && needsImportIntent(value)) {
          // The status reader must wait for the fresh Batch's local owner pin.
          localFirstSubmission.current = value.batch.batchId;
          return;
        }
        progress(value);
      };
      const retained = retryAcceptedSubmission
        ? await owner.recover()
        : submitPrior
          ? await owner.submit(selected, reportProgress, submitPrior)
          : await owner.submit(selected, reportProgress);
      if (retryAcceptedSubmission && !current()) return;
      if (!retained || (retryAcceptedSubmission && (
        !retained.allInputsAccepted ||
        retained.batch.jobId !== model?.batch.jobId ||
        retained.batch.batchId !== model.batch.batchId
      ))) throw Error("CAPTURE_SUBMISSION_NOT_RECOVERED");
      if (needsImportIntent(retained)) {
        if (!retryAcceptedSubmission && !reopening && !jobId)
          localFirstSubmission.current = retained.batch.batchId;
        const { retainImportSubmission } =
          await import("@/data/repositories/importSubmissionRepository");
        if (!current()) return;
        // This composer allocated the Batch here. A reopened or recovered Batch
        // never receives a new owning interpretation path.
        await retainImportSubmission(
          retained,
          localFirstSubmission.current === retained.batch.batchId ? "LOCAL_FIRST" : undefined,
        );
        if (current()) progress({ ...retained });
      }
      if (draftStaging && current() && retained.allInputsAccepted) staging.cancel();
    } catch {
      if (current()) {
        setSubmitError(true);
        try {
          const recovered = await (await session.current!).recover();
          if (recovered) progress(recovered);
        } catch {}
      }
    } finally {
      running.current = false;
      if (current()) setBusy(false);
    }
  };
  const recover = async (inputId: string) => {
    if (
      !historyCurrent() ||
      running.current ||
      reading ||
      !model ||
      !model.availableActions.reacquireInputIds.includes(inputId)
    )
      return;
    const prior = model,
      item = prior.inputs.find((i) => i.id === inputId);
    if (!item) return;
    running.current = true;
    setBusy(true);
    setSubmitError(false);
    try {
      const api = await import("@/data/operations/defaultCaptureSubmission");
      if (!historyCurrent()) return;
      if (!recoveryActions.current.has(inputId)) {
        const action = localScope
          ? api.createDefaultCaptureRecoveryAction(prior.batch.jobId, inputId, item.revision, localScope)
          : api.createDefaultCaptureRecoveryAction(prior.batch.jobId, inputId, item.revision);
        recoveryActions.current.set(
          inputId,
          action.catch((error) => {
            recoveryActions.current.delete(inputId);
            throw error;
          }),
        );
      }
      const action = await recoveryActions.current.get(inputId)!;
      if (!historyCurrent()) return;
      const showProgress = (value: CaptureJobReadModel) => {
        if (historyCurrent()) progress(value);
      };
      const result = historyScope
        ? await action.run(showProgress, historyCurrent, historyTripId)
        : await action.run(progress);
      recoveryActions.current.delete(inputId);
      showProgress(result);
    } catch {
      if (historyCurrent()) {
        setSubmitError(true);
        try {
          const action = await recoveryActions.current.get(inputId);
          const recovered = await action?.recover();
          if (recovered && historyCurrent()) {
            recoveryActions.current.delete(inputId);
            progress(recovered);
          }
        } catch {}
      }
    } finally {
      running.current = false;
      if (current()) setBusy(false);
    }
  };
  const canRetryRetained =
    retryAcceptedSubmission ||
    !!submittedSelections &&
    (!model ||
      model.inputs.some((input, index) => {
        const selection = submittedSelections[index];
        return (
          input.state === "FAILED" &&
          input.failureCode === "READER_FAILURE" &&
          selection &&
          selection.source !== "magic_input" &&
          selection.source !== "clipboard" &&
          !!selection.temporaryUri &&
          !selection.temporaryUri.startsWith("otr-capture-file://")
        );
      }));
  if (activity && !accountId)
    return (
      <CaptureActivity
        isCurrent={current}
        onOpenJob={(id) => void openJob(id)}
        onReturn={() => setActivity(false)}
        onHide={hide}
      />
    );
  if (accountId || (draftStaging && !attempted && !reopening && !model)) {
    const pick = async (source: "files" | "photos" | "camera") => {
      if (!current() || running.current) return;
      setDuplicate(false);
      const result = await staging.pick(source);
      if (current()) setDuplicate(!!result?.duplicates);
    };
    const materialReadEpoch = readEpoch.current;
    const progressContent = accountId ? (
      <CaptureProgress
        localOnly={Boolean(localScope)}
        historical={reopening && !attempted}
        hosted={hostedComposer}
        onProgressAction={setProgressAction}
        onOpenRelatedUpdates={onOpenRelatedUpdates ? activity => {
          const live = modelRef.current;
          if (!historyCurrent() || materialReadEpoch !== readEpoch.current || !live ||
              live.batch.accountId !== accountId || live.batch.batchId !== activity.batchId ||
              live.batch.jobId !== activity.jobId ||
              (live.batch.context.tripPrior?.id ?? live.assignedTripId ?? "") !== activity.tripId) return;
          onOpenRelatedUpdates(activity);
        } : undefined}
        historicalTripName={
          (model?.batch.context.tripPrior?.id ?? model?.assignedTripId) ===
          selectedTripPrior
            ? selectedTripName
            : undefined
        }
        onOpenHistoricalMaterial={(captureId, tripId) => {
          const batchId = model?.batch.batchId;
          if (localScope) {
            const id = model?.batch.jobId;
            const visible = () => historyCurrent() && materialReadEpoch === readEpoch.current &&
              modelRef.current?.batch.jobId === id;
            if (!id || !visible()) return;
            return (async () => {
              const { readLocalCaptureOriginal } = await import("@/data/operations/defaultCaptureSubmission");
              const original = await readLocalCaptureOriginal(localScope, id, captureId);
              if (!visible()) return;
              const { document, bytes } = original;
              if (document.kind === "TEXT")
                return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
              if (document.kind === "FILE" && document.declaredContentType === "text/plain")
                return verifyUtf8TextFile(bytes, document.originalFilename, document.declaredContentType).text;
              const { previewImportOriginal } = await import("@/native/importOriginalPreview");
              await previewImportOriginal(original, visible);
            })();
          }
          if (batchId && historyCurrent() && materialReadEpoch === readEpoch.current
            && modelRef.current?.batch.batchId === batchId)
            setDocuments({
              scope: tripId ? "TRIP" : "PERSONAL_INBOX",
              captureId,
              historyTripId: tripId,
              historyBatchId: batchId,
              fromHistory: true,
            });
        }}
        photoRelevanceCopy={{
          title: t("capture.photo.localTitle"),
          localOnly: t("capture.photo.localOnly"),
          notChecked: t("capture.photo.notChecked"),
          relevant: t("capture.photo.relevant"),
          uncertain: t("capture.photo.uncertain"),
          irrelevant: t("capture.photo.irrelevant"),
          originalChanged: t("capture.photo.originalChanged"),
          unavailable: t("capture.photo.unavailable"),
          continueSelected: t("capture.photo.continueSelected"),
          skipSelected: t("capture.photo.skipSelected"),
          screen: t("capture.photo.checkLocally"),
          chooseAi: t("capture.photo.chooseAi"),
          skip: t("capture.photo.skipAi"),
        }}
        readTripTargets={readTripTargets}
        isCurrent={historyCurrent}
        model={model}
        accountId={accountId}
        busy={busy}
        reading={reading}
        error={readError || submitError}
        canRetry={canRetryRetained}
        onOpenAcceptedItem={
          onOpenAcceptedItem
            ? (target) => {
                if (historyCurrent()) onOpenAcceptedItem(target);
              }
            : undefined
        }
        onDone={hide}
        onOpenManualFallback={onOpenManualFallback && model ? () => {
          const { accountId, batchId, jobId } = model.batch;
          const tripId = model.batch.context.tripPrior?.id ?? model.assignedTripId ?? undefined;
          const isBatchCurrent = () => {
            const latest = modelRef.current;
            return active.current && historyAuthorized() && readEpoch.current === materialReadEpoch &&
              latest?.batch.accountId === accountId && latest.batch.batchId === batchId && latest.batch.jobId === jobId &&
              (latest.batch.context.tripPrior?.id ?? latest.assignedTripId ?? undefined) === tripId;
          };
          if (!historyCurrent() || !isBatchCurrent()) return;
          onOpenManualFallback({
            tripId,
            isBatchCurrent,
          });
        } : undefined}
        activityPositionsRef={positionsRef}
        onReturnToTrip={onReturnToTrip && ((...args) => {
          if (historyCurrent()) onReturnToTrip(...args);
        })}
        onOpenDocument={(itemId, documentId) => {
          const tripId = model?.batch.context.tripPrior?.id ?? model?.assignedTripId;
          if (historyCurrent() && tripId) setResultDocument({ tripId, itemId, documentId });
        }}
        onOpenReview={
          onOpenReview
            ? (id) => {
                if (historyCurrent()) {
                  if (embeddedComposer) onOpenReview(id);
                  else setReviewJob(id);
                }
              }
            : undefined
        }
        progressFocused={progressFocused}
        onRetry={() => { if (historyCurrent()) void submit(); }}
        onRecover={(id) => { if (historyCurrent()) void recover(id); }}
        onOpenJob={(id) => { if (historyCurrent()) void openJob(id); }}
        onActivity={() => {
          if (historyCurrent() && !running.current) setActivity(true);
        }}
        onNewImport={() => {
          if (!historyCurrent() || running.current || reading) return;
          if (jobId) {
            const tripId = model?.batch.context.tripPrior?.id ?? model?.assignedTripId;
            if (tripId) onStartReplacement?.(tripId);
            return;
          }
          ++readEpoch.current;
          session.current = null;
          localFirstSubmission.current = null;
          recoveryActions.current.clear();
          setActivity(false);
          setModel(null);
          setAttempted(false);
          setReopening(false);
          setSubmittedSelections(null);
          setSubmitError(false);
          setReadError(false);
        }}
      />
    ) : null;
    const historyViewer = documents?.fromHistory ? documents : null;
    return (
      <CaptureComposer
        embedded={embeddedComposer}
        hosted={hostedComposer}
        onParentBack={hostedChild ? hide : undefined}
        compactProgress={attempted && !activity && !documents && !resultDocument}
        progressAction={
          attempted && !activity && !documents && !resultDocument && !historyBlocked &&
          progressAction?.jobId === model?.batch.jobId ? progressAction ?? undefined : undefined
        }
        fixedHeight={reopening && !attempted && !activity && !documents && !resultDocument}
        visible={!reviewJob || historyBlocked}
        onDismiss={() => {
          if (reviewJob && historyCurrent()) onOpenReview?.(reviewJob);
        }}
        snapshot={draft}
        onSignInForConnections={onSignInForConnections}
        maxAttachments={
          localScope || isDevSyncTransport()
            ? 5
            : undefined
        }
        onPreview={
          accountId
            ? async (id) => {
                if (!current()) return null;
                const item = staging
                  .getDraftSnapshot()
                  .items.find((item) => item.stagingId === id);
                if (!item) return null;
                const { readCaptureDraftPreview } =
                  await import("@/data/repositories/captureDraftRepository");
                if (!current()) return null;
                const original = await readCaptureDraftPreview(accountId, item);
                if (!current()) return null;
                if ("text" in original) return original.text ?? "";
                const { previewImportOriginal } =
                  await import("@/native/importOriginalPreview");
                await previewImportOriginal(
                  original,
                  current,
                  item.source === "magic_input" ? "" : (item.name ?? ""),
                );
                return null;
              }
            : undefined
        }
        onQaSample={
          !localScope && universalQaFixture(
            accountId,
            selectedTripPrior,
            typeof __DEV__ !== "undefined" && __DEV__,
            process.env.EXPO_PUBLIC_OTR_UNIVERSAL_P6_ADMISSION_ENABLED === "true"
              ? "P6"
              : "P5",
          ) !== undefined
            ? () => {
                if (!current() || running.current || attempted || reopening || model)
                  return;
                const sample = universalQaFixture(
                  accountId,
                  selectedTripPrior,
                  typeof __DEV__ !== "undefined" && __DEV__,
                  process.env.EXPO_PUBLIC_OTR_UNIVERSAL_P6_ADMISSION_ENABLED === "true"
                    ? "P6"
                    : "P5",
                );
                if (sample !== undefined) staging.setEditorText(sample);
              }
            : undefined
        }
        count={staging.prepareSubmit()?.length ?? 0}
        tripName={selectedTripName}
        readTripTargets={readTripTargets}
        renderImagePaste={
          accountId
            ? (enabled, input) => {
                // Attach native Paste handling only to this composer input.
                const { ImagePasteInput, releaseImagePaste } =
                  require("@/native/imagePaste") as typeof import("@/native/imagePaste");
                return (
                  <ImagePasteInput
                    requestId={pasteRequestId}
                    enabled={
                      enabled &&
                      current() &&
                      !running.current &&
                      !attempted &&
                      !reopening &&
                      !model
                    }
                    onTouchStart={() => setPasteFailure(null)}
                    onImages={(payload) => {
                      if (
                        !current() ||
                        payload.requestId !== pasteRequestId ||
                        (staging.getDraftSnapshot().targetRevision ?? 0) !==
                          pasteRevision ||
                        running.current ||
                        attempted ||
                        reopening ||
                        model
                      ) {
                        releaseImagePaste(payload.items.map((item) => item.token));
                        return;
                      }
                      setPasteFailure(
                        staging.stagePastedImages(payload.items, releaseImagePaste)
                          ? null
                          : "PASTE_LIMIT",
                      );
                    }}
                    onFailure={(payload) => {
                      // Only the validated failure enum; never clipboard content or provider URLs.
                      if (__DEV__) console.warn(`OTR image paste: ${payload.code}`);
                      if (
                        current() &&
                        payload.requestId === pasteRequestId &&
                        (staging.getDraftSnapshot().targetRevision ?? 0) === pasteRevision
                      )
                        setPasteFailure(
                          payload.code === "unsupported"
                            ? "PASTE_UNSUPPORTED"
                            : payload.code === "limit"
                              ? "PASTE_LIMIT"
                              : "PASTE_FAILED",
                        );
                    }}
                  >
                    {input}
                  </ImagePasteInput>
                );
              }
            : undefined
        }
        onTripTarget={async (target, targetCurrent) => {
          if (!current() || running.current || attempted || reopening || model)
            return false;
          if (target && (!validateTripPrior || !(await validateTripPrior(target.id))))
            return false;
          return (
            targetCurrent() &&
            current() &&
            !running.current &&
            !attempted &&
            !reopening &&
            !model &&
            staging.setTripTarget(target)
          );
        }}
        errorMessage={
          !attempted && submitError && selectedTripPrior
            ? t("actionIsland.tripCaptureUnavailable")
            : pasteFailure
              ? t(
                  pasteFailure === "PASTE_UNSUPPORTED"
                    ? "capture.composer.paste.unsupported"
                    : pasteFailure === "PASTE_LIMIT"
                      ? "capture.composer.paste.limit"
                      : "capture.composer.paste.failed",
                )
              : draftPersistenceError
                ? t("capture.composer.draftWarning")
                : undefined
        }
        duplicate={duplicate}
        title={
          documents
            ? t(
                documents.fromHistory
                  ? "capture.history.original"
                  : documents.scope === "TRIP"
                    ? "importDocuments.trip"
                    : "importDocuments.inbox",
              )
            : accountId && (activity || attempted || reopening || model)
              ? t(
                  activity
                    ? "capture.progress.activeImports"
                    : reopening && !attempted
                      ? "capture.history.details"
                      : "capture.progress.title",
                )
              : undefined
        }
        contextLabel={
          documents
            ? documents.fromHistory
              ? ""
              : documents.scope === "TRIP" && selectedTripName
                ? `${t("importDocuments.private")} · ${selectedTripName}`
                : t("importDocuments.private")
            : reopening && !attempted
              ? ""
              : localScope && attempted && !activity
                ? model?.allInputsAccepted && !readError && !submitError
                  ? t("capture.accepted")
                  : ""
              : accountId && (activity || attempted || reopening || model)
                ? !activity &&
                  model &&
                  (model.batch.context.tripPrior?.id ?? model.assignedTripId) ===
                    selectedTripPrior &&
                  selectedTripName
                  ? t("capture.context", { name: selectedTripName })
                  : t("capture.progress.accountScope")
                : undefined
        }
        content={
          accountId ? (
            historyBlocked ? (
              <UiText accessibilityRole={historyDenied ? "alert" : undefined} accessibilityLiveRegion="polite">
                {t(historyDenied ? "capture.jobReadError" : "capture.jobLoading")}
              </UiText>
            ) : reopening &&
            !attempted &&
            !activity &&
            !resultDocument &&
            (!documents || historyViewer) ? (
              <>
                <View
                  style={
                    historyViewer ? captureLayout.hidden : captureLayout.historyViewport
                  }
                  accessibilityElementsHidden={!!historyViewer}
                  importantForAccessibility={
                    historyViewer ? "no-hide-descendants" : "auto"
                  }
                >
                  {progressContent}
                </View>
                {historyViewer?.historyBatchId ? (
                  <ImportDocumentsPanel
                    accountId={accountId}
                    tripId={historyViewer.historyTripId ?? null}
                    scope={historyViewer.scope}
                    captureId={historyViewer.captureId}
                    originalBatchId={historyViewer.historyBatchId}
                    onOriginalDismiss={() => {
                      if (current()) setDocuments(null);
                    }}
                    showHistoricalLinks={false}
                    isCurrent={historyCurrent}
                    onOpenDocument={() => {}}
                    onOpenActivity={() => {}}
                  />
                ) : null}
              </>
            ) : resultDocument ? (
              <>
                <UiButton
                  label={t("capture.results.back")}
                  variant="text"
                  onPress={() => {
                    if (current()) setResultDocument(undefined);
                  }}
                />
                <LocalItemImportOriginals
                  {...resultDocument}
                  generation={getAccountGeneration()}
                />
              </>
            ) : documents ? (
              <>
                <UiButton
                  label={t("capture.activityReturn")}
                  variant="text"
                  onPress={() => {
                    if (current())
                      setDocuments(
                        documents.captureId ? { scope: documents.scope } : null,
                      );
                  }}
                />
                <ImportDocumentsPanel
                  accountId={accountId}
                  tripId={documents.scope === "TRIP" ? selectedTripPrior : null}
                  scope={documents.scope}
                  captureId={documents.captureId}
                  isCurrent={current}
                  onOpenDocument={(captureId) => {
                    if (current()) setDocuments({ ...documents, captureId });
                  }}
                  onOpenActivity={(id) => {
                    if (current()) void openJob(id);
                  }}
                />
              </>
            ) : activity ? (
              <CaptureActivity
                isCurrent={current}
                expectedAccountId={accountId}
                localScope={localScope}
                onOpenJob={(id) => {
                  if (!current() || running.current) return;
                  if (onOpenActivityJob) onOpenActivityJob(id);
                  else void openJob(id);
                }}
                onReturn={() => setActivity(false)}
                onHide={hide}
              />
            ) : attempted || reopening || model ? (
              progressContent
            ) : undefined
          ) : undefined
        }
        onDocuments={
          accountId && !localScope
            ? (scope) => {
                if (
                  !current() ||
                  running.current ||
                  draft.selecting ||
                  (scope === "TRIP" && !selectedTripPrior)
                )
                  return;
                setResultDocument(undefined);
                setDocuments({ scope });
              }
            : undefined
        }
        onClose={hide}
        onBack={
          documents?.fromHistory
            ? () => {
                if (current()) setDocuments(null);
              }
            : hostedComposer && documents
              ? () => { if (current()) setDocuments(documents.captureId ? { scope: documents.scope } : null); }
              : hostedComposer && activity
                ? () => { if (current()) setActivity(false); }
                : undefined
        }
        onFiles={() => void pick("files")}
        onPhotos={() => void pick("photos")}
        onCamera={() => void pick("camera")}
        onRemove={(id) => {
          if (current()) staging.remove(id);
        }}
        onText={(text) => {
          if (current()) staging.setEditorText(text);
        }}
        onClear={() => {
          if (!current()) return;
          staging.clearAllConfirmed();
          setDuplicate(false);
        }}
        onSubmit={() => { if (historyCurrent()) void submit(); }}
        onActivity={() => {
          if (current() && !draft.selecting) setActivity(true);
        }}
      />
    );
  }
  return (
    <CaptureTray
      snapshot={
        submittedSelections ? { ...snapshot, items: submittedSelections } : snapshot
      }
      model={model}
      busy={busy || reading}
      reading={reading}
      readError={readError}
      onOpenJob={(id) => void openJob(id)}
      onActivity={() => {
        if (current() && !running.current && !reading && !snapshot.selecting) {
          ++readEpoch.current;
          setActivity(true);
        }
      }}
      locked={attempted || reopening}
      submitError={submitError}
      onSubmit={() => {
        void submit();
      }}
      onRecover={(id) => {
        void recover(id);
      }}
      onAddMore={() => {
        if (
          !current() ||
          running.current ||
          reading ||
          (model && !model.availableActions.canAddMore)
        )
          return;
        ++readEpoch.current;
        staging.cancel();
        session.current = null;
        recoveryActions.current.clear();
        setModel(null);
        setAttempted(false);
        setSubmittedSelections(null);
        setReopening(false);
        setSubmitError(false);
        setReadError(false);
      }}
      tripName={model || reopening ? undefined : invocationTripName}
      onFiles={() => {
        void staging.pick("files");
      }}
      onPhotos={() => {
        void staging.pick("photos");
      }}
      onRemove={staging.remove}
      onCancel={hide}
    />
  );
}

export function CaptureTray({
  snapshot,
  tripName,
  onFiles,
  onPhotos,
  onRemove,
  onCancel,
  model,
  busy = false,
  locked = false,
  submitError = false,
  onSubmit,
  onRecover,
  onAddMore,
  onActivity,
  onOpenJob,
  reading = false,
  readError = false,
}: {
  snapshot: Omit<CaptureStagingSnapshot, "items"> & {
    items: readonly import("./captureStaging").CaptureDraftItem[];
  };
  tripName?: string;
  onFiles: () => void;
  onPhotos: () => void;
  onRemove: (id: number) => void;
  onCancel: () => void;
  model?: CaptureJobReadModel | null;
  busy?: boolean;
  locked?: boolean;
  submitError?: boolean;
  onSubmit?: () => void;
  onRecover?: (inputId: string) => void;
  onAddMore?: () => void;
  onActivity?: () => void;
  onOpenJob?: (jobId: string) => void;
  reading?: boolean;
  readError?: boolean;
}) {
  const [technicalJob, setTechnicalJob] = useState<string | null>(null);
  useUiLocale();
  const styles = useThemedStyles(createStyles);
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      style={styles.body}
      contentContainerStyle={styles.content}
    >
      {onActivity ? (
        <UiButton
          label={t("capture.activity")}
          variant="secondary"
          disabled={busy || snapshot.selecting}
          onPress={onActivity}
        />
      ) : null}
      {reading ? (
        <Text accessibilityLiveRegion="polite" style={styles.secondary}>
          {t("capture.jobLoading")}
        </Text>
      ) : null}
      {readError ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {t("capture.jobReadError")}
        </Text>
      ) : null}
      {!model && !locked ? (
        <UiSection
          title={tripName ? t("capture.context", { name: tripName }) : t("capture.title")}
        >
          <Text style={styles.secondary}>
            {t(model ? "capture.localCustody" : "capture.transient")}
          </Text>
          {tripName ? (
            <Text style={styles.secondary}>{t("capture.contextHint")}</Text>
          ) : null}
          <UiButton
            label={t("capture.files")}
            variant="secondary"
            disabled={snapshot.selecting || busy || locked}
            onPress={onFiles}
          />
          <UiButton
            label={t("capture.photos")}
            variant="secondary"
            disabled={snapshot.selecting || busy || locked}
            onPress={onPhotos}
          />
          {snapshot.selecting ? (
            <Text accessibilityLiveRegion="polite" style={styles.secondary}>
              {t("capture.selecting")}
            </Text>
          ) : null}
          {snapshot.error ? (
            <Text accessibilityRole="alert" style={styles.error}>
              {t("capture.pickerError")}
            </Text>
          ) : null}
        </UiSection>
      ) : null}
      {model ? (
        <UiSection title={captureJobTitle(model)}>
          {!model.allInputsAccepted ? (
            <Text accessibilityLiveRegion="polite" style={styles.secondary}>
              {t("capture.counts", model.counts)}
            </Text>
          ) : null}
          <Text style={styles.secondary}>{t("capture.processingUnavailable")}</Text>
          {!model.allInputsAccepted ? (
            <Text style={styles.secondary}>{t("capture.reacquireHint")}</Text>
          ) : null}
          {model.inputs.map((item) => (
            <View key={item.id} style={styles.item}>
              <Text style={styles.name}>
                {item.originalFilename ?? t("capture.unnamed")}
              </Text>
              <Text style={styles.secondary}>
                {t(
                  item.state === "ACCEPTED"
                    ? "capture.accepted"
                    : item.state === "FAILED"
                      ? "capture.failed"
                      : "capture.pending",
                )}
              </Text>
              {item.failureCode ? (
                <Text style={styles.secondary}>
                  {t(`capture.failure.${item.failureCode}`)}
                </Text>
              ) : null}
              {model.availableActions.reacquireInputIds.includes(item.id) && onRecover ? (
                <UiButton
                  label={t(
                    item.contentSha256
                      ? "capture.recoverPinned"
                      : item.acquisitionSource === "photos"
                        ? "capture.continueMissingPhoto"
                        : "capture.continueMissing",
                  )}
                  variant="secondary"
                  disabled={busy}
                  onPress={() => onRecover(item.id)}
                />
              ) : null}
              {onOpenJob && item.continuesFromJobId ? (
                <UiButton
                  label={t("capture.priorJob")}
                  variant="text"
                  disabled={busy}
                  onPress={() => onOpenJob(item.continuesFromJobId!)}
                />
              ) : null}
              {item.continuedIn.map((link) =>
                onOpenJob ? (
                  <UiButton
                    key={link.inputId}
                    label={t("capture.nextJob")}
                    variant="text"
                    disabled={busy}
                    onPress={() => onOpenJob(link.jobId)}
                  />
                ) : (
                  <Text key={link.inputId} style={styles.secondary}>
                    {t("capture.continued")}
                  </Text>
                ),
              )}
            </View>
          ))}
          <UiButton
            label={t(
              technicalJob === model.batch.jobId
                ? "capture.technicalHide"
                : "capture.technicalShow",
            )}
            variant="text"
            onPress={() =>
              setTechnicalJob(
                technicalJob === model.batch.jobId ? null : model.batch.jobId,
              )
            }
          />
          {technicalJob === model.batch.jobId ? (
            <View style={styles.item}>
              <Text selectable style={styles.secondary}>
                {t("capture.jobIdentity", { id: model.batch.jobId })}
              </Text>
              {model.inputs.some(
                (item) => item.continuesFromJobId || item.continuedIn.length,
              ) ? (
                <Text style={styles.secondary}>{t("capture.lineageHint")}</Text>
              ) : null}
            </View>
          ) : null}
        </UiSection>
      ) : (
        <UiSection
          title={t(
            snapshot.items.length === 1 ? "capture.countOne" : "capture.countOther",
            { count: snapshot.items.length },
          )}
        >
          {snapshot.items.length === 0 ? (
            <Text style={styles.secondary}>{t("capture.empty")}</Text>
          ) : null}
          {snapshot.items.map((item) => {
            const name =
              item.source === "magic_input"
                ? item.text
                : (item.name ?? t("capture.unnamed"));
            return (
              <View key={item.stagingId} style={styles.item}>
                <Text style={styles.name}>{name}</Text>
                <Text style={styles.secondary}>
                  {t(
                    item.source === "magic_input"
                      ? "capture.sourceText"
                      : item.source === "clipboard"
                        ? "capture.sourceClipboard"
                        : item.source === "camera"
                          ? "capture.sourceCamera"
                          : item.source === "files"
                            ? "capture.sourceFiles"
                            : "capture.sourcePhotos",
                  )}
                </Text>
                <Text style={styles.secondary}>
                  {t(
                    item.source !== "magic_input" && item.availability === "unavailable"
                      ? "capture.unavailable"
                      : "capture.unverified",
                  )}
                </Text>
                <UiButton
                  label={t("capture.remove", { name })}
                  variant="text"
                  disabled={busy || locked}
                  onPress={() => onRemove(item.stagingId)}
                />
              </View>
            );
          })}
        </UiSection>
      )}
      {submitError ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {t("capture.submitError")}
        </Text>
      ) : null}
      {!model && !reading && !readError ? (
        <UiButton
          label={t(snapshot.items.length === 1 ? "capture.addOne" : "capture.addOther", {
            count: snapshot.items.length,
          })}
          disabled={
            !onSubmit || busy || snapshot.selecting || !snapshot.items.length || !!model
          }
          onPress={onSubmit ?? (() => undefined)}
        />
      ) : null}
      {model?.availableActions.canAddMore && onAddMore ? (
        <UiButton
          label={t("capture.addMore")}
          variant="primary"
          disabled={busy}
          onPress={onAddMore}
        />
      ) : null}
      <UiButton
        label={t(locked || model || busy ? "capture.hide" : "common.cancel")}
        variant="text"
        onPress={onCancel}
      />
    </ScrollView>
  );
}
const captureLayout = StyleSheet.create({
  hidden: { display: "none" },
  historyViewport: { flexShrink: 1 },
});
const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    body: { flex: 1, backgroundColor: colors.background },
    content: { padding: visual.space.page, gap: visual.space.row },
    secondary: { color: colors.textSecondary, ...visual.type.meta },
    error: { color: colors.destructive, ...visual.type.row },
    name: { color: colors.textPrimary, ...visual.type.row },
    item: {
      gap: visual.space.heading,
      paddingVertical: visual.space.heading,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.separator,
    },
  });
