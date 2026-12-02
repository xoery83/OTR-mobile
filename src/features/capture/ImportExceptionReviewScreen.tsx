import { SheetRoutePanel } from "@/components/SheetRoutePanel";
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  AppState,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Stack, useLocalSearchParams } from "expo-router";
import { usePreventRemove } from "expo-router/react-navigation";
import { NavigationContextTitle } from "@/components/navigationChrome";
import { AppIcon } from "@/components/AppIcon";
import { UiButton, UiText } from "@/ui/controls";
import { UiChoiceChip, UiDatePicker, UiTextInput } from "@/ui/forms";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";
import { reopenDefaultCaptureJob } from "@/data/operations/defaultCaptureSubmission";

import { requireAdoptedUserId } from "@/data/auth/authRepository";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import {
  applyUniversalV3Batch,
  readUniversalV3ReviewExecution,
  completeUniversalV3RequiredFields,
  openUniversalV3Review,
  universalV3MissingFields,
  universalV3ReviewFields,
  universalV3ReviewStatus,
  type V3AdmissionRow,
  type UniversalV3Decision,
  universalV3NewDecision,
  universalV3LinkDecision,
} from "@/data/operations/universalV3Review";
import {
  readV3UnknownCandidates,
  type V3SaveObservation,
} from "@/data/operations/universalV3Activity";
import {
  readImportSubmission,
  updateImportSubmission,
  type ImportSubmission,
} from "@/data/repositories/importSubmissionRepository";
import { suggestChineseActivityDate } from "@/domain/capture/importShortDate";
import { verifyUtf8TextFile } from "@/domain/capture/utf8TextFile";
import { localImportDocumentId } from "@/domain/trip/universalImportIdentity";
import type { CaptureJobReadModel } from "@/domain/capture/captureSubmission";
import { manualItineraryTypes } from "@/features/day-feed/manualItineraryTypes";
import { ImportReviewDraftContext } from "./importReviewDraft";
import { captureActivityTime } from "./CaptureActivity";

