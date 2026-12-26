import { ItineraryItemDeleteFooter } from "./ItineraryItemDelete";
import type { ReactNode } from "react";
import { SheetScrollView } from "@/components/SheetScrollView";
import { HostedManualEditorContext, HostedManualEditorIntent, ManualEditorHeader } from "./ManualEditorHeader";
import { AiAdditionalDrafts } from "./AiAdditionalDrafts";
import { AiDraftReferences, AiFormAction, aiFormEnabled } from "./AiFormAction";
import { planFormPopulation, type FormSuggestion } from "./aiFormPopulation";
import type { ManualFormOriginal } from "@/data/repositories/manualFormDocuments";
import type { ManualDraftSlot } from "./ManualCreateDrafts";
import { AppIcon } from "@/components/AppIcon";
import { readLocalTripRepository } from "@/data/repositories/tripRepository";
import { ManualEditorPresentation } from "./ManualEditorPresentation";
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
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
  PlaceSearchSheet,
  type PlaceSearchResult,
} from "@/features/place-search/PlaceSearchSheet";
import type { PlaceSearchBinding } from "@/data/places/applePlaceProvider";
import { captureAccountScope } from "@/data/auth/accountRequestContext";
import { requireActiveUserId } from "@/data/auth/authRepository";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import {
  createDefaultManualRentalRepository,
  type ManualRentalDraft,
  type ManualRentalFields,
  type ManualRentalRepository,
} from "@/data/repositories/manualRentalRepository";
import { UiButton, UiText as Text } from "@/ui/controls";
import { UiDatePicker, UiFormRow, UiTextInput } from "@/ui/forms";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";
import { TripCalendarRangeField } from "./TripCalendarRangeField";

import { formatLocalClock, useHostedItineraryClock } from "./itineraryClockPicker";

type Opened = { repository: ManualRentalRepository; draft: ManualRentalDraft };
const sameRentalLocation = (fields: ManualRentalFields | undefined) =>
  !!fields?.pickupLocation.trim() && fields.pickupLocation === fields.returnLocation;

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

