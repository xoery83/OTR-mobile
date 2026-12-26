import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { AppIcon } from "@/components/AppIcon";
import { universalV3ReviewFields } from "@/data/operations/universalV3Review";
import { isCaptureRequestError } from "@/data/operations/captureRequestError";
import { getAccountGeneration, subscribeAccountGeneration } from "@/data/auth/accountGeneration";
import type { localItemImportOriginals } from "@/data/operations/localItemImportOriginals";
import type { projectCaptureActivity } from "@/domain/capture/captureActivityProjection";
import type { CaptureJobReadModel } from "@/domain/capture/captureSubmission";
import type { CoreReceipt } from "@/domain/trip/tripCoreV2Receipt";
import { manualItineraryTypes } from "@/features/day-feed/manualItineraryTypes";
import { UiButton, UiSection, UiText } from "@/ui/controls";
import { formatUiDate, formatUiNumber, t } from "@/ui/locale";
import type { UiColors } from "@/ui/palette";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import { visual } from "@/ui/visual";
import { ImportDocumentRow } from "@/features/documents/ImportDocumentRow";
import { documentFormat, documentFormatLabel } from "@/features/documents/documentListPresentation";
import { ImportStatusIcon, importStatusPresentation, useImportStatusColors, type ImportPresentationState } from "./importStatusPresentation";
import type { HistoricalAnalysisStatus } from "./UniversalCaptureResults";
import { captureActivityTime } from "./CaptureActivity";
import type { OpenAcceptedImportItem } from "./useUniversalP1Admission";

type Reader = Awaited<ReturnType<typeof localItemImportOriginals>>;
type BatchResult = Awaited<ReturnType<Reader["batchResults"]>>;
type Readback = Omit<BatchResult, "items"> &
  Pick<Extract<BatchResult, { state: "REVIEW_READY" }>, "items">;
type Input = CaptureJobReadModel["inputs"][number];
type FactKind = ReturnType<
  typeof projectCaptureActivity
>["recordedFacts"][number]["kind"];

function factLabel(kind: FactKind) {
  if (kind === "SUBMISSION_RECORDED") return t("capture.importStatus.materialsReceived");
  if (kind === "INPUT_ACCEPTANCE_RECORDED") return t("capture.history.materialsRetained");
  return t(`capture.processing.${kind}`);
}

function receiptHistoryLabel(receipt: CoreReceipt) {
  if (receipt.outcome === "REJECTED") return t("capture.importStatus.notAdded");
  if (receipt.outcome === "CONFLICT") return t("capture.importStatus.reviewed");
  if (receipt.outcome === "NO_CHANGE") return t("capture.history.noChange");
  if (receipt.command === "RECONCILE_ITEM_DOCUMENTS") return t("capture.history.documentLinksUpdated");
  return receipt.result.created.some(({ kind }) => kind === "ITEM")
    ? t("capture.history.itemAdded")
    : t("capture.history.itemUpdated");
}

function materialMediaType(input: Input) {
  return input.kind === "TEXT" ? "text/plain" : input.declaredContentType ??
    (input.kind === "IMAGE" ? "image/*" : null);
}

