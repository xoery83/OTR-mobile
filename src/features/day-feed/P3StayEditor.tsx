import { ItineraryItemDeleteFooter } from "./ItineraryItemDelete";
import type { ReactNode } from "react";
import { SheetScrollView } from "@/components/SheetScrollView";
import { HostedManualEditorContext, HostedManualEditorIntent, ManualEditorHeader } from "./ManualEditorHeader";
import { AiAdditionalDrafts } from "./AiAdditionalDrafts";
import { AiDraftReferences, AiFormAction, aiFormEnabled } from "./AiFormAction";
import { planFormPopulation, type FormSuggestion } from "./aiFormPopulation";
import type { ManualFormOriginal } from "@/data/repositories/manualFormDocuments";
import type { ManualDraftSlot } from "./ManualCreateDrafts";
import { retainGuestStayEditor } from "./guestStayEditorLease";
import { ManualEditorPresentation } from "./ManualEditorPresentation";
import { useContext, useEffect, useLayoutEffect, useCallback, useRef, useState } from "react";
import {
  Alert,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { SheetHeader } from "@/components/SheetHeader";
import {
  readLocalTripRepository,
  createDefaultManualStayRepository,
  readLocalTripPrincipal,
  confirmGuestStaySaved,
} from "@/data/auth/localTripAccess";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import {
  manualStayFieldsSchema,
  type ManualStayDraft,
  type ManualStayFields,
  type ManualStayRepository,
} from "@/data/repositories/manualStayRepository";
import { UiButton, UiText as Text } from "@/ui/controls";
import { UiDatePicker, UiFormRow, UiTextInput } from "@/ui/forms";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";
import { TripCalendarRangeField } from "./TripCalendarRangeField";
import { PlanParticipantsField } from "./PlanParticipantsField";
import { P3StayLocationField } from "./P3StayLocationField";
import {
  p3PlaceSelectionDraft,
  currentP3PlaceSelection,
  type P3PlaceSelectionDraft,
} from "./p3PlaceSelectionDraft";

import { createUuid } from "@/domain/localId";
import {
  createP3SourceScanConsumer,
  type P3SourceInterpreter,
} from "./p3SourceSuggestions";
import { P3SyntheticScan } from "./P3SyntheticScan";
import type { StaySuggestionBinding, SyntheticStayResult } from "./p3FormSuggestions";

import { formatLocalClock, useHostedItineraryClock } from "./itineraryClockPicker";

type Opened = { repository: ManualStayRepository; draft: ManualStayDraft };

function TimeField({
  label,
  value,
  defaultTime,
  disabled,
  onChange,
}: {
  label: string;
  value: string | null;
  defaultTime: string;
  disabled: boolean;
  onChange(value: string | null): void;
}) {
  const openHostedClock = useHostedItineraryClock({
    label, disabled,
    apply: selected => onChange(formatLocalClock(selected)),
    clear: () => onChange(null),
  });
  const styles = useThemedStyles(createStyles);
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(new Date());
  return (
    <View style={styles.timeField}>
      <UiFormRow
        stacked
        horizontalInset={0}
        label={label}
        value={value ?? t("tripCreate.notSet")}
        disabled={disabled}
        onPress={() => {
          Keyboard.dismiss();
          const date = new Date();
          const clock = value ?? defaultTime;
          date.setHours(+clock.slice(0, 2), +clock.slice(3, 5), 0, 0);
          if (openHostedClock) {
            openHostedClock(date);
            return;
          }
          setSelected(date);
          setOpen(true);
        }}
      />
      <Modal
        visible={open && !disabled}
        animationType="slide"
        transparent
        presentationStyle="overFullScreen"
        onRequestClose={() => setOpen(false)}
      >
        <SafeAreaProvider style={styles.timeHost}>
          <View style={styles.timeBackdrop}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("common.cancel")}
              style={StyleSheet.absoluteFill}
              onPress={() => setOpen(false)}
            />
            <SafeAreaView edges={["bottom", "left", "right"]} style={styles.timeSheet}>
              <SheetHeader
                category="picker"
                safeTop={false}
                title={label}
                onLeft={() => setOpen(false)}
                onRight={() => {
                  if (!disabled)
                    onChange(
                      formatLocalClock(selected),
                    );
                  setOpen(false);
                }}
                rightDisabled={disabled}
              />
              <ScrollView
                keyboardShouldPersistTaps="handled"
                automaticallyAdjustKeyboardInsets
                keyboardDismissMode="interactive"
                style={styles.timeScroll}
              >
                <UiDatePicker
                  mode="time"
                  display="spinner"
                  value={selected}
                  accessibilityLabel={label}
                  onChange={(_, date) => {
                    if (date) setSelected(date);
                  }}
                />
                <UiButton
                  label={t("tripCreate.clearTime")}
                  variant="text"
                  disabled={disabled}
                  onPress={() => {
                    onChange(null);
                    setOpen(false);
                  }}
                />
              </ScrollView>
            </SafeAreaView>
          </View>
        </SafeAreaProvider>
      </Modal>
    </View>
  );
}