type Owner = Awaited<ReturnType<typeof openUniversalV3Review>>;
type Candidate = V3AdmissionRow["candidate"];
export function ImportExceptionReviewScreen({
  hosted = false,
  onHostedBack,
  requiredGeneration,
  draftKey,
}: {
  hosted?: boolean;
  onHostedBack?(): void;
  requiredGeneration?: string;
  draftKey?: string;
} = {}) {
  useUiLocale();
  const { jobId } = useLocalSearchParams<{ jobId?: string }>();
  const [model, setModel] = useState<CaptureJobReadModel>();
  const [recognized, setRecognized] = useState<Candidate[]>([]);
  const [dateSuggestion, setDateSuggestion] = useState<{ id: string; date: string }>();
  const [owner, setOwner] = useState<Owner>();
  const [rows, setRows] = useState<V3AdmissionRow[]>([]);
  const [intent, setIntent] = useState<ImportSubmission | null>(null);
  const [statuses, setStatuses] = useState<Record<string, V3SaveObservation>>({});
  const [unavailable, setUnavailable] = useState(false);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [persisting, setPersisting] = useState(false);
  usePreventRemove(Boolean(draftKey) && persisting, () => {});
  const alive = useRef(true);
  const confirmingBatch = useRef(false);
  const [adding, setAdding] = useState(false);
  const [generation] = useState(getAccountGeneration);
  const generationMatches = requiredGeneration === undefined || requiredGeneration === String(generation);
  const current = useCallback(
    () => generationMatches && alive.current && generation === getAccountGeneration(),
    [generationMatches, generation],
  );
  useEffect(() => {
    alive.current = true;
    let active = true,
      running = false,
      timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      if (!active || !current() || running || AppState.currentState !== "active") return;
      running = true;
      try {
        if (!jobId) throw Error("IMPORT_REVIEW_CONTEXT");
        const batch = await reopenDefaultCaptureJob(jobId);
        if (!active || !current()) return;
        if (!batch) {
          setUnavailable(true);
          return;
        }
        const [state, submission] = await Promise.all([
          readUniversalV3ReviewExecution(batch),
          readImportSubmission(batch),
        ]);
        if (!active || !current()) return;
        if (state?.state !== "REVIEW_READY") throw Error("IMPORT_REVIEW_NOT_READY");
        setModel(batch);
        setRecognized(state.candidates);
        setUnavailable(false);
        void readShortDateSuggestion(batch, state.candidates).then((suggestion) => {
          if (active && current()) setDateSuggestion(suggestion);
        }).catch(() => {});

        const review = await openUniversalV3Review(
          batch,
          submission ? "IMPORT" : "MANUAL",
        );
        const plan = review.batch(state.candidates, submission?.version === 2 ? "CANDIDATE" : undefined);
        const unknown = await readV3UnknownCandidates(
          batch,
          plan.flatMap((row) => row.members),
        );
        const observations = await applyUniversalV3Batch(
          batch,
          review,
          plan,
          submission,
          unknown,
          { readOnly: true },
        );
        if (!active || !current()) return;
        setModel(batch);
        setOwner(review);
        setRows(plan);
        setIntent(submission);
        setStatuses(observations);
        setUnavailable(false);
        // Decision saved is not Review resolved. Continue only original-ID observation.
        if (
          submission?.confirmed && plan.some(
            (row) =>
              observations[row.candidate.candidateId] !== "VERIFIED" &&
              submission?.resolutions[row.candidate.candidateId],
          )
        )
          timer = setTimeout(() => void load(), 5000);
      } catch {
        if (active && current()) {
          setUnavailable(true);
          timer = setTimeout(() => void load(), 5000);
        }
      } finally {
        running = false;
      }
    };
    void load();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        clearTimeout(timer);
        void load();
      }
    });
    return () => {
      active = false;
      alive.current = false;
      clearTimeout(timer);
      subscription.remove();
    };
  }, [jobId, refreshVersion, current]);
  const confirm = async (
    candidate: Candidate,
    decision: UniversalV3Decision,
    manual: boolean,
    durable: () => void,
  ) => {
    if (!model || !owner || !current()) return;
    const id = candidate.candidateId;
    let saved = false;
    let confirmed = false;
    setPersisting(true);
    try {
      const record = await updateImportSubmission(model, (prior) => ({
        ...prior,
        resolutions: {
          ...prior.resolutions,
          [id]: {
            candidate,
            decision: decision as Exclude<UniversalV3Decision, { action: "UPDATE" }>,
            ...(manual ? { manual: true } : {}),
          },
        },
      }));
      saved = true;
      confirmed = record.confirmed;
      if (!current()) return;
      setIntent(record);
      setUnavailable(false);
      durable();
      setPersisting(false);
      if (record.confirmed) {
        const row = rows.find(({ candidate }) => candidate.candidateId === id);
        if (!row) throw Error("IMPORT_REVIEW_CONTEXT");
        const unknown = await readV3UnknownCandidates(model, row.members);
        if (!current()) return;
        const status = unknown.size
          ? "OUTCOME_UNKNOWN"
          : manual
            ? await owner.confirm(candidate, decision, true)
            : await owner.confirm(candidate, decision);
        if (current()) setStatuses((previous) => ({ ...previous, [id]: status }));
      }
    } catch {
      if (current()) setUnavailable(true);
      if (!saved) throw Error("IMPORT_DECISION_NOT_SAVED");
    } finally {
      if (current()) {
        if (!saved) setPersisting(false);
        if (confirmed) setRefreshVersion((v) => v + 1);
      }
    }
  };
  const addPlans = async () => {
    if (!model || !owner || !intent || intent.confirmed || !current() || confirmingBatch.current)
      return;
    confirmingBatch.current = true;
    setAdding(true);
    setPersisting(true);
    setUnavailable(false);
    let confirmed = false;
    try {
      const unknown = await readV3UnknownCandidates(model, rows.flatMap((row) => row.members));
      if (!current()) return;
      const record = await updateImportSubmission(model, (prior) => {
        if (!current()) throw Error("IMPORT_REVIEW_CONTEXT");
        return { ...prior, confirmed: true };
      });
      confirmed = true;
      if (!current()) return;
      setIntent(record);
      setPersisting(false);
      const observations = await applyUniversalV3Batch(model, owner, rows, record, unknown);
      if (current()) setStatuses(observations);
    } catch {
      if (current()) setUnavailable(true);
    } finally {
      confirmingBatch.current = false;
      if (current()) {
        setPersisting(false);
        setAdding(false);
        if (confirmed) setRefreshVersion((value) => value + 1);
      }
    }
  };
  const content = (
      <ImportExceptionReviewContent
        model={model}
        recognized={recognized}
        dateSuggestion={dateSuggestion}
        draftKey={draftKey}
        owner={owner}
        rows={rows}
        statuses={statuses}
        intent={intent}
        unavailable={unavailable || !generationMatches}
        isCurrent={current}
        onConfirm={confirm}
        onAddPlans={addPlans}
        adding={adding}
      />
  );
  if (hosted) {
    return (
      <SheetRoutePanel title={t("common.review")} onBack={onHostedBack} leadingDisabled={Boolean(draftKey) && persisting} ownsScroll>
        {content}
      </SheetRoutePanel>
    );
  }
  return (
    <>
      <Stack.Screen
        options={{
          headerShown: true,
          headerTransparent: false,
          headerBackVisible: true,
          headerTitle: () => <NavigationContextTitle title={t("common.review")} />,
        }}
      />
      {content}
    </>
  );
}