export function P4RentalEditor({
  tripId,
  localOnly = false,
  embedded = false,
  registerDismissHandler,
  draftSlot,
  draftVisible,
  draftFooter,
  itemId,
  initialDate,
  tripStartDate,
  tripEndDate,
  opened,
  onClose,
  onSaved,
  onDeleted,
  onChoosePlan,
  onChooseTransport,
}: {
  tripId: string;
  embedded?: boolean;
  localOnly?: boolean;
  draftSlot?: ManualDraftSlot;
  draftVisible?: boolean;
  draftFooter?: ReactNode;
  registerDismissHandler?: (handler: () => void) => () => void;
  itemId?: string;
  initialDate?: string | null;
  tripStartDate?: string | null;
  tripEndDate?: string | null;
  opened?: Opened;
  onClose(): void;
  onSaved(itemId: string): void;
  onDeleted?(itemId: string): void;
  onChoosePlan?(): void;
  onChooseTransport?(): void;
}) {
  useUiLocale();
  const hostedIntent = useContext(HostedManualEditorIntent);
  const FormScroll = useContext(HostedManualEditorContext) ? SheetScrollView : ScrollView;
  const styles = useThemedStyles(createStyles);
  const colors = useUiTheme();
  const [sameReturnLocation, setSameReturnLocation] = useState(
    sameRentalLocation(opened?.draft.fields),
  );
  const sameReturnRef = useRef(sameReturnLocation);
  const generation = getAccountGeneration();
  const identity = useRef({ tripId, itemId, opened });
  useLayoutEffect(() => {
    identity.current = { tripId, itemId, opened };
  }, [tripId, itemId, opened]);
  const alive = useRef(true);
  const closedRef = useRef(false);
  const [source, setSource] = useState<Opened | null>(opened ?? null);
  const [fields, setFields] = useState<ManualRentalFields | null>(
    opened ? structuredClone(opened.draft.fields) : null,
  );
  const fieldsRef = useRef(fields);
  const originals = useRef<ManualFormOriginal[]>([]);
  const touched = useRef(new Set<string>());
  const consumedSuggestion = useRef<FormSuggestion | undefined>(undefined);
  const [additionalSuggestions, setAdditionalSuggestions] = useState<FormSuggestion[]>(
    [],
  );

  const initialRef = useRef(opened ? JSON.stringify(opened.draft.fields) : "");
  const busyRef = useRef(false);
  const frozenRef = useRef(false);
  const unavailableRef = useRef(false);
  const firstAttemptRef = useRef<ManualRentalFields | null>(null);
  const [status, setStatus] = useState<"LOADING" | "READY" | "ERROR" | "UNAVAILABLE">(
    opened ? "READY" : "LOADING",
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
  const [saving, setSaving] = useState(false);
  const [frozen, setFrozen] = useState(false);
  useEffect(() => {
    alive.current = true;
    if (!opened) {
      void (async () => {
        try {
          const repository = await createDefaultManualRentalRepository();
          const draft = itemId
            ? await repository.read(tripId, itemId)
            : await repository.createDraft(tripId);
          if (!alive.current || generation !== getAccountGeneration()) return;
          const value = structuredClone(draft.fields);
          if (!itemId && initialDate) value.startDate = initialDate;
          setSource({ repository, draft });
          fieldsRef.current = value;
          sameReturnRef.current = sameRentalLocation(value);
          setSameReturnLocation(sameReturnRef.current);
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
    alive.current && (hostedIntent?.() ?? true) &&
    !closedRef.current &&
    generation === getAccountGeneration() &&
    identity.current.tripId === tripId &&
    identity.current.itemId === itemId &&
    identity.current.opened === opened;
  const change = (next: Partial<ManualRentalFields>) => {
    if (!current() || frozenRef.current || busyRef.current || !fieldsRef.current) return;
    for (const key of Object.keys(next)) {
      if (key === "rentalDetails") {
        const detail = (next as Partial<ManualRentalFields>).rentalDetails;
        if (detail)
          for (const [field, value] of Object.entries(detail)) {
            if (
              value !==
              (fieldsRef.current as ManualRentalFields).rentalDetails[
                field as keyof typeof detail
              ]
            )
              touched.current.add(`rentalDetails.${field}`);
          }
      } else touched.current.add(key);
    }
    const value = { ...fieldsRef.current, ...next };
    if (sameReturnRef.current && next.pickupLocation !== undefined)
      value.returnLocation = next.pickupLocation;
    fieldsRef.current = value;
    setFields(value);
  };
  const changeRentalDetail = (
    key: "supplier" | "reservedCategory" | "actualVehicleModel" | "verifiedPlate",
    value: string,
  ) => {
    if (!fieldsRef.current) return;
    change({
      rentalDetails: {
        ...fieldsRef.current.rentalDetails,
        [key]: value || null,
      },
    });
  };
  const placeRequest = useRef(0);
  const [placeError, setPlaceError] = useState(false);
  const [placeSearch, setPlaceSearch] = useState<{
    binding: PlaceSearchBinding;
    target: "pickupLocation" | "returnLocation";
    query: string;
  } | null>(null);
  const closePlaceSearch = () => {
    placeRequest.current++;
    setPlaceSearch(null);
  };
  const openPlaceSearch = async (target: "pickupLocation" | "returnLocation") => {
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
        query: snapshot[target],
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
    if (
      text === undefined ||
      text === null ||
      text.length > 500 ||
      (result.kind !== "MANUAL" && !text.trim())
    )
      return;
    const target = placeSearch.target;
    closePlaceSearch();
    // A selection supplies authored address text, never a qualified Core Place proof.
    change({ [target]: text });
  };
  const applyAdvice = (
    patch: Partial<ManualRentalFields>,
    suggestion?: FormSuggestion,
  ) => {
    if (!current() || busyRef.current || frozenRef.current || !fieldsRef.current) return;
    if (suggestion) {
      originals.current.push(
        ...suggestion.originals.filter(
          (original) => !originals.current.includes(original),
        ),
      );
    }
    if (
      patch.returnLocation !== undefined &&
      patch.returnLocation !== (patch.pickupLocation ?? fieldsRef.current?.pickupLocation)
    ) {
      sameReturnRef.current = false;
      setSameReturnLocation(false);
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
    const object = { ...suggestion.object };
    if ("rentalDetails" in object.fields) {
      const { rentalDetails, ...fields } = object.fields;
      object.fields = fields;
    }
    applyAdvice(planFormPopulation(value, object, touched.current).blank, suggestion);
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
    if (!source || !fieldsRef.current || busyRef.current || !current() || unavailableRef.current)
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
        ? await source.repository.save(
            source.draft,
            attempt,
            undefined,
            originals.current,
          )
        : await source.repository.save(source.draft, attempt);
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
  const valid =
    !!fields?.title.trim() &&
    !!fields.startDate &&
    !!fields.startTime &&
    !!fields.pickupLocation.trim() &&
    !!fields.endDate &&
    !!fields.endTime &&
    !!fields.returnLocation.trim() &&
    fields.endDate >= fields.startDate &&
    !(fields.endDate === fields.startDate && fields.endTime < fields.startTime);
  const saveDisabled =
    !valid || saving || status === "UNAVAILABLE" || (frozen && status !== "ERROR");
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
            title={t(itemId ? "tripCreate.editRental" : "tripCreate.newRental")}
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
                {t("tripCreate.rentalUnavailable")}
              </Text>
            ) : null}
            {status === "ERROR" ? (
              <Text accessibilityRole="alert" style={styles.meta}>
                {t("tripCreate.rentalRetrySame")}
              </Text>
            ) : null}
            {fields && source ? (
              <>
                {onChoosePlan ? (
                  <UiButton
                    label={t("tripCreate.activity")}
                    variant="text"
                    disabled={saving}
                    onPress={() => close(onChoosePlan)}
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
                  <AiDraftReferences suggestion={draftSlot?.suggestion} rentalCreate />
                  {!localOnly && aiFormEnabled && aiBinding ? (
                    <AiFormAction
                      key={JSON.stringify([tripId, generation, aiBinding])}
                      tripId={tripId}
                      family="P4"
                      presenting={draftVisible}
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
                    />
                  ) : null}
                  {additionalSuggestions.length > 0 && (
                    <AiAdditionalDrafts
                      tripId={tripId}
                      generation={generation}
                      suggestions={additionalSuggestions}
                      onClose={() => setAdditionalSuggestions([])}
                      renderDraft={(props) => <P4RentalEditor {...props} />}
                    />
                  )}
                  <View style={styles.field}>
                    <Text style={styles.caption}>{t("tripCreate.rentalName")}</Text>
                    <UiTextInput
                      accessibilityLabel={t("tripCreate.rentalName")}
                      placeholder={t("tripCreate.rentalName")}
                      value={fields.title}
                      maxLength={200}
                      editable={!saving && !frozen}
                      onChangeText={(title) => change({ title })}
                    />
                  </View>
                  <View onTouchEnd={Keyboard.dismiss}>
                    <TripCalendarRangeField
                      label={t("tripCreate.rentalDates")}
                      presentation="field"
                      value={{ start: fields.startDate, end: fields.endDate ?? "" }}
                      initialNavigationDate={tripStartDate ?? tripRange.start}
                      referenceRange={{
                        start: tripStartDate ?? tripRange.start,
                        end: tripEndDate ?? tripRange.end,
                      }}
                      markToday
                      disabled={saving || frozen}
                      onChange={({ start, end }) =>
                        change({ startDate: start, endDate: end })
                      }
                    />
                  </View>
                  <TimeField
                    label={t("tripCreate.rentalPickupTime")}
                    value={fields.startTime}
                    disabled={saving || frozen}
                    onChange={(startTime) => change({ startTime: startTime ?? "" })}
                  />
                  <View style={styles.field}>
                    <Text style={styles.caption}>
                      {t("tripCreate.rentalPickupPlace")}
                    </Text>
                    <UiTextInput
                      accessibilityLabel={t("tripCreate.rentalPickupPlace")}
                      placeholder={t("tripCreate.rentalPickupPlace")}
                      onFocus={() => void openPlaceSearch("pickupLocation")}
                      value={fields.pickupLocation}
                      maxLength={500}
                      editable={!saving && !frozen}
                      onChangeText={(pickupLocation) => change({ pickupLocation })}
                    />
                  </View>
                  <TimeField
                    label={t("tripCreate.rentalReturnTime")}
                    value={fields.endTime}
                    disabled={saving || frozen}
                    onChange={(endTime) => change({ endTime: endTime ?? "" })}
                  />
                  <View style={styles.field}>
                    <Text style={styles.caption}>
                      {t("tripCreate.rentalReturnPlace")}
                    </Text>
                    <Pressable
                      accessibilityRole="checkbox"
                      accessibilityLabel={t("tripCreate.rentalSameLocation")}
                      accessibilityState={{
                        checked: sameReturnLocation,
                        disabled: saving || frozen,
                      }}
                      disabled={saving || frozen}
                      style={styles.sameLocation}
                      onPress={() => {
                        if (!current() || busyRef.current || frozenRef.current) return;
                        sameReturnRef.current = !sameReturnRef.current;
                        setSameReturnLocation(sameReturnRef.current);
                        if (sameReturnRef.current)
                          change({
                            returnLocation: fieldsRef.current?.pickupLocation ?? "",
                          });
                      }}
                    >
                      <AppIcon
                        name={sameReturnLocation ? "checkmark.square.fill" : "square"}
                        size={20}
                        color={colors.accent}
                      />
                      <Text style={styles.meta}>
                        {t("tripCreate.rentalSameLocation")}
                      </Text>
                    </Pressable>
                    <UiTextInput
                      accessibilityLabel={t("tripCreate.rentalReturnPlace")}
                      placeholder={t("tripCreate.rentalReturnPlace")}
                      onFocus={() => {
                        if (!sameReturnRef.current)
                          void openPlaceSearch("returnLocation");
                      }}
                      value={fields.returnLocation}
                      maxLength={500}
                      editable={!saving && !frozen && !sameReturnLocation}
                      onChangeText={(returnLocation) => change({ returnLocation })}
                    />
                  </View>
                  {placeError ? (
                    <Text accessibilityRole="alert" style={styles.meta}>
                      {t("placeSearch.contextUnavailable")}
                    </Text>
                  ) : null}
                  {!valid ? (
                    <Text style={styles.meta}>
                      {t("tripCreate.rentalFieldsRequired")}
                    </Text>
                  ) : null}
                  {itemId ? (
                    <>
                      {(
                        [
                          ["supplier", "rentalSupplier"],
                          ["reservedCategory", "rentalReservedCategory"],
                          ["actualVehicleModel", "rentalActualModel"],
                          ["verifiedPlate", "rentalVerifiedPlate"],
                        ] as const
                      ).map(([field, label]) => (
                        <View key={field} style={styles.field}>
                          <Text style={styles.caption}>{t(`tripCreate.${label}`)}</Text>
                          <UiTextInput
                            accessibilityLabel={t(`tripCreate.${label}`)}
                            placeholder={t(`tripCreate.${label}`)}
                            value={fields.rentalDetails[field] ?? ""}
                            maxLength={field === "verifiedPlate" ? 64 : 500}
                            editable={!saving && !frozen}
                            onChangeText={(value) => changeRentalDetail(field, value)}
                          />
                        </View>
                      ))}
                    </>
                  ) : null}
                  <View style={styles.field}>
                    <Text style={styles.caption}>{t("tripCreate.rentalNotes")}</Text>
                    <UiTextInput
                      accessibilityLabel={t("tripCreate.rentalNotes")}
                      placeholder={t("tripCreate.rentalNotes")}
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
                family="P4"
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
    sameLocation: {
      flexDirection: "row",
      alignItems: "center",
      gap: visual.space.heading,
      minHeight: 44,
    },
    body: { flex: 1, backgroundColor: colors.background },
    content: { padding: visual.space.page, gap: visual.space.section },
    form: { gap: visual.space.section },
    field: { gap: visual.space.heading },
    caption: { ...visual.type.action, color: colors.textPrimary },
    notes: { minHeight: 100, textAlignVertical: "top", paddingTop: 12 },
    timeHost: { flex: 1 },
    timeBackdrop: {
      flex: 1,
      justifyContent: "flex-end",
      backgroundColor: colors.overlay,
    },
    timeSheet: {
      backgroundColor: colors.surface,
      borderTopLeftRadius: visual.radius.sheet,
      borderTopRightRadius: visual.radius.sheet,
      overflow: "hidden",
    },
    meta: { ...visual.type.meta, color: colors.textSecondary },
  });
