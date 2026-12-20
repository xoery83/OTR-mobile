import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { router, useNavigation } from "expo-router";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { subscribeCaptureProcessingActivity } from "@/data/operations/captureProcessingActivity";
import { subscribeLedgerOperationalSyncCompletion } from "@/data/operations/ledgerActivity";
import {
  subscribeRetainedImportActivity,
  type V3ActivityProgress,
} from "@/data/operations/universalActivityReader";
import { readTripHomeImports, type TripHomeImportActivity, type TripHomeImportRead } from "./tripHomeImportsRead";
import {
  captureDocumentRow,
  coreDocumentDisplayTitle,
  mergeDocumentRows,
  type DocumentListEntry,
} from "@/features/documents/documentListPresentation";
import type { TripHomeWidget } from "./TripHomeWidgetHost";
import type { TripHomeLifecycle, TripHomeWidgetSignal } from "./tripHomeWidgetOrder";
import { UiButton, UiText } from "@/ui/controls";
import { ImportDocumentRow } from "@/features/documents/ImportDocumentRow";
import { ImportStatusIcon, importStatusPresentation, useImportStatusColors,
  type ImportPresentationState } from "@/features/capture/importStatusPresentation";
import { formatUiDate, formatUiNumber, t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useUiTheme } from "@/ui/theme";
import { visual } from "@/ui/visual";
import { AppIcon } from "@/components/AppIcon";

const minute = 60_000;
const pastRecency = 7 * 24 * 60 * minute;
function time(value?: string | null) {
  const result = value ? Date.parse(value) : NaN;
  return Number.isFinite(result) ? result : null;
}

function activityRow(
  { job, submission }: TripHomeImportActivity,
  progress: V3ActivityProgress | undefined,
  localOnly: boolean,
  now: number,
) {
  const canRecover = job.availableActions.canRetryKnownFailedItem ||
    job.availableActions.reacquireInputIds.length > 0;
  let state: ImportPresentationState;
  if (canRecover || progress?.failedCount) state = "attention";
  else if (progress?.saveOutcomeUnknown) state = "saveUnconfirmed";
  else if (progress?.state === "attention" || progress?.state === "confirmation")
    state = progress.reviewableCount ? "review" : progress.confirmationPending ? "confirmation" : "checking";
  else if (progress) state = progress.state;
  else if (submission?.analysisTask?.state === "PROCESSING") state = "analyzing";
  else if (submission?.confirmed && submission.analysisTask?.state === "REVIEW_READY") state = "checkingSave";
  else if (submission?.analysisTask || (!localOnly && job.allInputsAccepted)) state = "uncertain";
  else state = job.allInputsAccepted ? "local" : "waiting";

  const submittedAt = time(job.batch.createdAt);
  const at = state === "complete" ? time(progress?.updatedAt) ?? submittedAt : submittedAt;
  const urgent = state === "review" || state === "confirmation" || (state === "attention" && canRecover);
  const priorityAt = state === "complete" ? time(progress?.updatedAt)
    : submittedAt;
  const expiresAt = priorityAt === null ? null
    : priorityAt + (state === "analyzing" ? 10 : 30) * minute;
  const signal: TripHomeWidgetSignal | undefined = urgent
    ? { priority: 0, at: at === null || at > now ? null : at }
    : priorityAt !== null && priorityAt <= now && expiresAt !== null && expiresAt > now
      ? { priority: 1, at: priorityAt, expiresAt }
      : undefined;
  return { job, at, state: state as ImportPresentationState, signal, failed: !!(progress?.failedCount || job.counts?.failed),
    candidateCount: progress?.candidateCount, reviewableCount: progress?.reviewableCount, savedCount: progress?.confirmedItemCount ?? progress?.resultCount };
}