export function P3StayEditor({
  tripId,
  embedded = false,
  registerDismissHandler,
  draftSlot,
  draftFooter,
  draftVisible,
  itemId,
  initialDate,
  tripStartDate,
  tripEndDate,
  opened,
  onClose,
  onSaved,
  onDeleted,
  onChoosePlan,
  onChooseRental,
  onChooseTransport,
  syntheticScan,
  sourceScan,
}: {
  tripId: string;
  embedded?: boolean;
  draftSlot?: ManualDraftSlot;
  draftFooter?: ReactNode;
  draftVisible?: boolean;
  registerDismissHandler?: (handler: () => void) => () => void;
  itemId?: string;
  initialDate?: string | null;
  tripStartDate?: string | null;
  tripEndDate?: string | null;
  opened?: Opened;
  sourceScan?: P3SourceInterpreter;
  syntheticScan?: import("./formScanResponse").FormScanConsumer<SyntheticStayResult>;
  onClose(afterClose?: () => void): void;
  onSaved(itemId: string): void;
  onDeleted?(itemId: string): void;
  onChoosePlan?(): void;
  onChooseRental?(): void;
  onChooseTransport?(): void;
}) {
  useUiLocale();
  const hostedIntent = useContext(HostedManualEditorIntent);
  const FormScroll = useContext(HostedManualEditorContext) ? SheetScrollView : ScrollView;
  // A prop refresh must not replace this Form's retained UNKNOWN intake session.
  const [sourcePort] = useState(() => sourceScan);
  const styles = useThemedStyles(createStyles);
  const generation = getAccountGeneration();
  const alive = useRef(true);
  const formId = useRef(createUuid());
  const formRevision = useRef(0);
  const scanContext = useRef<StaySuggestionBinding | null>(null);
  const closedRef = useRef(false);
  const [source, setSource] = useState<Opened | null>(opened ?? null);
  const sourceRef = useRef<Opened | null>(opened ?? null);
  const [loadedScope, setLoadedScope] = useState<{ key: string; guest: boolean } | null>(
    null,
  );
  const principalScope = useRef<string | null>(null);
  const guestLease = useRef<ReturnType<typeof retainGuestStayEditor> | null>(null);
  const [fields, setFields] = useState<ManualStayFields | null>(
    opened ? structuredClone(opened.draft.fields) : null,
  );
  const scanSourceScope = useRef(
    opened ? JSON.stringify([tripId, itemId ?? null, generation]) : null,
  );
  const fieldsRef = useRef(fields);
  const originals = useRef<ManualFormOriginal[]>([]);
  const touched = useRef(new Set<string>());
  const consumedSuggestion = useRef<FormSuggestion | undefined>(undefined);
  const [additionalSuggestions, setAdditionalSuggestions] = useState<FormSuggestion[]>(
    [],
  );

  useLayoutEffect(() => {
    scanContext.current =
      source &&
      scanSourceScope.current === JSON.stringify([tripId, itemId ?? null, generation])
        ? {
            formId: formId.current,
            tripId,
            itemId: source.draft.itemId,
            generation,
            revision: formRevision.current,
            mode: source.draft.mode,
            itemRevision: source.draft.baseRevision ?? null,
          }
        : null;
  }, [source, tripId, itemId, generation]);
  const locationInputRevision = useRef(0);
  const selectedPlaceDraft = useRef<P3PlaceSelectionDraft | null>(null);
  const initialRef = useRef(opened ? JSON.stringify(opened.draft.fields) : "");
  const busyRef = useRef(false);
  const frozenRef = useRef(false);
  const firstAttemptRef = useRef<ManualStayFields | null>(null);
  const firstPlaceAttemptRef = useRef<P3PlaceSelectionDraft | null>(null);
  const unavailableRef = useRef(false);
  const sourceConsumer = useCallback(
    async (...args: Parameters<ReturnType<typeof createP3SourceScanConsumer>>) => {
      if (!sourcePort) throw Error("FORM_SCAN_UNAVAILABLE");
      return createP3SourceScanConsumer(sourcePort, () =>
        alive.current &&
        !closedRef.current &&
        generation === getAccountGeneration() &&
        !busyRef.current &&
        !frozenRef.current &&
        !unavailableRef.current
          ? scanContext.current
          : null,
      )(...args);
    },
    [sourcePort, generation],
  );
  const [status, setStatus] = useState<"LOADING" | "READY" | "ERROR" | "UNAVAILABLE">(
    "LOADING",
  );
  const [tripRange, setTripRange] = useState({
    start: tripStartDate ?? "",
    end: tripEndDate ?? "",
  });
  useEffect(() => {
    let active = true;
    if (tripStartDate === undefined || tripEndDate === undefined) {
      void readLocalTripRepository()
        .then((repository) => repository.getTrip(tripId))
        .then((trip) => {
          if (active && generation === getAccountGeneration())
            setTripRange({
              start: tripStartDate ?? trip?.startDate ?? "",
              end: tripEndDate ?? trip?.endDate ?? "",
            });
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, [tripId, tripStartDate, tripEndDate, generation]);
  const [nameQuery, setNameQuery] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [frozen, setFrozen] = useState(false);
  useEffect(() => {
    alive.current = true;
    let active = true;
    let mountedLease: ReturnType<typeof retainGuestStayEditor> | null = null;
    void (async () => {
      try {
        const principal = await readLocalTripPrincipal();
        if (!active || !alive.current || generation !== getAccountGeneration()) return;
        if (!principal) throw Error("LOCAL_TRIP_PRINCIPAL_REQUIRED");
        principalScope.current = JSON.stringify([tripId, itemId ?? null, generation]);
        const lease =
          principal.kind === "GUEST"
            ? retainGuestStayEditor(
                { kind: "GUEST", localId: principal.localId, generation },
                tripId,
                itemId,
              )
            : null;
        lease?.acquire();
        mountedLease = lease;
        guestLease.current = lease;
        const retained = lease?.recover();
        const repository =
          retained?.source.repository ??
          opened?.repository ??
          (await createDefaultManualStayRepository());
        const draft =
          retained?.source.draft ??
          opened?.draft ??
          (itemId
            ? await repository.read(tripId, itemId)
            : await repository.createDraft(tripId));
        if (!active || !alive.current || generation !== getAccountGeneration()) return;
        const value = structuredClone(retained?.fields ?? draft.fields);
        if (!retained && !opened && !itemId && initialDate) value.startDate = initialDate;
        const nextSource = { repository, draft };
        sourceRef.current = nextSource;
        scanSourceScope.current = JSON.stringify([tripId, itemId ?? null, generation]);
        setSource(nextSource);
        formRevision.current++;
        fieldsRef.current = value;
        setFields(value);
        initialRef.current = retained?.initial ?? JSON.stringify(value);
        firstAttemptRef.current = retained?.firstAttempt ?? null;
        firstPlaceAttemptRef.current = retained?.firstPlaceAttempt ?? null;
        selectedPlaceDraft.current = retained?.selectedPlace ?? null;
        locationInputRevision.current = retained?.inputRevision ?? 0;
        frozenRef.current = retained?.frozen ?? false;
        setFrozen(frozenRef.current);
        lease?.retain(() =>
          sourceRef.current && fieldsRef.current
            ? {
                source: sourceRef.current,
                fields: fieldsRef.current,
                initial: initialRef.current,
                firstAttempt: firstAttemptRef.current,
                firstPlaceAttempt: firstPlaceAttemptRef.current,
                selectedPlace: selectedPlaceDraft.current,
                inputRevision: locationInputRevision.current,
                frozen: frozenRef.current,
              }
            : null,
        );
        setLoadedScope({
          key: JSON.stringify([tripId, itemId ?? null, generation]),
          guest: principal.kind === "GUEST",
        });
        setStatus(retained?.firstAttempt ? "ERROR" : "READY");
      } catch {
        if (alive.current && generation === getAccountGeneration())
          setStatus("UNAVAILABLE");
      }
    })();
    return () => {
      active = false;
      mountedLease?.detach();
      alive.current = false;
    };
  }, [tripId, itemId, initialDate, opened, generation]);
  const current = () =>
    alive.current && (hostedIntent?.() ?? true) &&
    !closedRef.current &&
    generation === getAccountGeneration() &&
    principalScope.current === JSON.stringify([tripId, itemId ?? null, generation]);
  const change = (next: Partial<ManualStayFields>) => {
    if (!current() || frozenRef.current || busyRef.current || !fieldsRef.current) return;
    if (Object.hasOwn(next, "location")) {
      locationInputRevision.current++;
      selectedPlaceDraft.current = null;
    }
    formRevision.current++;
    if (scanContext.current)
      scanContext.current = { ...scanContext.current, revision: formRevision.current };
    for (const key of Object.keys(next)) touched.current.add(key);
    const value = { ...fieldsRef.current, ...next };
    fieldsRef.current = value;
    setFields(value);
  };
  const applyAdvice = (patch: Partial<ManualStayFields>, suggestion?: FormSuggestion) => {
    if (!current() || busyRef.current || frozenRef.current || !fieldsRef.current) return;
    if (suggestion) {
      originals.current.push(
        ...suggestion.originals.filter(
          (original) => !originals.current.includes(original),
        ),
      );
    }

    if (Object.keys(patch).length) change(patch);
  };
  useLayoutEffect(() => {
    const suggestion = draftSlot?.suggestion;
    const value = fieldsRef.current;
    if (
      !suggestion ||
      consumedSuggestion.current === suggestion ||
      !value ||
      !source ||
      !current()
    )
      return;
    consumedSuggestion.current = suggestion;
    applyAdvice(
      planFormPopulation(value, suggestion.object, touched.current).blank,
      suggestion,
    );
  });
  const aiBinding =
    source?.draft.mode === "EDIT"
      ? source.draft.baseRevision
        ? {
            mode: "EDIT" as const,
            targetItemId: source.draft.itemId,
            targetRevision: source.draft.baseRevision,
          }
        : null
      : { mode: "CREATE" as const };
  const close = (then = onClose) => {
    if (!current() || busyRef.current) return;
    const finish = () => {
      if (hostedIntent && then === onClose) {
        const lease = guestLease.current;
        onClose(lease ? () => lease.release() : undefined);
      } else {
        closedRef.current = true;
        guestLease.current?.release();
        then();
      }
    };
    const dirty =
      fieldsRef.current !== null &&
      (JSON.stringify(fieldsRef.current) !== initialRef.current ||
        originals.current.length > 0);
    if (!dirty && !frozenRef.current) {
      finish();
      return;
    }
    Alert.alert(t("actionIsland.unsavedTitle"), t("actionIsland.unsavedHint"), [
      { text: t("actionIsland.stay"), style: "cancel" },
      {
        text: t("actionIsland.discard"),
        style: "destructive",
        onPress: () => {
          if (current() && !busyRef.current) {
            finish();
          }
        },
      },
    ]);
  };
  const save = async () => {
    if (
      !source ||
      !fieldsRef.current ||
      busyRef.current ||
      !current() ||
      unavailableRef.current ||
      !manualStayFieldsSchema.safeParse(fieldsRef.current).success
    )
      return;
    if (firstAttemptRef.current === null)
      firstPlaceAttemptRef.current = currentP3PlaceSelection(selectedPlaceDraft.current, {
        tripId,
        itemId: source.draft.itemId,
        accountGeneration: generation,
        inputRevision: locationInputRevision.current,
        location: fieldsRef.current.location,
      });
    const attempt = firstAttemptRef.current ?? structuredClone(fieldsRef.current);
    firstAttemptRef.current = attempt;
    busyRef.current = true;
    frozenRef.current = true;
    setSaving(true);
    setFrozen(true);
    setStatus("READY");
    try {
      const placeAttempt = firstPlaceAttemptRef.current;
      const result = placeAttempt
        ? await source.repository.save(
            source.draft,
            attempt,
            {
              intent: "ACCEPT_SELECTED_APPLE_PLACE_V1",
              draft: placeAttempt,
            },
            originals.current.length ? originals.current : undefined,
          )
        : originals.current.length
          ? await source.repository.save(
              source.draft,
              attempt,
              undefined,
              originals.current,
            )
          : await source.repository.save(source.draft, attempt);
      if (guestLease.current) {
        await confirmGuestStaySaved(tripId, result.itemId);
        guestLease.current.release();
        guestLease.current = null;
      }
      if (current()) {
        onSaved(result.itemId);
        return result.itemId;
      }
    } catch (error) {
      if (current()) {
        const code = error instanceof Error ? error.message : "";
        unavailableRef.current = [
          "MANUAL_PLAN_UNAVAILABLE",
          "MANUAL_PLAN_SCOPE_CHANGED",
          "MANUAL_PLAN_CONFLICT",
          "MANUAL_PLAN_RETRY_MISMATCH",
          "MANUAL_PLAN_DRAFT_UNAVAILABLE",
          "MANUAL_PLAN_DRAFT_FROZEN",
          "REVISION_CONFLICT",
          "NOT_VISIBLE",
          "CROSS_TRIP_PERSON",
          "CORE_ACCESS_REVOKED",
        ].includes(code);
        setStatus(unavailableRef.current ? "UNAVAILABLE" : "ERROR");
      }
    } finally {
      busyRef.current = false;
      if (current()) setSaving(false);
    }
  };
  const formScroll = useRef<ScrollView>(null);
  const notesFocused = useRef(false);
  useEffect(() => {
    const subscription = Keyboard.addListener("keyboardDidShow", () => {
      if (notesFocused.current) formScroll.current?.scrollToEnd({ animated: true });
    });
    return () => subscription.remove();
  }, []);
  const valid = manualStayFieldsSchema.safeParse(fields).success;
  const textFields = manualStayFieldsSchema.shape;
  const textLimitHint = (label: string, limit: number) => (
    <Text accessibilityRole="alert" style={styles.meta}>
      {t("tripCreate.planTextLimit", { field: label, limit })}
    </Text>
  );
  const saveDisabled =
    loadedScope?.key !== JSON.stringify([tripId, itemId ?? null, generation]) ||
    !valid ||
    saving ||
    status === "LOADING" ||
    status === "UNAVAILABLE" ||
    (frozen && status !== "ERROR");
  useLayoutEffect(() => {
    if (!draftSlot) return;
    return draftSlot.register({
      save: () => (saveDisabled ? Promise.resolve(undefined) : save()),
      dirty: () =>
        frozenRef.current ||
        (fieldsRef.current !== null &&
          (JSON.stringify(fieldsRef.current) !== initialRef.current ||
            originals.current.length > 0)),
    });
  });
  useLayoutEffect(() => {
    draftSlot?.report(!saveDisabled);
  }, [draftSlot, saveDisabled]);
  return (
    <ManualEditorPresentation
      embedded={embedded}
      registerDismissHandler={registerDismissHandler}
      onClose={() => close()}
    >
      <SafeAreaProvider style={styles.body}>
        {!draftSlot && (
          <ManualEditorHeader
            title={t(itemId ? "tripCreate.editStay" : "tripCreate.newStay")}
            category="form"
            rightLabel={t("ui.save")}
            rightDisabled={saveDisabled}
            onRight={() => void save()}
            leftLabel={t("common.cancel")}
            leftDisabled={saving}
            onLeft={() => close()}
          />
        )}
        <KeyboardAvoidingView
          style={styles.body}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <FormScroll
            ref={formScroll}
            onLayout={() => {
              if (notesFocused.current)
                formScroll.current?.scrollToEnd({ animated: true });
            }}
            keyboardDismissMode="interactive"
            keyboardShouldPersistTaps="handled"
            style={styles.body}
            contentContainerStyle={styles.content}
          >
            {status === "LOADING" ? (
              <Text style={styles.meta}>{t("dayFeed.loading")}</Text>
            ) : null}
            {status === "UNAVAILABLE" ? (
              <Text accessibilityRole="alert" style={styles.meta}>
                {t("tripCreate.stayUnavailable")}
              </Text>
            ) : null}
            {status === "ERROR" ? (
              <Text accessibilityRole="alert" style={styles.meta}>
                {t("tripCreate.stayRetrySame")}
              </Text>
            ) : null}
            {status !== "LOADING" &&
            loadedScope?.key === JSON.stringify([tripId, itemId ?? null, generation]) &&
            fields &&
            source ? (
              <>
                {onChoosePlan ? (
                  <UiButton
                    label={t("tripCreate.activity")}
                    variant="text"
                    disabled={saving}
                    onPress={() => close(onChoosePlan)}
                  />
                ) : null}
                {onChooseRental ? (
                  <UiButton
                    label={t("tripCreate.rental")}
                    variant="text"
                    disabled={saving}
                    onPress={() => close(onChooseRental)}
                  />
                ) : null}
                {onChooseTransport ? (
                  <UiButton
                    label={t("tripCreate.transport")}
                    variant="text"
                    disabled={saving}
                    onPress={() => close(onChooseTransport)}
                  />
                ) : null}
                <View style={styles.form}>
                  <AiDraftReferences suggestion={draftSlot?.suggestion} />
                  {aiFormEnabled && aiBinding && !loadedScope?.guest ? (
                    <AiFormAction
                      key={JSON.stringify([tripId, generation, aiBinding])}
                      tripId={tripId}
                      family="P3"
                      binding={aiBinding}
                      presenting={draftVisible}
                      disabled={saving || frozen || status !== "READY"}
                      fields={() => fieldsRef.current}
                      isCurrent={() =>
                        current() && !busyRef.current && !frozenRef.current
                      }
                      apply={applyAdvice}
                      touched={() => touched.current}
                      additional={
                        draftSlot?.addSuggestions ??
                        (itemId ? setAdditionalSuggestions : undefined)
                      }
                    />
                  ) : (
                    <P3SyntheticScan
                      scan={
                        loadedScope?.guest
                          ? undefined
                          : sourcePort
                            ? sourceConsumer
                            : syntheticScan
                      }
                      sourceMode={!loadedScope?.guest && !!sourcePort}
                      disabled={saving || frozen || status === "UNAVAILABLE"}
                      context={() =>
                        current() &&
                        !busyRef.current &&
                        !frozenRef.current &&
                        !unavailableRef.current
                          ? scanContext.current
                          : null
                      }
                      fields={() => fieldsRef.current}
                      currentFields={fields}
                      onApply={(next) => {
                        const { location, ...rest } = next;
                        change(location === fieldsRef.current?.location ? rest : next);
                        setNameQuery(null);
                      }}
                    />
                  )}
                  {additionalSuggestions.length > 0 && (
                    <AiAdditionalDrafts
                      tripId={tripId}
                      generation={generation}
                      suggestions={additionalSuggestions}
                      onClose={() => setAdditionalSuggestions([])}
                      renderDraft={(props) => <P3StayEditor {...props} />}
                    />
                  )}
                  <View style={styles.field}>
                    <Text style={styles.caption}>{t("tripCreate.stayName")}</Text>
                    <UiTextInput
                      accessibilityLabel={t("tripCreate.stayName")}
                      placeholder={t("tripCreate.stayName")}
                      value={fields.title}
                      editable={!saving && !frozen}
                      onChangeText={(title) => {
                        if (!current() || busyRef.current || frozenRef.current) return;
                        change({ title });
                        setNameQuery(title);
                      }}
                    />
                    {fields.title.trim() && !textFields.title.safeParse(fields.title).success
                      ? textLimitHint(t("tripCreate.stayName"), 200)
                      : null}
                  </View>
                  <P3StayLocationField
                    tripId={tripId}
                    editorId={source.draft.itemId}
                    title={fields.title}
                    nameQuery={nameQuery}
                    value={fields.location}
                    disabled={saving || frozen || status === "UNAVAILABLE"}
                    isCurrent={() =>
                      current() &&
                      !busyRef.current &&
                      !frozenRef.current &&
                      !unavailableRef.current
                    }
                    onChange={(location) => change({ location })}
                    onKeepName={() => setNameQuery(null)}
                    onPlaceSelected={(place) => {
                      if (
                        !current() ||
                        busyRef.current ||
                        frozenRef.current ||
                        !source ||
                        !fieldsRef.current
                      )
                        return;
                      selectedPlaceDraft.current = p3PlaceSelectionDraft(place, {
                        tripId,
                        itemId: source.draft.itemId,
                        accountGeneration: generation,
                        inputRevision: locationInputRevision.current,
                        location: fieldsRef.current.location,
                      });
                    }}
                    onSelectHotel={(title, location) => {
                      if (!current() || busyRef.current || frozenRef.current) return;
                      change({ title, location });
                      setNameQuery(null);
                    }}
                  />
                  <View onTouchEnd={Keyboard.dismiss}>
                    <TripCalendarRangeField
                      label={t("tripCreate.stayDates")}
                      presentation="field"
                      value={{ start: fields.startDate, end: fields.endDate ?? "" }}
                      referenceRange={{
                        start: tripStartDate ?? tripRange.start,
                        end: tripEndDate ?? tripRange.end,
                      }}
                      initialNavigationDate={tripStartDate ?? tripRange.start}
                      markToday
                      startWithCheckin
                      disabled={saving || frozen}
                      onChange={({ start, end }) =>
                        change({
                          startDate: start,
                          endDate: end || undefined,
                          ...(end ? {} : { endTime: null }),
                        })
                      }
                    />
                  </View>
                  {!fields.startDate || !fields.endDate ? (
                    <Text style={styles.meta}>{t("tripCreate.stayDatesRequired")}</Text>
                  ) : null}
                  <View style={styles.times}>
                    <TimeField
                      label={t("tripCreate.stayCheckinTime")}
                      defaultTime="17:00"
                      value={fields.startTime}
                      disabled={saving || frozen}
                      onChange={(startTime) => change({ startTime })}
                    />
                    <TimeField
                      label={t("tripCreate.stayCheckoutTime")}
                      defaultTime="10:00"
                      value={fields.endTime}
                      disabled={saving || frozen || !fields.endDate}
                      onChange={(endTime) => change({ endTime })}
                    />
                  </View>
                  {source.draft.mode === "EDIT" && source.draft.instructions
                    ? (["checkInInstruction", "checkOutInstruction"] as const).map(
                        (field) => {
                          const instruction = source.draft.instructions![field];
                          const label = t(
                            field === "checkInInstruction"
                              ? "p3.instructions"
                              : "p3.checkoutInstructions",
                          );
                          return (
                            <View key={field} style={styles.field}>
                              <Text style={styles.caption}>{label}</Text>
                              {instruction.entries.length > 1 ? (
                                instruction.entries.map((entry) => (
                                  <UiTextInput
                                    key={entry.entryId}
                                    accessibilityLabel={label}
                                    value={entry.body}
                                    multiline
                                    style={styles.notes}
                                    editable={false}
                                  />
                                ))
                              ) : (
                                <UiTextInput
                                  accessibilityLabel={label}
                                  placeholder={label}
                                  value={fields[field] ?? ""}
                                  multiline
                                  style={styles.notes}
                                  editable={
                                    instruction.editable &&
                                    !saving &&
                                    !frozen &&
                                    status !== "UNAVAILABLE"
                                  }
                                  onFocus={() => {
                                    notesFocused.current = true;
                                    formScroll.current?.scrollToEnd({ animated: true });
                                  }}
                                  onBlur={() => {
                                    notesFocused.current = false;
                                  }}
                                  onChangeText={(value) => {
                                    if (instruction.editable) change({ [field]: value });
                                  }}
                                />
                              )}
                              {instruction.editable && !textFields[field].safeParse(fields[field]).success
                                ? textLimitHint(label, 5000)
                                : null}
                            </View>
                          );
                        },
                      )
                    : null}
                  <View style={styles.field}>
                    <Text style={styles.caption}>{t("tripCreate.stayNotes")}</Text>
                    <UiTextInput
                      accessibilityLabel={t("tripCreate.stayNotes")}
                      placeholder={t("tripCreate.addNote")}
                      value={fields.description ?? ""}
                      multiline
                      style={styles.notes}
                      onFocus={() => {
                        notesFocused.current = true;
                        formScroll.current?.scrollToEnd({ animated: true });
                      }}
                      onBlur={() => {
                        notesFocused.current = false;
                      }}
                      editable={!saving && !frozen}
                      onChangeText={(description) =>
                        change({ description: description || null })
                      }
                    />
                    {!textFields.description.safeParse(fields.description).success
                      ? textLimitHint(t("tripCreate.stayNotes"), 5000)
                      : null}
                  </View>
                  <PlanParticipantsField
                    compact
                    value={fields.participation}
                    options={source.draft.participantOptions}
                    disabled={saving || frozen}
                    onChange={(participation) => change({ participation })}
                  />
                </View>
              </>
            ) : null}
            {draftFooter}
            {itemId && onDeleted ? (
              <ItineraryItemDeleteFooter
                family="P3"
                tripId={tripId}
                itemId={itemId}
                generation={generation}
                disabled={saving || frozen}
                isCurrent={current}
                onDeleted={onDeleted}
              />
            ) : null}
          </FormScroll>
        </KeyboardAvoidingView>
      </SafeAreaProvider>
    </ManualEditorPresentation>
  );
}

const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    body: { flex: 1, backgroundColor: colors.background },
    content: { padding: visual.space.page, gap: visual.space.section },
    meta: { ...visual.type.meta, color: colors.textSecondary },
    form: { gap: visual.space.section },
    field: { gap: visual.space.heading },
    caption: { ...visual.type.action, color: colors.textPrimary },
    times: { flexDirection: "row", flexWrap: "wrap", gap: visual.space.card },
    timeField: { flexGrow: 1, flexBasis: 140, minWidth: 0 },
    timeHost: { flex: 1 },
    timeBackdrop: {
      flex: 1,
      justifyContent: "flex-end",
      backgroundColor: colors.overlay,
    },
    timeSheet: {
      backgroundColor: colors.surface,
      maxHeight: "90%",
      borderTopLeftRadius: visual.radius.sheet,
      borderTopRightRadius: visual.radius.sheet,
      overflow: "hidden",
    },
    timeScroll: { flexGrow: 0, flexShrink: 1 },
    notes: { minHeight: 100, textAlignVertical: "top", paddingTop: 12 },
  });
