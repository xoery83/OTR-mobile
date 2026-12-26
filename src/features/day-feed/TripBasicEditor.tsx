import { guestTripDraftSnapshotSchema } from "@/domain/auth/guestTripDraft";
import { guestTripDraftInventory } from "@/data/auth/guestTripDraftInventory";
import type { Json } from "@/domain/trip/tripCoreV2Json";
import { CreateTripDestinations } from "./CreateTripDestinations";
import { destinationDraft, destinationInputs } from "./tripDestinationDraft";
import type { LocalTripDestinationsChange } from "@/domain/trip/localTripDestinationUpdate";
import type { LocalTripDestinationInput } from "@/domain/trip/localTripDestination";
import type { TripDestinationDraftSelection } from "@/data/places/tripDestinationSelection";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type ComponentType } from "react";
import { Alert, Modal, ScrollView, StyleSheet, View } from "react-native";
import type { BuiltInTripCoverId, Trip } from "@/domain/trip/types";
import {
  tripMetadataSchema,
  type TripMetadata,
} from "@/domain/trip/tripMetadataContract";
import { UiButton, UiSection, UiText } from "@/ui/controls";
import { t } from "@/ui/locale";
import type { TripDeleteStatus } from "@/data/repositories/tripDeleteRepository";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";
import { TripCoverPicker } from "./TripCoverPicker";
import { TripMetadataFields } from "./TripMetadataFields";
import {
  readTripPreparationSetupRepository,
  type TripPreparationSetup,
} from "@/data/repositories/tripPreparationSetupRepository";
import { TripCurrencyRow } from "./TripSetupRows";
import { SheetHeader } from "@/components/SheetHeader";
import type { SheetRoutePanel } from "@/components/SheetRoutePanel";
import { rawTripCover } from "@/features/trip-cover/coverDecision";
import {
  isTripCoverAssetId,
  parseTripPhotoCoverRef,
  tripPhotoCoverRef,
  type TripCoverChoice,
  type TripCoverUpdate,
} from "@/domain/trip/tripCoverAssets";
import * as ImagePicker from "expo-image-picker";
import { readLocalTripPhotoRepository } from "@/data/repositories/tripPhotoRepository";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { SafeAreaView } from "react-native-safe-area-context";
import { CurrencySettingsScreen } from "@/features/ledger/CurrencySettingsScreen";
import { createUuid } from "@/domain/localId";
import { captureAccountRequestContext } from "@/data/auth/accountRequestContext";
import { requireAdoptedUserId } from "@/data/auth/authRepository";
import {
  openAdoptedEditorDraftRepository,
  type AdoptedEditorDraftSlot,
} from "@/data/repositories/adoptedEditorDraftRepository";
import type { StructuredTripMetadataSnapshot } from "@/domain/trip/tripStructuredDestinationContract";

