import { TripSignInPrompt } from "@/features/auth/TripSignInPrompt";
import type { MyTripsSignInIntent } from "@/features/auth/hostedSignIn";
import { SheetRoutePanel } from "@/components/SheetRoutePanel";
import { accountTripListPresentation } from "@/features/auth/accountTripRestorePresentation";
import type { TripDiscoveryReadObservation } from "@/data/sync/tripDownstreamCoordinator";
import type { AccountScope } from "@/data/auth/accountRequestContext";
import {
  readTripDiscoveryReadObservation,
  subscribeTripDiscoveryReadObservation,
  refreshAccountTripReads,

  filterNativeTripQaList,
  nativeTripQaCreateFormat,
  nativeTripAuthoredCloudTravelers} from "@/data/operations/tripReadActivity";
import { readGuestTripCurrencyRepository } from "@/data/repositories/guestTripCurrencyRepository";
import { guestTripDraftSnapshotSchema } from "@/domain/auth/guestTripDraft";
import { guestTripDraftInventory } from "@/data/auth/guestTripDraftInventory";
import { canonicalCoreJson, type Json } from "@/domain/trip/tripCoreV2Json";
import {
  readServerParentMetadataEditBase,
  saveServerParentTripMetadata,
} from "@/data/repositories/tripMetadataRepository";
import { captureAccountRequestContext } from "@/data/auth/accountRequestContext";
import type { StructuredTripMetadataSnapshot } from "@/domain/trip/tripStructuredDestinationContract";
import { tripDestinationDisplay } from "./tripDestinationDisplay";
import { readLocalSession, readCommittedLocalSession } from "@/data/auth/authRepository";
import {
  openAdoptedEditorDraftRepository,
  type AdoptedEditorDraftSlot,
} from "@/data/repositories/adoptedEditorDraftRepository";
import type { LocalTripDestinationInput } from "@/domain/trip/localTripDestination";
import { CreateTripDestinations } from "./CreateTripDestinations";
import type { TripDestinationDraftSelection } from "@/data/places/tripDestinationSelection";
import { CreateTripV2Fields } from "./CreateTripV2Fields";
import { TripCreatePickerFields } from "./TripCreatePickerFields";
import { ManualItineraryContent } from "./ManualItineraryContent";
import * as ImagePicker from "expo-image-picker";
import { readLocalTripPhotoRepository } from "@/data/repositories/tripPhotoRepository";
import { TripCoverPicker, type TripCoverSheetValue } from "./TripCoverPicker";
import {
  hostedTripCoverEnabled, openTripCoverSheet, readPersonalTripCoverSheet,
  releasePersonalTripCoverSheet, updateTripCoverSheet,
} from "./tripCoverSheet";
import { captureActiveChildRoutes } from "@/features/sheet-navigation/captureActiveChildRoutes";
import { useTripPersonalCover } from "./useTripPersonalCover";
import { isTripCoverAssetId, parseTripPhotoCoverRef, tripPhotoCoverRef } from "@/domain/trip/tripCoverAssets";
import type { LocalManualRead } from "@/data/repositories/tripLocalManualReadRepository";
import { useTripPreparationWidget } from "./useTripPreparationWidget";
import { useServerParentTripPeople } from "@/features/people/ServerParentTripPeople";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { useTripHomeFinanceWidget } from "@/features/ledger/TripHomeFinanceWidget";
import type { TripHomeWidget } from "@/features/trip/TripHomeWidgetHost";
import { rankTripHomeWidgets } from "@/features/trip/tripHomeWidgetOrder";
import { useTripHomeImportsWidget } from "@/features/trip/TripHomeImportsWidget";
import { useTripHomeMembersWidget } from "@/features/trip/TripHomeMembersWidget";
import { router, useFocusEffect, useNavigation } from "expo-router";
import { useRoute } from "expo-router/react-navigation";
import { SheetHeader } from "@/components/SheetHeader";
import { useTripView } from "./TripViewContext";
import { TripHomeFrame } from "@/features/trip/TripHomeFrame";
import { TripHomeLoading } from "@/features/trip/TripHomeLoading";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  Alert,
  AppState,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { readTripDeleteRepository } from "@/data/repositories/tripDeleteRepository";
