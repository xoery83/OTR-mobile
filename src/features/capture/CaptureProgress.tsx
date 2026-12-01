import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { subscribeLedgerOperationalSyncCompletion } from "@/data/operations/ledgerActivity";
import { readLocalTripDiscoveryRepository } from "@/data/repositories/tripDiscoveryRepository";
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
  onOpenRelatedUpdates,
  onOpenManualFallback,
  onOpenDocument,
  onReturnToTrip,
  onResultsReady,
  onDone,
  activityPositionsRef,
  isCurrent: isRequestCurrent,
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
  onOpenRelatedUpdates?(activity: RelatedImportActivity): void;
  onOpenManualFallback?(): void;
  onOpenDocument?(itemId: string, documentId: string): void;
  onReturnToTrip?(view: "home" | "day", tripId: string, jobId: string): void;
  onResultsReady?(ready: boolean): void;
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
  const generation = getAccountGeneration();
  const historyScope = historical && !localOnly && trip && model?.batch.accountId === accountId
    ? JSON.stringify([accountId, generation, trip, model.batch.jobId, model.batch.batchId])
    : null;
  const [historyAccess, setHistoryAccess] = useState({
    scope: null as string | null,
    denied: false,
  });
  const deniedScope = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!historyScope || !trip) return;
    if (deniedScope.current === historyScope) {
      setHistoryAccess({ scope: historyScope, denied: true });
      return;
    }
    let active = true;
    const current = () => active && generation === getAccountGeneration() &&
      deniedScope.current !== historyScope;
    const check = async () => {
      try {
        const reader = await readLocalTripDiscoveryRepository();
        const revoked = await reader.readRevokedTripIds({ accountId, generation });
        if (current() && revoked.has(trip)) {
          deniedScope.current = historyScope;
          setHistoryAccess({ scope: historyScope, denied: true });
        }
      } catch {
        // An unavailable local read is not a confirmed revocation.
      } finally {
        if (current()) setHistoryAccess((previous) =>
          previous.scope === historyScope ? previous : { scope: historyScope, denied: false },
        );
      }
    };
    const stop = subscribeLedgerOperationalSyncCompletion((event) => {
      if (event.accountId === accountId && event.generation === generation &&
          event.journeyIds.includes(trip) && current()) void check();
    });
    void check();
    return () => { active = false; stop(); };
  }, [accountId, generation, historyScope, trip]);
  const currentHistoryAction = useCallback(
    () => (!historyScope || (deniedScope.current !== historyScope &&
      historyAccess.scope === historyScope && !historyAccess.denied)) &&
      (isRequestCurrent?.() ?? false),
    [historyAccess, historyScope, isRequestCurrent],
  );
  const isCurrent = historyScope && isRequestCurrent ? currentHistoryAction : isRequestCurrent;
  const canActOnHistory = () => !historyScope || isCurrent?.();
  const universalScope = model
    ? `${model.batch.accountId}:${model.batch.batchId}:${trip ?? ""}`
    : null;
  const reportLegacyPhotoReview = useCallback(
    (enabled: boolean) => setLegacyPhotoScope(enabled ? universalScope : null),
    [universalScope],
  );
  const qaPreparing = useRef(false);
  const scroll = useRef<ScrollView>(null);
  const position = useRef({ y: 0, height: 0, contentHeight: 0 });
  const restoring = useRef(false);
  const positionKey = model?.batch.jobId;
  useLayoutEffect(() => {
    position.current.y =
      positionKey && activityPositionsRef
        ? (activityPositionsRef.current[positionKey] ?? 0)
        : 0;
    restoring.current = position.current.y > 0;
  }, [positionKey, activityPositionsRef]);
  if (historyScope && (historyAccess.scope !== historyScope || historyAccess.denied)) {
    const denied = historyAccess.scope === historyScope && historyAccess.denied;
    return (
      <UiText accessibilityRole={denied ? "alert" : undefined} accessibilityLiveRegion="polite"
        style={denied ? styles.error : styles.copy}>
        {t(denied ? "capture.jobReadError" : "capture.jobLoading")}
      </UiText>
    );
  }
  const page = (direction: number) => {
    const p = position.current;
    p.y = Math.max(
      0,
      Math.min(Math.max(0, p.contentHeight - p.height), p.y + direction * p.height * 0.8),
    );
    scroll.current?.scrollTo({ y: p.y, animated: false });
  };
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
    process.env.EXPO_PUBLIC_OTR_UNIVERSAL_LOCAL_FIRST_ENABLED === "true";
  const showLegacyPhotoReview = !canSelectV3 || legacyPhotoScope === universalScope;
  // Keep recovery, continuation and original-file paths on the existing flow
  // until the replacement supports their full acceptance cases.
  const useHistoricalDetail = historical && (
    !model || (
      canSelectV3 &&
      !canRetry &&
      model.inputs.length > 0 &&
      model.inputs.every((input) => input.kind === "TEXT") &&
      !activity?.recoveryInputIds.length &&
      !activity?.currentInputs.some((input) => input.continuesFromJobId || input.continuedIn.length)
    )
  );
  const body = (
    <ScrollView
      ref={scroll}
      onLayout={({ nativeEvent }) => {
        position.current.height = nativeEvent.layout.height;
      }}
      onContentSizeChange={(_width, height) => {
        position.current.contentHeight = height;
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
      style={styles.body}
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
          onOpenMaterial={onOpenHistoricalMaterial}
          onReview={onOpenReview}
          />
        ) : (
          <UiText accessibilityLiveRegion="polite" style={error ? styles.error : styles.copy}>
            {t(error ? "capture.jobReadError" : "capture.jobLoading")}
          </UiText>
        )
      ) : (
      <>
      {!canSelectV3 && !historical ? (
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
          {!canSelectV3 ? (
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
          {!canSelectV3 && !historical ? (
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
          {hasUniversalReader && isCurrent && model?.allInputsAccepted ? (
            <Suspense
              fallback={
                <UiText style={styles.secondary}>{t("capture.jobLoading")}</UiText>
              }
            >
              <UniversalResults
                onOpenManualFallback={onOpenManualFallback}
                historical={historical}
                originalsListedElsewhere
                readTripTargets={readTripTargets}
                onOpenAcceptedItem={onOpenAcceptedItem}
                onOpenReview={onOpenReview}
                onOpenRelatedUpdates={onOpenRelatedUpdates}
                onOpenDocument={onOpenDocument}
                onReturnToTrip={onReturnToTrip}
                processingDetails={detailsOpen}
                onDone={onDone}
                onHistoryChange={setDetailsOpen}
                onResultsReady={onResultsReady}
                key={universalScope}
                onLegacyPhotoReview={reportLegacyPhotoReview}
                model={model}
                isCurrent={isCurrent}
              />
            </Suspense>
          ) : null}
          {!canSelectV3 &&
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
          {historical || !canSelectV3 || detailsOpen || showLegacyPhotoReview ? (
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
                              (process.env.EXPO_PUBLIC_OTR_UNIVERSAL_LOCAL_FIRST_ENABLED ===
                                "true" &&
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
                        onPress={async () => {
                          if (!isCurrent() || !positionKey) return;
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
                        }}
                      />
                    ) : null}
                    {original && original.jobId === positionKey && original.captureId === captureId && isCurrent?.() ? (
                      original.text === null
                        ? <UiText accessibilityRole="alert">{t("importDocuments.originalUnavailable")}</UiText>
                        : <UiText selectable>{original.text}</UiText>
                    ) : null}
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
                        onPress={() => { if (canActOnHistory()) onRecover(item.inputId); }}
                      />
                    ) : null}
                    {item.continuesFromJobId ? (
                      <UiButton
                        label={t("capture.priorJob")}
                        variant="text"
                        disabled={busy || reading}
                        onPress={() => { if (canActOnHistory()) onOpenJob(item.continuesFromJobId!); }}
                      />
                    ) : null}
                    {item.continuedIn.map((link) => (
                      <UiButton
                        key={link.inputId}
                        label={t("capture.nextJob")}
                        variant="text"
                        disabled={busy || reading}
                        onPress={() => { if (canActOnHistory()) onOpenJob(link.jobId); }}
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
          onPress={() => { if (canActOnHistory()) onRetry(); }}
        />
      ) : null}
      {!historical && (!canSelectV3 || detailsOpen) ? (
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
  return (
    <>
      {process.env.EXPO_PUBLIC_OTR_CAPTURE_QA_PAGING === "true" ? (
        <View style={styles.paging}>
          <UiButton
            variant="secondary"
            label={t("capture.progress.pageUp")}
            onPress={() => page(-1)}
          />
          <UiButton
            variant="secondary"
            label={t("capture.progress.pageDown")}
            onPress={() => page(1)}
          />
        </View>
      ) : null}
      {body}
    </>
  );
}
const createStyles = (c: UiColors) =>
  StyleSheet.create({
    body: { flexShrink: 1, flexGrow: 0, backgroundColor: c.surface },
    paging: {
      flexDirection: "row",
      justifyContent: "space-between",
      paddingHorizontal: visual.space.page,
      gap: visual.space.row,
    },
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
