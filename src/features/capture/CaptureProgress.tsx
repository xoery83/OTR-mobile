import { isDevSyncTransport } from "@/data/operations/transportMode";
import { ImportProgressSteps } from "./ImportProgressSteps";
import {
  isPhotoImportMaterial,
  isV3PhotoImportMaterial,
} from "@/domain/capture/photoImportRelevance";
import {
  canPrepareMixedQaSourceProposals,
  prepareMixedQaSourceProposals,
  exportMixedQaManifest,
} from "@/data/operations/captureMixedQaManifest";
import {
  UniversalPhotoRelevanceRow,
  type UniversalPhotoRelevanceCopy,
} from "./UniversalPhotoRelevanceRow";
import { ScrollView, StyleSheet, View } from "react-native";
import { lazy, Suspense, useCallback, useLayoutEffect, useRef, useState } from "react";
import type { CaptureJobReadModel } from "@/domain/capture/captureSubmission";
import { projectCaptureActivity } from "@/domain/capture/captureActivityProjection";
import { UiButton, UiText } from "@/ui/controls";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";
import { captureActivityTime } from "./CaptureActivity";
import type { OpenAcceptedImportItem } from "./useUniversalP1Admission";
import { HistoricalImportBatchDetail } from "./HistoricalImportBatchDetail";
import type { HistoricalAnalysisStatus, ImportProgressAction } from "./UniversalCaptureResults";
import type { RelatedImportActivity } from "./importSheetNavigation";
const UniversalResults = lazy(() =>
  import("./UniversalCaptureResults").then((module) => ({
    default: module.UniversalCaptureResults,
  })),
);

