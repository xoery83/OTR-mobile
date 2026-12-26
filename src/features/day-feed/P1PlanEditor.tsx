import { ItineraryItemDeleteFooter } from "./ItineraryItemDelete";
import { SheetScrollView } from "@/components/SheetScrollView";
import { HostedManualEditorIntent, ManualEditorHeader } from "./ManualEditorHeader";
import {
  p3PlaceSelectionDraft,
  currentP3PlaceSelection,
  type P3PlaceSelectionDraft,
} from "./p3PlaceSelectionDraft";
import {
  PlaceSearchSheet,
  type PlaceSearchResult,
} from "@/features/place-search/PlaceSearchSheet";
import {
  readApplePlaceTimeZoneHint,
  type PlaceSearchBinding,
} from "@/data/places/applePlaceProvider";
import {
  openAdoptedEditorDraftRepository,
  type AdoptedEditorDraftSlot,
} from "@/data/repositories/adoptedEditorDraftRepository";
import { captureAccountScope, type AccountScope } from "@/data/auth/accountRequestContext";
import { ManualEditorPresentation } from "./ManualEditorPresentation";
import { useContext, useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  Keyboard,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { SheetHeader } from "@/components/SheetHeader";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { guestP1DraftInventory } from "@/data/auth/guestP1DraftInventory";
import {
  createDefaultManualPlanRepository,
  readLocalTripPrincipal,
  type ManualPlanDraft,
  type ManualPlanFields,
  type ManualPlanRepository,
} from "@/data/auth/localTripAccess";
import { UiButton, UiText as Text } from "@/ui/controls";
import { UiDatePicker, UiFormRow, UiTextInput } from "@/ui/forms";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";
import { TripCalendarRangeField } from "./TripCalendarRangeField";
import { PlanParticipantsField } from "./PlanParticipantsField";
import { AppIcon } from "@/components/AppIcon";
import { coreText } from "@/domain/trip/tripCoreV2";
import { nextCalendarDate } from "@/domain/trip/dayReadModel";

import { formatLocalClock, useHostedItineraryClock } from "./itineraryClockPicker";

type AdoptedP1Store = Awaited<ReturnType<typeof openAdoptedEditorDraftRepository>>;
type AdoptedP1Entry = {
  slot: Awaited<ReturnType<AdoptedP1Store["listP1Creates"]>>[number]["slot"];
  title: string;
};
type Opened = { repository: ManualPlanRepository; draft: ManualPlanDraft };

const planTitle = coreText(200);
const planAddress = coreText(500);
const planNotes = coreText(5000);
const isValidPlanAddress = (address: string) => planAddress.safeParse(address.trim()).success;

function invalidPlanText(fields: ManualPlanFields) {
  if (!planTitle.safeParse(fields.title.trim()).success)
    return { field: "title", limit: 200 } as const;
  if (fields.location !== null && !isValidPlanAddress(fields.location))
    return { field: "location", limit: 500 } as const;
  if (fields.description !== null && !planNotes.safeParse(fields.description).success)
    return { field: "notes", limit: 5000 } as const;
  return null;
}

function TimeField({
  label,
  value,
  defaultTime,
  zoneHint,
  disabled,
  onChange,
  onOpenChange,
}: {
  label: string;
  value: string | null;
  defaultTime?: string;
  zoneHint?: string;
  disabled: boolean;
  onChange(value: string | null): void;
  onOpenChange?(open: boolean): boolean | void;
}) {
  const openHostedClock = useHostedItineraryClock({
    label, disabled,
    zoneHint,
    onClose: () => onOpenChange?.(false),
    apply: selected => onChange(formatLocalClock(selected)),
    clear: () => onChange(null),
  });
  const styles = useThemedStyles(createStyles);
  const [open, setOpen] = useState(false);
  const changeOpen = (next: boolean) => {
    if (onOpenChange?.(next) !== false) setOpen(next);
  };
  const [selected, setSelected] = useState(new Date());
  return (
    <View style={styles.timeField}>
      <UiFormRow
        variant="field"
        label={label}
        value={value ?? t("tripCreate.notSet")}
        disabled={disabled}
        onPress={() => {
          if (onOpenChange?.(true) === false) return;
          Keyboard.dismiss();
          const date = new Date();
          const clock = value ?? defaultTime;
          date.setHours(
            clock ? +clock.slice(0, 2) : date.getHours(),
            clock ? +clock.slice(3, 5) : 0,
            0,
            0,
          );
          if (openHostedClock) {
            openHostedClock(date);
            return;
          }
          setSelected(date);
          setOpen(true);
        }}
      />
      <Modal
        visible={open}
        animationType="slide"
        transparent
        presentationStyle="overFullScreen"
        onRequestClose={() => changeOpen(false)}
      >
        <SafeAreaProvider style={styles.timeHost}>
          <View style={styles.timeBackdrop}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("common.cancel")}
              style={StyleSheet.absoluteFill}
              onPress={() => changeOpen(false)}
            />
            <SafeAreaView edges={["bottom", "left", "right"]} style={styles.timeSheet}>
              <SheetHeader
                category="picker"
                safeTop={false}
                title={label}
                onLeft={() => changeOpen(false)}
                onRight={() => {
                  if (!disabled)
                    onChange(
                      formatLocalClock(selected),
                    );
                  changeOpen(false);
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
              {open && zoneHint ? (
                <Text style={[styles.meta, styles.timeZoneHint]}>
                  {t("tripCreate.placeTimeZoneHint", { zone: zoneHint })}
                </Text>
              ) : null}
              <UiButton
                label={t("tripCreate.clearTime")}
                variant="text"
                disabled={disabled}
                onPress={() => {
                  onChange(null);
                  changeOpen(false);
                }}
              />
            </SafeAreaView>
          </View>
        </SafeAreaProvider>
      </Modal>
    </View>
  );
}

export function P1PlanEditor({
  tripId,
  embedded = false,
  registerDismissHandler,
  itemId,
  initialDate,
  initialStartTime,
  tripStartDate,
  tripEndDate,
  opened,
  onClose,
  onSaved,
  onDeleted,
  onChooseStay,
  onChooseRental,
  onChooseTransport,
  onFindPlace,
  previewFields,
  previewContextLabel,
  previewParticipationKnown = true,
}: {
  tripId: string;
  embedded?: boolean;
  registerDismissHandler?: (handler: () => void) => () => void;
  itemId?: string;
  initialDate?: string | null;
  initialStartTime?: string | null;
  tripStartDate?: string | null;
  tripEndDate?: string | null;
  opened?: Opened;
  onClose(): void;
  onSaved(itemId: string): void;
  onDeleted?(itemId: string): void;
  onChooseStay?(): void;
  onChooseRental?(): void;
  onChooseTransport?(): void;
  onFindPlace?(current: string): void;
  // DEV visual fixture only; never a Repository draft or a writable Item.
  previewFields?: ManualPlanFields;
  previewContextLabel?: string;
  previewParticipationKnown?: boolean;
}) {
  useUiLocale();
  const hostedIntent = useContext(HostedManualEditorIntent);
  const FormScroll = hostedIntent ? SheetScrollView : ScrollView;
  const styles = useThemedStyles(createStyles);
  const colors = useUiTheme();
  const preview = typeof __DEV__ !== "undefined" && __DEV__ ? previewFields : undefined;
  const generation = getAccountGeneration();
  const alive = useRef(true);
  const closedRef = useRef(false);
  const [source, setSource] = useState<Opened | null>(opened ?? null);
  const sourceRef = useRef(opened ? { value: opened, tripId, itemId, generation } : null);
  const [fields, setFields] = useState<ManualPlanFields | null>(
    opened
      ? structuredClone(opened.draft.fields)
      : preview
        ? structuredClone(preview)
        : null,
  );
  const fieldsRef = useRef(fields);
  const adopted = useRef<{
    scope: AccountScope;
    slot: AdoptedEditorDraftSlot;
    store: AdoptedP1Store;
  } | null>(null);
  const [usingAdoptedDraft, setUsingAdoptedDraft] = useState(false);
  const [adoptedChoices, setAdoptedChoices] = useState<{
    scope: AccountScope;
    tripId: string;
    itemId: string | undefined;
    entries: AdoptedP1Entry[];
    store: AdoptedP1Store;
  } | null>(null);
  const selectedPlaceDraft = useRef<P3PlaceSelectionDraft | null>(null);
  const locationInputRevision = useRef(0);
  const firstPlaceAttemptRef = useRef<P3PlaceSelectionDraft | null>(null);
  const [placeZoneHint, setPlaceZoneHint] = useState<{
    draft: ManualPlanDraft;
    tripId: string;
    generation: number;
    address: string;
    zone: string;
  } | null>(null);
  const visiblePlaceZone =
    placeZoneHint &&
    placeZoneHint.tripId === tripId &&
    placeZoneHint.generation === generation &&
    generation === getAccountGeneration() &&
    placeZoneHint.draft === source?.draft &&
    fields?.location === placeZoneHint.address
      ? placeZoneHint.zone
      : undefined;
  const initialRef = useRef(
    opened
      ? JSON.stringify(opened.draft.initialFields ?? opened.draft.fields)
      : preview
        ? JSON.stringify(preview)
        : "",
  );
  const busyRef = useRef(false);
  const frozenRef = useRef(false);
  const unavailableRef = useRef(false);
  const firstAttemptRef = useRef<ManualPlanFields | null>(null);
  const handoffRef = useRef<symbol | null>(null);
  const pickerOpen = useRef({ date: false, start: false, end: false });
  const [handoffFrozen, setHandoffFrozen] = useState(false);
  const [status, setStatus] = useState<"LOADING" | "READY" | "ERROR" | "UNAVAILABLE">(
    opened || preview ? "READY" : "LOADING",
  );
  const placeRequest = useRef({ ticket: 0 });
  const [placeSearch, setPlaceSearch] = useState<{
    binding: PlaceSearchBinding;
    query: string;
    target: "FIND_PLACE" | "LOCATION";
    fields: ManualPlanFields;
  } | null>(null);
  const placeSearchRef = useRef(placeSearch);
  const [placeError, setPlaceError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveFrozen, setFrozen] = useState(false);
  const frozen = saveFrozen || handoffFrozen;
  useEffect(() => {
    const placeRequests = placeRequest.current;
    alive.current = true;
    if (!opened && !preview) {
      void (async () => {
        try {
          const repository = await createDefaultManualPlanRepository();
          const draft = itemId
            ? await repository.read(tripId, itemId)
            : await repository.createDraft(tripId);
          if (!alive.current || generation !== getAccountGeneration()) return;
          const value = structuredClone(draft.fields);
          if (!itemId && initialDate) value.startDate = initialDate;
          if (!itemId && initialStartTime &&
              /^([01]\d|2[0-3]):[0-5]\d$/.test(initialStartTime))
            value.startTime = initialStartTime;
          const valueSource = { repository, draft };
          sourceRef.current = { value: valueSource, tripId, itemId, generation };
          setSource(valueSource);
          fieldsRef.current = value;
          setFields(value);
          initialRef.current = JSON.stringify(draft.initialFields ?? value);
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
      placeRequests.ticket++;
    };
  }, [tripId, itemId, initialDate, initialStartTime, opened, generation, preview]);
  const current = useCallback(
    () =>
      alive.current && (hostedIntent?.() ?? true) &&
      !closedRef.current &&
      generation === getAccountGeneration() &&
      (!sourceRef.current || sourceRef.current.generation === generation),
    [generation, hostedIntent],
  );
  useEffect(() => {
    if (preview) return;
    let cancelled = false;
    void (async () => {
      const principal = await readLocalTripPrincipal();
      if (principal?.kind !== "ACCOUNT") return;
      const scope = { accountId: principal.accountId, generation };
      const store = await openAdoptedEditorDraftRepository();
      const entries = itemId
        ? (await store.listEdits({ ...scope, tripId }))
            .filter(entry => entry.itemId === itemId)
            .map(({ slot }) => ({ slot, title: "" }))
        : (await store.listP1Creates(scope, tripId))
            .map(({ slot, snapshot }) => ({ slot, title: snapshot.fields.title }));
      if (!cancelled && current()) setAdoptedChoices({ scope, tripId, itemId, entries, store });
    })().catch(() => undefined);
    return () => { cancelled = true; };
  }, [current, generation, itemId, preview, tripId]);
  function changePickerOpen(which: "date" | "start" | "end", open: boolean) {
    if (!current() || handoffRef.current) return false;
    pickerOpen.current[which] = open;
    return true;
  }
  useEffect(() => {
    if (preview) return;
    return guestP1DraftInventory.register({
      freeze() {
        const openedSource = sourceRef.current;
        if (
          !current() ||
          !openedSource ||
          openedSource.tripId !== tripId ||
          openedSource.itemId !== itemId ||
          openedSource.generation !== generation ||
          !fieldsRef.current ||
          busyRef.current ||
          frozenRef.current ||
          firstAttemptRef.current ||
          handoffRef.current ||
          placeSearchRef.current ||
          Object.values(pickerOpen.current).some(Boolean)
        )
          throw Error("GUEST_P1_DRAFT_NOT_READY");
        const snapshot = {
          schemaId: "otr.auth.guest-p1-draft/1" as const,
          tripId,
          itemId: openedSource.value.draft.itemId,
          mode: openedSource.value.draft.mode,
          fields: structuredClone(fieldsRef.current),
          initialFields: JSON.parse(initialRef.current) as ManualPlanFields,
          firstAttempt: null,
          placeSelection: null,
        };
        const ticket = Symbol("guest-p1-draft");
        handoffRef.current = ticket;
        placeRequest.current.ticket++;
        setHandoffFrozen(true);
        return {
          snapshot,
          isCurrent: () =>
            current() &&
            handoffRef.current === ticket &&
            !Object.values(pickerOpen.current).some(Boolean) &&
            sourceRef.current === openedSource,
          resume() {
            if (handoffRef.current !== ticket) return;
            handoffRef.current = null;
            if (alive.current) setHandoffFrozen(false);
          },
        };
      },
    });
  }, [tripId, itemId, generation, preview, current]);
  const change = (next: Partial<ManualPlanFields>) => {
    if (
      !current() ||
      handoffRef.current ||
      frozenRef.current ||
      busyRef.current ||
      !fieldsRef.current
    )
      return;
    if (Object.prototype.hasOwnProperty.call(next, "location")) {
      setPlaceZoneHint(null);
      locationInputRevision.current++;
      selectedPlaceDraft.current = null;
    }
    const value = { ...fieldsRef.current, ...next };
    fieldsRef.current = value;
    setFields(value);
    setAdoptedChoices(null);
  };
  const closePlaceSearch = () => {
    placeRequest.current.ticket++;
    placeSearchRef.current = null;
    setPlaceSearch(null);
  };
  const openPlaceSearch = async (target: "FIND_PLACE" | "LOCATION") => {
    const snapshot = fieldsRef.current;
    if (
      !snapshot ||
      !source ||
      !current() ||
      handoffRef.current ||
      busyRef.current ||
      frozenRef.current
    )
      return;
    const ticket = ++placeRequest.current.ticket;
    setPlaceError(false);
    try {
      // The MapKit owner is an existing local editor identity, not Cloud authority.
      const account = await captureAccountScope(async () => {
        const principal = await readLocalTripPrincipal();
        if (principal?.kind === "ACCOUNT") return principal.accountId;
        if (principal?.kind === "GUEST") return principal.localId;
        throw new Error("LOCAL_TRIP_PRINCIPAL_REQUIRED");
      });
      if (
        !current() ||
        account.generation !== generation ||
        ticket !== placeRequest.current.ticket ||
        fieldsRef.current !== snapshot ||
        handoffRef.current ||
        busyRef.current ||
        frozenRef.current
      )
        return;
      const binding: PlaceSearchBinding = Object.freeze({
        accountId: account.accountId,
        tripId,
        editorId: source.draft.itemId,
        accountGeneration: generation,
        isCurrent: () =>
          current() &&
          ticket === placeRequest.current.ticket &&
          fieldsRef.current === snapshot &&
          !handoffRef.current &&
          !busyRef.current &&
          !frozenRef.current,
      });
      const selection = {
        binding,
        target,
        query: snapshot.location || snapshot.title,
        fields: snapshot,
      };
      placeSearchRef.current = selection;
      setPlaceSearch(selection);
    } catch {
      if (current() && ticket === placeRequest.current.ticket) setPlaceError(true);
    }
  };
  const confirmPlace = (result: PlaceSearchResult) => {
    const search = placeSearch;
    if (!search || !search.binding.isCurrent() || fieldsRef.current !== search.fields)
      return;
    if (result.kind === "MANUAL") {
      if (!isValidPlanAddress(result.text)) return;
      closePlaceSearch();
      change({ location: result.text || null });
    } else {
      if (!result.place.address?.trim() || !isValidPlanAddress(result.place.address)) return;
      closePlaceSearch();
      change({ location: result.place.address });
      if (source)
        selectedPlaceDraft.current = p3PlaceSelectionDraft(result.place, {
          tripId,
          itemId: source.draft.itemId,
          accountGeneration: generation,
          inputRevision: locationInputRevision.current,
          location: fieldsRef.current?.location ?? null,
        });
      const zone =
        result.place.provider === "apple" && result.place.kind === "mapItem"
          ? readApplePlaceTimeZoneHint(result.place.timeZoneIdentifier)
          : undefined;
      if (zone && source)
        setPlaceZoneHint({
          draft: source.draft,
          tripId,
          generation,
          address: result.place.address,
          zone,
        });
    }
  };
  const openAdoptedDraft = async (entry: AdoptedP1Entry) => {
    if (!source || !adoptedChoices || !current() || busyRef.current || handoffRef.current ||
        adoptedChoices.tripId !== tripId || adoptedChoices.itemId !== itemId ||
        adoptedChoices.scope.generation !== generation ||
        JSON.stringify(fieldsRef.current) !== initialRef.current)
      return;
    const { scope, store } = adoptedChoices;
    const priorSource = source;
    busyRef.current = true;
    setStatus("LOADING");
    try {
      const draft = itemId
        ? await priorSource.repository.restoreAdoptedEditDraft(tripId, itemId, entry.slot)
        : await priorSource.repository.restoreAdoptedCreateDraft(tripId, entry.slot);
      if (!current() || sourceRef.current?.value !== priorSource) return;
      const value = structuredClone(draft.fields);
      const next = { repository: priorSource.repository, draft };
      adopted.current = { scope, slot: entry.slot, store };
      setUsingAdoptedDraft(true);
      setAdoptedChoices(null);
      sourceRef.current = { value: next, tripId, itemId, generation };
      setSource(next);
      fieldsRef.current = value;
      setFields(value);
      initialRef.current = JSON.stringify(draft.initialFields ?? value);
      setStatus("READY");
    } catch (error) {
      if (!current()) return;
      if (error instanceof Error && (
        error.message === "GUEST_P1_RESTORE_ITEM_EXISTS" ||
        error.message === "ADOPTED_EDITOR_DRAFT_CONFLICT"
      )) {
        setStatus("READY");
        Alert.alert(t(error.message === "GUEST_P1_RESTORE_ITEM_EXISTS"
          ? "tripCreate.retainedDraftItemExists" : "tripCreate.adoptedDraftConflict"), undefined, [
          { text: t("common.cancel"), style: "cancel" },
          {
            text: t("actionIsland.discard"), style: "destructive",
            onPress: () => {
              if (!current() || busyRef.current) return;
              void store.dismiss(scope, entry.slot).then(() => {
                if (current()) setAdoptedChoices({ ...adoptedChoices,
                  entries: adoptedChoices.entries.filter(candidate => candidate.slot !== entry.slot) });
              }, () => { if (current()) setStatus("ERROR"); });
            },
          },
        ]);
      } else {
        setStatus("ERROR");
      }
    } finally {
      busyRef.current = false;
    }
  };
  const participationNeedsReview = usingAdoptedDraft && !!fields && !!source &&
    (fields.participation.mode === "SELECTED_MEMBERS"
      ? fields.participation.people.some(personId =>
          !source.draft.participantOptions.some(option => option.personId === personId))
      : fields.participation.mode === "SELF" && fields.participation.selfPersonId !== null &&
        !source.draft.participantOptions.some(option => option.isCurrentActor &&
          option.personId === fields.participation.selfPersonId));
  const close = (then = onClose) => {
    if (!current() || handoffRef.current || busyRef.current) return;
    const dirty = adopted.current !== null ||
      (fieldsRef.current !== null &&
       JSON.stringify(fieldsRef.current) !== initialRef.current);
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
          if (!current() || handoffRef.current || busyRef.current) return;
          const complete = () => {
            if (!current()) return;
            if (!hostedIntent) closedRef.current = true;
            then();
          };
          const retained = adopted.current;
          if (!retained) complete();
          else void retained.store.dismiss(retained.scope, retained.slot).then(complete, () => {
            if (current()) setStatus("ERROR");
          });
        },
      },
    ]);
  };
  const save = async () => {
    if (
      !source ||
      !fieldsRef.current ||
      handoffRef.current ||
      busyRef.current ||
      unavailableRef.current ||
      participationNeedsReview ||
      invalidPlanText(fieldsRef.current) !== null ||
      !current()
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
        ? await source.repository.save(source.draft, attempt, {
            intent: "ACCEPT_SELECTED_APPLE_PLACE_V1",
            draft: placeAttempt,
          })
        : await source.repository.save(source.draft, attempt);
      const retained = adopted.current;
      if (retained) await retained.store.dismiss(retained.scope, retained.slot).catch(() => undefined);
      if (current()) onSaved(result.itemId);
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
  const textIssue = fields ? invalidPlanText(fields) : null;
  const textFieldLabels = {
    title: t("tripCreate.planName"),
    location: t("tripCreate.planLocation"),
    notes: t("tripCreate.planNotes"),
  };
  const valid =
    textIssue === null &&
    !!fields?.title.trim() &&
    !!fields.startDate &&
    !participationNeedsReview &&
    (fields.participation.mode !== "SELECTED_MEMBERS" ||
      fields.participation.people.length > 0) &&
    (!fields.endDate || fields.endDate >= fields.startDate) &&
    (!fields.endTime || !!fields.endDate) &&
    !(
      fields.endDate === fields.startDate &&
      fields.startTime &&
      fields.endTime &&
      fields.endTime < fields.startTime
    );
  return (
    <ManualEditorPresentation
      embedded={embedded}
      registerDismissHandler={registerDismissHandler}
      onClose={() => close()}
    >
      <SafeAreaProvider style={styles.body}>
        <ManualEditorHeader
          category="form"
          title={t(itemId ? "tripCreate.editPlan" : "tripCreate.newPlan")}
          rightLabel={t("ui.save")}
          rightDisabled={
            !!preview ||
            !valid ||
            saving ||
            handoffFrozen ||
            (frozen && status !== "ERROR")
          }
          onRight={() => void save()}
          leftLabel={t("common.cancel")}
          leftDisabled={saving || handoffFrozen}
          onLeft={() => close()}
        />
        <FormScroll
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets
          keyboardDismissMode="interactive"
          style={styles.body}
          contentContainerStyle={styles.content}
        >
          {adoptedChoices?.scope.generation === generation && adoptedChoices.tripId === tripId &&
            adoptedChoices.itemId === itemId
            ? adoptedChoices.entries.map((entry) => (
                <UiButton
                  key={`${entry.slot.adoptionId}:${entry.slot.id}`}
                  variant="text"
                  disabled={saving || status === "LOADING"}
                  label={t("tripCreate.resumeDraft", { name: entry.title || fields?.title || t("tripCreate.newPlan") })}
                  onPress={() => void openAdoptedDraft(entry)}
                />
              ))
            : null}
          {preview ? (
            <Text style={styles.meta}>
              {previewContextLabel ?? t("fidelity.previewOnly")}
            </Text>
          ) : null}
          {status === "LOADING" ? (
            <Text style={styles.meta}>{t("dayFeed.loading")}</Text>
          ) : null}
          {status === "UNAVAILABLE" ? (
            <Text accessibilityRole="alert" style={styles.meta}>
              {t("tripCreate.planUnavailable")}
            </Text>
          ) : null}
          {status === "ERROR" ? (
            <Text accessibilityRole="alert" style={styles.meta}>
              {t("tripCreate.planRetrySame")}
            </Text>
          ) : null}
          {fields && (source || preview) ? (
            <>
              {onChooseStay ? (
                <UiButton
                  label={t("tripCreate.stay")}
                  variant="text"
                  disabled={saving || handoffFrozen}
                  onPress={() => close(onChooseStay)}
                />
              ) : null}
              {onChooseRental ? (
                <UiButton
                  label={t("tripCreate.rental")}
                  variant="text"
                  disabled={saving || handoffFrozen}
                  onPress={() => close(onChooseRental)}
                />
              ) : null}
              {onChooseTransport ? (
                <UiButton
                  label={t("tripCreate.transport")}
                  variant="text"
                  disabled={saving || handoffFrozen}
                  onPress={() => close(onChooseTransport)}
                />
              ) : null}
              <View style={styles.form}>
                {textIssue ? (
                  <Text accessibilityRole="alert" style={styles.meta}>
                    {t("tripCreate.planTextLimit", { field: textFieldLabels[textIssue.field], limit: textIssue.limit })}
                  </Text>
                ) : null}
                <View style={styles.field}>
                  <Text style={styles.caption}>{t("tripCreate.planName")}</Text>
                  <UiTextInput
                    accessibilityLabel={t("tripCreate.planName")}
                    placeholder={t("tripCreate.planName")}
                    value={fields.title}
                    editable={!saving && !frozen}
                    onChangeText={(title) => change({ title })}
                  />
                </View>
                <View style={styles.field}>
                  <View style={styles.labelRow}>
                    <Text style={styles.caption}>{t("tripCreate.planLocation")}</Text>
                    <UiButton
                      label={t("tripCreate.findPlace")}
                      variant="text"
                      disabled={!!preview || saving || frozen}
                      onPress={() => {
                        Keyboard.dismiss();
                        if (onFindPlace)
                          onFindPlace(
                            fieldsRef.current?.location || fieldsRef.current?.title || "",
                          );
                        else void openPlaceSearch("LOCATION");
                      }}
                    />
                  </View>
                  <View>
                    <UiTextInput
                      accessibilityLabel={t("tripCreate.planLocation")}
                      placeholder={t("tripCreate.planLocation")}
                      value={fields.location ?? ""}
                      editable={!saving && !frozen}
                      style={styles.locationInput}
                      onFocus={() => {
                        Keyboard.dismiss();
                        void openPlaceSearch("LOCATION");
                      }}
                      onChangeText={(location) => change({ location: location || null })}
                    />
                    {fields.location ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t("tripCreate.clearLocation")}
                        disabled={saving || frozen}
                        onPress={() => change({ location: null })}
                        style={styles.clearLocation}
                      >
                        <AppIcon name="xmark.circle.fill" color={colors.textSecondary} />
                      </Pressable>
                    ) : null}
                  </View>
                  {placeError ? (
                    <Text accessibilityRole="alert" style={styles.meta}>
                      {t("placeSearch.contextUnavailable")}
                    </Text>
                  ) : null}
                </View>
                <TripCalendarRangeField
                  label={t("tripCreate.itemDate")}
                  onOpenChange={(open) => changePickerOpen("date", open)}
                  presentation="field"
                  value={{ start: fields.startDate, end: fields.endDate ?? "" }}
                  referenceRange={{ start: tripStartDate ?? "", end: tripEndDate ?? "" }}
                  initialNavigationDate={tripStartDate}
                  disabled={saving || frozen}
                  onChange={({ start, end }) =>
                    change({
                      startDate: start,
                      endDate: end || null,
                      ...(end ? {} : { endTime: null }),
                    })
                  }
                />
                {!fields.startDate ? (
                  <Text style={styles.meta}>{t("tripCreate.planStartRequired")}</Text>
                ) : null}
                <View style={styles.times}>
                  <TimeField
                    label={t("tripCreate.startTime")}
                    onOpenChange={(open) => changePickerOpen("start", open)}
                    zoneHint={visiblePlaceZone}
                    value={fields.startTime}
                    disabled={saving || frozen}
                    onChange={(startTime) => change({ startTime })}
                  />
                  <TimeField
                    label={t("tripCreate.endTime")}
                    onOpenChange={(open) => changePickerOpen("end", open)}
                    zoneHint={visiblePlaceZone}
                    value={fields.endTime}
                    defaultTime={
                      fields.startTime
                        ? `${String((Number(fields.startTime.slice(0, 2)) + 1) % 24).padStart(2, "0")}:${fields.startTime.slice(3, 5)}`
                        : undefined
                    }
                    disabled={saving || frozen || !fields.startDate}
                    onChange={(endTime) =>
                      change({
                        endTime,
                        ...(endTime && !fields.endDate
                          ? {
                              endDate:
                                fields.startTime && endTime < fields.startTime
                                  ? nextCalendarDate(fields.startDate)
                                  : fields.startDate,
                            }
                          : {}),
                      })
                    }
                  />
                </View>
                <View style={styles.field}>
                  <Text style={styles.caption}>{t("tripCreate.planNotes")}</Text>
                  <UiTextInput
                    accessibilityLabel={t("tripCreate.planNotes")}
                    placeholder={t("tripCreate.addNote")}
                    value={fields.description ?? ""}
                    multiline
                    style={styles.notes}
                    editable={!saving && !frozen}
                    onChangeText={(description) =>
                      change({ description: description || null })
                    }
                  />
                </View>
                {participationNeedsReview ? (
                  <Text accessibilityRole="alert" style={styles.meta}>{t("tripCreate.adoptedParticipantsReview")}</Text>
                ) : null}
                {preview && !previewParticipationKnown ? (
                  <Text style={styles.meta}>{t("fidelity.participantsUnknown")}</Text>
                ) : (
                  <PlanParticipantsField
                    value={fields.participation}
                    options={source?.draft.participantOptions ?? []}
                    disabled={saving || frozen}
                    onChange={(participation) => change({ participation })}
                  />
                )}
              </View>
            </>
          ) : null}
          {itemId && onDeleted ? (
            <ItineraryItemDeleteFooter
              family="P1"
              tripId={tripId}
              itemId={itemId}
              generation={generation}
              disabled={saving || frozen}
              isCurrent={current}
              onDeleted={onDeleted}
            />
          ) : null}
        </FormScroll>
        {placeSearch &&
        placeSearch.binding.tripId === tripId &&
        placeSearch.binding.editorId === source?.draft.itemId &&
        placeSearch.binding.accountGeneration === generation ? (
          <PlaceSearchSheet
            binding={placeSearch.binding}
            initialQuery={placeSearch.query}
            nameChoice={false}
            selectionMode="immediate"
            isValidAddress={isValidPlanAddress}
            onCancel={closePlaceSearch}
            onConfirm={confirmPlace}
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
    meta: { ...visual.type.meta, color: colors.textSecondary },
    timeZoneHint: { textAlign: "center", paddingHorizontal: visual.space.page },
    form: { gap: visual.space.section },
    field: { gap: visual.space.heading },
    caption: { ...visual.type.action, color: colors.textPrimary },
    labelRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      flexWrap: "wrap",
    },
    locationInput: { paddingRight: 48 },
    clearLocation: {
      position: "absolute",
      right: 0,
      top: 0,
      bottom: 0,
      width: 44,
      alignItems: "center",
      justifyContent: "center",
    },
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
    notes: { minHeight: 100, textAlignVertical: "top", paddingTop: 12 },
  });