async function readShortDateSuggestion(model: CaptureJobReadModel, candidates: Candidate[]) {
  const [candidate] = candidates;
  const [input] = model.inputs;
  const tripId = model.batch.context.tripPrior?.id ?? model.assignedTripId;
  const accountId = model.batch.accountId;
  if (
    candidates.length !== 1 || candidate.kind !== "P1" ||
    model.inputs.length !== 1 || input.kind !== "TEXT" ||
    !tripId || !input.contentSha256 || !input.contentByteCount ||
    candidate.documentIds.length !== 1 ||
    candidate.documentIds[0] !== localImportDocumentId(accountId, tripId, input.contentSha256) ||
    !universalV3MissingFields(candidate).some((field) => field.key === "schedule.start.local_date")
  ) return;
  if (await requireAdoptedUserId() !== accountId) return;
  const [{ readLocalTripRepository }, { readImportOriginal }] = await Promise.all([
    import("@/data/auth/localTripAccess"),
    import("@/data/files/importOriginalFileStore"),
  ]);
  const [trip, bytes] = await Promise.all([
    readLocalTripRepository().then((repository) => repository.getTrip(tripId)),
    readImportOriginal(accountId, input.contentSha256, input.contentByteCount),
  ]);
  if (!trip?.startDate || !trip.endDate || !bytes) return;
  const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  const date = suggestChineseActivityDate(text, trip.startDate, trip.endDate);
  if (date) return { id: candidate.candidateId, date };
}