function formatImportTime(at: number) {
  return formatUiDate(new Date(at), { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function documentTime(row: DocumentListEntry) {
  return time(row.recordedAt) ?? time(row.acquiredAt);
}

export function projectTripHomeImports(
  data: TripHomeImportRead,
  lifecycle: TripHomeLifecycle,
  now: number,
  localOnly: boolean,
) {
  const recent = (at: number | null) => at !== null && at <= now && at > now - pastRecency;
  const batches = data.jobs
    .map(entry => activityRow(entry, entry.progress, localOnly, now))
    .filter(entry => lifecycle !== "Past" || entry.signal?.priority === 0 || recent(entry.at))
    .sort((a, b) => (a.signal?.priority ?? 2) - (b.signal?.priority ?? 2) ||
      (b.signal?.at ?? 0) - (a.signal?.at ?? 0) ||
      (b.at ?? 0) - (a.at ?? 0) || a.job.batch.batchId.localeCompare(b.job.batch.batchId));
  const docs = mergeDocumentRows(data.core,
    data.originals.map(doc => captureDocumentRow(doc, t("capture.ai.submittedText"))))
    .filter(doc => lifecycle !== "Past" || recent(documentTime(doc)))
    .sort((a, b) => (documentTime(b) ?? 0) - (documentTime(a) ?? 0) ||
      a.id.localeCompare(b.id)).slice(0, 3);
  const signals = batches.flatMap(({ signal }) => signal ? [signal] : []);
  for (const doc of docs) {
    const at = documentTime(doc);
    if (at !== null && at <= now && at + 30 * minute > now)
      signals.push({ priority: 1, at, expiresAt: at + 30 * minute });
  }
  const badge = batches.filter(row => row.signal?.priority === 0).length;
  return { batch: batches[0], docs, signals, badge };
}

export const tripHomeImportRoutes = {
  plans(tripId: string, generation: number, jobId?: string) {
    return { pathname: "/import-plans" as const,
      params: { tripId, origin: "TRIP", originGeneration: String(generation), ...(jobId ? { jobId } : {}) } };
  },
  directory(tripId: string, scope: "ACTIVITY" | "TRIP") {
    return { pathname: "/documents" as const, params: { tripId, scope, fromTripHome: "1" } };
  },
  document(tripId: string, row: DocumentListEntry) {
    return { pathname: "/document-detail" as const,
      params: { tripId, documentId: row.id, origin: row.origin, preview: "1",
        ...(row.captureId ? { captureId: row.captureId } : {}) } };
  },
};

export function useTripHomeImportsWidget({
  tripId, generation, lifecycle, now, refreshKey, localOnly = false,
}: {
  tripId: string | null;
  generation: number;
  lifecycle: TripHomeLifecycle | null;
  now: number;
  refreshKey: number;
  localOnly?: boolean;
}): TripHomeWidget | null | undefined {
  useUiLocale();
  const navigation = useNavigation();
  const key = tripId && lifecycle ? JSON.stringify([tripId, generation, localOnly]) : null;
  const currentKey = useRef(key);
  const [state, setState] = useState<{ key: string; data: TripHomeImportRead | null }>();
  const [activityRevision, refreshActivity] = useState(0);
  useLayoutEffect(() => {
    currentKey.current = key;
    return () => { currentKey.current = null; };
  }, [key]);
  const accountId = state?.key === key ? state.data?.accountId : undefined;
  useEffect(() => {
    if (!key) return;
    const stopObservations = subscribeRetainedImportActivity(event => {
      if ((!accountId || event.accountId === accountId) && event.tripId === tripId && event.generation === generation)
        refreshActivity(value => value + 1);
    });
    const stopProcessing = subscribeCaptureProcessingActivity((changed) => {
      if (changed === accountId) refreshActivity(value => value + 1);
    });
    const stopSync = subscribeLedgerOperationalSyncCompletion(event => {
      if (event.accountId === accountId && event.generation === generation &&
          tripId && event.journeyIds.includes(tripId)) refreshActivity(value => value + 1);
    });
    return () => { stopProcessing(); stopObservations(); stopSync(); };
  }, [key, accountId, generation, tripId]);
  useEffect(() => {
    if (!key || !tripId) return;
    let canceled = false;
    const current = () => !canceled && currentKey.current === key && generation === getAccountGeneration();
    void readTripHomeImports(tripId, generation, localOnly, current).then(data => {
      if (current()) setState({ key, data });
    }).catch(() => {
      if (current()) setState({ key, data: null });
    });
    return () => { canceled = true; };
  }, [key, tripId, generation, localOnly, refreshKey, activityRevision]);

  if (!tripId || !lifecycle || !key || generation !== getAccountGeneration()) return null;
  if (state?.key !== key) return undefined;
  if (!state.data) return null;
  const { batch, docs, signals, badge } = projectTripHomeImports(state.data, lifecycle, now, localOnly);
  if (!batch && !docs.length) return null;
  const open = (route: ReturnType<(typeof tripHomeImportRoutes)[keyof typeof tripHomeImportRoutes]>) => {
    if (navigation.isFocused() && currentKey.current === key && generation === getAccountGeneration()) router.push(route);
  };
  return {
    id: "imports",
    title: t("tripHome.imports.tab"),
    content: (
      <ImportsWidgetContent
        batch={batch}
        docs={docs}
        hasHistory={state.data.jobs.length > 0}
        onBatch={(jobId) => open(tripHomeImportRoutes.plans(tripId, generation, jobId))}
        onDocument={(row) => open(tripHomeImportRoutes.document(tripId, row))}
        onImport={() => open(tripHomeImportRoutes.plans(tripId, generation))}
        onHistory={() => open(tripHomeImportRoutes.directory(tripId, "ACTIVITY"))}
        onViewAll={localOnly ? undefined : () => open(tripHomeImportRoutes.directory(tripId, "TRIP"))}
      />
    ),
    ...(badge ? { badge } : {}),
    signals,
  };
}

function ImportsWidgetContent({
  batch, docs, hasHistory, onBatch, onDocument, onImport, onHistory, onViewAll,
}: Pick<ReturnType<typeof projectTripHomeImports>, "batch" | "docs"> & {
  hasHistory: boolean;
  onBatch(jobId: string): void;
  onDocument(row: DocumentListEntry): void;
  onImport(): void;
  onHistory(): void;
  onViewAll?: () => void;
}) {
  const colors = useUiTheme();
  return (
    <View style={{ gap: visual.space.card }}>
      <View style={{ flexDirection: "row", gap: visual.space.heading, alignItems: "center" }}>
        <AppIcon name="doc.badge.plus" color={colors.accent} />
        <UiText accessibilityRole="header" style={{ ...visual.type.section, color: colors.textPrimary, flexShrink: 1 }}>
          {t("tripHome.imports.title")}
        </UiText>
      </View>
      {batch ? <FeaturedImport batch={batch} onPress={() => onBatch(batch.job.batch.jobId)} /> : null}
      {docs.length > 0 ? (
        <View>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 4 }}>
            <UiText accessibilityRole="header" style={{ ...visual.type.row, color: colors.textPrimary, flexShrink: 1 }}>
              {t("tripHome.imports.recentDocuments")}
            </UiText>
            {onViewAll ? <UiButton size="compact" variant="text" label={t("ui.viewAll")} onPress={onViewAll} /> : null}
          </View>
          {docs.map((row, index) => {
            const at = documentTime(row);
            return (
              <ImportDocumentRow key={`${row.origin}:${row.id}`}
                title={coreDocumentDisplayTitle(row, t("capture.ai.submittedText"))}
                mediaType={row.mediaType}
                subtitle={at === null ? "" : formatImportTime(at)}
                linkCount={row.linkedItemCount}
                separated={index > 0}
                onPress={() => onDocument(row)}
              />
            );
          })}
        </View>
      ) : null}
      <View style={{ flexDirection: "row", gap: visual.space.heading }}>
        <View style={{ flex: 1 }}>
          <UiButton size="compact" label={t("tripHome.preparation.more")} onPress={onImport}
            icon={<AppIcon name="plus" size={14} color={colors.onAccent} />} />
        </View>
        {hasHistory ? (
          <View style={{ flex: 1 }}>
            <UiButton size="compact" variant="outline" label={t("tripHome.imports.shortHistory")}
              accessibilityLabel={t("tripHome.imports.history")} onPress={onHistory}
              icon={<AppIcon name="clock.arrow.circlepath" size={14} color={colors.accent} />} />
          </View>
        ) : null}
      </View>
    </View>
  );
}

function FeaturedImport({ batch, onPress }: {
  batch: NonNullable<ReturnType<typeof projectTripHomeImports>["batch"]>;
  onPress(): void;
}) {
  const colors = useUiTheme();
  const status = importStatusPresentation(batch.state, {
    added: batch.savedCount, review: batch.reviewableCount, failed: batch.failed, compact: true,
  });
  const { foreground, background } = useImportStatusColors(status.tone);
  const metadata = [
    t("capture.importStatus.materials", { count: formatUiNumber(batch.job.batch.inputs.length) }),
    status.state === "partial" && batch.savedCount ? t("tripHome.imports.savedCount", { count: formatUiNumber(batch.savedCount) }) : null,
    batch.at === null ? null : formatImportTime(batch.at),
  ].filter(Boolean).join(" · ");
  const next = batch.state === "review" ? "capture.results.reviewPlans"
    : batch.state === "confirmation" ? "capture.importStatus.reviewBeforeAdding"
    : batch.state === "uncertain" || batch.state === "saveUnconfirmed" || batch.state === "checkingSave" || batch.state === "attention"
      ? "capture.importStatus.check" : null;
  return (
    <Pressable accessibilityRole="button" onPress={onPress}
      style={{ padding: visual.space.card, gap: visual.space.heading, backgroundColor: background, borderRadius: visual.radius.card }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: visual.space.heading }}>
        <ImportStatusIcon status={status} />
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <UiText style={{ ...visual.type.row, color: foreground }}>{status.title}</UiText>
          <UiText style={{ ...visual.type.feedNote, color: colors.textSecondary }}>{metadata}</UiText>
        </View>
        <AppIcon name="chevron.right" size={12} color={foreground} />
      </View>
      {next ? <UiText style={{ ...visual.type.action, color: foreground }}>{t(next)}</UiText> : null}
    </Pressable>
  );
}