export function CaptureProgress({
  model,
  localOnly = false,
  historical = false,
  hosted = false,
  historicalTripName,
  onOpenHistoricalMaterial,
  readTripTargets,
  accountId,
  busy,
  reading,
  error: requestError,
  canRetry,
  onRetry,
  onRecover,
  onOpenJob,
  onActivity,
  onNewImport,
  onOpenAcceptedItem,
  onOpenReview,
  progressFocused,
  onOpenRelatedUpdates,
  onOpenManualFallback,
  onOpenDocument,
  onReturnToTrip,
  onResultsReady,
  onProgressAction,
  onDone,
  activityPositionsRef,
  isCurrent,
  photoRelevanceCopy,
}: {
  model: CaptureJobReadModel | null;
  localOnly?: boolean;
  historical?: boolean;
  hosted?: boolean;
  historicalTripName?: string;
  onOpenHistoricalMaterial?(captureId: string, tripId?: string): void | Promise<string | undefined>;
  readTripTargets?: () => Promise<readonly { id: string; name: string }[]>;
  accountId: string;
  busy: boolean;
  reading: boolean;
  error: boolean;
  canRetry: boolean;
  onRetry: () => void;
  onRecover: (id: string) => void;
  onOpenJob: (id: string) => void;
  onActivity: () => void;
  onNewImport: () => void;
  onOpenAcceptedItem?: OpenAcceptedImportItem;
  onOpenReview?(jobId: string): void;
  progressFocused?: boolean;
  onOpenRelatedUpdates?(activity: RelatedImportActivity): void;
  onOpenManualFallback?(): void;
  onOpenDocument?(itemId: string, documentId: string): void;
  onReturnToTrip?(view: "home" | "day", tripId: string, jobId: string, itemIds?: string[]): void;
  onResultsReady?(ready: boolean): void;
  onProgressAction?(action: ImportProgressAction | null): void;
  onDone?(): void;
  activityPositionsRef?: { current: Record<string, number> };
  isCurrent?: () => boolean;
  photoRelevanceCopy?: UniversalPhotoRelevanceCopy;
}) {
  useUiLocale();
  const styles = useThemedStyles(createStyles);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [qaPrepareState, setQaPrepareState] = useState("IDLE");
  const [legacyPhotoScope, setLegacyPhotoScope] = useState<string | null>(null);
  const [original, setOriginal] = useState<{
    jobId: string;
    captureId: string;
    text: string | null;
  }>();
  const originalRequest = useRef(0);
  const trip = model?.batch.context.tripPrior?.id ?? model?.assignedTripId;
  const universalScope = model
    ? `${model.batch.accountId}:${model.batch.batchId}:${trip ?? ""}`
    : null;
  const reportLegacyPhotoReview = useCallback(
    (enabled: boolean) => setLegacyPhotoScope(enabled ? universalScope : null),
    [universalScope],
  );
  const qaPreparing = useRef(false);
  const scroll = useRef<ScrollView>(null);
  const position = useRef({ y: 0, height: 0 });
  const restoring = useRef(false);
  const positionKey = model?.batch.jobId;
  useLayoutEffect(() => {
    position.current.y =
      positionKey && activityPositionsRef
        ? (activityPositionsRef.current[positionKey] ?? 0)
        : 0;
    restoring.current = position.current.y > 0;
  }, [positionKey, activityPositionsRef]);
  let error = requestError;
  let activity: ReturnType<typeof projectCaptureActivity> | null = null;
  try {
    if (model) activity = projectCaptureActivity(model, accountId);
  } catch {
    error = true;
  }
  const hasUniversalReader = !localOnly && Boolean(isCurrent && model?.allInputsAccepted);
  const canSelectV3 =
    hasUniversalReader &&
    !!trip &&
    isDevSyncTransport();
  const showLegacyPhotoReview = !canSelectV3 || legacyPhotoScope === universalScope;
  const useHistoricalDetail = historical && (
    !model || localOnly || (
      (canSelectV3 || (hosted && isDevSyncTransport() && !!trip)) &&
      (model.inputs.every((input) => input.kind === "TEXT") ||
        (legacyPhotoScope !== universalScope && !!model.batch.context.tripPrior?.id))
    )
  );
  const openOriginal = async (captureId: string) => {
    if (!isCurrent?.() || !positionKey || !onOpenHistoricalMaterial) return;
    const request = ++originalRequest.current;
    setOriginal(undefined);
    try {
      const text = await onOpenHistoricalMaterial(captureId, trip ?? undefined);
      if (text !== undefined && isCurrent() && request === originalRequest.current)
        setOriginal({ jobId: positionKey, captureId, text });
    } catch {
      if (isCurrent() && request === originalRequest.current)
        setOriginal({ jobId: positionKey, captureId, text: null });
    }
  };
  const originalPreview = (captureId: string | undefined | null) =>
    original && original.jobId === positionKey && original.captureId === captureId && isCurrent?.()
      ? original.text === null
        ? <UiText accessibilityRole="alert">{t("importDocuments.originalUnavailable")}</UiText>
        : <UiText selectable>{original.text}</UiText>
      : null;
  const showSteps = !historical && (localOnly || isDevSyncTransport());
  const receivedLocally = localOnly && Boolean(activity && model?.allInputsAccepted && !error && !reading);
  const intakeNeedsAttention = !busy && !reading &&
    activity?.intakeSettled === true && !activity.allInputsAccepted;
  const compactLocalProgress = showSteps && receivedLocally && !detailsOpen;
  const renderUniversalResults = (
    onReady = onResultsReady, originalAnalysisOnly = false,
    onHistoricalAnalysisStatus?: (action: HistoricalAnalysisStatus | null) => void,
  ) =>
    hasUniversalReader && isCurrent && model?.allInputsAccepted ? (
      <Suspense
        fallback={
          originalAnalysisOnly ? null : showSteps ? <ImportProgressSteps completed={1} waiting /> :
            <UiText style={styles.secondary}>{t("capture.jobLoading")}</UiText>
        }
      >
        <UniversalResults
          onOpenManualFallback={onOpenManualFallback}
          historical={historical}
          originalAnalysisOnly={originalAnalysisOnly}
          onHistoricalAnalysisStatus={onHistoricalAnalysisStatus}
          originalsListedElsewhere
          readTripTargets={readTripTargets}
          onOpenAcceptedItem={onOpenAcceptedItem}
          onOpenReview={onOpenReview}
          progressFocused={progressFocused}
          onOpenRelatedUpdates={onOpenRelatedUpdates}
          onOpenDocument={onOpenDocument}
          onReturnToTrip={onReturnToTrip}
          processingDetails={detailsOpen}
          onDone={onDone}
          onHistoryChange={setDetailsOpen}
          onResultsReady={onReady}
          onProgressAction={onProgressAction}
          onNewImport={onNewImport}
          key={universalScope}
          onLegacyPhotoReview={reportLegacyPhotoReview}
          model={model}
          isCurrent={isCurrent}
        />
      </Suspense>
    ) : null;
  return (
    <ScrollView
      ref={scroll}
      onLayout={({ nativeEvent }) => {
        position.current.height = nativeEvent.layout.height;
      }}
      onContentSizeChange={(_width, height) => {
        if (restoring.current) {
          scroll.current?.scrollTo({
            y: Math.min(
              position.current.y,
              Math.max(0, height - position.current.height),
            ),
            animated: false,
          });
          if (height >= position.current.y + position.current.height)
            restoring.current = false;
        }
      }}
      onScrollBeginDrag={() => {
        restoring.current = false;
      }}
      onScroll={({ nativeEvent }) => {
        if (!restoring.current) {
          position.current.y = nativeEvent.contentOffset.y;
          if (positionKey && activityPositionsRef)
            activityPositionsRef.current[positionKey] = position.current.y;
        }
      }}
      scrollEventThrottle={16}
      keyboardShouldPersistTaps="handled"
      style={[styles.body, useHistoricalDetail && styles.historyCanvas]}
      contentContainerStyle={styles.content}
    >
      {useHistoricalDetail ? (
        model && activity && !error && isCurrent ? (
          <HistoricalImportBatchDetail
          key={JSON.stringify([model.batch.accountId, model.batch.batchId, model.batch.jobId, trip])}
          model={model}
          activity={activity}
          tripName={historicalTripName}
          isCurrent={isCurrent}
          onOpenItem={onOpenAcceptedItem}
          localOnly={localOnly}
          readResults={canSelectV3}
          focused={progressFocused}
          retryIntake={!busy && !reading && canRetry && model.inputs.some(
            (input) => input.state === "FAILED" && input.failureCode === "READER_FAILURE",
          ) ? onRetry : undefined}
          onNewImport={!busy && !reading ? onNewImport : undefined}
          recoverInput={!busy && !reading ? onRecover : undefined}
          openRelatedJob={!busy && !reading ? onOpenJob : undefined}
          onOpenMaterial={onOpenHistoricalMaterial ? openOriginal : undefined}
          originalPreview={originalPreview}
          onReview={onOpenReview}
          onReturnToTrip={onReturnToTrip}
          onOpenManualFallback={onOpenManualFallback}
          renderAnalysis={canSelectV3 && model.batch.context.tripPrior?.id
            ? (onReady, onAction) => renderUniversalResults(onReady, true, onAction)
            : undefined}
          />
        ) : (
          <UiText accessibilityLiveRegion="polite" style={error ? styles.error : styles.copy}>
            {t(error ? "capture.jobReadError" : "capture.jobLoading")}
          </UiText>
        )
      ) : (
      <>
      {showSteps && !hasUniversalReader ? (
        <ImportProgressSteps
          completed={receivedLocally ? 1 : 0}
          paused={error || intakeNeedsAttention}
          unavailable={receivedLocally}
        />
      ) : null}
      {!canSelectV3 && !historical && !showSteps ? (
        <UiText style={styles.secondary}>{t("capture.progress.closeHint")}</UiText>
      ) : null}
      {reading || busy ? (
        <UiText accessibilityLiveRegion="polite" style={styles.copy}>
          {t(reading ? "capture.jobLoading" : "capture.progress.saving")}
        </UiText>
      ) : null}
      {error ? (
        <UiText accessibilityRole="alert" style={styles.error}>
          {t("capture.jobReadError")}
        </UiText>
      ) : null}
      {activity ? (
        <>
          {!canSelectV3 && !compactLocalProgress ? (
            <>
              <UiText style={styles.copy}>
                {captureActivityTime(activity.recordedAt)}
              </UiText>
              {/* Current normal C3 load verifies each accepted payload/binding; the history selector alone does not. */}
              <UiText style={styles.copy}>
                {t(
                  error || reading
                    ? "capture.progress.recordedCounts"
                    : historical && model?.allInputsAccepted
                      ? "capture.history.materialsReceived"
                      : "capture.progress.localCounts",
                  activity.counts,
                )}
              </UiText>
            </>
          ) : null}
          {!canSelectV3 && !historical && !compactLocalProgress ? (
            <UiText style={styles.secondary}>
              {t(localOnly ? "capture.guest.localHint" : "capture.progress.noCloud")}
            </UiText>
          ) : null}
          {!localOnly && (!hasUniversalReader || (detailsOpen && model?.processingEvents?.length)) ? (
            <UiText style={styles.secondary}>
              {t(
                model?.processingEvents?.length
                  ? "capture.processing.localValidation"
                  : "capture.processingUnavailable",
              )}
            </UiText>
          ) : null}
          {detailsOpen && model?.localInterpretationResults?.length ? (
            <UiText style={styles.secondary}>
              {t("capture.processing.localPartial")}
            </UiText>
          ) : null}
          {detailsOpen &&
          model?.allInputsAccepted &&
          model.inputs?.every((item) =>
            model.processingEvents?.some(
              (event) => event.inputId === item.id && event.state === "INPUT_VALIDATED",
            ),
          ) &&
          !model.localInterpretationEvents?.length ? (
            <UiText style={styles.secondary}>
              {t(
                isCurrent
                  ? "capture.processing.localValidation"
                  : "capture.processing.waitingInterpreter",
              )}
            </UiText>
          ) : null}
          {!localOnly && !hasUniversalReader ? (
            <UiText style={styles.secondary}>
              {t("capture.progress.outcomesUnavailable")}
            </UiText>
          ) : null}
          {renderUniversalResults()}
          {!canSelectV3 && !compactLocalProgress &&
          (!historical || !!model?.processingEvents?.length || !!model?.localInterpretationEvents?.length) ? (
            <UiButton
              label={t(
                detailsOpen
                  ? "capture.progress.hideDetails"
                  : "capture.progress.showDetails",
              )}
              variant="text"
              onPress={() => {
                setDetailsOpen((open) => !open);
                if (!localOnly && !detailsOpen && model && isCurrent?.()) {
                  void import("@/data/operations/captureMixedQaManifest")
                    .then((api) => api.exportMixedQaManifest(model, isCurrent))
                    .catch(() => {});
                }
              }}
            />
          ) : null}
          {!localOnly && detailsOpen &&
          model &&
          isCurrent &&
          canPrepareMixedQaSourceProposals(model) ? (
            <>
              <UiButton
                label={t("capture.qa.prepareLocalProposals")}
                variant="text"
                disabled={busy || reading || qaPrepareState === "BUSY"}
                onPress={async () => {
                  if (qaPreparing.current || !isCurrent()) return;
                  qaPreparing.current = true;
                  setQaPrepareState("BUSY");
                  try {
                    await prepareMixedQaSourceProposals(model, isCurrent);
                    await exportMixedQaManifest(model, isCurrent);
                    if (isCurrent()) setQaPrepareState("READY");
                  } catch {
                    if (isCurrent()) setQaPrepareState("ERROR");
                  } finally {
                    qaPreparing.current = false;
                  }
                }}
              />
              {qaPrepareState === "READY" || qaPrepareState === "ERROR" ? (
                <UiText style={styles.secondary}>
                  {t(
                    qaPrepareState === "READY"
                      ? "capture.qa.localProposalsReady"
                      : "capture.qa.localProposalsUnavailable",
                  )}
                </UiText>
              ) : null}
            </>
          ) : null}
          {detailsOpen ? (
            <View style={styles.details}>
              <UiText accessibilityRole="header" style={styles.copy}>
                {t("capture.progress.history")}
              </UiText>
              <UiText style={styles.secondary}>
                {t(
                  model?.localInterpretationEvents?.length
                    ? "capture.progress.localInterpretationHistory"
                    : model?.processingEvents?.length
                      ? "capture.progress.localValidationHistory"
                      : "capture.progress.partialHistory",
                )}
              </UiText>
              {activity.recordedFacts.map((fact) => (
                <View key={fact.id} style={styles.fact}>
                  <UiText style={styles.copy}>
                    {t(
                      fact.kind === "SUBMISSION_RECORDED"
                        ? "capture.progress.registered"
                        : fact.kind === "INPUT_ACCEPTANCE_RECORDED"
                          ? "capture.progress.acceptanceRecorded"
                          : `capture.processing.${fact.kind}`,
                    )}
                  </UiText>
                  <UiText style={styles.secondary}>{captureActivityTime(fact.at)}</UiText>
                </View>
              ))}
            </View>
          ) : null}
          {!compactLocalProgress && (historical || !canSelectV3 || detailsOpen || showLegacyPhotoReview) ? (
            <>
              <UiText accessibilityRole="header" style={styles.copy}>
                {t("capture.ai.originals")}
              </UiText>
              {activity.currentInputs.map((item) => {
                const input = model?.inputs.find(({ id }) => id === item.inputId);
                const captureId = input?.state === "ACCEPTED"
                  ? input.captureId : undefined;
                return (
                  <View key={item.inputId} style={styles.fact}>
                    <UiText style={styles.copy}>
                      {item.originalFilename ??
                        t(
                          input?.kind === "TEXT"
                            ? "capture.ai.submittedText"
                            : "capture.unnamed",
                        )}
                    </UiText>
                    <UiText style={styles.secondary}>
                      {t(
                        item.state === "ACCEPTED"
                          ? "capture.accepted"
                          : item.state === "FAILED"
                            ? "capture.failed"
                            : "capture.pending",
                      )}
                    </UiText>
                    {!localOnly && showLegacyPhotoReview &&
                    photoRelevanceCopy &&
                    isCurrent &&
                    model &&
                    !reading &&
                    !error
                      ? (() => {
                          return input &&
                            (isPhotoImportMaterial(input) ||
                              (isDevSyncTransport() &&
                                isV3PhotoImportMaterial(input))) &&
                            input.state === "ACCEPTED" ? (
                            <UniversalPhotoRelevanceRow
                              model={model}
                              input={input}
                              isCurrent={isCurrent}
                              copy={photoRelevanceCopy}
                            />
                          ) : null;
                        })()
                      : null}
                    {(localOnly || (hosted && historical)) && captureId && onOpenHistoricalMaterial && isCurrent ? (
                      <UiButton
                        label={t("importDocuments.openOriginal")}
                        variant="text"
                        onPress={() => void openOriginal(captureId)}
                      />
                    ) : null}
                    {originalPreview(captureId)}
                    {item.failureCode ? (
                      <UiText style={styles.secondary}>
                        {t(`capture.failure.${item.failureCode}`)}
                      </UiText>
                    ) : null}
                    {activity.recoveryInputIds.includes(item.inputId) ? (
                      <UiButton
                        label={t(
                          input?.contentSha256
                            ? "capture.recoverPinned"
                            : input?.acquisitionSource === "photos"
                              ? "capture.continueMissingPhoto"
                              : "capture.continueMissing",
                        )}
                        variant="secondary"
                        disabled={busy || reading}
                        onPress={() => onRecover(item.inputId)}
                      />
                    ) : null}
                    {item.continuesFromJobId ? (
                      <UiButton
                        label={t("capture.priorJob")}
                        variant="text"
                        disabled={busy || reading}
                        onPress={() => onOpenJob(item.continuesFromJobId!)}
                      />
                    ) : null}
                    {item.continuedIn.map((link) => (
                      <UiButton
                        key={link.inputId}
                        label={t("capture.nextJob")}
                        variant="text"
                        disabled={busy || reading}
                        onPress={() => onOpenJob(link.jobId)}
                      />
                    ))}
                  </View>
                );
              })}
            </>
          ) : null}
        </>
      ) : null}
      {canRetry &&
      (error ||
        model?.inputs.some(
          (input) => input.state === "FAILED" && input.failureCode === "READER_FAILURE",
        )) ? (
        <UiButton
          label={t("capture.progress.retryIntake")}
          disabled={busy || reading}
          onPress={onRetry}
        />
      ) : null}
      {!historical && !compactLocalProgress && (!canSelectV3 || detailsOpen) ? (
        <>
          <UiButton
            label={t("capture.progress.activeImports")}
            variant="secondary"
            disabled={busy || reading}
            onPress={onActivity}
          />
          <UiButton
            label={t("capture.progress.newImport")}
            disabled={busy || reading}
            onPress={onNewImport}
          />
        </>
      ) : null}
      </>
      )}
    </ScrollView>
  );
}
const createStyles = (c: UiColors) =>
  StyleSheet.create({
    body: { flexShrink: 1, flexGrow: 0, backgroundColor: c.surface },
    historyCanvas: { flexGrow: 1, backgroundColor: c.background },
    content: { padding: visual.space.page, gap: visual.space.row },
    copy: { ...visual.type.row, color: c.textPrimary },
    secondary: { ...visual.type.meta, color: c.textSecondary },
    details: { gap: visual.space.heading },
    error: { ...visual.type.row, color: c.destructive },
    fact: {
      gap: visual.space.heading,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.separator,
      paddingVertical: visual.space.heading,
    },
  });