export function TripBasicEditor({
  trip,
  onSelectCover,
  onSaveMetadata,
  metadataEditable,
  setup = null,
  currencyAvailable = false,
  coverAvailable = true,
  onSavingChange,
  registerDismiss,
  onDirtyChange,
  onClose,
  guestLocal = false,
  readGuestRecoveryContext,
  onHandoffFrozenChange,
  adoptedMetadataBase,
  readAdoptedMetadataBase,
  SheetPanel,
  openCoverLibrary,
  openCurrencySettings,
  prepareTripDelete,
}: {
  trip: Pick<
    Trip,
    | "id"
    | "name"
    | "destinations"
    | "destination"
    | "startDate"
    | "endDate"
    | "selectedCoverAssetId"
    | "selectedCoverAssetIdRaw"
  >;
  metadataEditable: boolean;
  adoptedMetadataBase?: StructuredTripMetadataSnapshot | null;
  readAdoptedMetadataBase?(): Promise<{
    confirmed: StructuredTripMetadataSnapshot | null;
    pendingOperationIds: readonly string[];
  }>;
  SheetPanel?: ComponentType<ComponentProps<typeof SheetRoutePanel>>;
  openCoverLibrary?: ComponentProps<typeof TripCoverPicker>["openLibrary"];
  openCurrencySettings?(tripId: string, onClose: () => void): boolean;
  prepareTripDelete?(): Promise<{ recovering: boolean; execute(): Promise<TripDeleteStatus> }>;
  onSelectCover(id: BuiltInTripCoverId | null): Promise<void>;
  onSaveMetadata(
    before: TripMetadata,
    after: TripMetadata,
    cover: TripCoverUpdate | undefined,
    operationId: string,
    destinations?: LocalTripDestinationsChange,
    adoptedDraftSlot?: AdoptedEditorDraftSlot,
  ): Promise<void>;
  setup?: TripPreparationSetup | null;
  currencyAvailable?: boolean;
  coverAvailable?: boolean;
  onSavingChange?(saving: boolean): void;
  registerDismiss?(handler: (() => void) | null): void;
  onDirtyChange?(dirty: boolean): void;
  onClose?(): void;
  guestLocal?: boolean;
  readGuestRecoveryContext?(): Json;
  onHandoffFrozenChange?(frozen: boolean): void;
}) {
  useUiLocale();
  const styles = useThemedStyles(createStyles);
  const [before, setBefore] = useState<TripMetadata>({
    name: trip.name,
    destination: trip.destination,
    startDate: trip.startDate,
    endDate: trip.endDate,
  });
  const [beforeCover, setBeforeCover] = useState(rawTripCover(trip));
  const initialRaw = rawTripCover(trip);
  const initialPhotoId = parseTripPhotoCoverRef(initialRaw);
  const [draftCover, setDraftCover] = useState<TripCoverChoice | null>(
    isTripCoverAssetId(initialRaw)
      ? initialRaw
      : initialPhotoId
        ? tripPhotoCoverRef(initialPhotoId)
        : null,
  );
  const alive = useRef(true);
  const draftHandoff = useRef<symbol | null>(null);
  const [handoffFrozen, setHandoffFrozen] = useState(false);
  const calendarOpen = useRef(false);
  const recoveryReader = useRef(readGuestRecoveryContext);
  const handoffNotify = useRef(onHandoffFrozenChange);
  const [generation] = useState(() => getAccountGeneration());
  const [openedTripId] = useState(trip.id);
  const latestTripId = useRef(trip.id);
  useLayoutEffect(() => {
    latestTripId.current = trip.id;
  }, [trip.id]);
  const current = useCallback(
    () =>
      alive.current &&
      !draftHandoff.current &&
      generation === getAccountGeneration() &&
      latestTripId.current === openedTripId,
    [generation, openedTripId],
  );
  const [editorId] = useState(() => createUuid());
  const [initialDestinations, setInitialDestinations] = useState<
    readonly TripDestinationDraftSelection[]
  >(() =>
    trip.destinations?.length
      ? destinationDraft(trip.destinations)
      : trip.destination
        ? [{ localId: createUuid(), text: trip.destination, source: "MANUAL" }]
        : [],
  );
  const [destinationItems, setDestinationItems] =
    useState<readonly TripDestinationDraftSelection[]>(initialDestinations);
  const [destinationsBefore, setDestinationsBefore] = useState<
    readonly LocalTripDestinationInput[]
  >(trip.destinations?.map(({ ordinal: _ordinal, ...item }) => item) ?? []);
  const [destinationBusy, setDestinationBusy] = useState(false);
  const [destinationQueryDirty, setDestinationQueryDirty] = useState(false);
  const destinationChanged =
    JSON.stringify(destinationItems) !== JSON.stringify(initialDestinations);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const [coverChanged, setCoverChanged] = useState(false);
  const busy = useRef(false);
  const saveIntent = useRef<{
    fingerprint: string;
    operationId: string;
    destinationsOperationId: string;
  } | null>(null);
  const [name, setName] = useState(trip.name),
    [destination, setDestination] = useState(trip.destination ?? ""),
    [start, setStart] = useState(trip.startDate ?? ""),
    [end, setEnd] = useState(trip.endDate ?? ""),
    [saving, setSaving] = useState(false),
    [error, setError] = useState<{ conflict: boolean } | null>(null),
    [deleteStatus, setDeleteStatus] = useState<TripDeleteStatus | null>(null),
    [coverPhotoError, setCoverPhotoError] = useState(false),
    [saved, setSaved] = useState(false);
  const canCheckTripDeletion = !!prepareTripDelete && !guestLocal;
  useEffect(() => {
    if (!canCheckTripDeletion) return;
    let active = true;
    void import("@/data/repositories/tripDeleteRepository")
      .then(({ readTripDeleteRepository }) => readTripDeleteRepository())
      .then((repository) => repository.isPending(trip.id))
      .then((pending) => {
        if (pending && active && current())
          setDeleteStatus((previous) => previous ?? "PENDING");
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, [canCheckTripDeletion, current, trip.id]);
  const after = {
    name: name.trim(),
    destination: destinationChanged ? null : destination.trim() || null,
    startDate: start || null,
    endDate: end || null,
  };
  const valid = tripMetadataSchema.safeParse(after).success;
  const dirty =
    destinationChanged ||
    after.name !== before.name ||
    after.destination !== before.destination ||
    after.startDate !== before.startDate ||
    after.endDate !== before.endDate ||
    (metadataEditable && coverChanged && draftCover !== beforeCover);
  useEffect(() => {
    onDirtyChange?.(dirty || destinationQueryDirty);
  }, [onDirtyChange, dirty, destinationQueryDirty]);
  const [currencyOpen, setCurrencyOpen] = useState(false);
  const [currencySetup, setCurrencySetup] = useState<TripPreparationSetup | null>(null);
  const draftValues = {
    before,
    beforeCover,
    draftCover,
    coverChanged,
    initialDestinations,
    destinationItems,
    destinationsBefore,
    name,
    destination,
    start,
    end,
  };
  const liveDraft = useRef(draftValues);
  const interactions = useRef({ busy: destinationBusy, query: destinationQueryDirty });
  function changeDraft<Key extends keyof typeof draftValues>(
    field: Key,
    value: (typeof draftValues)[Key],
    set: (value: (typeof draftValues)[Key]) => void,
  ) {
    if (!current()) return;
    liveDraft.current = { ...liveDraft.current, [field]: value };
    set(value);
  }
  const [retained, setRetained] = useState<{
    context: Awaited<ReturnType<typeof captureAccountRequestContext>>;
    store: Awaited<ReturnType<typeof openAdoptedEditorDraftRepository>>;
    slots: AdoptedEditorDraftSlot[];
  } | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [restored, setRestored] = useState<AdoptedEditorDraftSlot | null>(null);
  const confirmed = adoptedMetadataBase;
  useEffect(() => {
    if (!metadataEditable || !confirmed || confirmed.tripId !== openedTripId) return;
    let cancelled = false;
    void (async () => {
      const context = await captureAccountRequestContext(openedTripId, requireAdoptedUserId);
      if (context.accountId !== confirmed.actorAccountId) return;
      const store = await openAdoptedEditorDraftRepository();
      const slots = (await store.listEdits(context))
        .filter(entry => entry.itemId === null).map(entry => entry.slot);
      if (!cancelled && current()) setRetained({ context, store, slots });
    })().catch(() => undefined);
    return () => { cancelled = true; };
  }, [confirmed, current, metadataEditable, openedTripId]);
  const requestClose = useCallback(() => {
    if (!current() || busy.current) return;
    if (!dirty && !destinationQueryDirty && !restored) {
      onClose?.();
      return;
    }
    Alert.alert(t("actionIsland.unsavedTitle"), t("actionIsland.unsavedHint"), [
      { text: t("actionIsland.stay"), style: "cancel" },
      {
        text: t("actionIsland.discard"),
        style: "destructive",
        onPress: () => {
          if (!current() || busy.current) return;
          if (!restored || !retained) onClose?.();
          else void retained.store.dismiss(retained.context, restored).then(() => {
            if (current()) onClose?.();
          }, () => { if (current()) setError({ conflict: false }); });
        },
      },
    ]);
  }, [current, dirty, destinationQueryDirty, onClose, restored, retained]);
  useEffect(() => {
    registerDismiss?.(requestClose);
    return () => registerDismiss?.(null);
  }, [registerDismiss, requestClose]);
  const resumeDraft = async (slot: AdoptedEditorDraftSlot) => {
    if (!current() || !confirmed || !readAdoptedMetadataBase || !retained || dirty || destinationQueryDirty ||
        busy.current || destinationBusy || calendarOpen.current || restored)
      return;
    const beforeResume = JSON.stringify(liveDraft.current);
    busy.current = true;
    setRestoring(true);
    try {
      const latest = await readAdoptedMetadataBase();
      if (latest.confirmed?.metadataRevision !== confirmed.metadataRevision)
        throw Error("ADOPTED_EDITOR_DRAFT_CONFLICT");
      const { fields: savedDraft } = await retained.store.restoreTripEdit(retained.context, slot, {
        ...latest,
        cover: beforeCover ?? null,
      });
      if (!current() || JSON.stringify(liveDraft.current) !== beforeResume) return;
      setRestored(slot);
      setName(savedDraft.name);
      setDestination(savedDraft.destination);
      setStart(savedDraft.start);
      setEnd(savedDraft.end);
      setInitialDestinations(savedDraft.initialDestinations);
      setDestinationItems(savedDraft.destinationItems);
      setBeforeCover(savedDraft.beforeCover);
      setDraftCover(isTripCoverAssetId(savedDraft.draftCover) ? savedDraft.draftCover : null);
      setCoverChanged(savedDraft.coverChanged);
      setError(null);
    } catch (failure) {
      if (current()) {
        if (failure instanceof Error && failure.message === "ADOPTED_EDITOR_DRAFT_CONFLICT") {
          Alert.alert(t("tripCreate.adoptedDraftConflict"), undefined, [
            { text: t("common.cancel"), style: "cancel" },
            {
              text: t("actionIsland.discard"), style: "destructive",
              onPress: () => {
                if (!current() || busy.current) return;
                void retained.store.dismiss(retained.context, slot).then(() => {
                  if (current()) setRetained({ ...retained, slots: retained.slots.filter(candidate => candidate !== slot) });
                }, () => { if (current()) setError({ conflict: false }); });
              },
            },
          ]);
        } else setError({ conflict: false });
      }
    } finally {
      busy.current = false;
      if (current()) setRestoring(false);
    }
  };
  const draftReady = useRef(false);
  useLayoutEffect(() => {
    recoveryReader.current = readGuestRecoveryContext;
    handoffNotify.current = onHandoffFrozenChange;
    liveDraft.current = draftValues;
    interactions.current = { busy: destinationBusy, query: destinationQueryDirty };
    draftReady.current =
      !saving &&
      !error &&
      !destinationBusy &&
      !destinationQueryDirty &&
      !currencyOpen &&
      beforeCover !== undefined;
  });
  useEffect(() => {
    if (!guestLocal) return;
    const unregister = guestTripDraftInventory.register({
      freeze() {
        if (
          !alive.current ||
          generation !== getAccountGeneration() ||
          latestTripId.current !== openedTripId ||
          draftHandoff.current ||
          !draftReady.current ||
          busy.current ||
          interactions.current.busy ||
          interactions.current.query ||
          saveIntent.current ||
          calendarOpen.current ||
          !recoveryReader.current
        )
          throw Error("GUEST_TRIP_EDIT_DRAFT_NOT_READY");
        const context = recoveryReader.current();
        const encoded = JSON.stringify(liveDraft.current);
        const contextText = JSON.stringify(context);
        const value = JSON.parse(
          JSON.stringify({ fields: liveDraft.current, context }),
        ) as Json;
        const snapshot = guestTripDraftSnapshotSchema.parse({
          schemaId: "otr.auth.guest-trip-draft/1",
          draftId: editorId,
          tripId: openedTripId,
          mode: "EDIT",
          value,
        });
        const token = Symbol("Guest Trip Edit draft");
        draftHandoff.current = token;
        setHandoffFrozen(true);
        handoffNotify.current?.(true);
        return {
          snapshot,
          isCurrent: () =>
            alive.current &&
            generation === getAccountGeneration() &&
            latestTripId.current === openedTripId &&
            draftHandoff.current === token &&
            draftReady.current &&
            !interactions.current.busy &&
            !interactions.current.query &&
            !calendarOpen.current &&
            !saveIntent.current &&
            JSON.stringify(liveDraft.current) === encoded &&
            JSON.stringify(recoveryReader.current?.()) === contextText,
          resume() {
            if (draftHandoff.current !== token) return;
            draftHandoff.current = null;
            if (alive.current) {
              setHandoffFrozen(false);
              handoffNotify.current?.(false);
            }
          },
        };
      },
    });
    return () => {
      unregister();
      if (draftHandoff.current) handoffNotify.current?.(false);
    };
  }, [guestLocal, generation, openedTripId, editorId]);
  const currencyRead = useRef(0);
  const refreshCurrency = useCallback(async () => {
    if (!current()) return;
    const request = ++currencyRead.current;
    try {
      const reader = await readTripPreparationSetupRepository();
      if (!current() || request !== currencyRead.current) return;
      const facts = await reader.read(openedTripId);
      if (
        current() &&
        request === currencyRead.current &&
        facts.context.tripId === openedTripId &&
        facts.context.generation === generation
      )
        setCurrencySetup(facts);
    } catch {
      /* Keep the last authoritative currency presentation on read failure. */
    }
  }, [current, generation, openedTripId]);
  useEffect(() => {
    if (currencyAvailable) void Promise.resolve().then(refreshCurrency);
  }, [currencyAvailable, refreshCurrency]);
  const closeCurrency = () => {
    setCurrencyOpen(false);
    void refreshCurrency();
  };
  const save = () => {
    if (
      !current() ||
      !metadataEditable ||
      busy.current ||
      destinationBusy ||
      !valid ||
      !dirty
    )
      return;
    let destinationAfter: readonly LocalTripDestinationInput[] | undefined;
    try {
      destinationAfter = destinationChanged
        ? destinationInputs(destinationItems)
        : undefined;
    } catch {
      setError({ conflict: false });
      return;
    }
    busy.current = true;
    onSavingChange?.(true);
    setSaving(true);
    setError(null);
    setSaved(false);
    const cover: TripCoverUpdate | undefined =
      coverChanged && beforeCover !== undefined && draftCover !== beforeCover
        ? { before: beforeCover, after: draftCover }
        : undefined;
    const fingerprint = JSON.stringify({ before, after, cover, destinationAfter });
    if (saveIntent.current?.fingerprint !== fingerprint)
      saveIntent.current = {
        fingerprint,
        operationId: createUuid(),
        destinationsOperationId: createUuid(),
      };
    const change = destinationAfter
      ? {
          operationId: saveIntent.current.destinationsOperationId,
          before: destinationsBefore,
          after: destinationAfter,
        }
      : undefined;
    void (
      restored
        ? onSaveMetadata(before, after, cover, saveIntent.current.operationId, change, restored)
        : change
          ? onSaveMetadata(before, after, cover, saveIntent.current.operationId, change)
          : onSaveMetadata(before, after, cover, saveIntent.current.operationId)
    )
      .then(async () => {
        const slot = restored;
        if (retained && slot) {
          await retained.store.dismiss(retained.context, slot).catch(() => undefined);
          setRestored(null);
          if (current()) setRetained(null);
        }
        if (!current()) return;
        liveDraft.current = {
          ...liveDraft.current,
          before: after,
          destination: after.destination ?? "",
          coverChanged: false,
          ...(destinationAfter
            ? {
                destinationsBefore: destinationAfter,
                initialDestinations: destinationItems,
              }
            : {}),
          ...(cover ? { beforeCover: cover.after } : {}),
        };
        if (destinationAfter) {
          setDestinationsBefore(destinationAfter);
          setInitialDestinations(destinationItems);
        }
        setBefore(after);
        setDestination(after.destination ?? "");
        if (cover) setBeforeCover(cover.after);
        setCoverChanged(false);
        saveIntent.current = null;
        setSaved(true);
      })
      .catch((cause: unknown) => {
        if (!current()) return;
        const conflict = cause instanceof Error && [
          "TRIP_METADATA_CONFIRMED_BASE_REQUIRED",
          "TRIP_METADATA_LOCAL_CONFLICT",
          "TRIP_METADATA_CONFIRMED_BASE_CONFLICT",
        ].includes(cause.message);
        setError({ conflict });
      })
      .finally(() => {
        busy.current = false;
        onSavingChange?.(false);
        if (current()) setSaving(false);
      });
  };
  const metadataFields = (
    <View style={styles.metadataFields}>
      {!metadataEditable ? (
        <UiText style={styles.hint}>{t("tripHome.editor.metadataReadOnly")}</UiText>
      ) : null}
      {!dirty && !destinationQueryDirty && confirmed && !restored
        ? retained?.slots.map(slot => (
            <UiButton
              key={`${slot.adoptionId}:${slot.id}`}
              label={t("tripCreate.resumeDraft", { name: trip.name })}
              variant="text"
              disabled={restoring || saving}
              onPress={() => void resumeDraft(slot)}
            />
          ))
        : null}
      <TripMetadataFields
        name={name}
        destination={destination}
        range={{ start, end }}
        disabled={!metadataEditable || saving || restoring || handoffFrozen}
        onName={(value) => {
          changeDraft("name", value, setName);
        }}
        onDestination={(value) => {
          changeDraft("destination", value, setDestination);
        }}
        destinationEntry={
          <CreateTripDestinations
            name={name}
            tripId={trip.id}
            editorId={editorId}
            generation={generation}
            items={destinationItems}
            onChange={(items) => {
              changeDraft("destinationItems", items, setDestinationItems);
            }}
            onQueryDirty={(query) => {
              if (!alive.current || generation !== getAccountGeneration()) return;
              interactions.current.query = query;
              setDestinationQueryDirty(query);
            }}
            onBusy={(busy) => {
              if (!alive.current || generation !== getAccountGeneration()) return;
              interactions.current.busy = busy;
              setDestinationBusy(busy);
            }}
            disabled={!metadataEditable || saving || restoring || handoffFrozen}
          />
        }
        onCalendarOpenChange={(open) => {
          if (!current()) return false;
          calendarOpen.current = open;
        }}
        onRange={(range) => {
          changeDraft("start", range.start, setStart);
          changeDraft("end", range.end, setEnd);
        }}
      />
    </View>
  );
  const fields = (
    <>
    {coverAvailable ? (
      <View style={styles.metadataFields}>
        <TripCoverPicker
          openLibrary={metadataEditable && openCoverLibrary ? cover => {
            if (current() && !busy.current) {
              setCoverPhotoError(false);
              openCoverLibrary(cover);
            }
          } : undefined}
          trip={{
            ...trip,
            name: after.name,
            destinations: destinationItems.map((item) => ({
              displayLabel: item.text,
            })),
            destination: destinationItems.length
              ? destinationItems.map((item) => item.text).join(" · ")
              : after.destination,
          }}
          selectedRaw={
            metadataEditable
              ? coverChanged
                ? draftCover
                : beforeCover
              : rawTripCover(trip)
          }
          onSelect={async (id) => {
            if (metadataEditable) {
              if (beforeCover === undefined)
                throw new Error("TRIP_COVER_STATE_UNAVAILABLE");
              if (current() && !busy.current) {
                setDraftCover(id);
                setCoverChanged(true);
                setSaved(false);
              }
            } else if (id === null || isTripCoverAssetId(id)) {
              await onSelectCover(id);
            } else throw new Error("TRIP_COVER_NOT_EDITABLE");
          }}
          onChoosePhoto={
            metadataEditable && beforeCover !== undefined
              ? async (processing, handoff) => {
                  const canContinue = () => current() && (handoff?.isCurrent() ?? true);
                  if (!canContinue() || busy.current) return false;
                  if (handoff) setCoverPhotoError(false);
                  const choice = await ImagePicker.launchImageLibraryAsync({
                    mediaTypes: ["images"],
                    allowsMultipleSelection: false,
                    quality: 1,
                    base64: false,
                    exif: false,
                  });
                  if (!canContinue() || choice.canceled) return false;
                  await processing?.();
                  if (!canContinue()) return false;
                  const repo = await readLocalTripPhotoRepository();
                  if (!canContinue()) return false;
                  const uri = choice.assets[0]?.uri;
                  if (!uri?.startsWith("file://"))
                    throw new Error("TRIP_PHOTO_PICKER_FILE_UNAVAILABLE");
                  if (handoff && (!handoff.returnToEditor() || !current() || busy.current)) return false;
                  if (handoff) {
                    busy.current = true;
                    onSavingChange?.(true);
                    setSaving(true);
                  }
                  try {
                    const photo = await repo.addTripPhoto(trip.id, uri, { prepareCoverThumbnail: true });
                    if (!current()) return false;
                    if (!photo.localUri) throw new Error("TRIP_PHOTO_FILE_UNAVAILABLE");
                    setDraftCover(tripPhotoCoverRef(photo.assetId));
                    setCoverChanged(true);
                    setSaved(false);
                    return true;
                  } catch (error) {
                    if (!handoff) throw error;
                    if (current()) setCoverPhotoError(true);
                    return false;
                  } finally {
                    if (handoff) {
                      busy.current = false;
                      onSavingChange?.(false);
                      if (current()) setSaving(false);
                    }
                  }
                }
              : undefined
          }
        />
        {coverPhotoError ? (
          <UiText accessibilityRole="alert" style={styles.error}>{t("myTrips.coverFailed")}</UiText>
        ) : null}
      </View>
    ) : null}
    {metadataFields}
    <TripCurrencyRow
      presentation="field"
      setup={currencySetup ?? setup}
      onOpen={saving || !currencyAvailable ? undefined : () => {
        if (!current() || busy.current || currencyOpen) return;
        if (!openCurrencySettings || openCurrencySettings(trip.id, closeCurrency)) setCurrencyOpen(true);
      }}
    />
    {prepareTripDelete ? (
      <UiSection>
        <UiButton
          label={t(deleteStatus === "PENDING" ? "tripHome.checkTripDeletion" : "tripHome.deleteTrip")}
          variant={deleteStatus === "PENDING" ? "secondary" : "destructive"}
          disabled={saving || handoffFrozen || dirty || destinationQueryDirty || !!restored}
          onPress={() => {
            if (!current() || busy.current) return;
            const setDeleteBusy = (value: boolean) => {
              busy.current = value;
              onSavingChange?.(value);
              if (current()) setSaving(value);
            };
            const failed = () => {
              if (current()) setDeleteStatus((previous) => previous === "PENDING" ? previous : "FAILED");
            };
            const run = (execute: () => Promise<TripDeleteStatus>) => {
              if (!current() || busy.current) return;
              setDeleteBusy(true);
              void execute().then((result) => {
                if (current()) setDeleteStatus(result);
              }, failed).finally(() => setDeleteBusy(false));
            };
            setDeleteBusy(true);
            void prepareTripDelete().then((prepared) => {
              setDeleteBusy(false);
              if (!current()) return;
              if (prepared.recovering) {
                run(prepared.execute);
                return;
              }
              Alert.alert(
                t("tripHome.deleteTrip"),
                t(guestLocal ? "tripHome.deleteGuestTripConfirm" : "tripHome.deleteOwnerTripConfirm", {
                  name: trip.name,
                }),
                [
                  { text: t("common.cancel"), style: "cancel" },
                  { text: t("tripHome.deleteTrip"), style: "destructive", onPress: () => run(prepared.execute) },
                ],
              );
            }, () => {
              setDeleteBusy(false);
              failed();
            });
          }}
        />
        {deleteStatus === "PENDING" ? (
          <UiText accessibilityRole="alert" style={styles.hint}>{t("tripHome.deleteTripPending")}</UiText>
        ) : deleteStatus === "FAILED" ? (
          <UiText accessibilityRole="alert" style={styles.error}>{t("tripHome.deleteTripFailed")}</UiText>
        ) : null}
      </UiSection>
    ) : null}
    {saved || error ? (
      <UiSection>
        {saved ? (
          <UiText style={styles.hint}>{t("actionIsland.savedLocally")}</UiText>
        ) : null}
        {error ? (
          <UiText accessibilityRole="alert" style={styles.error}>
            {error.conflict ? t("tripMetadata.editConflict") : t("tripCreate.saveFailed")}
          </UiText>
        ) : null}
      </UiSection>
    ) : null}
    </>
  );
  const currencyEditor = openCurrencySettings ? null : (
    <Modal
      visible={currencyOpen}
      presentationStyle="pageSheet"
      animationType="slide"
      allowSwipeDismissal
      onRequestClose={closeCurrency}
    >
      <SafeAreaView edges={["bottom"]} style={styles.container}>
        <SheetHeader
          category="form"
          title={t("currencySettings.heading")}
          leftLabel={t("common.back")}
          safeTop={false}
          onLeft={closeCurrency}
        />
        {currencyOpen ? (
          <CurrencySettingsScreen key={trip.id} journeyId={trip.id} />
        ) : null}
      </SafeAreaView>
    </Modal>
  );
  if (SheetPanel) return (
    <SheetPanel
      title={t("tripHome.edit")}
      leadingDisabled={saving || restoring || handoffFrozen}
      action={metadataEditable ? {
        label: t("ui.save"),
        onPress: save,
        disabled: handoffFrozen || saving || restoring || destinationBusy || !valid || !dirty,
      } : undefined}
      overlay={currencyEditor}
      bodyStyle={styles.container}
      preferNativeScroll
    >
      <View style={styles.root}>{fields}</View>
    </SheetPanel>
  );
  return (
    <View style={styles.container}>
      <SheetHeader
        category="form"
        title={t("tripHome.edit")}
        leftLabel={t("common.cancel")}
        onLeft={requestClose}
        rightLabel={t("ui.save")}
        onRight={metadataEditable ? save : undefined}
        rightDisabled={handoffFrozen || saving || restoring || destinationBusy || !valid || !dirty}
      />
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.root}
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
      >
        {fields}
      </ScrollView>
      {currencyEditor}
    </View>
  );
}
const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    root: { padding: visual.space.page, gap: visual.space.section },
    metadataFields: { gap: visual.space.card },
    label: { ...visual.type.meta, color: colors.textPrimary },
    hint: { ...visual.type.meta, color: colors.textSecondary },
    error: { ...visual.type.meta, color: colors.destructive },
  });