import type { BuiltInTripCoverId, Trip } from "@/domain/trip/types";
import type { LocalPersonNameSlot } from "@/domain/trip/localTripPerson";
import { localCalendarDate, validateCalendarDate } from "@/domain/trip/dayReadModel";
import { createUuid } from "@/domain/localId";
import {
  readLocalTripRepository,
  deleteGuestLocalTrip,
  readLocalTripPrincipal,
  kickLocalTripSync,
  readTripDayFeed,
} from "@/data/auth/localTripAccess";
import {
  readLocalTripDiscoveryRepository,
  type TripListSummary,
} from "@/data/repositories/tripDiscoveryRepository";
import {
  getAccountGeneration,
  subscribeAccountGeneration,
} from "@/data/auth/accountGeneration";
import { UiFormRow } from "@/ui/forms";
import { UiButton, UiText as Text } from "@/ui/controls";
import { formatUiDate, t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";
import { boundaryZone } from "./presentation";
import { groupLocalTrips, possibleTodayTrips } from "./tripListPresentation";
import { warmTripCoverThumbnails } from "./useTripCoverPhoto";
import { readTripHomeDiscovery } from "./tripHomeDiscoveryRead";
import { clearTripHomeLaunchPreview, readTripHomeLaunchPreview } from "./tripHomeLaunchPreview";
import { TripInvitationsNotice } from "@/features/people/TripInvitationsNotice";
import { MyTripsList, type TodayEntry } from "./MyTripsList";
import { MyTripsListSkeleton } from "./MyTripsListSkeleton";
import { calendarDate } from "./TripCalendarField";
import { TripBasicEditor } from "./TripBasicEditor";
import { TripMetadataPresentation } from "./TripMetadataPresentation";
import { hostedTripMetadataEnabled } from "./tripMetadataSheet";
import type { TripPreparationSetup } from "@/data/repositories/tripPreparationSetupRepository";
import { TripMembersSummary } from "./TripSetupRows";
import { TripMembersSheet } from "./TripMembersSheet";
import type { AddTravelerInput } from "@/features/people/AddTravelerSheet";
import { saveAuthoredTripTraveler } from "@/data/repositories/tripPersonCloudCreateRepository";
import { LocalTripPhotos } from "./LocalTripPhotos";
import { tripCoverId, tripCoverSource } from "./tripCovers";

const displayDate = (value: string) =>
  formatUiDate(new Date(`${value}T12:00:00Z`), {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
const knownDate = (value: string | null) => {
  if (!value) return null;
  try {
    return validateCalendarDate(value);
  } catch {
    return null;
  }
};

type Props = {
  serverParentPeopleEnabled?: boolean;
  refreshKey?: number;
  homeSnapshotRead?: boolean;
  homeDayReady?: boolean;
  widgetsForHome?: (
    tripId: string,
    lifecycle: "Upcoming" | "Active" | "Past" | "Undated",
    planningDate?: string | null,
  ) => readonly TripHomeWidget[];
  onOpenHomeItem?: (tripId: string, itemId: string, epoch: string) => Promise<void>;
  onOpenLocalHomeItem?: (
    tripId: string,
    itemId: string,
    expected: Pick<LocalManualRead, "scope" | "source">,
  ) => Promise<void>;
  tripId: string | null;
  homePerspective?: { now: string; date: string; zone: string };
  mode?: "LIST" | "CREATE" | "PAST";
  hostedCreate?: {
    registerClose(guard: () => boolean | Promise<boolean>): () => void;
    isCurrent(): boolean;
    onSignIn(): void;
    setImmersive?(immersive: boolean): void;
  };
  onOpen(id: string): void;
  onCreate(): void;
  onMyTripsSignIn?(intent: MyTripsSignInIntent): void;
  onOpenToday(id: string, context: TodayEntry): void;
  onKnownTrip(kind: "LOCAL" | "CACHED" | "NONE"): void;
  onBackToTrips(): void;
  onHomeHeroHeight?: (height: number) => void;
  onChooseDay?: (date?: string | null) => void;
  onManualItemSaved?: (tripId: string, generation: number) => void;
  onTripMetadataSaved?: (tripId: string, generation: number) => void;
};
type AdoptedTripStore = Awaited<ReturnType<typeof openAdoptedEditorDraftRepository>>;
type AdoptedTripEntry = Awaited<ReturnType<AdoptedTripStore["listTripCreates"]>>[number];

export function LocalTripWorkspace(props: Props) {
  const generation = useSyncExternalStore(
    subscribeAccountGeneration,
    getAccountGeneration,
  );
  return (
    <LocalTripContent
      key={JSON.stringify([generation, props.tripId, props.mode])}
      {...props}
      generation={generation}
    />
  );
}
function LocalTripContent({
  serverParentPeopleEnabled = false,
  refreshKey = 0,
  tripId,
  mode = "LIST",
  hostedCreate,
  onOpen,
  onCreate,
  onMyTripsSignIn,
  onOpenToday,
  onKnownTrip,
  onBackToTrips,
  onHomeHeroHeight,
  onChooseDay,
  onManualItemSaved,
  onTripMetadataSaved,
  widgetsForHome,
  homeSnapshotRead = true,
  homeDayReady = true,
  onOpenHomeItem,
  onOpenLocalHomeItem,
  homePerspective,
  generation,
}: Props & { generation: number }) {
  useUiLocale();
  const navigation = useNavigation();
  const rootNavigation = useNavigation("/");
  const route = useRoute();
  const styles = useThemedStyles(createStyles);
  const [trips, setTrips] = useState<Trip[]>([]),
    [remoteTrips, setRemoteTrips] = useState<TripListSummary[]>([]),
    [selected, setSelected] = useState<Trip | null>(null),
    [remoteSelected, setRemoteSelected] = useState<TripListSummary | null>(null),
    [eligibleToday, setEligibleToday] = useState<Record<string, TodayEntry>>({});
  const [guest, setGuest] = useState<boolean | null>(null);
  const [visitorKind, setVisitorKind] = useState<"GUEST" | "SIGNED_OUT" | null>(null);
  const [createAccess, setCreateAccess] = useState<"ALLOWED" | "SIGN_IN" | "UNAVAILABLE" | null>(null);
  const setHostedCreateImmersive = hostedCreate?.setImmersive;
  useLayoutEffect(() => {
    setHostedCreateImmersive?.(createAccess === "ALLOWED" || createAccess === "UNAVAILABLE");
  }, [createAccess, setHostedCreateImmersive]);
  const openCreateSignIn = () => {
    if (!navigation.isFocused() || generation !== getAccountGeneration()) return;
    if (hostedCreate) {
      if (hostedCreate.isCurrent()) hostedCreate.onSignIn();
      return;
    }
    onBackToTrips();
    onMyTripsSignIn?.("CREATE");
  };
  const [status, setStatus] = useState<"LOADING" | "READY" | "UNAVAILABLE" | "ADOPTION_PENDING">("LOADING");
  const [launchPreview] = useState(() => readTripHomeLaunchPreview(tripId, generation));
  useLayoutEffect(() => {
    if (launchPreview) clearTripHomeLaunchPreview(launchPreview);
  }, [launchPreview]);
  const [accountRestore, setAccountRestore] = useState<{
    scope: AccountScope;
    observation: TripDiscoveryReadObservation | null;
    hasDiscoverySnapshot: boolean;
  } | null>(null);
  const [restoreWaitExpired, setRestoreWaitExpired] = useState(false);
  const accountListPresentation = accountRestore
    ? accountTripListPresentation({
        current: { ...accountRestore.scope, generation },
        cache: {
          scope: accountRestore.scope,
          visibleTripCount: trips.length + remoteTrips.length,
          hasDiscoverySnapshot: accountRestore.hasDiscoverySnapshot,
        },
        observation: accountRestore.observation,
        waitExpired: restoreWaitExpired,
      })
    : null;
  const showTripList = accountListPresentation
    ? accountListPresentation === "SHOW_TRIPS" ||
      accountListPresentation === "CONFIRMED_EMPTY"
    : status === "READY" || trips.length > 0 || remoteTrips.length > 0;
  const [name, setName] = useState(""),
    [start, setStart] = useState(""),
    [end, setEnd] = useState("");
  const [travelers, setTravelers] = useState<LocalPersonNameSlot[]>([]);
  const [selfNickname, setSelfNickname] = useState("");
  const [knownSelfName, setKnownSelfName] = useState("");

  const [createDraftId, setCreateDraftId] = useState(createUuid);
  const createHandoff = useRef<symbol | null>(null);
  const [createFrozen, setCreateFrozen] = useState(false);
  const createCalendarOpen = useRef(false);
  const createNameEditorOpen = useRef(false);
  const editorHandoff = useRef(false);
  const [editorFrozen, setEditorFrozen] = useState(false);
  const [destinations, setDestinations] = useState<
    readonly TripDestinationDraftSelection[]
  >([]);
  const [destinationQueryDirty, setDestinationQueryDirty] = useState(false);
  const [destinationBusy, setDestinationBusy] = useState(false);
  const [coverOpen, setCoverOpen] = useState(false);
  const metadataOpenAttempt = useRef(0);
  const qualifiedMetadataOpen = useRef<number | undefined>(undefined);
  const coverInvocation = useRef<string | undefined>(undefined);
  const coverLaunch = useRef<symbol | undefined>(undefined);
  const retireMetadataOpen = useCallback(() => {
    metadataOpenAttempt.current += 1;
    coverLaunch.current = undefined;
  }, []);
  useLayoutEffect(() => () => releasePersonalTripCoverSheet(coverInvocation.current), []);
  useLayoutEffect(() => {
    if (hostedTripMetadataEnabled) return navigation.addListener("blur", retireMetadataOpen);
  }, [navigation, retireMetadataOpen]);
  const hasHomeRoute = useCallback(() => {
    const origin = navigation.getState()?.routes.find(candidate => candidate.key === route.key);
    const params = origin?.params as { tripId?: string; view?: string } | undefined;
    return !!tripId && params?.tripId === tripId &&
      params.view !== "day" && params.view !== "trips" && params.view !== "create";
  }, [navigation, route.key, tripId]);
  const isMetadataHome = useCallback(() => {
    const state = navigation.getState();
    return navigation.isFocused() && state?.routes[state.index]?.key === route.key && hasHomeRoute();
  }, [hasHomeRoute, navigation, route.key]);
  useLayoutEffect(() => {
    if (hostedTripMetadataEnabled && tripId && !isMetadataHome()) retireMetadataOpen();
  }, [isMetadataHome, retireMetadataOpen, route.params, tripId]);
  const canPresentMetadata = () =>
    qualifiedMetadataOpen.current === metadataOpenAttempt.current &&
    isMetadataHome() &&
    generation === getAccountGeneration();
  const [remoteMetadataEditor, setRemoteMetadataEditor] = useState<Awaited<
    ReturnType<typeof readServerParentMetadataEditBase>
  > | null>(null);
  const [remoteMetadataReady, setRemoteMetadataReady] = useState<Awaited<
    ReturnType<typeof readServerParentMetadataEditBase>
  > | null>(null);
  const remoteMetadataQualified =
    !!remoteSelected &&
    remoteMetadataReady?.context.tripId === remoteSelected.id &&
    remoteMetadataReady.context.generation === generation;
  const editorTrip =
    selected ??
    (remoteMetadataEditor
      ? {
          id: remoteMetadataEditor.context.tripId,
          ...remoteMetadataEditor.editMetadata,
          destinations: remoteMetadataEditor.editMetadata.destinations.map(
            (item, ordinal) => ({ ...item, ordinal }),
          ),
        }
      : null);
  const [metadataBaseError, setMetadataBaseError] = useState(false);
  const returnAfterTripDelete = useRef<string | null>(null);
  const metadataEditBase = useRef<StructuredTripMetadataSnapshot | null>(null);
  const [adoptedMetadataBase, setAdoptedMetadataBase] =
    useState<StructuredTripMetadataSnapshot | null>(null);
  const deferredMetadataEditBase = useRef<
    StructuredTripMetadataSnapshot["metadata"] | null
  >(null);
  const deferredMetadataActionId = useRef<string | null>(null);
  const [personalCoverOpen, setPersonalCoverOpen] = useState(false);
  const personalCover = useTripPersonalCover(guest !== null ? tripId : null);
  const [editorSaving, setEditorSaving] = useState(false);
  const editorBusy = useRef(false);
  const editorDismiss = useRef<(() => void) | null>(null);
  const [editorDirty, setEditorDirty] = useState(false);
  const [metadataEditable, setMetadataEditable] = useState(false);
  const [setup, setSetup] = useState<TripPreparationSetup | null>(null);
  const [setupResolutionScope, setSetupResolutionScope] = useState<string>();
  const [preparationReadyScope, setPreparationReadyScope] = useState<string>();
  const onPreparationReady = useCallback(() => {
    if (generation === getAccountGeneration())
      setPreparationReadyScope(JSON.stringify([tripId, generation]));
  }, [tripId, generation]);
  const [recentTraveler, setRecentTraveler] = useState<{ scope: string; at: number }>();
  const [widgetClock, setWidgetClock] = useState(() => Date.now());
  const receiveSetup = useCallback((value: TripPreparationSetup | null) => {
    if (generation !== getAccountGeneration() || (value && value.context.tripId !== tripId)) return;
    setSetup(value);
    setSetupResolutionScope(JSON.stringify([tripId, generation]));
  }, [tripId, generation]);
  const [itemStart, setItemStart] = useState("");
  const { publishQuickActions, localOutcome } = useTripView();
  const [quickActionsOwner] = useState(() => Symbol("mounted-trip-quick-actions"));
  const [itemFormOpen, setItemFormOpen] = useState(false);
  const itemDismiss = useRef<(() => void) | null>(null);
  const registerItemDismiss = (handler: () => void) => {
    itemDismiss.current = handler;
    return () => {
      if (itemDismiss.current === handler) itemDismiss.current = null;
    };
  };
  const [photosReady, setPhotosReady] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const photoAdd = useRef<(() => void) | null>(null);
  const quickAddTraveler = useRef<{ tripId: string; generation: number; open(): void } | null>(null);
  const registerPhotos = useCallback((add: (() => void) | null) => {
    photoAdd.current = add;
    setPhotosReady(Boolean(add));
  }, []);
  const photosSaved = useCallback(() => setSavedNotice(true), []);
  const [saving, setSaving] = useState(false),
    [error, setError] = useState(false);
  const [menuMembersTrip, setMenuMembersTrip] = useState<string | null>(null);
  const loadedGuest = useRef<string | null>(null);
  const loadedListScope = useRef<string | null>(null);
  const loadedRemoteList = useRef<{
    scope: string;
    generation: number;
    rows: TripListSummary[];
  } | null>(null);
  const request = useRef(0),
    busy = useRef(false),
    tripOperation = useRef({ operationId: createUuid(), tripId: createUuid() });
  const alive = useRef(true),
    saveOwner = useRef<symbol | null>(null);
  useLayoutEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      saveOwner.current = null;
      request.current += 1;
    };
  }, []);
  const createValue = {
    name,
    start,
    end,
    destinations,
    selfNickname,
    knownSelfName,
    travelers,
  };
  const createDraftValue = useRef(createValue);
  const createDraftTouched = useRef(false);
  const adoptedCreateDraft = useRef<{
    scope: AccountScope;
    slot: AdoptedEditorDraftSlot;
    store: AdoptedTripStore;
  } | null>(null);
  const [adoptedTripChoices, setAdoptedTripChoices] = useState<{
    scope: AccountScope;
    store: AdoptedTripStore;
    entries: AdoptedTripEntry[];
  } | null>(null);
  const createInteractions = useRef({
    busy: destinationBusy,
    query: destinationQueryDirty,
  });
  const createSaveFailed = useRef(error);
  const hostedCreateCommitted = useRef(false);
  const [createCommitted, setCreateCommitted] = useState(false);
  function changeCreate<Key extends keyof typeof createValue>(
    field: Key,
    value: (typeof createValue)[Key],
    set: (value: (typeof createValue)[Key]) => void,
  ) {
    if (!alive.current || generation !== getAccountGeneration() || createHandoff.current ||
        hostedCreateCommitted.current) return;
    createDraftTouched.current = true;
    setAdoptedTripChoices(null);
    createDraftValue.current = { ...createDraftValue.current, [field]: value };
    set(value);
  }
  const createDraftReady = useRef(false);
  useLayoutEffect(() => {
    createDraftValue.current = createValue;
    createInteractions.current = { busy: destinationBusy, query: destinationQueryDirty };
    createSaveFailed.current = error;
    createDraftReady.current =
      guest === true &&
      mode === "CREATE" &&
      status === "READY" &&
      !saving &&
      !error &&
      !destinationBusy &&
      !destinationQueryDirty;
  });
  useEffect(() => {
    if (guest !== false || mode !== "CREATE") return;
    let active = true;
    void (async () => {
      const session = await readCommittedLocalSession();
      const accountId = session?.identity?.userId;
      if (!accountId || !active || generation !== getAccountGeneration()) return;
      const scope = { accountId, generation };
      const store = await openAdoptedEditorDraftRepository();
      const entries = await store.listTripCreates(scope);
      if (active && alive.current && generation === getAccountGeneration() &&
          !createDraftTouched.current)
        setAdoptedTripChoices({ scope, store, entries });
    })().catch(() => undefined);
    return () => { active = false; };
  }, [generation, guest, mode]);
  const openAdoptedTrip = async (entry: AdoptedTripEntry) => {
    if (!adoptedTripChoices) return;
    const { scope, store } = adoptedTripChoices;
    const isCurrent = () => alive.current && generation === getAccountGeneration() &&
      scope.generation === generation && !createDraftTouched.current &&
      !busy.current && !hostedCreateCommitted.current && !adoptedCreateDraft.current;
    if (!isCurrent()) return;
    const snapshot = await store.readTripCreate(scope, entry.slot).catch(() => null);
    if (!isCurrent()) return;
    if (!snapshot) {
      setAdoptedTripChoices({ ...adoptedTripChoices,
        entries: adoptedTripChoices.entries.filter(candidate => candidate.slot !== entry.slot) });
      return;
    }
    const { operation, name, start, end, destinations, selfNickname, knownSelfName, travelers } =
      snapshot.value;
    adoptedCreateDraft.current = { scope, slot: entry.slot, store };
    tripOperation.current = operation;
    createDraftValue.current = { name, start, end, destinations, selfNickname, knownSelfName, travelers };
    setAdoptedTripChoices(null);
    setCreateDraftId(snapshot.draftId);
    setName(name);
    setStart(start);
    setEnd(end);
    setDestinations(destinations);
    setSelfNickname(selfNickname);
    setKnownSelfName(knownSelfName);
    setTravelers(travelers);
  };
  useEffect(() => {
    let active = true;
    void Promise.resolve()
      .then(readCommittedLocalSession)
      .then((session) => {
        const identity = session?.identity,
          value = identity?.displayName.trim();
        if (
          active &&
          generation === getAccountGeneration() &&
          value &&
          value !== "Account" &&
          value !== identity?.email?.split("@")[0]
        ) {
          if (!createHandoff.current && !adoptedCreateDraft.current) {
            createDraftValue.current = {
              ...createDraftValue.current,
              knownSelfName: value,
            };
            setKnownSelfName(value);
          }
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [generation]);
  useEffect(() => {
    if (guest !== true || mode !== "CREATE") return;
    return guestTripDraftInventory.register({
      freeze() {
        if (
          !alive.current ||
          generation !== getAccountGeneration() ||
          !createDraftReady.current ||
          busy.current ||
          createHandoff.current ||
          createSaveFailed.current ||
          createInteractions.current.busy ||
          createInteractions.current.query ||
          createCalendarOpen.current ||
          createNameEditorOpen.current
        )
          throw Error("GUEST_TRIP_CREATE_DRAFT_NOT_READY");
        const operation = tripOperation.current;
        const value = JSON.parse(
          JSON.stringify({ operation, ...createDraftValue.current }),
        ) as Json;
        const encoded = JSON.stringify(createDraftValue.current);
        const snapshot = guestTripDraftSnapshotSchema.parse({
          schemaId: "otr.auth.guest-trip-draft/1",
          draftId: createDraftId,
          tripId: tripOperation.current.tripId,
          mode: "CREATE",
          value,
        });
        const token = Symbol("Guest Trip Create draft");
        createHandoff.current = token;
        setCreateFrozen(true);
        return {
          snapshot,
          isCurrent: () =>
            alive.current &&
            generation === getAccountGeneration() &&
            createHandoff.current === token &&
            tripOperation.current === operation &&
            createDraftReady.current &&
            !createSaveFailed.current &&
            !createInteractions.current.busy &&
            !createInteractions.current.query &&
            !createCalendarOpen.current &&
            !createNameEditorOpen.current &&
            JSON.stringify(createDraftValue.current) === encoded,
          resume() {
            if (createHandoff.current !== token) return;
            createHandoff.current = null;
            if (alive.current) setCreateFrozen(false);
          },
        };
      },
    });
  }, [guest, mode, generation, createDraftId]);
  const load = useCallback(async () => {
    const captured = generation,
      ticket = ++request.current;
    let guestLocalId: string | null = null;
    let principalScope: string | null = null;
    let discoveryReadFailed = false;
    let refreshedLocalList: Trip[] | null = null;
    setStatus((previous) => (previous === "UNAVAILABLE" ? "LOADING" : previous));
    try {
      const principal = await readLocalTripPrincipal();
      const session = principal?.kind === "ACCOUNT" ? await readCommittedLocalSession() : null;
      if (
        !alive.current ||
        captured !== getAccountGeneration() ||
        ticket !== request.current
      )
        return;
      const isGuest = principal?.kind === "GUEST";
      guestLocalId = isGuest ? principal.localId : null;
      principalScope = isGuest
        ? `GUEST:${principal.localId}`
        : principal?.kind === "ACCOUNT" &&
            session?.identity?.userId === principal.accountId
          ? `ACCOUNT:${principal.accountId}`
          : null;
      setGuest(isGuest);
      setVisitorKind(!session?.identity
        ? principal?.kind === "SIGNED_OUT" ? "SIGNED_OUT" : "GUEST"
        : null);
      if (mode === "CREATE")
        setCreateAccess(principal?.kind === "SIGNED_OUT"
          ? "SIGN_IN"
          : principalScope ? "ALLOWED" : "UNAVAILABLE");
      if (!session?.identity && !isGuest) {
        setMetadataEditable(false);
        setAccountRestore(null);
        loadedRemoteList.current = null;
        setTrips([]);
        setRemoteTrips([]);
        setSelected(null);
        setRemoteSelected(null);
        setEligibleToday({});
        setStatus(tripId ? "UNAVAILABLE" : "READY");
        onKnownTrip("NONE");
        return;
      }
      const repo = await readLocalTripRepository();
      const local = tripId ? await repo.getTrip(tripId) : null;
      if (local && isGuest && alive.current && ticket === request.current &&
          captured === getAccountGeneration()) {
        setSelected(local);
      }
      const qaAccountId = session?.identity?.userId ?? null;
      const list = tripId
        ? []
        : isGuest
          ? await repo.listTrips()
          : [...filterNativeTripQaList(qaAccountId, await repo.listTrips())];
      refreshedLocalList = list;
      if (!tripId && (mode === "LIST" || mode === "PAST") && alive.current &&
          ticket === request.current && captured === getAccountGeneration()) {
        const groups = groupLocalTrips(list, calendarDate(new Date()));
        warmTripCoverThumbnails(mode === "PAST" ? groups.past.slice(0, 10) : [
          ...groups.upcoming.slice(0, 3),
          ...groups.undated.slice(0, 3),
          ...groups.past.slice(0, 3),
        ], captured);
      }
      const editPermission = local
        ? repo.canUpdateMetadata(local.id).catch(() => false)
        : Promise.resolve(false);
      const guestCurrencySetup =
        isGuest && local
          ? await readGuestTripCurrencyRepository()
              .then((reader) => reader.readSetup(local.id))
              .catch(() => null)
          : null;
      // A local Repository result already wins; discovery is only needed for list/remote fallback.
      const discovery = local || isGuest
        ? null
        : await (tripId
            ? readTripHomeDiscovery(tripId, captured)
            : readLocalTripDiscoveryRepository().then(reader => reader.readMerged(undefined))
          ).catch(() => {
            discoveryReadFailed = true;
            return null;
          });
      const cached =
        tripId && !local
          ? (discovery?.trips.find(
              (trip) => trip.id === tripId && trip.localStatus === null,
            ) ?? null)
          : null;
      const localIds = new Set(list.map((trip) => trip.id));
      if (
        !alive.current ||
        captured !== getAccountGeneration() ||
        ticket !== request.current
      )
        return;
      // An unavailable remote cache is not an empty replacement for this principal's visible list.
      if (
        discoveryReadFailed &&
        !tripId &&
        mode === "LIST" &&
        principalScope &&
        loadedListScope.current === principalScope
      )
        throw Error("TRIP_DISCOVERY_CACHE_UNAVAILABLE");
      setRemoteMetadataReady((previous) =>
        cached && previous?.context.tripId === cached.id &&
        previous.context.accountId === qaAccountId &&
        previous.context.generation === captured ? previous : null,
      );
      setMetadataBaseError(false);
      loadedGuest.current = guestLocalId;
      loadedListScope.current = principalScope;
      if (isGuest) setSetup(guestCurrencySetup);
      if (!local) setMetadataEditable(false);
      else void editPermission.then((editable) => {
        if (alive.current && captured === getAccountGeneration() && ticket === request.current)
          setMetadataEditable(editable);
      });
      setTrips(list);
      const remoteList = tripId
        ? []
        : [
            ...filterNativeTripQaList(
              qaAccountId,
              discovery?.trips.filter(
                (trip) => trip.localStatus === null && !localIds.has(trip.id),
              ) ?? [],
            ),
          ];
      setRemoteTrips(remoteList);
      loadedRemoteList.current =
        !tripId && mode === "LIST" && principalScope
          ? { scope: principalScope, generation: captured, rows: remoteList }
          : null;
      if (
        !tripId &&
        principal?.kind === "ACCOUNT" &&
        principalScope === `ACCOUNT:${principal.accountId}`
      ) {
        const scope = { accountId: principal.accountId, generation: captured };
        setAccountRestore({
          scope,
          hasDiscoverySnapshot: discovery?.cachedAt != null,
          observation: discoveryReadFailed
            ? { scope, status: "UNAVAILABLE", hasConfirmedSnapshot: false }
            : readTripDiscoveryReadObservation(scope),
        });
      } else setAccountRestore(null);
      setEligibleToday({});
      setSelected(local);
      setRemoteSelected(cached);
      setStatus(
        discoveryReadFailed && !tripId && mode === "LIST" ? "UNAVAILABLE" : "READY",
      );
      onKnownTrip(local ? "LOCAL" : cached ? "CACHED" : "NONE");
      // A retained authorized edit base avoids a network request when opening the editor.
      if (cached && !isGuest && serverParentPeopleEnabled)
        void (async () => {
          try {
            const { requireAdoptedUserId } = await import("@/data/auth/authRepository");
            const scope = await captureAccountRequestContext(
              cached.id,
              requireAdoptedUserId,
            );
            const showBase = (base: Awaited<ReturnType<typeof readServerParentMetadataEditBase>>) => {
              if (
                alive.current &&
                captured === getAccountGeneration() &&
                ticket === request.current &&
                base.context.tripId === cached.id &&
                base.context.accountId === qaAccountId
              ) {
                setRemoteMetadataReady(base);
                setMetadataBaseError(false);
              }
            };
            const refreshDisplay = async () => {
              const latest = await (await readLocalTripDiscoveryRepository()).readMerged(cached.id);
              if (!alive.current || ticket !== request.current || captured !== getAccountGeneration()) return;
              const updated = latest.trips.find((trip) => trip.id === cached.id && trip.localStatus === null);
              if (updated) setRemoteSelected(updated);
            };
            const base = await readServerParentMetadataEditBase(scope, true);
            showBase(base);
            if (base.fromCache) {
              void (async () => {
                const { getNetworkStateAsync } = await import("expo-network");
                const network = await getNetworkStateAsync();
                if (network.isConnected && network.isInternetReachable !== false &&
                    alive.current && ticket === request.current) {
                  showBase(await readServerParentMetadataEditBase(scope));
                  await refreshDisplay();
                }
              })().catch(() => undefined);
            } else {
              void refreshDisplay().catch(() => undefined);
            }
          } catch {
            if (
              alive.current &&
              captured === getAccountGeneration() &&
              ticket === request.current
            )
              { setRemoteMetadataReady(null); setMetadataBaseError(true); }
          }
        })();
      if (!tripId && list.length) {
        const possible = possibleTodayTrips(list, calendarDate(new Date()));
        if (possible.length) {
          void (async () => {
            try {
              const reader = await readTripDayFeed();
              const matches = await Promise.all(
                possible.map(async (trip) => {
                  try {
                    const result = await reader.trip(trip.id);
                    if (result.scope.generation !== captured || !result.observed)
                      return null;
                    const zone = boundaryZone(result.observed.projection);
                    if (!zone) return null;
                    const date = localCalendarDate(new Date().toISOString(), zone);
                    if (!groupLocalTrips([trip], date).active.length) return null;
                    return [trip.id, { date, zone }] as const;
                  } catch {
                    return null;
                  }
                }),
              );
              if (
                alive.current &&
                captured === getAccountGeneration() &&
                ticket === request.current
              )
                setEligibleToday(
                  Object.fromEntries(matches.filter((entry) => entry !== null)),
                );
            } catch {
              // A missing accepted Day never hides the local Trip list.
            }
          })();
        }
      }
    } catch (error) {
      const errorCode = error instanceof Error ? error.message : null;
      const publicationHeld = errorCode === "GUEST_PUBLICATION_STATUS_REQUIRED";
      const needsAdoptionRecovery = publicationHeld && mode === "LIST" && !tripId;
      if (
        guestLocalId &&
        (needsAdoptionRecovery || (loadedGuest.current === guestLocalId &&
          (publicationHeld || errorCode === "GUEST_INVENTORY_FROZEN")))
      ) {
        const current = await readLocalTripPrincipal().catch(() => null);
        // Keep mounted drafts only while the same Guest's Auth fence pauses reads.
        if (
          alive.current &&
          captured === getAccountGeneration() &&
          ticket === request.current &&
          current?.kind === "GUEST" &&
          current.localId === guestLocalId
        ) {
          if (needsAdoptionRecovery) setStatus("ADOPTION_PENDING");
          return;
        }
      }
      if (
        !alive.current ||
        captured !== getAccountGeneration() ||
        ticket !== request.current
      )
        return;
      // A failed refresh must not erase a previously read list for this same principal.
      if (
        !tripId &&
        mode === "LIST" &&
        principalScope &&
        loadedListScope.current === principalScope
      ) {
        const [currentPrincipal, currentSession] = await Promise.all([
          readLocalTripPrincipal().catch(() => null),
          readCommittedLocalSession().catch(() => null),
        ]);
        if (
          !alive.current ||
          captured !== getAccountGeneration() ||
          ticket !== request.current
        )
          return;
        const currentScope =
          currentPrincipal?.kind === "GUEST"
            ? `GUEST:${currentPrincipal.localId}`
            : currentPrincipal?.kind === "ACCOUNT" &&
                currentSession?.identity?.userId === currentPrincipal.accountId
              ? `ACCOUNT:${currentPrincipal.accountId}`
              : null;
        if (currentScope === principalScope) {
          const cached = loadedRemoteList.current;
          if (
            currentPrincipal?.kind === "ACCOUNT" &&
            cached?.scope === currentScope &&
            cached.generation === captured
          ) {
            const revoked = await readLocalTripDiscoveryRepository()
              .then((reader) => reader.readRevokedTripIds({
                accountId: currentPrincipal.accountId,
                generation: captured,
              }))
              .catch(() => null);
            if (!alive.current || captured !== getAccountGeneration() || ticket !== request.current)
              return;
            const local = refreshedLocalList?.filter((trip) => !revoked?.has(trip.id));
            const localIds = new Set(local?.map((trip) => trip.id));
            const remote = revoked
              ? cached.rows.filter((trip) => !revoked.has(trip.id) && !localIds.has(trip.id))
              : [];
            // Retained cards require a current local denial check when a source read failed.
            setTrips((previous) =>
              local ?? (revoked ? previous.filter((trip) => !revoked.has(trip.id)) : []),
            );
            setEligibleToday({});
            setRemoteTrips(remote);
            if (revoked) loadedRemoteList.current = { ...cached, rows: remote };
          }
          setAccountRestore((prior) =>
            prior &&
            prior.scope.generation === captured &&
            currentScope === `ACCOUNT:${prior.scope.accountId}`
              ? {
                  ...prior,
                  observation: { scope: prior.scope, status: "UNAVAILABLE", hasConfirmedSnapshot: false },
                }
              : null,
          );
          setStatus("UNAVAILABLE");
          return;
        }
      }
      loadedGuest.current = null;
      loadedListScope.current = null;
      loadedRemoteList.current = null;
      setAccountRestore(null);
      setTrips([]);
      setRemoteTrips([]);
      setSelected(null);
      setRemoteSelected(null);
      setEligibleToday({});
      setStatus("UNAVAILABLE");
      onKnownTrip("NONE");
    }
  }, [tripId, mode, onKnownTrip, generation, serverParentPeopleEnabled]);
  const restoreAccountId = accountRestore?.scope.accountId;
  useEffect(() => {
    if (!restoreAccountId || tripId || mode !== "LIST") return;
    let active = true;
    void refreshAccountTripReads()
      .catch(() => undefined)
      .finally(() => {
        if (active) void load();
      });
    return () => {
      active = false;
    };
  }, [restoreAccountId, tripId, mode, generation, load]);
  useEffect(() => {
    if (accountListPresentation !== "RESTORING") return;
    const timer = setTimeout(() => setRestoreWaitExpired(true), 20_000);
    return () => clearTimeout(timer);
  }, [accountListPresentation, generation, restoreAccountId]);
  const retryList = async () => {
    setRestoreWaitExpired(false);
    if (accountRestore) await refreshAccountTripReads().catch(() => undefined);
    if (alive.current && generation === getAccountGeneration()) await load();
  };
  useFocusEffect(
    useCallback(() => {
      // Retained My Trips must reread durable edits when navigation returns.
      const stopDiscovery = subscribeTripDiscoveryReadObservation((event) => {
        if (
          !tripId &&
          mode === "LIST" &&
          event.scope.generation === generation &&
          generation === getAccountGeneration()
        )
          void load();
      });
      void Promise.resolve().then(load);
      const sub = AppState.addEventListener("change", (state) => {
        if (state === "active") void load();
      });
      return () => {
        request.current += 1;
        stopDiscovery();
        sub.remove();
      };
      // Normal sync completion must also invalidate the focused local read.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [load, refreshKey]),
  );
  const save = async () => {
    if (
      createAccess !== "ALLOWED" ||
      busy.current ||
      hostedCreateCommitted.current ||
      (hostedCreate && (!hostedCreate.isCurrent() || createCalendarOpen.current || createNameEditorOpen.current)) ||
      createHandoff.current ||
      destinationBusy ||
      !alive.current ||
      generation !== getAccountGeneration()
    )
      return;
    busy.current = true;
    setSaving(true);
    createSaveFailed.current = false;
    setError(false);
    const captured = generation,
      owner = Symbol("trip-ui-save");
    saveOwner.current = owner;
    const current = () =>
      alive.current && saveOwner.current === owner && captured === getAccountGeneration();
    try {
      const repo = await readLocalTripRepository();
      if (!current()) return;
      const accountId = (await readLocalSession())?.identity?.userId ?? null;
      if (!current()) return;
      const syncFormatVersion = guest ? 2 : nativeTripQaCreateFormat(accountId);
      const trip = await repo.createTrip({
        ...(syncFormatVersion ? { syncFormatVersion } : {}),
        ...tripOperation.current,
        ...(adoptedCreateDraft.current ? { adoptedDraftSlot: adoptedCreateDraft.current.slot } : {}),
        name,
        destinations: destinations.map((item): LocalTripDestinationInput => {
          if (item.source === "MANUAL")
            return {
              destinationId: item.localId,
              displayLabel: item.text,
              source: "MANUAL",
            };
          if (!item.match?.providerPlaceId) throw new Error("DESTINATION_NOT_CONFIRMED");
          return {
            destinationId: item.localId,
            displayLabel: item.text,
            source: "APPLE_PLACE_ID",
            provider: "apple",
            providerPlaceId: item.match.providerPlaceId,
          };
        }),
        creatorDisplayName: selfNickname.trim(),
        startDate: start || null,
        endDate: end || null,
        ...(travelers.some((slot) => slot.displayName.trim())
          ? {
              ...(nativeTripAuthoredCloudTravelers(accountId)
                ? {
                    cloudTravelers: {
                      dataOwnership: "CLOUD_SHARED_AUTHORED" as const,
                      slots: travelers
                        .filter((slot) => slot.displayName.trim())
                        .map((slot) => ({
                          ...slot,
                          displayName: slot.displayName.trim(),
                        })),
                    },
                  }
                : {
                    travelers: travelers
                      .filter((slot) => slot.displayName.trim())
                      .map((slot) => ({ ...slot, displayName: slot.displayName.trim() })),
                  }),
            }
          : {}),
      });
      const retained = adoptedCreateDraft.current;
      if (retained) await retained.store.dismiss(retained.scope, retained.slot).catch(() => undefined);
      if (!current()) return;
      void kickLocalTripSync().catch(() => undefined);
      if (hostedCreate) {
        hostedCreateCommitted.current = true;
        setCreateCommitted(true);
      }
      onOpen(trip.id);
    } catch {
      createSaveFailed.current = true;
      if (current()) setError(true);
    } finally {
      if (saveOwner.current === owner) {
        saveOwner.current = null;
        busy.current = false;
        if (alive.current && captured === getAccountGeneration()) setSaving(false);
      }
    }
  };
  const requestCreateClose = (finish: (allowed: boolean) => void) => {
    if (hostedCreateCommitted.current) return finish(true);
    if (
      busy.current ||
      createHandoff.current ||
      !alive.current ||
      generation !== getAccountGeneration()
    )
      return finish(false);
    if (
      !adoptedCreateDraft.current &&
      !name.trim() &&
      !destinations.length &&
      !destinationQueryDirty &&
      !start &&
      !end &&
      !selfNickname.trim() &&
      !travelers.some((person) => person.displayName.trim())
    ) {
      return finish(true);
    }
    Alert.alert(t("actionIsland.unsavedTitle"), t("actionIsland.unsavedHint"), [
      { text: t("actionIsland.stay"), style: "cancel", onPress: () => finish(false) },
      {
        text: t("actionIsland.discard"),
        style: "destructive",
        onPress: () => {
          const current = () => !busy.current && !createHandoff.current &&
            alive.current && generation === getAccountGeneration();
          if (!current()) return finish(false);
          const retained = adoptedCreateDraft.current;
          if (!retained) return finish(true);
          void retained.store.dismiss(retained.scope, retained.slot).then(
            () => finish(current()),
            () => finish(false),
          );
        },
      },
    ], { onDismiss: () => finish(false) });
  };
  const closeCreate = () => requestCreateClose(allowed => { if (allowed) onBackToTrips(); });
  useLayoutEffect(() => hostedCreate?.registerClose(() =>
    new Promise<boolean>(resolve => requestCreateClose(resolve)),
  ));
  const openToday = async (id: string) => {
    const prior = eligibleToday[id];
    if (!prior || generation !== getAccountGeneration()) return;
    try {
      const reader = await readTripDayFeed();
      const result = await reader.trip(id);
      if (
        !alive.current ||
        generation !== getAccountGeneration() ||
        result.scope.generation !== generation ||
        !result.observed
      )
        return;
      const zone = boundaryZone(result.observed.projection);
      if (!zone || zone !== prior.zone) return;
      const date = localCalendarDate(new Date().toISOString(), zone);
      if (date !== prior.date) return;
      const repo = await readLocalTripRepository();
      const local = await repo.getTrip(id);
      if (
        !local ||
        !groupLocalTrips([local], date).active.length ||
        !alive.current ||
        generation !== getAccountGeneration()
      )
        return;
      onOpenToday(id, { date, zone });
    } catch {
      // A stale or revoked Day action simply stays on My Trips.
    }
  };
  const selectCover = async (id: BuiltInTripCoverId | null) => {
    const trip = selected;
    if (!trip || !alive.current || generation !== getAccountGeneration()) return;
    const repo = await readLocalTripRepository();
    if (!alive.current || generation !== getAccountGeneration()) return;
    await repo.selectBuiltInCover(trip.id, id);
    if (alive.current && generation === getAccountGeneration()) await load();
  };
  const openTripEditor = useCallback(async () => {
    if (!alive.current || generation !== getAccountGeneration()) return;
    if (
      hostedTripMetadataEnabled &&
      (!isMetadataHome() || coverOpen || menuMembersTrip || personalCoverOpen || itemFormOpen)
    )
      return;
    const attempt = ++metadataOpenAttempt.current;
    coverLaunch.current = undefined;
    const isCurrent = () =>
      alive.current &&
      generation === getAccountGeneration() &&
      (!hostedTripMetadataEnabled ||
        (metadataOpenAttempt.current === attempt && isMetadataHome()));
    const open = () => {
      qualifiedMetadataOpen.current = attempt;
      setCoverOpen(true);
    };
    if (!selected && remoteSelected && serverParentPeopleEnabled) {
      // Reuse the qualified base; the owning save still checks the current revision and ACL.
      if (remoteMetadataQualified && remoteMetadataReady) {
        setRemoteMetadataEditor(remoteMetadataReady);
        setMetadataBaseError(false);
        open();
        return;
      }
      const ticket = request.current;
      try {
        const { requireAdoptedUserId } = await import("@/data/auth/authRepository");
        const scope = await captureAccountRequestContext(
          remoteSelected.id,
          requireAdoptedUserId,
        );
        const base = await readServerParentMetadataEditBase(scope, true);
        if (
          !isCurrent() ||
          ticket !== request.current
        )
          return;
        setRemoteMetadataEditor(base);
        setMetadataBaseError(false);
        open();
      } catch {
        if (
          isCurrent() &&
          ticket === request.current
        )
          setMetadataBaseError(true);
      }
      return;
    }
    if (!selected) return;
    setRemoteMetadataEditor(null);
    metadataEditBase.current = null;
    setAdoptedMetadataBase(null);
    deferredMetadataEditBase.current = null;
    deferredMetadataActionId.current = null;
    setMetadataBaseError(false);
    if (selected.syncFormatVersion === 2) {
      try {
        const repo = await readLocalTripRepository();
        if (!isCurrent()) return;
        const base = await repo.readMetadataEditBase(selected.id);
        if (!isCurrent()) return;
        const local = {
          name: selected.name,
          destination: selected.destination,
          startDate: selected.startDate,
          endDate: selected.endDate,
          destinations:
            selected.destinations?.map(({ ordinal: _ordinal, ...item }) => item) ?? [],
        };
        if (
          !base.confirmed ||
          base.pendingOperationIds.length ||
          canonicalCoreJson(local as Json) !==
            canonicalCoreJson(base.confirmed.metadata as Json)
        ) {
          const localBase = await repo.readDeferredMetadataEditBase(selected.id);
          if (!isCurrent()) return;
          if (
            canonicalCoreJson(local as Json) !==
            canonicalCoreJson(localBase.metadata as Json)
          ) {
            setMetadataBaseError(true);
            return;
          }
          deferredMetadataEditBase.current = localBase.metadata;
          deferredMetadataActionId.current = createUuid();
        } else {
          metadataEditBase.current = base.confirmed;
          setAdoptedMetadataBase(base.confirmed);
        }
      } catch {
        if (isCurrent())
          setMetadataBaseError(true);
        return;
      }
    }
    open();
  }, [
    selected, remoteSelected, remoteMetadataQualified, remoteMetadataReady,
    serverParentPeopleEnabled, generation, isMetadataHome, coverOpen, menuMembersTrip,
    personalCoverOpen, itemFormOpen,
  ]);

  const leaveHome = useCallback(() => {
    if (!alive.current || generation !== getAccountGeneration()) return;
    if (!itemStart) {
      onBackToTrips();
      return;
    }
    if (saving) return;
    Alert.alert(t("actionIsland.unsavedTitle"), t("actionIsland.unsavedHint"), [
      { text: t("actionIsland.stay"), style: "cancel" },
      {
        text: t("actionIsland.discard"),
        style: "destructive",
        onPress: () => {
          if (!alive.current || generation !== getAccountGeneration()) return;
          setItemStart("");
          onBackToTrips();
        },
      },
    ]);
  }, [generation, itemStart, saving, onBackToTrips]);
  const allowsOfflinePeople = !!setup && setup.context.tripId === tripId &&
    setup.context.generation === generation && setup.members.state === "AVAILABLE" &&
    setup.members.canAddTravelersOffline === true;
  const peopleAuthoringContext =
    guest === false && !allowsOfflinePeople &&
    selected?.serverId === selected?.id &&
    selected?.syncFormatVersion === 2 &&
    setup?.context.tripId === selected.id &&
    setup.context.generation === generation &&
    setup.members.state === "AVAILABLE" &&
    setup.members.canManageTravelers &&
    setup.members.people.some(
      (person) => person.isCurrentActor && person.personId === selected.ownerPersonId,
    )
      ? setup.context
      : null;
  const guestPeopleContext =
    guest === true &&
    selected?.serverId === null &&
    setup?.context.tripId === selected.id &&
    selected?.id === tripId &&
    setup.context.generation === generation &&
    setup.members.state === "AVAILABLE"
      ? setup.context
      : null;
  const recordTravelerSaved = useCallback(() => {
    if (!alive.current || generation !== getAccountGeneration()) return;
    const at = Date.now();
    setWidgetClock(at);
    setRecentTraveler({ scope: JSON.stringify([tripId, generation]), at });
  }, [tripId, generation]);
  const saveAccountTraveler = useCallback(async (input: AddTravelerInput) => {
    const origin = peopleAuthoringContext;
    if (!origin || !selected || !alive.current || generation !== getAccountGeneration())
      throw Error("PEOPLE_CONTEXT_CHANGED");
    const result = await saveAuthoredTripTraveler(origin, input);
    if (!alive.current || generation !== getAccountGeneration())
      throw Error("PEOPLE_CONTEXT_CHANGED");
    recordTravelerSaved();
    const visible = result.people.filter(
      (person) =>
        person.displayName.trim() || person.personId === selected.ownerPersonId,
    );
    setSetup((current) =>
      current?.context.accountId === origin.accountId &&
      current.context.tripId === origin.tripId &&
      current.context.generation === origin.generation
        ? {
            ...current,
            members: {
              ...current.members,
              state: "AVAILABLE",
              people: visible.map(({ personId, displayName, localState, connection }) => ({
                personId,
                displayName,
                ...(localState ? { localState } : {}),
                ...(connection ? { connection } : {}),
                isCurrentActor: personId === selected.ownerPersonId,
              })),
            },
          }
        : current,
    );
  }, [generation, peopleAuthoringContext, recordTravelerSaved, selected]);
  const addGuestTraveler = useCallback(async (input: AddTravelerInput) => {
    if (!guestPeopleContext) throw Error("PEOPLE_CONTEXT_CHANGED");
    const peopleRequest = request.current;
    const current = () =>
      alive.current &&
      generation === getAccountGeneration() &&
      guestPeopleContext.accountId === loadedGuest.current &&
      peopleRequest === request.current;
    const repository = await readGuestTripCurrencyRepository();
    if (!current()) throw Error("PEOPLE_CONTEXT_CHANGED");
    await repository.addTraveler(guestPeopleContext, input);
    if (current()) recordTravelerSaved();
    const latest = await repository.readSetup(guestPeopleContext.tripId);
    if (current())
      setSetup((prior) =>
        prior?.context.accountId === guestPeopleContext.accountId &&
        prior.context.tripId === guestPeopleContext.tripId
          ? latest
          : prior,
      );
  }, [generation, guestPeopleContext, recordTravelerSaved]);
  const needsServerPeople = guest === false && !peopleAuthoringContext &&
    (allowsOfflinePeople || (serverParentPeopleEnabled && (!selected || selected.serverId === selected.id)));
  const { onAddTraveler: addServerTraveler } = useServerParentTripPeople({
    tripId: tripId ?? "",
    generation,
    setup: needsServerPeople ? setup : null,
    onSetup: receiveSetup,
    onTravelerSaved: recordTravelerSaved,
  });
  const addTraveler = guestPeopleContext ? addGuestTraveler : peopleAuthoringContext ? saveAccountTraveler : addServerTraveler;
  useFocusEffect(useCallback(() => {
    setWidgetClock(Date.now());
  }, []));
  useFocusEffect(
    useCallback(() => {
      const readAddTraveler = () => {
        const action = quickAddTraveler.current;
        return action?.tripId === tripId && action?.generation === generation &&
          generation === getAccountGeneration() ? action : null;
      };
      const addTravelerAction = {
        available: () => Boolean(readAddTraveler()),
        open: () => {
          const action = readAddTraveler();
          if (!action) return;
          retireMetadataOpen();
          action.open();
        },
      };
      if (!selected && remoteSelected && remoteMetadataQualified && status === "READY") {
        const owner = remoteSelected.id;
        publishQuickActions(
          {
            tripName: remoteSelected.name,
            tripId: owner,
            generation,
            owner: quickActionsOwner,
            backToTrips: leaveHome,
            editTrip: () => void openTripEditor(),
            addTraveler: addTravelerAction,
          },
          owner,
          generation,
          quickActionsOwner,
        );
        return () => publishQuickActions(null, owner, generation, quickActionsOwner);
      }
      if (!selected || status !== "READY") return;
      const owner = selected.id;
      publishQuickActions(
        {
          tripName: selected.name,
          tripId: owner,
          generation,
          owner: quickActionsOwner,
          backToTrips: leaveHome,
          addTraveler: addTravelerAction,
          ...(metadataEditable
            ? {
                editTrip: () => {
                  if (alive.current && generation === getAccountGeneration())
                    void openTripEditor();
                },
              }
            : {}),
          ...(setup?.context.tripId === owner &&
          setup.context.generation === generation &&
          setup.members.state === "AVAILABLE"
            ? {
                members: () => {
                  if (alive.current && generation === getAccountGeneration()) {
                    retireMetadataOpen();
                    setMenuMembersTrip(owner);
                  }
                },
              }
            : {}),
          ...(onChooseDay ? { chooseDay: () => onChooseDay(selected.startDate) } : {}),
          itinerary: (date) => {
            if (!alive.current || generation !== getAccountGeneration()) return;
            if (selected.id !== tripId) return;
            retireMetadataOpen();
            setItemStart(date ?? "");
            setItemFormOpen(true);
          },
          ...(photosReady
            ? {
                photos: () => {
                  if (alive.current && generation === getAccountGeneration()) {
                    retireMetadataOpen();
                    photoAdd.current?.();
                  }
                },
              }
            : {}),
        },
        owner,
        generation,
        quickActionsOwner,
      );
      return () => publishQuickActions(null, owner, generation, quickActionsOwner);
    }, [
      selected,
      remoteSelected,
      remoteMetadataQualified,
      tripId,
      status,
      generation,
      metadataEditable,
      photosReady,
      setup,
      publishQuickActions,
      quickActionsOwner,
      leaveHome,
      openTripEditor,
      retireMetadataOpen,
      onChooseDay,
    ]),
  );
  const remoteStart = knownDate(remoteSelected?.startDate ?? null);
  const remoteEnd = knownDate(remoteSelected?.endDate ?? null);
  const metadata = selected ?? remoteSelected;
  const displayCover =
    metadata && personalCover.selection
      ? { ...metadata, selectedCoverAssetIdRaw: personalCover.selection.raw }
      : metadata;
  const choosePersonalCoverPhoto = async (
    processing: () => Promise<void>,
    requestedTripId: string,
    invocation?: string,
  ) => {
    const current = () =>
      alive.current && tripId === requestedTripId && generation === getAccountGeneration() &&
      (invocation === undefined || Boolean(readPersonalTripCoverSheet(invocation)));
    if (!current() || !(await personalCover.open()) || !current()) return false;
    const choice = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsMultipleSelection: false,
      quality: 1,
      base64: false,
      exif: false,
    });
    if (!current() || choice.canceled) return false;
    await processing();
    if (!current()) return false;
    const uri = choice.assets[0]?.uri;
    if (!uri?.startsWith("file://")) throw new Error("TRIP_PHOTO_PICKER_FILE_UNAVAILABLE");
    const repository = await readLocalTripPhotoRepository();
    if (!current()) return false;
    const photo = await repository.addTripPhoto(requestedTripId, uri, { prepareCoverThumbnail: true });
    if (!current()) return false;
    if (!photo.localUri) throw new Error("TRIP_PHOTO_FILE_UNAVAILABLE");
    await personalCover.select(tripPhotoCoverRef(photo.assetId));
    return true;
  };
  const personalSheetValue = displayCover && personalCover.selection
    ? (readInvocation: () => string | undefined): TripCoverSheetValue => ({
        trip: displayCover,
        selectedRaw: personalCover.selection?.raw,
        onSelect: async choice => {
          if (readPersonalTripCoverSheet(readInvocation())) await personalCover.select(choice);
        },
        onChoosePhoto: processing => {
          const invocation = readInvocation();
          return invocation ? choosePersonalCoverPhoto(processing, displayCover.id, invocation) : Promise.resolve(false);
        },
      })
    : undefined;
  useLayoutEffect(() => {
    const invocation = coverInvocation.current;
    if (invocation && personalSheetValue && readPersonalTripCoverSheet(invocation))
      updateTripCoverSheet(invocation, personalSheetValue(() => invocation));
  });
  const openPersonalCover = personalSheetValue
    ? async () => {
        if (hostedTripCoverEnabled && (!isMetadataHome() || coverOpen || menuMembersTrip || itemFormOpen ||
          readPersonalTripCoverSheet(coverInvocation.current))) return;
        retireMetadataOpen();
        const launch = Symbol();
        coverLaunch.current = launch;
        if (!(await personalCover.open()) || !alive.current || generation !== getAccountGeneration())
          return;
        if (!hostedTripCoverEnabled) {
          retireMetadataOpen();
          setPersonalCoverOpen(true);
          return;
        }
        if (coverLaunch.current !== launch || !isMetadataHome()) return;
        coverLaunch.current = undefined;
        const root = rootNavigation.getState();
        const originKey = root?.routes[root.index]?.key;
        const originRemainsSelected = root && captureActiveChildRoutes(navigation, root.key);
        if (!originKey || !originRemainsSelected) return;
        const isCurrent = () => {
          const state = rootNavigation.getState();
          const top = state?.routes[state.index];
          return alive.current && originRemainsSelected() && hasHomeRoute() && (
            (top?.key === originKey && isMetadataHome()) ||
            (top?.name === "trip-cover-picker" && state?.routes[state.index - 1]?.key === originKey)
          );
        };
        let invocation: string | undefined;
        invocation = openTripCoverSheet(generation, personalSheetValue(() => invocation), undefined, isCurrent);
        if (!invocation) return;
        coverInvocation.current = invocation;
        router.push({ pathname: "/trip-cover-picker", params: { invocation } });
      }
    : undefined;
  const lifecycleGroups = metadata
    ? groupLocalTrips([metadata], homePerspective?.date ?? calendarDate(new Date()))
    : null;
  const lifecycle = lifecycleGroups?.past.length
    ? "Past"
    : lifecycleGroups?.active.length
      ? "Active"
      : lifecycleGroups?.upcoming.length
        ? "Upcoming"
        : metadata
          ? "Undated"
          : null;
  const showsPreparation = lifecycle === "Upcoming" || lifecycle === "Undated";
  const preparation = useTripPreparationWidget({
    refreshKey,
    tripId: guest !== null ? tripId : null,
    showPreparation: showsPreparation,
    onPreparationReady,
    metadata: metadata
      ? {
          startDate: metadata.startDate,
          endDate: metadata.endDate,
          destination: metadata.destination,
          destinations: "destinations" in metadata ? metadata.destinations : undefined,
        }
      : undefined,
    onSetup: receiveSetup,
    onEdit:
      (selected && metadataEditable) || (remoteSelected && remoteMetadataQualified)
        ? () => void openTripEditor()
        : undefined,
    onCover: openPersonalCover,
    undated: lifecycle === "Undated",
    onImport: selected
      ? () => {
          if (generation === getAccountGeneration())
            router.push({
              pathname: "/import-plans",
              params: {
                tripId: selected.id,
                origin: "TRIP",
                originGeneration: String(generation),
              },
            });
        }
      : undefined,
    onBuild: selected
      ? () => {
          if (generation === getAccountGeneration()) {
            retireMetadataOpen();
            setItemStart("");
            setItemFormOpen(true);
          }
        }
      : undefined,
    onOpenDay: onChooseDay ? () => onChooseDay(metadata?.startDate) : undefined,
    onOpenItem: onOpenHomeItem,
    onOpenLocalItem: onOpenLocalHomeItem,
  });
  const finance = useTripHomeFinanceWidget(
    guest === false ? (metadata?.id ?? null) : null,
    lifecycle,
  );
  const homeSetup =
    metadata &&
    setup?.context.tripId === metadata.id &&
    setup.context.generation === generation
      ? setup
      : null;
  const widgetTripId = guest === null ? null : tripId;
  const widgetScope = JSON.stringify([widgetTripId, generation]);
  const now = Math.max(widgetClock, homePerspective ? Date.parse(homePerspective.now) || 0 : 0);
  const imports = useTripHomeImportsWidget({
    tripId: widgetTripId, lifecycle, generation, now, refreshKey, localOnly: guest === true,
  });
  const members = useTripHomeMembersWidget({
    tripId: widgetTripId, tripName: metadata?.name, generation, setup: homeSetup,
    setupReady: setupResolutionScope === widgetScope,
    eligible: lifecycle !== undefined && lifecycle !== null,
    past: lifecycle === "Past",
    showInvitation: guest === false, onSetup: receiveSetup, onAddTraveler: addTraveler,
    recentAddAt: recentTraveler?.scope === widgetScope ? recentTraveler.at : undefined, now,
  });
  const homeWidgets = lifecycle && metadata
    ? widgetsForHome?.(metadata.id, lifecycle, metadata.startDate) ?? [] : [];
  const widgetsReady = imports !== undefined && members !== undefined && finance !== undefined &&
    setupResolutionScope === widgetScope && (!showsPreparation || preparationReadyScope === widgetScope) &&
    (lifecycle !== "Past" || homeSnapshotRead) &&
    (lifecycle !== "Active" || homeDayReady);
  const pages = lifecycle && widgetsReady
    ? rankTripHomeWidgets(lifecycle, [
        ...homeWidgets,
        ...[preparation, finance, imports, members].flatMap(widget => widget ?? []),
      ], now)
    : [];
  const openQuickAddTraveler = pages.some(page => page.id === "members") ? members?.openAddTraveler : undefined;
  useLayoutEffect(() => {
    quickAddTraveler.current = widgetTripId && openQuickAddTraveler
      ? { tripId: widgetTripId, generation, open: openQuickAddTraveler }
      : null;
    return () => { quickAddTraveler.current = null; };
  }, [generation, openQuickAddTraveler, widgetTripId]);
  const expiries = [imports, members].flatMap(widget => [
    widget?.presentationExpiresAt, ...(widget?.signals ?? []).map(signal => signal.expiresAt),
  ]);
  const nextExpiry = Math.min(...expiries.flatMap(expiry => expiry !== undefined && expiry > now ? [expiry] : []));
  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return;
    const timer = setTimeout(() => setWidgetClock(Date.now()), Math.max(1, nextExpiry - Date.now()));
    return () => clearTimeout(timer);
  }, [nextExpiry]);
  const canEditHomeTrip = selected ? metadataEditable : remoteMetadataQualified;
  const editHomeTrip = () => void openTripEditor();
  const homeModules = metadata && guest !== null ? (
    <View style={styles.homeModules}>
      {guest === false && (selected || homeSetup?.members.state === "AVAILABLE") ? (
        <UiFormRow
          label={t("importDocuments.trip")}
          value=""
          onPress={() => {
            if (!alive.current || generation !== getAccountGeneration()) return;
            router.push({
              pathname: "/documents",
              params: { tripId: metadata.id, scope: "TRIP", fromTripHome: "1" },
            });
          }}
        />
      ) : null}
      <TripMembersSummary
        tripId={metadata.id}
        generation={generation}
        showInvitation={guest === false}
        setup={homeSetup}
        loading={setupResolutionScope !== widgetScope}
        onSetup={receiveSetup}
        onAddTraveler={addTraveler}
      />
      {guest === false && (selected || personalCover.selection) ? (
        <LocalTripPhotos
          compact
          tripId={metadata.id}
          readOnly={!selected}
          registerAdd={selected ? registerPhotos : undefined}
          onSaved={selected ? photosSaved : undefined}
          onOpenGallery={retireMetadataOpen}
        />
      ) : null}
      {canEditHomeTrip ? (
        <UiFormRow label={t("tripHome.settings")} value="" onPress={editHomeTrip} />
      ) : null}
    </View>
  ) : null;
  if (mode === "PAST")
    return status === "READY" ? (
      <MyTripsList
        pastOnly
        trips={trips}
        remoteTrips={remoteTrips}
        today={calendarDate(new Date())}
        eligibleToday={eligibleToday}
        onOpen={onOpen}
        onOpenToday={(id) => void openToday(id)}
        onCreate={onCreate}
      />
    ) : (
      <View style={styles.pastRoot}>
        <Text style={styles.status}>
          {t(status === "LOADING" ? "dayFeed.loading" : "tripCreate.unavailable")}
        </Text>
      </View>
    );
  const finishTripDeletion = () => {
    if (!returnAfterTripDelete.current || !alive.current || generation !== getAccountGeneration()) return;
    returnAfterTripDelete.current = null;
    onBackToTrips();
  };
  const prepareTripDelete = (id: string) => {
    const isOwner = setup?.context.tripId === id &&
      setup.members.state === "AVAILABLE" &&
      setup.members.people.some(person => person.isCurrentActor && person.role === "owner");
    if (guest !== true && (guest !== false || !isOwner ||
        process.env.EXPO_PUBLIC_OTR_TRIP_DELETE !== "1")) return undefined;
    function assertCurrent() {
      if (!alive.current || generation !== getAccountGeneration())
        throw Error("TRIP_METADATA_CONTEXT_CHANGED");
    }
    return async () => {
      assertCurrent();
      const prepared = guest === true ? {
        recovering: false,
        async execute() {
          await deleteGuestLocalTrip(id);
          return "DELETED" as const;
        },
      } : await (await readTripDeleteRepository()).prepare(id);
      assertCurrent();
      return {
        recovering: prepared.recovering,
        async execute() {
          assertCurrent();
          const result = await prepared.execute();
          if (result !== "DELETED") return result;
          if (!alive.current || generation !== getAccountGeneration()) return result;
          request.current++;
          returnAfterTripDelete.current = id;
          setCoverOpen(false);
          return result;
        },
      };
    };
  };
  // The retained local editor owns Guest cover/draft recovery; mount only one editor.
  const metadataEditor = !selected && editorTrip ? (
    <TripMetadataPresentation
      generation={generation}
      tripId={editorTrip.id}
      canOpen={canPresentMetadata}
      onOpenRefused={() => setCoverOpen(false)}
      afterClose={finishTripDeletion}
      swipeEnabled={!editorSaving && !editorDirty && !editorFrozen}
      style={styles.modal}
      requestClose={() => {
        if (!editorBusy.current && !editorHandoff.current) {
          if (editorDismiss.current) editorDismiss.current();
          else setCoverOpen(false);
        }
      }}
    >
      {coverOpen ? (
        <TripBasicEditor
          trip={{
            ...editorTrip,
            selectedCoverAssetIdRaw: displayCover?.selectedCoverAssetIdRaw,
          }}
          guestLocal={false}
          prepareTripDelete={prepareTripDelete(editorTrip.id)}
          adoptedMetadataBase={remoteMetadataEditor?.snapshot}
          readAdoptedMetadataBase={remoteMetadataEditor ? async () => {
            const base = await readServerParentMetadataEditBase(remoteMetadataEditor.context, true);
            return { confirmed: base.snapshot, pendingOperationIds: [...base.pendingOperationIds] };
          } : undefined}
          onHandoffFrozenChange={(frozen) => {
            editorHandoff.current = frozen;
            setEditorFrozen(frozen);
          }}
          onClose={() => {
            if (!editorBusy.current && !editorHandoff.current) setCoverOpen(false);
          }}
          registerDismiss={(handler) => {
            editorDismiss.current = handler;
          }}
          onDirtyChange={setEditorDirty}
          onSavingChange={(saving) => {
            editorBusy.current = saving;
            setEditorSaving(saving);
          }}
          setup={setup?.context.tripId === editorTrip.id ? setup : null}
          currencyAvailable={guest === false}
          coverAvailable={!!personalCover.selection}
          metadataEditable={metadataEditable || !!remoteMetadataEditor}
          onSelectCover={selectCover}
          onSaveMetadata={async (before, after, cover, operationId, destinations, adoptedDraftSlot) => {
            if (!alive.current || generation !== getAccountGeneration() || !remoteMetadataEditor)
              throw new Error("TRIP_METADATA_CONTEXT_CHANGED");
            const base = remoteMetadataEditor.snapshot;
            const beforeMetadata = remoteMetadataEditor.editMetadata;
            const next = {
              ...after,
              destination: null,
              destinations: [...(destinations?.after ?? beforeMetadata.destinations)],
            };
            if (
              canonicalCoreJson(beforeMetadata as Json) !==
              canonicalCoreJson(next as Json)
            ) {
              await saveServerParentTripMetadata(remoteMetadataEditor.context, {
                formatVersion: 3,
                operationId,
                tripId: base.tripId,
                expectedMetadataRevision: base.metadataRevision,
                before: beforeMetadata,
                after: next,
              }, adoptedDraftSlot, remoteMetadataEditor.predecessorOperationId ?? undefined);
              if (alive.current && generation === getAccountGeneration()) {
                setRemoteMetadataReady(null);
                onTripMetadataSaved?.(base.tripId, generation);
                setRemoteSelected((previous) =>
                  previous?.id === base.tripId ? { ...previous, ...next } : previous,
                );
              }
            }
            if (cover) {
              if (adoptedDraftSlot) await personalCover.select(cover.after, adoptedDraftSlot);
              else await personalCover.select(cover.after);
            }
            if (!alive.current || generation !== getAccountGeneration()) return;
            setCoverOpen(false);
            void load();
            void kickLocalTripSync().catch(() => undefined);
          }}
        />
      ) : null}
    </TripMetadataPresentation>
  ) : null;

  const createFieldsDisabled = saving || createFrozen || createCommitted;
  const createDisabled = createFieldsDisabled || destinationBusy ||
    status !== "READY" || !name.trim() || name.trim().length > 256;
  const createFields = mode === "CREATE" && createAccess === "ALLOWED" ? (
    <>
      {guest === false && adoptedTripChoices?.scope.generation === generation
        ? adoptedTripChoices.entries.map((entry) => (
            <UiButton
              key={`${entry.slot.adoptionId}:${entry.slot.id}`}
              variant="text"
              disabled={createFieldsDisabled}
              label={t("tripCreate.resumeDraft", { name: entry.snapshot.value.name || t("createTripV2.title") })}
              onPress={() => void openAdoptedTrip(entry)}
            />
          ))
        : null}
      <CreateTripV2Fields
        name={name}
        onName={(value) => {
          changeCreate("name", value, setName);
        }}
        range={{ start, end }}
        onRange={(range) => {
          changeCreate("start", range.start, setStart);
          changeCreate("end", range.end, setEnd);
        }}
        selfNickname={selfNickname}
        knownSelfName={knownSelfName}
        onCalendarOpenChange={(open) => {
          if (
            !alive.current ||
            generation !== getAccountGeneration() ||
            createHandoff.current
          )
            return false;
          createCalendarOpen.current = open;
        }}
        onNameEditorOpenChange={(open) => {
          if (
            !alive.current ||
            generation !== getAccountGeneration() ||
            createHandoff.current
          )
            return false;
          createNameEditorOpen.current = open;
        }}
        onSelfNickname={(value) => {
          changeCreate("selfNickname", value, setSelfNickname);
        }}
        travelers={travelers}
        onTravelers={(value) => {
          changeCreate("travelers", value, setTravelers);
        }}
        disabled={createFieldsDisabled}
        destinationEntry={
          <CreateTripDestinations
            name={name}
            draftId={createDraftId}
            generation={generation}
            items={destinations}
            onChange={(items) => {
              changeCreate("destinations", items, setDestinations);
            }}
            onQueryDirty={(query) => {
              if (!alive.current || generation !== getAccountGeneration())
                return;
              createInteractions.current.query = query;
              setDestinationQueryDirty(query);
            }}
            onBusy={(busy) => {
              if (!alive.current || generation !== getAccountGeneration())
                return;
              createInteractions.current.busy = busy;
              setDestinationBusy(busy);
            }}
            disabled={createFieldsDisabled}
          />
        }
      />
      {status === "UNAVAILABLE" || error ? (
        <Text accessibilityRole="alert" style={styles.status}>
          {t(
            status === "UNAVAILABLE"
              ? "tripCreate.unavailable"
              : "tripCreate.saveFailed",
          )}
        </Text>
      ) : null}
    </>
  ) : createAccess === "SIGN_IN" ? (
    <TripSignInPrompt message={t("tripCreate.returningCreate")} onSignIn={openCreateSignIn} />
  ) : mode === "CREATE" ? (
    <Text style={styles.status}>
      {t(createAccess === "UNAVAILABLE" || status === "UNAVAILABLE"
        ? "tripCreate.unavailable"
        : "dayFeed.loading")}
    </Text>
  ) : null;
  if (mode === "CREATE" && hostedCreate) {
    return (
      <SheetRoutePanel
        title={t("createTripV2.title")}
        leadingDisabled={saving || createFrozen}
        action={createAccess === "ALLOWED"
          ? { label: t("createTripV2.create"), disabled: createDisabled, onPress: () => void save() }
          : undefined}
        preferNativeScroll={createAccess !== "SIGN_IN"}
      >
        {createAccess === "SIGN_IN" ? createFields : (
          <TripCreatePickerFields generation={generation}>
            <View style={styles.form}>{createFields}</View>
          </TripCreatePickerFields>
        )}
      </SheetRoutePanel>
    );
  }
  if (tripId && !selected && !remoteSelected)
    return status === "LOADING" ? (
      <TripHomeLoading includeHero preview={launchPreview} onPreviewHeroHeight={onHomeHeroHeight} />
    ) : null;
  return (
    <View style={styles.root}>
      {personalCoverOpen && displayCover && personalCover.selection ? (
        <TripCoverPicker
          key={displayCover.id}
          presentation="standalone"
          trip={displayCover}
          selectedRaw={personalCover.selection.raw}
          onClose={() => setPersonalCoverOpen(false)}
          onSelect={personalCover.select}
          onChoosePhoto={processing => choosePersonalCoverPhoto(processing, displayCover.id)}
        />
      ) : null}
      {error && !selected && !remoteSelected ? (
        <Text accessibilityRole="alert" style={styles.status}>
          {t("tripCreate.saveFailed")}
        </Text>
      ) : null}

      {selected ? (
        <>
          <TripHomeFrame
            canChooseCover={!!personalCover.selection}
            onChooseCover={openPersonalCover}
            onEdit={canEditHomeTrip ? editHomeTrip : undefined}
            onHeroHeight={onHomeHeroHeight}
            widgets={pages}
            widgetsReady={widgetsReady}
            assembleFirstFrame
            widgetScope={widgetScope}
            tripId={selected.id}
            rawCoverSelection={displayCover?.selectedCoverAssetIdRaw}
            personalCoverLoading={personalCover.loading && !!parseTripPhotoCoverRef(displayCover?.selectedCoverAssetIdRaw)}
            personalPhotoUri={personalCover.selection?.photo === undefined
              ? undefined : personalCover.selection.photo?.localUri ?? null}
            title={selected.name}
            cover={tripCoverSource(displayCover ?? selected)}
            coverAssetId={tripCoverId(displayCover ?? selected)}
            metadata={[
              ...(selected.startDate && selected.endDate
                ? [
                    t("myTrips.dateRange", {
                      start: displayDate(selected.startDate),
                      end: displayDate(selected.endDate),
                    }),
                  ]
                : selected.startDate
                  ? [t("myTrips.starts", { date: displayDate(selected.startDate) })]
                  : selected.endDate
                    ? [t("myTrips.ends", { date: displayDate(selected.endDate) })]
                    : [t("myTrips.datesToBeDecided")]),
              ...(tripDestinationDisplay(selected)
                ? [tripDestinationDisplay(selected)!]
                : []),
            ]}
            modules={homeModules}
          />
          {savedNotice ||
          (localOutcome?.tripId === selected.id &&
            localOutcome.generation === generation) ? (
            <Text style={styles.status}>{t("actionIsland.savedLocally")}</Text>
          ) : null}
          {localOutcome?.tripId === selected.id &&
          localOutcome.generation === generation ? (
            <UiButton
              label={t("actionIsland.openSavedExpense")}
              variant="text"
              onPress={() =>
                router.push({
                  pathname: "/expenses/expense/[id]",
                  params: { id: localOutcome.id },
                })
              }
            />
          ) : null}
          {error ? (
            <Text accessibilityRole="alert" style={styles.status}>
              {t("tripCreate.saveFailed")}
            </Text>
          ) : null}
          {metadataBaseError ? (
            <Text accessibilityRole="alert" style={styles.status}>
              {t("tripMetadata.confirmedBaseUnavailable")}
            </Text>
          ) : null}
          <TripMembersSheet
            tripId={selected.id}
            tripName={selected.name}
            accountId={guest === false ? setup?.context.accountId : undefined}
            onSetup={receiveSetup}
            visible={
              menuMembersTrip === selected.id &&
              setup?.context.tripId === selected.id &&
              setup.context.generation === generation &&
              setup.members.state === "AVAILABLE"
            }
            members={
              setup?.context.tripId === selected.id &&
              setup.context.generation === generation
                ? setup.members
                : null
            }
            onClose={() => setMenuMembersTrip(null)}
            onAddTraveler={addTraveler}
            onInvitePerson={
              guest === false
                ? (personId) => {
                    if (
                      !alive.current ||
                      generation !== getAccountGeneration() ||
                      setup?.context.tripId !== selected.id ||
                      setup.context.generation !== generation
                    )
                      return;
                    router.push({
                      pathname: "/directed-invite",
                      params: { tripId: selected.id, personId },
                    });
                  }
                : undefined
            }
          />
          <TripMetadataPresentation
            generation={generation}
            tripId={selected.id}
            canOpen={canPresentMetadata}
            onOpenRefused={() => setCoverOpen(false)}
            afterClose={finishTripDeletion}
            swipeEnabled={!editorSaving && !editorDirty && !editorFrozen}
            style={styles.modal}
            requestClose={() => {
              if (!editorBusy.current && !editorHandoff.current) {
                if (editorDismiss.current) editorDismiss.current();
                else setCoverOpen(false);
              }
            }}
          >
            {coverOpen ? (
              <TripBasicEditor
                trip={{
                  ...selected,
                  selectedCoverAssetIdRaw: displayCover?.selectedCoverAssetIdRaw,
                }}
                guestLocal={guest === true}
                prepareTripDelete={prepareTripDelete(selected.id)}
                adoptedMetadataBase={guest === false ? adoptedMetadataBase : null}
                readAdoptedMetadataBase={async () => (await readLocalTripRepository()).readMetadataEditBase(selected.id)}
                readGuestRecoveryContext={() => {
                  if (
                    !alive.current ||
                    generation !== getAccountGeneration() ||
                    editorBusy.current
                  )
                    throw Error("GUEST_TRIP_EDIT_CONTEXT_CHANGED");
                  return JSON.parse(
                    JSON.stringify({
                      tripId: selected.id,
                      syncFormatVersion: selected.syncFormatVersion ?? null,
                      metadataBase: metadataEditBase.current,
                      deferredMetadataBase: deferredMetadataEditBase.current,
                      deferredActionId: deferredMetadataActionId.current,
                    }),
                  ) as Json;
                }}
                onHandoffFrozenChange={(frozen) => {
                  editorHandoff.current = frozen;
                  setEditorFrozen(frozen);
                }}
                onClose={() => {
                  if (!editorBusy.current && !editorHandoff.current)
                    setCoverOpen(false);
                }}
                registerDismiss={(handler) => {
                  editorDismiss.current = handler;
                }}
                onDirtyChange={setEditorDirty}
                onSavingChange={(saving) => {
                  editorBusy.current = saving;
                  setEditorSaving(saving);
                }}
                setup={setup?.context.tripId === selected.id ? setup : null}
                currencyAvailable={guest !== null}
                coverAvailable={guest !== null}
                metadataEditable={metadataEditable}
                onSelectCover={selectCover}
                onSaveMetadata={async (
                  before,
                  after,
                  cover,
                  operationId,
                  destinations,
                  adoptedDraftSlot,
                ) => {
                  if (!alive.current || generation !== getAccountGeneration())
                    throw new Error("TRIP_METADATA_CONTEXT_CHANGED");
                  const repo = await readLocalTripRepository();
                  if (!alive.current || generation !== getAccountGeneration())
                    throw new Error("TRIP_METADATA_CONTEXT_CHANGED");
                  // Guest cover choice stays in the existing local preference, never metadata sync.
                  const metadataCover = guest === true ? undefined : cover;
                  if (
                    guest !== true ||
                    canonicalCoreJson(before as Json) !==
                      canonicalCoreJson(after as Json) ||
                    destinations !== undefined
                  ) {
                    if (selected.syncFormatVersion === 2) {
                      const deferred = deferredMetadataEditBase.current;
                      const actionId = deferredMetadataActionId.current;
                      const base = metadataEditBase.current;
                      if (deferred && actionId) {
                        await repo.deferMetadataUpdate({
                          localActionVersion: 1,
                          actionId,
                          operationId,
                          tripId: selected.id,
                          before: deferred,
                          after: {
                            ...after,
                            destination: null,
                            destinations: [
                              ...(destinations?.after ?? deferred.destinations),
                            ],
                          },
                          ...(metadataCover ? { cover: metadataCover } : {}),
                        });
                      } else {
                        if (!base || base.tripId !== selected.id)
                          throw new Error("TRIP_METADATA_CONFIRMED_BASE_REQUIRED");
                        const metadata = {
                          formatVersion: 3 as const,
                          operationId,
                          tripId: selected.id,
                          expectedMetadataRevision: base.metadataRevision,
                          before: base.metadata,
                          after: {
                            ...after,
                            destination: null,
                            destinations: [
                              ...(destinations?.after ?? base.metadata.destinations),
                            ],
                          },
                        };
                        if (adoptedDraftSlot)
                          await repo.updateMetadata(metadata, metadataCover, undefined, undefined, adoptedDraftSlot);
                        else await repo.updateMetadata(metadata, metadataCover);
                      }
                    } else {
                      await repo.updateMetadata(
                        { operationId, tripId: selected.id, before, after },
                        metadataCover,
                        destinations,
                      );
                    }
                  }
                  if (guest === true && cover) await personalCover.select(cover.after);
                  void kickLocalTripSync().catch(() => undefined);
                  const committed = await repo.getTrip(selected.id);
                  if (alive.current && generation === getAccountGeneration()) {
                    // Fence an older focus read that started before this local commit.
                    request.current++;
                    setSelected({
                      ...selected,
                      ...after,
                      ...(committed ? { destinations: committed.destinations } : {}),
                      ...(cover
                        ? {
                            selectedCoverAssetId: isTripCoverAssetId(cover.after)
                              ? cover.after
                              : null,
                            selectedCoverAssetIdRaw: cover.after,
                          }
                        : {}),
                    });
                    setCoverOpen(false);
                    // Retained Day/Home consumers must observe this local commit too.
                    onTripMetadataSaved?.(selected.id, generation);
                  }
                }}
              />
            ) : null}
          </TripMetadataPresentation>
          {itemFormOpen ? (
            <Modal
              visible
              animationType="slide"
              transparent
              presentationStyle="overFullScreen"
              onRequestClose={() => {
                if (itemDismiss.current) itemDismiss.current();
                else setItemFormOpen(false);
              }}
            >
              <SafeAreaProvider style={styles.manualModal}>
                <ManualItineraryContent
                  multiple
                  localOnly={guest === true}
                  key={`${selected.id}:${generation}:${itemStart}`}
                  tripId={selected.id}
                  generation={generation}
                  registerDismissHandler={registerItemDismiss}
                  initialDate={itemStart || null}
                  tripStartDate={selected.startDate}
                  tripEndDate={selected.endDate}
                  onClose={() => {
                    setItemFormOpen(false);
                    setItemStart("");
                  }}
                  onSaved={() => {
                    if (!alive.current || generation !== getAccountGeneration()) return;
                    onManualItemSaved?.(selected.id, generation);
                    setItemFormOpen(false);
                    setItemStart("");
                    setSavedNotice(true);
                    void load();
                  }}
                />
              </SafeAreaProvider>
            </Modal>
          ) : null}
          {metadataEditor}
        </>
      ) : remoteSelected ? (
        <>
          <TripHomeFrame
            onEdit={canEditHomeTrip ? editHomeTrip : undefined}
            canChooseCover={!!personalCover.selection}
            onChooseCover={openPersonalCover}
            onHeroHeight={onHomeHeroHeight}
            modules={homeModules}
            widgets={pages}
            widgetsReady={widgetsReady}
            assembleFirstFrame
            widgetScope={widgetScope}
            tripId={remoteSelected.id}
            rawCoverSelection={displayCover?.selectedCoverAssetIdRaw}
            personalCoverLoading={personalCover.loading && !!parseTripPhotoCoverRef(displayCover?.selectedCoverAssetIdRaw)}
            personalPhotoUri={personalCover.selection?.photo === undefined
              ? undefined : personalCover.selection.photo?.localUri ?? null}
            title={remoteSelected.name}
            cover={tripCoverSource(displayCover ?? remoteSelected)}
            coverAssetId={tripCoverId(displayCover ?? remoteSelected)}
            notice={serverParentPeopleEnabled ? undefined : t("tripHome.metadataEditUnavailable")}
            metadata={[
              ...(remoteStart && remoteEnd
                ? [
                    t("myTrips.dateRange", {
                      start: displayDate(remoteStart),
                      end: displayDate(remoteEnd),
                    }),
                  ]
                : remoteStart
                  ? [t("myTrips.starts", { date: displayDate(remoteStart) })]
                  : remoteEnd
                    ? [t("myTrips.ends", { date: displayDate(remoteEnd) })]
                    : [t("myTrips.datesToBeDecided")]),
              ...(tripDestinationDisplay(remoteSelected) ? [tripDestinationDisplay(remoteSelected)!] : []),
            ]}
          />
          {metadataEditor}
          {localOutcome?.tripId === remoteSelected.id &&
          localOutcome.generation === generation ? (
            <>
              <Text style={styles.status}>{t("actionIsland.savedLocally")}</Text>
              <UiButton
                label={t("actionIsland.openSavedExpense")}
                variant="text"
                onPress={() =>
                  router.push({
                    pathname: "/expenses/expense/[id]",
                    params: { id: localOutcome.id },
                  })
                }
              />
            </>
          ) : null}
        </>
      ) : mode === "LIST" ? (
        <>
          <TripInvitationsNotice enabled={guest === false} />
          {status === "ADOPTION_PENDING" ? (
            <View>
              <Text accessibilityRole="alert" style={styles.status}>
                {t("auth.adoptionPending")}
              </Text>
              <UiButton
                label={t("auth.adoptionRetry")}
                variant="text"
                onPress={() => {
                  if (alive.current && generation === getAccountGeneration() && navigation.isFocused())
                    router.push("/account");
                }}
              />
            </View>
          ) : status === "UNAVAILABLE" || accountListPresentation === "UNAVAILABLE" ? (
            <View>
              <Text accessibilityRole="alert" style={styles.status}>
                {t("myTrips.loadFailed")}
              </Text>
              <UiButton
                label={t("common.tryAgain")}
                variant="text"
                onPress={() => void retryList()}
              />
            </View>
          ) : null}
          {status !== "ADOPTION_PENDING" && showTripList ? (
            <MyTripsList
              emptyAccountKind={
                visitorKind ??
                  (accountRestore?.scope.generation === generation ? "ACCOUNT" : undefined)
              }
              trips={trips}
              remoteTrips={remoteTrips}
              today={calendarDate(new Date())}
              eligibleToday={eligibleToday}
              onOpen={onOpen}
              onOpenToday={(id) => void openToday(id)}
              onCreate={onCreate}
              onSignIn={onMyTripsSignIn}
              importOriginRouteKey={route.key}
            />
          ) : status === "LOADING" || accountListPresentation === "RESTORING" ? (
            <MyTripsListSkeleton />
          ) : null}
        </>
      ) : (
        <>
          <MyTripsList
            trips={trips}
            remoteTrips={remoteTrips}
            today={calendarDate(new Date())}
            eligibleToday={eligibleToday}
            onOpen={onOpen}
            onOpenToday={(id) => void openToday(id)}
            onCreate={onCreate}
          />
          <Modal
            visible
            presentationStyle="pageSheet"
            animationType="slide"
            onRequestClose={closeCreate}
          >
            <SafeAreaProvider style={styles.modal}>
              <SafeAreaView edges={["bottom"]} style={styles.modal}>
                <SheetHeader
                  category="form"
                  safeTop={false}
                  title={t("createTripV2.title")}
                  leftLabel={t("common.cancel")}
                  onLeft={closeCreate}
                  leftDisabled={saving || createFrozen}
                  rightLabel={createAccess === "ALLOWED" ? t("createTripV2.create") : undefined}
                  rightDisabled={createDisabled}
                  onRight={createAccess === "ALLOWED" ? () => void save() : undefined}
                />
                <KeyboardAvoidingView
                  style={styles.modal}
                  behavior={Platform.OS === "ios" ? "padding" : undefined}
                >
                  <ScrollView
                    style={styles.modal}
                    contentContainerStyle={createAccess === "SIGN_IN" ? undefined : styles.form}
                    keyboardShouldPersistTaps="handled"
                    keyboardDismissMode="interactive"
                  >
                    {createFields}
                  </ScrollView>
                </KeyboardAvoidingView>
              </SafeAreaView>
            </SafeAreaProvider>
          </Modal>
        </>
      )}
    </View>
  );
}
const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    homeModules: { gap: visual.space.heading },
    modal: { flex: 1, backgroundColor: colors.background },
    manualModal: { flex: 1 },
    form: { padding: visual.space.page, gap: visual.space.card },
    pastRoot: { flex: 1, backgroundColor: colors.background, padding: visual.space.page },
    root: { gap: visual.space.section },
    body: { color: colors.textPrimary, ...visual.type.row },
    status: { color: colors.textSecondary, ...visual.type.meta },
    travelers: { gap: visual.space.heading },
  });