export function HistoricalImportBatchDetail({
  model,
  activity,
  isCurrent,
  tripName,
  onOpenItem,
  onOpenMaterial,
  onReview,
  renderAnalysis,
  onReturnToTrip,
  onOpenManualFallback,
  localOnly = false,
  originalPreview,
  readResults = true,
  focused = true,
  retryIntake,
  onNewImport,
  recoverInput,
  openRelatedJob,
}: {
  model: CaptureJobReadModel;
  activity: ReturnType<typeof projectCaptureActivity>;
  isCurrent(): boolean;
  tripName?: string;
  onOpenItem?: OpenAcceptedImportItem;
  onOpenMaterial?(captureId: string, tripId?: string): void;
  onReview?(jobId: string): void;
  renderAnalysis?(onReady: (ready: boolean) => void, onStatus: (status: HistoricalAnalysisStatus | null) => void): ReactNode;
  onReturnToTrip?(view: "home" | "day", tripId: string, jobId: string, itemIds?: string[]): void;
  onOpenManualFallback?(): void;
  localOnly?: boolean;
  originalPreview?(captureId: string): ReactNode;
  readResults?: boolean;
  focused?: boolean;
  retryIntake?: () => void;
  onNewImport?(): void;
  recoverInput?(inputId: string): void;
  openRelatedJob?(jobId: string): void;
}) {
  useUiLocale();
  const tripId = model.batch.context.tripPrior?.id ?? model.assignedTripId ?? undefined;
  const [generation] = useState(getAccountGeneration);
  const activeGeneration = useSyncExternalStore(subscribeAccountGeneration, getAccountGeneration, getAccountGeneration);
  const [revision, setRevision] = useState(0);
  const [refreshedAnalysis, setRefreshedAnalysis] = useState(false);
  const [details, setDetails] = useState(false);
  const [request, setRequest] = useState<"loading" | "loaded" | "failed">(
    tripId && readResults && !localOnly ? "loading" : "loaded",
  );
  const checking = request === "loading";
  const canReadProgress = focused && isCurrent();
  const [analysisProgress, setAnalysisProgress] = useState<"checking" | "suggestions">("checking");
  const [analysis, setAnalysis] = useState<HistoricalAnalysisStatus>();
  const [localFormat, setLocalFormat] = useState<"unverified" | "unsupported">("unverified");
  const onAnalysisStatus = useCallback((status: HistoricalAnalysisStatus | null) => setAnalysis(status ?? undefined), []);
  const analysisAction = analysis?.action;
  const [readback, setReadback] = useState<Readback | null>(null);
  const priorReadback = useRef<Readback | null>(null);
  const [retainedTripName, setRetainedTripName] = useState<string>();
  const currentRef = useRef(isCurrent);
  useLayoutEffect(() => {
    currentRef.current = isCurrent;
  }, [isCurrent]);
  const refreshAcceptedAnalysis = useCallback((ready: boolean) => {
    if (ready && isCurrent() && generation === getAccountGeneration())
      setRefreshedAnalysis(true);
  }, [generation, isCurrent]);
  const colors = useUiTheme(),
    styles = useThemedStyles(createStyles);

  useEffect(() => {
    if (!tripId || tripName || localOnly || activeGeneration !== generation) return;
    let active = true;
    void import("@/data/auth/localTripAccess")
      .then(async ({ readLocalTripRepository }) =>
        (await readLocalTripRepository()).getTrip(tripId),
      )
      .then((trip) => {
        if (active && currentRef.current() && generation === getAccountGeneration())
          setRetainedTripName(trip?.name);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [tripId, tripName, localOnly, activeGeneration, generation]);

  useEffect(() => {
    if (!tripId || !readResults || localOnly || !model.allInputsAccepted ||
        !canReadProgress || activeGeneration !== generation) return;
    let active = true;
    const current = () =>
      active && currentRef.current() && generation === getAccountGeneration();
    void (async () => {
      const { readImportSubmission } = await import("@/data/repositories/importSubmissionRepository");
      const submission = await readImportSubmission(model);
      if (!current() || submission?.analysisOwner !== "LOCAL_FIRST" ||
          submission.confirmed || submission.analysisTask) return;
      const [
        { captureAccountRequestContext },
        { requireAdoptedUserId },
        { validateLocalFirstCaptureFormats },
      ] = await Promise.all([
        import("@/data/auth/accountRequestContext"),
        import("@/data/auth/authRepository"),
        import("@/data/operations/universalV3Capture"),
      ]);
      if (!current()) return;
      const context = await captureAccountRequestContext(tripId, requireAdoptedUserId);
      await validateLocalFirstCaptureFormats(context, model, requireAdoptedUserId);
    })().catch((error: unknown) => {
      if (current() && error instanceof Error && error.message === "UNIVERSAL_V3_FILE_FORMAT")
        setLocalFormat("unsupported");
    });
    return () => { active = false; };
  }, [model, tripId, readResults, localOnly, canReadProgress, activeGeneration, generation]);

  useEffect(() => {
    if (!tripId || !readResults || !canReadProgress || localOnly || activeGeneration !== generation) return;
    let active = true;
    const current = () =>
      active && currentRef.current() && generation === getAccountGeneration();
    if (!current()) return;
    setRequest("loading");
    setAnalysisProgress("checking");
    void import("@/data/operations/localItemImportOriginals")
      .then(async ({ localItemImportOriginals }) => {
        if (!current()) return;
        const reader = await localItemImportOriginals(tripId, undefined, generation);
        if (!current()) return;
        const previous = priorReadback.current?.items ?? [];
        const result = await reader.batchResults(
          model.batch.jobId,
          model.batch.batchId,
          previous.map(({ itemId }) => itemId),
          () => {
            if (current()) setAnalysisProgress("suggestions");
          },
        );
        if (current()) {
          const allowed = new Set("retainedItemIds" in result ? result.retainedItemIds : undefined);
          const next = allowed.size
            ? { ...result, items: previous.filter(({ itemId }) => allowed.has(itemId)) }
            : result;
          priorReadback.current = next;
          setReadback(next);
          setRequest("loaded");
        }
      })
      .catch((error: unknown) => {
        if (!current()) return;
        if (
          (isCaptureRequestError(error) && [401, 403, 404].includes(error.status ?? 0)) ||
          (error instanceof Error && "code" in error && error.code === "NOT_FOUND") ||
          (error instanceof Error &&
            ["CORE_ACCESS_REVOKED", "DOCUMENTS_SCOPE_MISMATCH", "IMPORT_ORIGINAL_SCOPE_CHANGED",
              "Account changed during Ledger request."].includes(error.message))
        ) {
          priorReadback.current = null;
          setReadback(null);
        }
        setRequest("failed");
      });
    return () => {
      active = false;
    };
  }, [model, revision, refreshedAnalysis, tripId, readResults, canReadProgress, localOnly, activeGeneration, generation]);

  const items = (readback?.items ?? []).filter(({ action }) => !!action);
  const observations = Object.values(readback?.observations ?? {});
  const representativeStates = readback?.verificationRepresentatives?.map((id) => readback.observations?.[id]) ?? observations;
  const addedIds = new Set(items.map(({ itemId }) => itemId));
  const rejected = (readback?.operations ?? []).filter(({ command, receipt }) =>
    command?.target.kind === "ITEM" && receipt?.outcome === "REJECTED" && !addedIds.has(command.target.id),
  );
  const rejectedCandidates = new Set(rejected.map(({ candidateId }) => candidateId));
  const notAdded = new Set(rejected.map(({ command }) => command.target.id)).size;
  const reviewCount = (readback?.planned?.needsReview ?? 0) +
    Object.entries(readback?.observations ?? {}).filter(([id, state]) =>
      !rejectedCandidates.has(id) && (state === "REVIEW_REQUIRED" || state === "ITEM_VERIFIED_RELATION_REVIEW"),
    ).length;
  const recognized = readback?.recognizedCount;
  const saveOutcomeUnknown = observations.includes("OUTCOME_UNKNOWN") ||
    items.some(({ state }) => state === "unknown");
  const uncertain = (analysis?.state ?? readback?.state) === "OUTCOME_UNKNOWN" || saveOutcomeUnknown;
  const applying = observations.includes("PENDING") || observations.includes("ITEM_VERIFIED_RELATION_PENDING") ||
    items.some(({ state }) => state === "saving" || state === "association");
  const allVerified = items.length > 0 && request === "loaded" &&
    representativeStates.length > 0 && representativeStates.every((outcome) => outcome === "VERIFIED") &&
    !reviewCount && !applying && !uncertain && !notAdded;
  const canReview = request === "loaded" && reviewCount > 0 && !!onReview;
  const canConfirm = request === "loaded" && !!readback?.planned?.needsConfirmation &&
    !uncertain && !applying && !!onReview;
  const reviewCandidates = (readback?.reviewCandidates ?? []).filter(({ candidateId }) => !rejectedCandidates.has(candidateId));
  const awaitingConfirmation = readback?.state === "REVIEW_READY" &&
    !allVerified && !canReview && !canConfirm && !applying && recognized !== 0 && !notAdded;
  const canCheck = !!tripId && !localOnly && !checking && !analysis?.formatUnavailable && !analysis?.pdfRejected &&
    (request === "failed" || uncertain || awaitingConfirmation || readback?.state === "NEEDS_ACTION");
  const explicitFailure = !!(notAdded || activity.counts.failed || analysis?.formatUnavailable || analysis?.pdfRejected);
  let state: ImportPresentationState = "waiting";
  if (analysis?.formatUnavailable || analysis?.pdfRejected) state = "attention";
  else if (request === "failed") state = "uncertain";
  else if (saveOutcomeUnknown) state = "saveUnconfirmed";
  else if (uncertain) state = "uncertain";
  else if (allVerified) state = "complete";
  else if (canReview) state = "review";
  else if (canConfirm) state = "confirmation";
  else if (applying) state = "applying";
  else if ((analysis?.state ?? readback?.state) === "PROCESSING") state = "analyzing";
  else if (recognized === 0 && readback?.state === "REVIEW_READY") state = "empty";
  else if (explicitFailure || readback?.state === "NEEDS_ACTION") state = "attention";
  else if (checking || awaitingConfirmation || (readback?.state === "UNAVAILABLE" && analysisAction?.kind !== "analyze"))
    state = "checking";
  else if (localOnly && model.allInputsAccepted) state = "local";
  const status = importStatusPresentation(state, { added: items.length, failed: explicitFailure });
  const { foreground, background } = useImportStatusColors(status.tone);
  const analysisMounted = renderAnalysis && !!readback && !items.length &&
    (readback.state === "UNAVAILABLE" || readback.state === "NEEDS_ACTION" ||
      readback.state === "WAITING_INPUT" || readback.state === "PROCESSING");
  const summary = analysis?.pdfRejected ? "capture.ai.v3.pdfRejected"
    : analysis?.formatUnavailable ? "capture.ai.v3.formatUnavailable"
    : request === "failed" ? "capture.history.resultsUnavailable"
    : checking && analysisProgress === "suggestions" ? "capture.importStatus.reviewing"
    : uncertain && items.length ? "capture.history.someUnknown"
    : saveOutcomeUnknown ? "capture.results.unknown"
    : status.state === "partial" ? "capture.importStatus.partialHint"
    : state === "complete" ? "capture.importStatus.completeHint"
    : state === "review" ? "capture.importStatus.reviewHint"
    : state === "confirmation" ? "capture.admission.confirmationHint"
    : state === "applying" ? "capture.importStatus.hasPending"
    : state === "analyzing" ? "capture.activityHint.analyzing"
    : state === "empty" ? "capture.importStatus.emptyHint"
    : state === "attention" ? "capture.importStatus.interruptedHint"
    : state === "checking" || state === "uncertain" ? "capture.importStatus.pendingHint"
    : activity.counts.accepted ? "capture.importStatus.localHint" : "capture.importStatus.waitingHint";
  const checkOriginal = () => {
    setRequest("loading");
    setRevision((n) => n + 1);
  };
  const primary = checking ? null
    : analysis?.pdfRejected && onNewImport ? {
      label: t("capture.progress.newImport"),
      press: () => {
        if (focused && currentRef.current() && generation === getAccountGeneration()) onNewImport();
      },
    }
    : retryIntake ? { label: t("capture.progress.retryIntake"), press: retryIntake }
    : (canReview || canConfirm) && !uncertain ? {
      label: t(canReview ? "capture.results.reviewPlans" : "capture.importStatus.reviewBeforeAdding"),
      press: () => {
        if (focused && currentRef.current() && generation === getAccountGeneration()) onReview?.(model.batch.jobId);
      },
    }
    : analysisMounted && analysisAction ? {
      label: t(analysisAction.kind === "analyze" ? "capture.ai.process" : "capture.importStatus.check"),
      press: analysisAction.onPress,
    }
    : canCheck ? { label: t("capture.importStatus.check"), press: checkOriginal }
    : allVerified && tripId && onReturnToTrip ? {
      label: t("capture.importStatus.viewTrip"), press: () => onReturnToTrip("day", tripId, model.batch.jobId, items.map(item => item.itemId)),
    }
    : (state === "empty" || notAdded > 0) && !applying && !uncertain && onOpenManualFallback
      ? { label: t("capture.results.addManually"), press: onOpenManualFallback }
      : null;
  const counters = [
    ["capture.importStatus.recognized", recognized],
    ["capture.importStatus.added", items.length || undefined],
    ["capture.importStatus.notAdded", notAdded || undefined],
  ] as const;
  const events: { id: string; at?: string; label: string; warning?: boolean }[] = [
    ...activity.recordedFacts.map((fact) => ({ id: fact.id, at: fact.at, label: factLabel(fact.kind) })),
    ...(readback?.operations ?? []).flatMap(({ receipt }) => receipt ? [{
      id: receipt.operationId, at: receipt.committedAt,
      label: receiptHistoryLabel(receipt),
      warning: receipt.outcome === "REJECTED" || receipt.outcome === "CONFLICT",
    }] : []),
  ].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const analysisState = analysis?.state ?? readback?.state;
  if (analysisState && analysisState !== "UNAVAILABLE" && analysisState !== "REVIEW_READY") {
    const label = analysisState === "PROCESSING" ? "capture.importStatus.analyzing"
      : analysisState === "NEEDS_ACTION" ? "capture.importStatus.interrupted"
      : analysisState === "OUTCOME_UNKNOWN" ? "capture.importStatus.pending" : "capture.activityStatus.waiting";
    events.push({ id: "analysis", label: t(label), warning: analysisState === "OUTCOME_UNKNOWN" || analysisState === "NEEDS_ACTION" });
  }
  if (canReview) events.push({ id: "review", label: t("capture.importStatus.review") });

  if (activeGeneration !== generation) return null;
  return (
    <>
      {analysisMounted ? renderAnalysis(refreshAcceptedAnalysis, onAnalysisStatus) : null}
      <UiSection>
        <View style={styles.statusHeader}>
          <View style={[styles.statusIcon, { backgroundColor: background }]}>
            <ImportStatusIcon status={status} />
          </View>
          <View style={styles.grow}>
            <UiText accessibilityRole="header" accessibilityLiveRegion="polite" style={styles.statusTitle}>
              {status.title}
            </UiText>
            <UiText style={styles.meta}>{captureActivityTime(activity.recordedAt)}</UiText>
          </View>
        </View>
        <UiText style={styles.body}>{t(summary)}</UiText>
        {canReadProgress && localFormat === "unsupported" && !analysis?.formatUnavailable &&
        [undefined, "UNAVAILABLE", "NEEDS_ACTION", "OUTCOME_UNKNOWN"].includes(readback?.state) ? (
          <UiText style={styles.body}>{t("capture.ai.v3.originalFormatUnsupported")}</UiText>
        ) : null}
        {tripName || retainedTripName ? <UiText style={styles.meta}>{tripName ?? retainedTripName}</UiText> : null}
        {counters.some(([, count]) => count !== undefined) ? (
          <View style={styles.metrics}>
            {counters.map(([label, count]) => count === undefined ? null : (
              <View key={label} style={styles.metric}>
                <UiText style={[styles.count, { color: foreground }]}>{formatUiNumber(count)}</UiText>
                <UiText style={styles.meta}>{t(label)}</UiText>
              </View>
            ))}
          </View>
        ) : null}
        {primary ? (
          <UiButton label={primary.label} onPress={() => {
            if (isCurrent() && activeGeneration === getAccountGeneration()) primary.press();
          }} />
        ) : null}
        {state === "analyzing" || state === "waiting" || state === "local" ? (
          <View style={styles.stages}>
            {(["received", "analyze", "reviewStage", "addedStage"] as const).map((stage, index) => {
              const reached = index === 0 ? activity.counts.accepted > 0 : index === 1 && state === "analyzing";
              return (
                <View key={stage} style={[styles.stage, { borderTopColor: reached ? colors.accent : colors.separator }]}>
                  <UiText style={[styles.meta, reached && { color: colors.accent }]}>{t(`capture.importStatus.${stage}`)}</UiText>
                </View>
              );
            })}
          </View>
        ) : null}
      </UiSection>

      <UiSection title={t("capture.importStatus.results")}>
        {items.length ? <UiText accessibilityRole="header" style={styles.title}>
          {t("capture.importStatus.addedTitle", { count: formatUiNumber(items.length) })}
        </UiText> : null}
        {items.map((item) => {
          const type = manualItineraryTypes.find(({ id }) => id === item.family);
          const date = item.businessDate ? formatUiDate(new Date(item.businessDate + "T12:00:00")) : undefined;
          const facts = [type && t(type.labelKey), date, item.businessTime, item.place].filter(Boolean).join(" · ");
          const canOpen = !!(onOpenItem && tripId && type);
          return (
            <Pressable key={item.itemId} disabled={!canOpen} accessibilityRole={canOpen ? "button" : undefined}
              style={styles.result} onPress={() => {
                if (isCurrent() && tripId)
                  onOpenItem?.({ tripId, itemId: item.itemId, family: item.family, jobId: model.batch.jobId });
              }}>
              <AppIcon name={type?.icon ?? "doc.text"} color={colors.textSecondary} />
              <View style={styles.grow}>
                <UiText style={styles.title}>{item.title}</UiText>
                {facts ? <UiText style={styles.meta}>{facts}</UiText> : null}
                {item.state === "association" || item.state === "unknown" ? (
                  <UiText style={styles.meta}>{t(`capture.results.${item.state}`)}</UiText>
                ) : null}
              </View>
              {canOpen ? <AppIcon name="chevron.right" color={colors.textSecondary} size={12} /> : null}
            </Pressable>
          );
        })}
        {reviewCount ? <UiText style={styles.title}>{t("capture.results.reviewCount", { count: reviewCount })}</UiText> : null}
        {reviewCandidates.map((candidate) => {
          const type = manualItineraryTypes.find(({ id }) => id === candidate.kind);
          const { title, start, startTime } = universalV3ReviewFields(candidate);
          const subtitle = [start, startTime].filter(Boolean).join(" · ");
          return (
            <View key={candidate.candidateId} style={styles.result}>
              <AppIcon name={type?.icon ?? "doc.text"} color={colors.textSecondary} />
              <View style={styles.grow}>
                <UiText style={styles.title}>{title || (type && t(type.labelKey))}</UiText>
                {subtitle ? <UiText style={styles.meta}>{subtitle}</UiText> : null}
              </View>
            </View>
          );
        })}
        {applying ? <UiText style={styles.meta}>{t("capture.importStatus.hasPending")}</UiText> : null}
        {notAdded ? (
          <View style={styles.grow}>
            <UiText style={styles.title}>{t("capture.importStatus.notAddedCount", { count: formatUiNumber(notAdded) })}</UiText>
            <UiText style={styles.meta}>{t(notAdded === 1 ? "capture.importStatus.oneRejected" : "capture.importStatus.notAddedRejected", { count: formatUiNumber(notAdded) })}</UiText>
          </View>
        ) : null}
        {!items.length && !reviewCount && !notAdded && !applying ? (
          <UiText style={styles.meta}>{t(state === "empty" ? "capture.importStatus.empty" : "capture.importStatus.noResults")}</UiText>
        ) : null}
      </UiSection>

      <UiSection title={t("capture.ai.originals")}>
        {model.inputs.map((input, index) => {
          const captureId = input.state === "ACCEPTED" ? input.captureId : null;
          const mediaType = materialMediaType(input);
          return (
            <View key={input.id}>
              <ImportDocumentRow
                title={input.originalFilename ?? t(input.kind === "TEXT" ? "capture.ai.submittedText" : "capture.unnamed")}
                mediaType={mediaType}
                subtitle={[t(documentFormatLabel[documentFormat({ mediaType })]),
                  t(input.state === "ACCEPTED" ? "capture.accepted"
                    : input.state === "FAILED" ? "capture.failed" : "capture.pending"),
                ].join(" · ")}
                separated={index > 0}
                onPress={captureId && onOpenMaterial ? () => {
                  if (isCurrent()) onOpenMaterial(captureId, tripId);
                } : undefined}
              />
              {captureId ? originalPreview?.(captureId) : null}
              {input.state === "FAILED" && input.failureCode ? (
                <UiText style={styles.meta}>{t(`capture.failure.${input.failureCode}`)}</UiText>
              ) : null}
              {recoverInput && activity.recoveryInputIds.includes(input.id) ? (
                <UiButton variant="text" label={t(input.contentSha256 ? "capture.recoverPinned"
                  : input.acquisitionSource === "photos" ? "capture.continueMissingPhoto" : "capture.continueMissing")}
                  onPress={() => { if (isCurrent()) recoverInput(input.id); }} />
              ) : null}
              {input.continuesFromJobId && openRelatedJob ? (
                <UiButton variant="text" label={t("capture.priorJob")}
                  onPress={() => { if (isCurrent() && input.continuesFromJobId) openRelatedJob(input.continuesFromJobId); }} />
              ) : null}
              {openRelatedJob ? input.continuedIn?.map(({ inputId, jobId }) => (
                <UiButton key={inputId} variant="text" label={t("capture.nextJob")}
                  onPress={() => { if (isCurrent()) openRelatedJob(jobId); }} />
              )) : null}
            </View>
          );
        })}
      </UiSection>

      {events.length ? (
        <UiSection>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: details }}
            style={styles.disclosure} onPress={() => setDetails((open) => !open)}>
            <UiText style={styles.title}>{t("capture.importStatus.history")}</UiText>
            <AppIcon name={details ? "chevron.down" : "chevron.right"} color={colors.textSecondary} size={12} />
          </Pressable>
          {details ? (
            <View>
              {events.map((event, index) => (
                <View key={event.id} style={styles.event}>
                  <View style={styles.timeline}>
                    <AppIcon name={event.warning ? "exclamationmark.circle" : "circle.fill"}
                      size={12} color={event.warning ? colors.warning : colors.accent} />
                    {index + 1 < events.length ? <View style={styles.line} /> : null}
                  </View>
                  <View style={styles.eventCopy}>
                    <UiText style={styles.title}>{event.label}</UiText>
                    {event.at ? <UiText style={styles.meta}>{captureActivityTime(event.at)}</UiText> : null}
                  </View>
                </View>
              ))}
              {__DEV__ ? (
                <>
                  <UiText style={styles.meta}>{t("capture.history.references", { batch: model.batch.batchId, job: model.batch.jobId })}</UiText>
                  {readback?.taskId ? <UiText style={styles.meta}>{t("capture.history.taskReference", { task: readback.taskId })}</UiText> : null}
                  {readback?.operations?.map(({ command, receipt }) => (
                    <UiText key={command.operationId} style={styles.meta}>
                      {t("capture.history.operationReference", { operation: command.operationId })}
                      {receipt ? "\n" + t("capture.history.receiptReference", { receipt: receipt.receiptSha256 }) : ""}
                    </UiText>
                  ))}
                </>
              ) : null}
            </View>
          ) : null}
        </UiSection>
      ) : null}
    </>
  );
}

const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    body: { ...visual.type.row, fontWeight: "400", color: colors.textSecondary },
    title: { ...visual.type.row, color: colors.textPrimary },
    statusTitle: { ...visual.type.section, color: colors.textPrimary },
    statusHeader: { flexDirection: "row", alignItems: "center", gap: visual.space.card },
    statusIcon: { width: 42, height: 42, borderRadius: visual.radius.pill, alignItems: "center", justifyContent: "center" },
    meta: { ...visual.type.meta, color: colors.textSecondary },
    result: {
      flexDirection: "row", alignItems: "center", minHeight: 44, gap: visual.space.row,
      paddingVertical: visual.space.heading, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.separator,
    },
    grow: { flex: 1, minWidth: 0, gap: 3 },
    metrics: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
    metric: { flexGrow: 1, alignItems: "center", backgroundColor: colors.controlTrack, borderRadius: visual.radius.control, padding: visual.space.heading },
    count: visual.type.metric,
    stages: { flexDirection: "row", flexWrap: "wrap", gap: 4 },
    stage: { flexGrow: 1, alignItems: "center", paddingTop: 4, borderTopWidth: 2 },
    disclosure: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8, justifyContent: "space-between" },
    event: { flexDirection: "row", gap: visual.space.card },
    eventCopy: { flex: 1, paddingBottom: visual.space.card },
    timeline: { alignItems: "center", gap: 4, paddingTop: 3 },
    line: { flex: 1, width: StyleSheet.hairlineWidth, backgroundColor: colors.separator },
  });
