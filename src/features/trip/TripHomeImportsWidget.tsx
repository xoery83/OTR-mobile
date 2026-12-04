import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { View } from "react-native";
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
  documentFormat,
  documentFormatLabel,
  mergeDocumentRows,
  type DocumentListEntry,
} from "@/features/documents/documentListPresentation";
import type { TripHomeWidget } from "./TripHomeWidgetHost";
import type { TripHomeLifecycle, TripHomeWidgetSignal } from "./tripHomeWidgetOrder";
import { UiButton, UiSection, UiText } from "@/ui/controls";
import { UiFormRow } from "@/ui/forms";
import { formatUiDate, formatUiNumber, t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useUiTheme } from "@/ui/theme";
import { visual } from "@/ui/visual";
import { AppIcon } from "@/components/AppIcon";

const minute = 60_000;
const pastRecency = 7 * 24 * 60 * minute;
const stateLabel = {
  analyzing: "capture.activityStatus.analyzing",
  review: "tripHome.imports.reviewReady",
  complete: "tripHome.imports.imported",
  attention: "capture.activityStatus.attention",
  uncertain: "capture.activityStatus.uncertain",
  waiting: "capture.activityStatus.waiting",
  checking: "capture.activityStatus.checking",
  applying: "capture.activityStatus.applying",
  association: "capture.activityStatus.association",
  local: "capture.activityStatus.local",
} as const;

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
  let state: keyof typeof stateLabel | "empty";
  if (canRecover || progress?.failedCount) state = "attention";
  else if (progress?.state === "attention" || progress?.state === "confirmation")
    state = progress.reviewableCount ? "review" : "checking";
  else if (progress) state = progress.state;
  else if (submission?.analysisTask?.state === "PROCESSING") state = "analyzing";
  else if (submission?.analysisTask || (!localOnly && job.allInputsAccepted)) state = "uncertain";
  else state = job.allInputsAccepted ? "local" : "waiting";

  const submittedAt = time(job.batch.createdAt);
  const at = state === "complete" ? time(progress?.updatedAt) ?? submittedAt : submittedAt;
  const urgent = state === "review" || (state === "attention" && canRecover);
  const priorityAt = state === "complete" ? time(progress?.updatedAt)
    : submittedAt;
  const expiresAt = priorityAt === null ? null
    : priorityAt + (state === "analyzing" ? 10 : 30) * minute;
  const signal: TripHomeWidgetSignal | undefined = urgent
    ? { priority: 0, at: at === null || at > now ? null : at }
    : priorityAt !== null && priorityAt <= now && expiresAt !== null && expiresAt > now
      ? { priority: 1, at: priorityAt, expiresAt }
      : undefined;
  return { job, at, state, signal, candidateCount: progress?.candidateCount,
    reviewableCount: progress?.reviewableCount, savedCount: progress?.resultCount };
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
      params: { tripId, documentId: row.id, origin: row.origin,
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
  const colors = useUiTheme();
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
      <View style={{ gap: visual.space.card }}>
        <UiText accessibilityRole="header" style={{ ...visual.type.section, color: colors.textPrimary }}>
          {t("tripHome.imports.title")}
        </UiText>
        {batch ? (
          <UiSection title={t("tripHome.imports.status")}>
            <UiFormRow
              stacked
              label={batch.state === "empty" ? t("capture.activityStatus.empty") : t(stateLabel[batch.state])}
              leading={<AppIcon name={batch.state === "complete" ? "checkmark.circle" :
                batch.state === "attention" || batch.state === "review" ? "exclamationmark.circle" : "clock"}
                color={batch.signal ? colors.accent : colors.textSecondary} />}
              value={[
                t("tripHome.imports.materialCount", { count: formatUiNumber(batch.job.batch.inputs.length) }),
                batch.savedCount && batch.savedCount > 0
                  ? t("tripHome.imports.savedCount", { count: formatUiNumber(batch.savedCount) })
                  : null,
                batch.state === "review" && batch.reviewableCount
                  ? t("tripHome.imports.reviewableCount", { count: formatUiNumber(batch.reviewableCount) })
                  : !batch.savedCount && batch.candidateCount && batch.candidateCount > 0
                    ? t("tripHome.imports.recognizedCount", { count: formatUiNumber(batch.candidateCount) })
                    : null,
                batch.at === null ? null : formatUiDate(new Date(batch.at), { dateStyle: "medium", timeStyle: "short" }),
              ].filter(Boolean).join("\n")}
              onPress={() => open(tripHomeImportRoutes.plans(tripId, generation, batch.job.batch.jobId))}
            />
          </UiSection>
        ) : null}
        {docs.length ? (
          <UiSection title={t("tripHome.imports.recentDocuments")}>
            {docs.map(row => {
              const at = documentTime(row);
              const format = documentFormat(row);
              const type = t(documentFormatLabel[format]);
              const when = at === null ? "" : formatUiDate(new Date(at), { dateStyle: "medium", timeStyle: "short" });
              const relation = row.linkedItemCount === undefined ? null
                : row.linkedItemCount === 0 ? t("documents.unlinkedFilter")
                : t("tripHome.imports.itemCount", { count: formatUiNumber(row.linkedItemCount) });
              return (
                <UiFormRow
                  key={`${row.origin}:${row.id}`}
                  stacked
                  leading={<AppIcon name={format === "IMAGE" ? "photo" :
                    format === "PDF" || format === "TEXT" ? "doc.text" : "doc"}
                    color={colors.textSecondary} />}
                  label={coreDocumentDisplayTitle(row, t("capture.ai.submittedText"))}
                  value={when && relation ? t("tripHome.imports.documentMetaLinked", { type, time: when, relation })
                    : when ? t("tripHome.imports.documentMeta", { type, time: when })
                    : [type, relation].filter(Boolean).join("\n")}
                  onPress={() => open(tripHomeImportRoutes.document(tripId, row))}
                />
              );
            })}
          </UiSection>
        ) : null}
        <UiButton variant="text" label={t("tripHome.preparation.more")}
          onPress={() => open(tripHomeImportRoutes.plans(tripId, generation))} />
        <UiButton variant="text" label={t("tripHome.imports.history")}
          onPress={() => open(tripHomeImportRoutes.directory(tripId, "ACTIVITY"))} />
        {!localOnly ? <UiButton variant="text" label={t("tripHome.imports.viewDocuments")}
          onPress={() => open(tripHomeImportRoutes.directory(tripId, "TRIP"))} /> : null}
      </View>
    ),
    ...(badge ? { badge } : {}),
    signals,
  };
}