// The normal route and isolated UI checks share this view; no separate Review engine.
export function ImportExceptionReviewContent({
  model,
  recognized = [],
  dateSuggestion,
  draftKey,
  owner,
  rows,
  statuses,
  intent,
  unavailable = false,
  isCurrent,
  onConfirm,
  onAddPlans,
  adding = false,
}: {
  model?: CaptureJobReadModel;
  recognized?: Candidate[];
  dateSuggestion?: { id: string; date: string };
  onAddPlans?(): Promise<void>;
  adding?: boolean;
  draftKey?: string;
  owner?: {
    actions(candidate: Candidate, manual?: boolean): { NEW: boolean };
    targets: Owner["targets"];
  };
  rows: V3AdmissionRow[];
  statuses: Record<string, V3SaveObservation>;
  intent: ImportSubmission | null;
  unavailable?: boolean;
  isCurrent(): boolean;
  onConfirm(
    candidate: Candidate,
    decision: UniversalV3Decision,
    manual: boolean,
    durable: () => void,
  ): Promise<void>;
}) {
  useUiLocale();
  const styles = useThemedStyles(createStyles),
    colors = useUiTheme();
  const drafts = useContext(ImportReviewDraftContext);
  const [retained] = useState(() => draftKey ? drafts?.get(draftKey) : undefined);
  const [expanded, setExpanded] = useState(retained?.expanded);
  const [source, setSource] = useState(retained?.source);
  const [values, setValues] = useState(retained?.values ?? {});
  const [choices, setChoices] = useState(retained?.choices ?? {});
  useLayoutEffect(() => {
    if (draftKey && isCurrent()) drafts?.set(draftKey, { expanded, source, values, choices });
  }, [drafts, draftKey, expanded, source, values, choices, isCurrent]);
  const [calendar, setCalendar] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [originalUnavailable, setOriginalUnavailable] = useState(false);
  const [originalText, setOriginalText] = useState<{ source: string; text: string }>();
  const statusFor = (row: V3AdmissionRow) =>
    universalV3ReviewStatus(
      statuses[row.candidate.candidateId],
      !!intent?.resolutions[row.candidate.candidateId],
      !!intent?.confirmed,
    );
  const exceptions = rows.filter(
    (row) =>
      (row.disposition === "REVIEW" || statusFor(row) === "recheck") &&
      statusFor(row) !== "resolved",
  );
  const resolved = rows.filter(
    (row) => row.disposition === "REVIEW" && statusFor(row) === "resolved",
  ).length;
  const sourceFile = (id: string) =>
    model?.inputs.find(
      (file) =>
        file.contentSha256 &&
        localImportDocumentId(
          model.batch.accountId,
          model.batch.context.tripPrior?.id ?? model.assignedTripId!,
          file.contentSha256,
        ) === id,
    );
  const sourceName = (id: string) =>
    sourceFile(id)?.originalFilename ?? t("capture.admission.textSource");
  const select = (row: V3AdmissionRow) => {
    setExpanded(
      expanded === row.candidate.candidateId ? undefined : row.candidate.candidateId,
    );
    setSource(row.candidate.documentIds[0]);
    setCalendar(undefined);
    setOriginalUnavailable(false);
    setSaveError(false);
  };
  const preview = async () => {
    if (!model || !source || !isCurrent()) return;
    const selectedSource = source;
    setOriginalUnavailable(false);
    const file = sourceFile(source);
    try {
      if (!file?.contentSha256 || !file.contentByteCount)
        throw Error("IMPORT_ORIGINAL_NOT_LOCAL");
      if ((await requireAdoptedUserId()) !== model.batch.accountId || !isCurrent())
        return;
      const { readImportOriginal } = await import("@/data/files/importOriginalFileStore");
      const bytes = await readImportOriginal(
        model.batch.accountId,
        file.contentSha256,
        file.contentByteCount,
      );
      if (!bytes) throw Error("IMPORT_ORIGINAL_NOT_LOCAL");
      if (file.kind === "TEXT" || file.declaredContentType === "text/plain") {
        const text =
          file.kind === "TEXT"
            ? new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes)
            : verifyUtf8TextFile(bytes, file.originalFilename, file.declaredContentType)
                .text;
        if (isCurrent()) setOriginalText({ source: selectedSource, text });
      } else {
        const { previewImportOriginal } = await import("@/native/importOriginalPreview");
        await previewImportOriginal(
          {
            bytes,
            document: {
              sha256: file.contentSha256,
              byteCount: file.contentByteCount,
              originalFilename: file.originalFilename,
            },
          },
          isCurrent,
        );
      }
    } catch {
      if (isCurrent()) setOriginalUnavailable(true);
    }
  };
  return (
    <SafeAreaView edges={["bottom", "left", "right"]} style={styles.screen}>
      <KeyboardAvoidingView
        style={styles.screen}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View style={styles.context}>
          <UiText style={styles.contextTitle}>
            {model?.inputs[0]?.originalFilename ??
              (model?.batch.context.tripPrior
                ? t("capture.review.tripBatch")
                : t("capture.review.batch"))}
          </UiText>
          {model ? (
            <UiText style={styles.meta}>
              {captureActivityTime(model.batch.createdAt)}
            </UiText>
          ) : null}
          {owner ? (
            <UiText style={styles.remaining} accessibilityLiveRegion="polite">
              {t("capture.review.remaining", { count: exceptions.length })}
            </UiText>
          ) : null}
        </View>
        <ScrollView
          style={styles.screen}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
        >
          {!owner && !unavailable ? (
            <UiText style={styles.meta} accessibilityLiveRegion="polite">
              {t(recognized.length ? "capture.review.checkingRecognized" : "capture.jobLoading")}
            </UiText>
          ) : null}
          {!owner ? recognized.map((candidate) => {
            const { title, start, startTime } = universalV3ReviewFields(candidate);
            return <UiText key={candidate.candidateId} style={styles.body}>
              {[title, start, startTime].filter(Boolean).join(" · ")}
            </UiText>;
          }) : null}
          {adding ? (
            <UiText style={styles.meta} accessibilityLiveRegion="polite">
              {t("capture.review.addingPlans")}
            </UiText>
          ) : null}
          {!intent?.confirmed && onAddPlans &&
          exceptions.some((row) => statusFor(row) === "confirmation") ? (
            <UiButton
              label={t("capture.admission.confirmBatch")}
              disabled={busy || adding}
              onPress={() => void onAddPlans()}
            />
          ) : null}
          {unavailable ? (
            <UiText style={styles.meta} accessibilityLiveRegion="polite">
              {t(model ? "capture.review.offlineRead" : "capture.review.batchUnavailable")}
            </UiText>
          ) : null}
          {exceptions.map((row) => {
            const id = row.candidate.candidateId,
              open = expanded === id,
              status = statusFor(row);
            const saved = intent?.resolutions[id];
            const original = row.candidate;
            const candidate = saved?.candidate ?? original;
            const missing = universalV3MissingFields(original);
            const suggested = !saved && dateSuggestion?.id === id ? dateSuggestion.date : undefined;
            const answers = suggested
              ? { "schedule.start.local_date": suggested, ...values[id] }
              : values[id] ?? {};
            let amended = candidate,
              valid = true;
            try {
              amended = completeUniversalV3RequiredFields(original, {
                ...Object.fromEntries(
                  missing.map((field) => [
                    field.key,
                    String(saved?.candidate.fields[field.key] ?? ""),
                  ]),
                ),
                ...answers,
              });
            } catch {
              valid = false;
            }
            const manual =
              !!saved?.manual || Object.values(answers).some((value) => !!value.trim());
            const validNew = valid && owner?.actions(amended, manual).NEW;
            const choice = choices[id] ?? saved?.decision ??
              (suggested ? universalV3NewDecision : undefined);
            const fields = universalV3ReviewFields(amended);
            const family = manualItineraryTypes.find(
              (type) => type.id === candidate.kind,
            );
            const decisionSaved = ["applying", "waiting", "confirmation"].includes(
              status,
            );
            const editable = status === "unanswered" || status === "confirmation";
            const question = t(`capture.review.question.${row.reason ?? "conflict"}`);
            const targets = owner?.targets(candidate) ?? [];
            return (
              <View key={id} style={styles.row}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={[
                    question,
                    fields.title,
                    status === "unanswered"
                      ? t("capture.review.sources", {
                          count: candidate.documentIds.length,
                        })
                      : t(`capture.review.status.${status}`),
                  ]
                    .filter(Boolean)
                    .join(", ")}
                  accessibilityState={{ expanded: open, disabled: busy }}
                  disabled={busy}
                  style={styles.rowHeader}
                  onPress={() => select(row)}
                >
                  <AppIcon
                    name={
                      decisionSaved
                        ? "checkmark.circle.fill"
                        : (family?.icon ?? "doc.text")
                    }
                    size={24}
                    color={decisionSaved ? colors.accent : colors.textSecondary}
                  />
                  <View style={styles.grow}>
                    <UiText style={styles.question}>{question}</UiText>
                    <UiText style={styles.meta}>
                      {fields.title ?? t("capture.unnamed")}
                    </UiText>
                    <UiText
                      style={status === "recheck" ? styles.warning : styles.meta}
                      accessibilityLiveRegion="polite"
                    >
                      {status === "unanswered"
                        ? t("capture.review.sources", {
                            count: candidate.documentIds.length,
                          })
                        : t(`capture.review.status.${status}`)}
                    </UiText>
                  </View>
                  <AppIcon
                    name={open ? "chevron.up" : "chevron.down"}
                    size={13}
                    color={colors.textSecondary}
                  />
                </Pressable>
                {open ? (
                  <View style={styles.expanded}>
                    <UiText style={styles.body}>
                      {t(`capture.admission.${row.reason ?? "conflict"}`)}
                    </UiText>
                    <ScrollView
                      horizontal
                      keyboardShouldPersistTaps="handled"
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={styles.tabs}
                    >
                      {candidate.documentIds.map((documentId) => (
                        <UiChoiceChip
                          compact
                          key={documentId}
                          label={sourceName(documentId)}
                          selected={source === documentId}
                          onPress={() => {
                            setSource(documentId);
                            setOriginalUnavailable(false);
                          }}
                        />
                      ))}
                    </ScrollView>
                    <View style={styles.evidence}>
                      <UiText style={styles.question}>
                        {source ? sourceName(source) : t("capture.admission.textSource")}
                      </UiText>
                      <UiText style={styles.meta}>
                        {t("capture.admission.sourceNote")}
                      </UiText>
                      {originalText && originalText.source === source ? (
                        <UiText selectable style={styles.body}>
                          {originalText.text}
                        </UiText>
                      ) : null}
                      {originalUnavailable ? (
                        <UiText style={styles.meta}>
                          {t("importDocuments.originalUnavailable")}
                        </UiText>
                      ) : null}
                      <UiButton
                        variant="text"
                        label={t("importDocuments.openOriginal")}
                        onPress={() => void preview()}
                      />
                    </View>
                    <UiText style={styles.meta}>
                      {t("capture.review.interpretation")}
                    </UiText>
                    <UiText style={styles.body}>
                      {[
                        fields.title,
                        fields.start,
                        fields.startTime,
                        fields.end,
                        fields.place,
                        fields.endPlace,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </UiText>
                    {editable && suggested && !values[id]?.["schedule.start.local_date"] ? (
                      <UiText style={styles.meta}>{t("capture.review.suggestedDate")}</UiText>
                    ) : null}
                    {editable && missing.length ? (
                      <>
                        {missing.map((field) => (
                          <View key={field.key} style={styles.field}>
                            <UiText style={styles.meta}>{t(field.label)}</UiText>
                            <UiTextInput
                              accessibilityLabel={t(field.label)}
                              value={
                                answers[field.key] ??
                                String(saved?.candidate.fields[field.key] ?? "")
                              }
                              editable={!busy && !adding}
                              placeholder={
                                field.kind === "date"
                                  ? t("capture.review.dateFormat")
                                  : undefined
                              }
                              autoCapitalize={
                                field.kind === "date" ? "none" : "sentences"
                              }
                              onChangeText={(value) => {
                                setValues((prior) => ({
                                  ...prior,
                                  [id]: { ...prior[id], [field.key]: value },
                                }));
                                setChoices((prior) => ({
                                  ...prior,
                                  [id]: universalV3NewDecision,
                                }));
                              }}
                            />
                            {field.kind === "date" ? (
                              <UiButton
                                variant="text"
                                label={t("capture.review.chooseDate")}
                                onPress={() =>
                                  setCalendar(
                                    calendar === field.key ? undefined : field.key,
                                  )
                                }
                              />
                            ) : null}
                            {calendar === field.key ? (
                              <UiDatePicker
                                mode="date"
                                display="inline"
                                value={
                                  new Date(
                                    /^\d{4}-\d{2}-\d{2}$/.test(answers[field.key] ?? "")
                                      ? answers[field.key] + "T12:00:00"
                                      : Date.now(),
                                  )
                                }
                                onChange={(_event, selectedDate) => {
                                  if (selectedDate) {
                                    const value = [
                                      selectedDate.getFullYear(),
                                      String(selectedDate.getMonth() + 1).padStart(
                                        2,
                                        "0",
                                      ),
                                      String(selectedDate.getDate()).padStart(2, "0"),
                                    ].join("-");
                                    setValues((prior) => ({
                                      ...prior,
                                      [id]: { ...prior[id], [field.key]: value },
                                    }));
                                    setChoices((prior) => ({
                                      ...prior,
                                      [id]: universalV3NewDecision,
                                    }));
                                    setCalendar(undefined);
                                  }
                                }}
                              />
                            ) : null}
                          </View>
                        ))}
                        {!valid ? (
                          <UiText style={styles.warning}>
                            {t("capture.review.invalidDate")}
                          </UiText>
                        ) : null}
                        <UiText style={styles.meta}>
                          {t("capture.review.manualFacts")}
                        </UiText>
                      </>
                    ) : null}
                    {editable ? (
                      <>
                        <UiButton
                          variant="secondary"
                          label={t("capture.admission.new")}
                          icon={
                            choice?.action === "NEW" ? (
                              <AppIcon
                                name="checkmark.circle"
                                color={colors.accent}
                                size={20}
                              />
                            ) : undefined
                          }
                          disabled={!validNew || busy}
                          onPress={() =>
                            setChoices((prior) => ({
                              ...prior,
                              [id]: universalV3NewDecision,
                            }))
                          }
                        />
                        {targets.map((target) => (
                          <UiChoiceChip
                            key={target.id}
                            label={t("capture.admission.link", { title: target.title })}
                            selected={
                              choice?.action === "LINK" && choice.itemId === target.id
                            }
                            onPress={() =>
                              setChoices((prior) => ({
                                ...prior,
                                [id]: universalV3LinkDecision(target.id, target.revision),
                              }))
                            }
                          />
                        ))}
                        {choice ? (
                          <UiText style={styles.body}>
                            {t(
                              choice.action === "NEW"
                                ? "capture.admission.willCreate"
                                : "capture.admission.willLink",
                            )}
                          </UiText>
                        ) : null}
                        {saveError ? (
                          <UiText style={styles.warning}>
                            {t("capture.review.notSaved")}
                          </UiText>
                        ) : null}
                        <UiButton
                          label={t(busy ? "capture.review.saving" : intent?.confirmed ? "ui.confirm" : "capture.review.saveDetails")}
                          disabled={
                            busy || adding || !choice || (choice.action === "NEW" && !validNew)
                          }
                          onPress={() => {
                            if (!choice || busy || !isCurrent()) return;
                            setBusy(true);
                            setSaveError(false);
                            void onConfirm(
                              amended,
                              choice,
                              manual && choice.action === "NEW",
                              () => {
                                if (isCurrent()) {
                                  setValues(({ [id]: _saved, ...rest }) => rest);
                                  setChoices(({ [id]: _saved, ...rest }) => rest);
                                  setExpanded(undefined);
                                  setCalendar(undefined);
                                }
                              },
                            )
                              .catch(() => {
                                if (isCurrent()) setSaveError(true);
                              })
                              .finally(() => {
                                if (isCurrent()) setBusy(false);
                              });
                          }}
                        />
                      </>
                    ) : (
                      <UiText style={styles.meta}>
                        {t(`capture.review.status.${status}`)}
                      </UiText>
                    )}
                  </View>
                ) : null}
              </View>
            );
          })}
          {resolved ? (
            <UiText style={styles.meta}>
              {t("capture.review.resolvedCount", { count: resolved })}
            </UiText>
          ) : null}
          {owner && !exceptions.length ? (
            <UiText style={styles.body}>{t("capture.review.none")}</UiText>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background },
    context: {
      padding: visual.space.page,
      gap: visual.space.heading,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.separator,
      backgroundColor: colors.surface,
    },
    contextTitle: { ...visual.type.row, color: colors.textPrimary },
    remaining: { ...visual.type.row, color: colors.textPrimary },
    content: { paddingHorizontal: visual.space.page, paddingBottom: visual.space.page },
    body: { ...visual.type.row, fontWeight: "400", color: colors.textPrimary },
    meta: { ...visual.type.meta, color: colors.textSecondary },
    question: { ...visual.type.row, color: colors.textPrimary },
    warning: { ...visual.type.meta, color: colors.warning },
    row: {
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.separator,
    },
    rowHeader: {
      minHeight: 64,
      flexDirection: "row",
      alignItems: "center",
      gap: visual.space.card,
      paddingVertical: visual.space.card,
    },
    grow: { flex: 1, minWidth: 0 },
    expanded: { gap: visual.space.card, paddingBottom: visual.space.page },
    tabs: { gap: visual.space.heading, alignItems: "center" },
    evidence: {
      gap: visual.space.heading,
      padding: visual.space.card,
      backgroundColor: colors.surface,
    },
    field: { gap: visual.space.heading },
  });
