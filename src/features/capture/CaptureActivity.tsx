import { ImportActivityList, type ActivityDirectory } from "./ImportActivityList";
import type { V3ActivityProgress } from "@/data/operations/universalActivityReader";
import type { UniversalTaskActivity } from "@/data/api/universalImportContracts";
import { CaptureCustodyDevAction } from "./CaptureCustodyDevAction";
import { useEffect, useRef, useState } from "react";
import { ScrollView, StyleSheet } from "react-native";
import {
  captureProcessingSummary,
  captureLocalInterpretationSummary,
  projectCaptureActivity,
} from "@/domain/capture/captureActivityProjection";
import type { CaptureJobReadModel } from "@/domain/capture/captureSubmission";
import type { AccountScope } from "@/data/auth/accountRequestContext";
import { UiButton, UiSection, UiText as Text } from "@/ui/controls";
import { formatUiDate, t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";
import { subscribeCaptureProcessingActivity } from "@/data/operations/captureProcessingActivity";

export const captureActivityTime = (at: string) =>
  formatUiDate(new Date(at), {
    // ui-foundation-exception: string -- Intl dateStyle, not visible copy
    dateStyle: "medium",
    // ui-foundation-exception: string -- Intl timeStyle includes stored seconds
    timeStyle: "medium",
  });

export function captureJobTitle(job: CaptureJobReadModel) {
  const count = job.allInputsAccepted
    ? job.counts.accepted
    : job.counts.failed + job.counts.pending;
  return t(
    job.allInputsAccepted
      ? count === 1
        ? "capture.savedOne"
        : "capture.savedOther"
      : count === 1
        ? "capture.unsavedOne"
        : "capture.unsavedOther",
    { count },
  );
}

const pageSize = 20;
// Account admission/focus belongs to the host. Experience may mount this same seam.
export function CaptureActivity({
  isCurrent,
  onOpenJob,
  onReturn,
  onHide,
  expectedAccountId,
  localScope,
  directory,
  focused = true,
}: {
  isCurrent: () => boolean;
  onOpenJob: (jobId: string) => void;
  onReturn: () => void;
  onHide: () => void;
  expectedAccountId?: string;
  localScope?: AccountScope;
  directory?: ActivityDirectory;
  focused?: boolean;
}) {
  const [taskActivities, setTaskActivities] = useState<
    Record<string, UniversalTaskActivity>
  >({});
  const [v3Activities, setV3Activities] = useState<Record<string, V3ActivityProgress>>(
    {},
  );
  const [jobs, setJobs] = useState<CaptureJobReadModel[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const inventory = useRef(jobs);
  const epoch = useRef(0);
  const active = useRef(false);
  const running = useRef(false);
  const pendingActivityRefresh = useRef(false);
  const refresh = useRef<() => void>(() => undefined);
  const load = async (older = false, activityChanged = false) => {
    if (
      !active.current ||
      !isCurrent() ||
      (!activityChanged && jobs !== inventory.current)
    )
      return;
    if (running.current) {
      if (activityChanged) pendingActivityRefresh.current = true;
      return;
    }
    pendingActivityRefresh.current = false;
    running.current = true;
    const request = ++epoch.current;
    const current = () => active.current && request === epoch.current && isCurrent();
    setLoading(true);
    setError(false);
    try {
      const api = await import("@/data/operations/defaultCaptureSubmission");
      if (!current()) return;
      // Refresh only the already-loaded directory depth; returning must not discard older pages.
      const depth =
        !older && directory ? Math.max(pageSize, inventory.current.length) : pageSize;
      const page: CaptureJobReadModel[] = [];
      let last = older ? jobs.at(-1)?.batch : undefined;
      while (page.length < depth) {
        const limit = Math.min(100, depth - page.length);
        const options = {
          limit,
          before: last ? { createdAt: last.createdAt, batchId: last.batchId } : undefined,
        };
        const rows = localScope
          ? await api.listDefaultCaptureJobs(options, localScope)
          : await api.listDefaultCaptureJobs(options);
        if (!current()) return;
        page.push(...rows);
        if (rows.length < limit) break;
        last = rows.at(-1)?.batch;
      }
      if (!current()) return;
      const next = older ? [...jobs, ...page] : page;
      inventory.current = next;
      setJobs(next);
      if (!localScope) void import("@/data/operations/universalActivityReader")
        .then(async (reader) => {
          if (!current()) return;
          const v3Observations: Record<string, V3ActivityProgress> = {};
          const observations = await reader.readDefaultUniversalActivities(
            next,
            current,
            (batchId, activity) => {
              if (current())
                setTaskActivities((previous) => ({ ...previous, [batchId]: activity }));
            },
            undefined,
            (batchId, progress) => {
              if (!current()) return;
              v3Observations[batchId] = progress;
              setV3Activities((previous) =>
                progress.state === "checking" && previous[batchId]
                  ? previous
                  : { ...previous, [batchId]: progress },
              );
            },
          );
          if (current()) {
            setTaskActivities(observations);
            setV3Activities(v3Observations);
          }
        })
        .catch(() => {});
      setHasMore(page.length === depth);
    } catch {
      if (current()) setError(true);
    } finally {
      if (request === epoch.current) {
        running.current = false;
        const refreshAfterRead = pendingActivityRefresh.current;
        pendingActivityRefresh.current = false;
        if (current()) {
          setLoading(false);
          // A settled Capture change must survive the read it overlapped; never dispatch work here.
          if (refreshAfterRead) void load(false, true);
        }
      }
    }
  };
  useEffect(() => {
    refresh.current = () => void load(false, true);
  });
  useEffect(() => {
    if (!focused) return;
    active.current = true;
    const unsubscribe = subscribeCaptureProcessingActivity((accountId) => {
      if (!expectedAccountId || accountId === expectedAccountId) refresh.current();
    });
    const requests = epoch;
    const setup = ++requests.current;
    void Promise.resolve().then(() => {
      if (active.current && setup === requests.current) void load();
    });
    return () => {
      active.current = false;
      ++requests.current;
      running.current = false;
      pendingActivityRefresh.current = false;
      unsubscribe();
    };
    // Host remounts on Account/context/focus changes; locale and theme keep the list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focused]);
  return (
    <CaptureActivityList
      directory={directory}
      isCurrent={() => active.current && isCurrent()}
      expectedAccountId={expectedAccountId}
      localOnly={Boolean(localScope)}
      v3Activities={localScope ? undefined : v3Activities}
      taskActivities={localScope ? undefined : taskActivities}
      jobs={jobs}
      loading={loading}
      error={error}
      hasMore={hasMore}
      onRefresh={() => void load()}
      onMore={() => void load(true)}
      onOpenJob={(id) => {
        if (active.current && isCurrent()) onOpenJob(id);
      }}
      onReturn={onReturn}
      onHide={onHide}
    />
  );
}

export function CaptureActivityList({
  directory,
  taskActivities = {},
  v3Activities = {},
  jobs,
  loading,
  error,
  hasMore,
  onRefresh,
  onMore,
  onOpenJob,
  onReturn,
  onHide,
  expectedAccountId,
  localOnly = false,
  isCurrent = () => false,
}: {
  directory?: ActivityDirectory;
  isCurrent?: () => boolean;
  taskActivities?: Readonly<Record<string, UniversalTaskActivity>>;
  v3Activities?: Readonly<Record<string, V3ActivityProgress>>;
  jobs: readonly CaptureJobReadModel[];
  loading: boolean;
  error: boolean;
  hasMore: boolean;
  onRefresh: () => void;
  onMore: () => void;
  onOpenJob: (jobId: string) => void;
  onReturn: () => void;
  onHide: () => void;
  expectedAccountId?: string;
  localOnly?: boolean;
}) {
  useUiLocale();
  const styles = useThemedStyles(createStyles);
  const visibleJobs = expectedAccountId
    ? jobs.filter((job) => {
        try {
          projectCaptureActivity(job, expectedAccountId);
          return true;
        } catch {
          return false;
        }
      })
    : jobs;
  const scopedError = error || visibleJobs.length !== jobs.length;
  if (directory)
    return (
      <ImportActivityList
        jobs={visibleJobs}
        v3={v3Activities}
        tasks={taskActivities}
        directory={directory}
        loading={loading}
        error={scopedError}
        hasMore={hasMore}
        onMore={onMore}
        onRefresh={onRefresh}
        onOpen={(id) => {
          if (isCurrent()) onOpenJob(id);
        }}
      />
    );
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      style={expectedAccountId ? styles.sheetBody : styles.body}
      contentContainerStyle={styles.content}
    >
      <UiSection
        title={t(
          expectedAccountId ? "capture.progress.activeImports" : "capture.activity",
        )}
      >
        <Text style={styles.secondary}>
          {t(
            expectedAccountId ? "capture.progress.accountScope" : "capture.activityHint",
          )}
        </Text>
        <UiButton
          label={t("capture.activityRefresh")}
          variant="text"
          disabled={loading}
          onPress={onRefresh}
        />
        {loading ? (
          <Text accessibilityLiveRegion="polite" style={styles.secondary}>
            {t("capture.activityLoading")}
          </Text>
        ) : null}
        {scopedError ? (
          <Text accessibilityRole="alert" style={styles.error}>
            {t("capture.activityError")}
          </Text>
        ) : null}
        {!loading && !scopedError && !visibleJobs.length ? (
          <Text style={styles.secondary}>{t("capture.activityEmpty")}</Text>
        ) : null}
      </UiSection>
      {visibleJobs.map((job) => (
        <UiSection key={job.batch.jobId}>
          <Text accessibilityRole="header" style={styles.title}>
            {expectedAccountId
              ? t("capture.progress.batchTitle", { count: job.counts.selected })
              : captureJobTitle(job)}
          </Text>
          {isCurrent()
            ? job.inputs?.map((input) =>
                input.originalFilename ? (
                  <Text key={input.id} style={styles.secondary}>
                    {input.originalFilename}
                  </Text>
                ) : null,
              )
            : null}
          <Text style={styles.secondary}>{captureActivityTime(job.batch.createdAt)}</Text>
          {!job.allInputsAccepted ? (
            <Text style={styles.secondary}>
              {t(
                expectedAccountId && (loading || scopedError)
                  ? "capture.progress.recordedCounts"
                  : "capture.counts",
                job.counts,
              )}
            </Text>
          ) : null}
          {job.inputs?.some((item) => item.continuesFromJobId) ? (
            <Text style={styles.secondary}>{t("capture.continuedSelection")}</Text>
          ) : null}
          {isCurrent() && taskActivities[job.batch.batchId] ? (
            <Text style={styles.secondary}>
              {t(`capture.ai.task.${taskActivities[job.batch.batchId].state}`)}
            </Text>
          ) : null}
          {isCurrent() && v3Activities[job.batch.batchId] ? (
            <Text style={styles.secondary} accessibilityLiveRegion="polite">
              {t(`capture.activityStatus.${v3Activities[job.batch.batchId].state}`)}
            </Text>
          ) : null}
          {process.env.EXPO_PUBLIC_OTR_UNIVERSAL_LOCAL_FIRST_ENABLED !== "true" &&
          captureProcessingSummary(job) ? (
            <Text style={styles.secondary}>
              {t(`capture.processing.${captureProcessingSummary(job)!}`)}
            </Text>
          ) : null}
          {process.env.EXPO_PUBLIC_OTR_UNIVERSAL_LOCAL_FIRST_ENABLED !== "true" &&
          captureLocalInterpretationSummary(job) ? (
            <Text style={styles.secondary}>
              {t(`capture.processing.${captureLocalInterpretationSummary(job)!}`)}
            </Text>
          ) : null}
          {process.env.EXPO_PUBLIC_OTR_UNIVERSAL_LOCAL_FIRST_ENABLED !== "true" &&
          job.allInputsAccepted &&
          job.inputs?.every((item) =>
            job.processingEvents?.some(
              (event) => event.inputId === item.id && event.state === "INPUT_VALIDATED",
            ),
          ) &&
          !job.localInterpretationEvents?.length ? (
            <Text style={styles.secondary}>
              {t("capture.processing.waitingInterpreter")}
            </Text>
          ) : null}
          <UiButton
            label={t("capture.jobView", {
              summary: expectedAccountId
                ? t("capture.progress.batchTitle", {
                    count: job.counts.selected,
                  })
                : captureJobTitle(job),
            })}
            variant="secondary"
            disabled={!job.availableActions.canReopen}
            onPress={() => onOpenJob(job.batch.jobId)}
          />
          {!localOnly ? <CaptureCustodyDevAction job={job} isCurrent={isCurrent} /> : null}
        </UiSection>
      ))}
      {hasMore ? (
        <UiButton
          label={t("capture.activityMore")}
          variant="secondary"
          disabled={loading}
          onPress={onMore}
        />
      ) : null}
      <UiButton
        label={t("capture.activityReturn")}
        variant="secondary"
        onPress={onReturn}
      />
      <UiButton label={t("capture.hide")} variant="text" onPress={onHide} />
    </ScrollView>
  );
}
const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    body: { flex: 1, backgroundColor: colors.background },
    // The Composer measures intrinsic content under its existing cap; flex:1 collapses an unbounded child.
    sheetBody: {
      flexGrow: 0,
      flexShrink: 1,
      backgroundColor: colors.background,
    },
    content: { padding: visual.space.page, gap: visual.space.card },
    title: { color: colors.textPrimary, ...visual.type.row },
    secondary: { color: colors.textSecondary, ...visual.type.meta },
    error: { color: colors.destructive, ...visual.type.row },
  });
