import { ItineraryItemDeleteFooter } from "./ItineraryItemDelete";
import type { ReactNode } from "react";
import { OpenTransportTypeContext, transportPickerTypes } from "./transportTypePickerHandoff";
import { SheetScrollView } from "@/components/SheetScrollView";
import { HostedManualEditorContext, HostedManualEditorIntent, ManualEditorHeader } from "./ManualEditorHeader";
import { ManualEditorPresentation } from "./ManualEditorPresentation";
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AiAdditionalDrafts } from "./AiAdditionalDrafts";
import { AiDraftReferences, AiFormAction, aiFormEnabled } from "./AiFormAction";
import { planFormPopulation, type FormSuggestion } from "./aiFormPopulation";
import type { ManualFormOriginal } from "@/data/repositories/manualFormDocuments";
import type { ManualDraftSlot } from "./ManualCreateDrafts";
import {
  ActionSheetIOS,
  Alert,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { SheetHeader } from "@/components/SheetHeader";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import {
  createDefaultManualTransportRepository,
  type ManualTransportDraft,
  type ManualTransportFields,
  type ManualTransportRepository,
} from "@/data/repositories/manualTransportRepository";
import { UiButton, UiText as Text } from "@/ui/controls";
import { UiDatePicker, UiFormRow, UiTextInput } from "@/ui/forms";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";
import { CalendarField } from "./TripCalendarField";
import { PlanParticipantsField } from "./PlanParticipantsField";
import { AppIcon } from "@/components/AppIcon";
import {
  PlaceSearchSheet,
  type PlaceSearchResult,
} from "@/features/place-search/PlaceSearchSheet";
import type { PlaceSearchBinding } from "@/data/places/applePlaceProvider";
import { captureAccountScope } from "@/data/auth/accountRequestContext";
import { requireActiveUserId } from "@/data/auth/authRepository";

import { formatLocalClock, useHostedItineraryClock } from "./itineraryClockPicker";

type Opened = { repository: ManualTransportRepository; draft: ManualTransportDraft };

function TimeField({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: string | null;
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
    <View>
      <UiFormRow
        variant="field"
        label={label}
        value={value || t("tripCreate.notSet")}
        disabled={disabled}
        onPress={() => {
          Keyboard.dismiss();
          const date = new Date();
          if (value) date.setHours(+value.slice(0, 2), +value.slice(3, 5), 0, 0);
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
        transparent
        animationType="slide"
        presentationStyle="overFullScreen"
        onRequestClose={() => setOpen(false)}
      >
        <SafeAreaProvider style={styles.timeHost}>
          <View style={styles.timeBackdrop}>
            <Pressable
              style={StyleSheet.absoluteFill}
              accessibilityRole="button"
              accessibilityLabel={t("common.cancel")}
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
                onPress={() => {
                  onChange(null);
                  setOpen(false);
                }}
              />
            </SafeAreaView>
          </View>
        </SafeAreaProvider>
      </Modal>
    </View>
  );
}

export function P5TransportEditor({
  tripId,
  localOnly = false,
  embedded = false,
  registerDismissHandler,
  draftSlot,
  draftFooter,
  itemId,
  initialDate,
  tripStartDate,
  opened,
  onClose,
  onSaved,
  onDeleted,
  onChooseStay,
  onChooseRental,
}: {
  tripId: string;
  embedded?: boolean;
  localOnly?: boolean;
  draftSlot?: ManualDraftSlot;
  draftFooter?: ReactNode;
  registerDismissHandler?: (handler: () => void) => () => void;
  itemId?: string;
  initialDate?: string | null;
  tripStartDate?: string | null;
  opened?: Opened;
  onClose(): void;
  onSaved(itemId: string): void;
  onDeleted?(itemId: string): void;
  onChooseStay?(): void;
  onChooseRental?(): void;
}) {
  useUiLocale();
  const hostedIntent = useContext(HostedManualEditorIntent);
  const FormScroll = useContext(HostedManualEditorContext) ? SheetScrollView : ScrollView;
  const styles = useThemedStyles(createStyles);
  const colors = useUiTheme();
  const generation = getAccountGeneration();
  const alive = useRef(true);
  const closedRef = useRef(false);
  const [source, setSource] = useState<Opened | null>(opened ?? null);
  const [fields, setFields] = useState<ManualTransportFields | null>(
    opened ? structuredClone(opened.draft.fields) : null,
  );
  const fieldsRef = useRef(fields);
  const originals = useRef<ManualFormOriginal[]>([]);
  const touched = useRef(new Set<string>());
  const consumedSuggestion = useRef<FormSuggestion | undefined>(undefined);
  const [additionalSuggestions, setAdditionalSuggestions] = useState<FormSuggestion[]>(
    [],
  );
  const [typeRequired, setTypeRequired] = useState(false);

  const initialRef = useRef(opened ? JSON.stringify(opened.draft.fields) : "");
  const busyRef = useRef(false);
  const frozenRef = useRef(false);
  const unavailableRef = useRef(false);
  const firstAttemptRef = useRef<ManualTransportFields | null>(null);
  const [status, setStatus] = useState<"LOADING" | "READY" | "ERROR" | "UNAVAILABLE">(
    opened ? "READY" : "LOADING",
  );
  const [saving, setSaving] = useState(false);
  const [frozen, setFrozen] = useState(false);
  useEffect(() => {
    alive.current = true;
    if (!opened) {
      void (async () => {
        try {
          const repository = await createDefaultManualTransportRepository();
          const draft = itemId
            ? await repository.read(tripId, itemId)
            : await repository.createDraft(tripId);
          if (!alive.current || generation !== getAccountGeneration()) return;
          const value = structuredClone(draft.fields);
          if (!itemId && initialDate) value.departureDate = initialDate;
          setSource({ repository, draft });
          fieldsRef.current = value;
          setFields(value);
          initialRef.current = JSON.stringify(value);
          unavailableRef.current = false;
          setStatus("READY");
        } catch {
          if (alive.current && generation === getAccountGeneration())
            setStatus("UNAVAILABLE");
        }
      })();
    }
    return () => {
      alive.current = false;
    };
  }, [tripId, itemId, initialDate, opened, generation]);
  const current = () =>
    alive.current && (hostedIntent?.() ?? true) && !closedRef.current && generation === getAccountGeneration();
  const change = (next: Partial<ManualTransportFields>) => {
    if (!current() || frozenRef.current || busyRef.current || !fieldsRef.current) return;
    for (const key of Object.keys(next)) touched.current.add(key);
    if (next.transportType) setTypeRequired(false);
    const value = { ...fieldsRef.current, ...next };
    fieldsRef.current = value;
    setFields(value);
  };
  const applyAdvice = (
    patch: Partial<ManualTransportFields>,
    suggestion?: FormSuggestion,
  ) => {
    if (!current() || busyRef.current || frozenRef.current || !fieldsRef.current) return;
    if (suggestion) {
      originals.current.push(
        ...suggestion.originals.filter(
          (original) => !originals.current.includes(original),
        ),
      );
      if (
        !source?.draft.baseRevision &&
        !patch.transportType &&
        !touched.current.has("transportType")
      )
        setTypeRequired(true);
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
      planFormPopulation(value, suggestion.object, touched.current, {
        untouchedTransportDefault: true,
      }).blank,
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
    const dirty =
      fieldsRef.current !== null &&
      (JSON.stringify(fieldsRef.current) !== initialRef.current ||
        originals.current.length > 0);
    if (!dirty && !frozenRef.current) {
      if (!hostedIntent) closedRef.current = true;
      then();
      return;
    }
    Alert.alert(t("actionIsland.unsavedTitle"), t("actionIsland.unsavedHint"), [
      { text: t("actionIsland.stay"), style: "cancel" },
      {
        text: t("actionIsland.discard"),
        style: "destructive",
        onPress: () => {
          if (current() && !busyRef.current) {
            if (!hostedIntent) closedRef.current = true;
            then();
          }
        },
      },
    ]);
  };
  const save = async () => {
    if (!source || !fieldsRef.current || busyRef.current || typeRequired || unavailableRef.current || !current())
      return;
    const attempt = firstAttemptRef.current ?? structuredClone(fieldsRef.current);
    firstAttemptRef.current = attempt;
    busyRef.current = true;
    frozenRef.current = true;
    setSaving(true);
    setFrozen(true);
    setStatus("READY");
    try {
      const result = originals.current.length
        ? await source.repository.save(source.draft, attempt, originals.current)
        : await source.repository.save(source.draft, attempt);
      if (current()) {
        onSaved(result.itemId);
        return result.itemId;
      }
    } catch (error) {
      if (current()) {
        const code = error instanceof Error ? error.message : "";
        unavailableRef.current = [
          "MANUAL_TRANSPORT_UNAVAILABLE",
          "MANUAL_TRANSPORT_SCOPE_CHANGED",
          "MANUAL_TRANSPORT_CONFLICT",
          "MANUAL_TRANSPORT_RETRY_MISMATCH",
          "MANUAL_TRANSPORT_DRAFT_FROZEN",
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
  const placeRequest = useRef(0);
  const [placeError, setPlaceError] = useState(false);
  const [placeSearch, setPlaceSearch] = useState<{
    binding: PlaceSearchBinding;
    target: "departureLocation" | "arrivalLocation";
    query: string;
  } | null>(null);
  const closePlaceSearch = () => {
    placeRequest.current++;
    setPlaceSearch(null);
  };
  const openPlaceSearch = async (target: "departureLocation" | "arrivalLocation") => {
    const snapshot = fieldsRef.current;
    if (!snapshot || !source || !current() || busyRef.current || frozenRef.current)
      return;
    const ticket = ++placeRequest.current;
    setPlaceError(false);
    try {
      const account = await captureAccountScope(requireActiveUserId);
      const isCurrent = () =>
        current() &&
        account.generation === getAccountGeneration() &&
        ticket === placeRequest.current &&
        fieldsRef.current === snapshot &&
        !busyRef.current &&
        !frozenRef.current;
      if (!isCurrent()) return;
      Keyboard.dismiss();
      setPlaceSearch({
        target,
        query: snapshot[target] ?? "",
        binding: {
          accountId: account.accountId,
          tripId,
          editorId: source.draft.itemId,
          accountGeneration: account.generation,
          isCurrent,
        },
      });
    } catch {
      if (current() && ticket === placeRequest.current) setPlaceError(true);
    }
  };
  const confirmPlace = (result: PlaceSearchResult) => {
    if (!placeSearch?.binding.isCurrent()) return;
    const text = result.kind === "MANUAL" ? result.text : result.place.address;
    if (text == null || text.length > 500 || (result.kind !== "MANUAL" && !text.trim()))
      return;
    const target = placeSearch.target;
    closePlaceSearch();
    // Selected address is authored text, not a qualified Core Place proof.
    change(
      target === "departureLocation"
        ? { departureLocation: text }
        : { arrivalLocation: text || null },
    );
  };
  const openHostedType = useContext(OpenTransportTypeContext);
  const chooseType = () => {
    if (!current() || busyRef.current || frozenRef.current) return;
    Keyboard.dismiss();
    if (openHostedType) {
      openHostedType({
        selected: fieldsRef.current?.transportType ?? undefined,
        isCurrent: () => current() && !busyRef.current && !frozenRef.current,
        choose: transportType => change({ transportType }),
      });
      return;
    }
    const types = transportPickerTypes;
    const labels = types.map((type) => t(`tripCreate.transportType.${type}`));
    if (Platform.OS === "ios") {
      ActionSheetIOS.showActionSheetWithOptions(
        {
          title: t("tripCreate.transportType"),
          options: [...labels, t("common.cancel")],
          cancelButtonIndex: types.length,
        },
        (index) => {
          if (types[index]) change({ transportType: types[index] });
        },
      );
    } else {
      Alert.alert(t("tripCreate.transportType"), undefined, [
        ...types.map((type, index) => ({
          text: labels[index],
          onPress: () => change({ transportType: type }),
        })),
        { text: t("common.cancel"), style: "cancel" },
      ]);
    }
  };
  const valid =
    !!fields?.title.trim() &&
    !!fields.departureDate &&
    !!fields.departureLocation.trim() &&
    (fields.participation.mode !== "SELECTED_MEMBERS" ||
      fields.participation.people.length > 0);
  const saveDisabled =
    typeRequired ||
    !valid ||
    saving ||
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
            title={t(itemId ? "tripCreate.editTransport" : "tripCreate.newTransport")}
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
            keyboardDismissMode="interactive"
            keyboardShouldPersistTaps="handled"
            onLayout={() => {
              if (notesFocused.current)
                formScroll.current?.scrollToEnd({ animated: true });
            }}
            style={styles.body}
            contentContainerStyle={styles.content}
          >
            {status === "LOADING" ? (
              <Text style={styles.meta}>{t("dayFeed.loading")}</Text>
            ) : null}
            {status === "UNAVAILABLE" ? (
              <Text accessibilityRole="alert" style={styles.meta}>
                {t("tripCreate.transportUnavailable")}
              </Text>
            ) : null}
            {status === "ERROR" ? (
              <Text accessibilityRole="alert" style={styles.meta}>
                {t("tripCreate.transportRetrySame")}
              </Text>
            ) : null}
            {fields && source ? (
              <>
                {onChooseStay ? (
                  <UiButton
                    label={t("tripCreate.stay")}
                    variant="text"
                    disabled={saving}
                    onPress={() => close(onChooseStay)}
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
                <View style={styles.form}>
                  <AiDraftReferences suggestion={draftSlot?.suggestion} />
                  {!localOnly && aiFormEnabled && aiBinding ? (
                    <AiFormAction
                      key={JSON.stringify([tripId, generation, aiBinding])}
                      tripId={tripId}
                      family="P5"
                      binding={aiBinding}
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
                      untouchedTransportDefault={!itemId}
                    />
                  ) : null}
                  {additionalSuggestions.length > 0 && (
                    <AiAdditionalDrafts
                      tripId={tripId}
                      generation={generation}
                      suggestions={additionalSuggestions}
                      onClose={() => setAdditionalSuggestions([])}
                      renderDraft={(props) => <P5TransportEditor {...props} />}
                    />
                  )}
                  <UiFormRow
                    variant="field"
                    label={t("tripCreate.transportType")}
                    value={t(
                      typeRequired
                        ? "tripCreate.notSet"
                        : `tripCreate.transportType.${fields.transportType}`,
                    )}
                    trailing={
                      <AppIcon name="chevron.down" color={colors.textSecondary} />
                    }
                    disabled={saving || frozen}
                    onPress={chooseType}
                  />
                  <View style={styles.field}>
                    <Text style={styles.caption}>{t("tripCreate.transportName")}</Text>
                    <UiTextInput
                      accessibilityLabel={t("tripCreate.transportName")}
                      placeholder={t("tripCreate.transportName")}
                      value={fields.title}
                      maxLength={200}
                      editable={!saving && !frozen}
                      onChangeText={(title) => change({ title })}
                    />
                  </View>
                  {(["departure", "arrival"] as const).map((endpoint) => {
                    const departure = endpoint === "departure";
                    const placeKey = departure ? "departureLocation" : "arrivalLocation";
                    return (
                      <View key={endpoint} style={styles.endpoint}>
                        <Text style={styles.heading}>
                          {t(departure ? "p5.departure" : "p5.arrival")}
                        </Text>
                        <View style={styles.field}>
                          <Text style={styles.caption}>
                            {t(
                              departure
                                ? "tripCreate.departurePlace"
                                : "tripCreate.arrivalPlace",
                            )}
                          </Text>
                          <UiTextInput
                            accessibilityLabel={t(
                              departure
                                ? "tripCreate.departurePlace"
                                : "tripCreate.arrivalPlace",
                            )}
                            placeholder={t(
                              departure
                                ? "tripCreate.departurePlace"
                                : "tripCreate.arrivalPlace",
                            )}
                            value={fields[placeKey] ?? ""}
                            maxLength={500}
                            editable={!saving && !frozen}
                            onFocus={() => void openPlaceSearch(placeKey)}
                            onChangeText={(text) =>
                              change({ [placeKey]: departure ? text : text || null })
                            }
                          />
                        </View>
                        <View style={styles.dateTime}>
                          <View style={styles.dateField}>
                            <CalendarField
                              variant="field"
                              label={t(
                                departure
                                  ? "tripCreate.departureDate"
                                  : "tripCreate.arrivalDate",
                              )}
                              value={
                                (departure ? fields.departureDate : fields.arrivalDate) ??
                                ""
                              }
                              initialNavigationDate={
                                departure
                                  ? tripStartDate
                                  : fields.departureDate || tripStartDate
                              }
                              disabled={saving || frozen}
                              onEditingChange={(open) => {
                                if (open) Keyboard.dismiss();
                              }}
                              onChange={(date) =>
                                change(
                                  departure
                                    ? { departureDate: date }
                                    : { arrivalDate: date || null },
                                )
                              }
                            />
                          </View>
                          <View style={styles.timeField}>
                            <TimeField
                              label={t(
                                departure
                                  ? "tripCreate.departureTime"
                                  : "tripCreate.arrivalTime",
                              )}
                              value={
                                departure ? fields.departureTime : fields.arrivalTime
                              }
                              disabled={saving || frozen}
                              onChange={(time) =>
                                change(
                                  departure
                                    ? { departureTime: time }
                                    : { arrivalTime: time },
                                )
                              }
                            />
                          </View>
                        </View>
                      </View>
                    );
                  })}
                  {placeError ? (
                    <Text accessibilityRole="alert" style={styles.meta}>
                      {t("tripCreate.planManualPlace")}
                    </Text>
                  ) : null}
                  <PlanParticipantsField
                    compact
                    value={fields.participation}
                    options={source.draft.participantOptions}
                    disabled={saving || frozen}
                    onChange={(participation) => change({ participation })}
                  />
                  <View style={styles.field}>
                    <Text style={styles.caption}>{t("tripCreate.transportNotes")}</Text>
                    <UiTextInput
                      accessibilityLabel={t("tripCreate.transportNotes")}
                      placeholder={t("tripCreate.transportNotes")}
                      value={fields.description ?? ""}
                      maxLength={5000}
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
                  </View>
                </View>
              </>
            ) : null}
            {draftFooter}
            {itemId && onDeleted ? (
              <ItineraryItemDeleteFooter
                family="P5"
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
        {placeSearch ? (
          <PlaceSearchSheet
            binding={placeSearch.binding}
            initialQuery={placeSearch.query}
            onCancel={closePlaceSearch}
            onConfirm={confirmPlace}
            nameChoice={false}
            selectionMode="immediate"
          />
        ) : null}
      </SafeAreaProvider>
    </ManualEditorPresentation>
  );
}

const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    body: { flex: 1, backgroundColor: colors.background },
    content: { padding: visual.space.page, gap: visual.space.section },
    form: { gap: visual.space.section },
    field: { gap: visual.space.heading },
    caption: { ...visual.type.action, color: colors.textPrimary },
    heading: { ...visual.type.section, color: colors.textPrimary },
    meta: { ...visual.type.meta, color: colors.textSecondary },
    endpoint: {
      gap: visual.space.card,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.separator,
      paddingTop: visual.space.section,
    },
    dateTime: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "flex-end",
      gap: visual.space.card,
    },
    dateField: { flexGrow: 2, flexBasis: 180, minWidth: 0 },
    timeField: { flexGrow: 1, flexBasis: 130, minWidth: 0 },
    notes: { minHeight: 100, textAlignVertical: "top", paddingTop: 12 },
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
  });
