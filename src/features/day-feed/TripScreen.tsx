import { GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import { createP3SourceScanPort } from "@/native/p3FormScan";
import { localInsertionTime } from "./localInsertionTime";
import { readCommittedLocalSession } from "@/data/auth/authRepository";
import { UiGlassSurface } from "@/ui/UiGlassSurface";
import { dayFeedAppearanceDate, dayFeedPhaseColor, dayFeedPreviousColor } from "./dayFeedAppearance";
import { useMinuteClock } from "./useMinuteClock";
import { useP1CivilMove } from "./useP1CivilMove";
import { useDayMoveGesture } from "./DayMoveGesture";
import { useHostedDayMoveConfirmation } from "./useHostedDayMoveConfirmation";
import { P1MeasuredMoveRegion } from "./useP1Move";
import {
  readLocalTripRepository,
  readLocalTripPrincipal,
} from "@/data/auth/localTripAccess";
import { dayLanding, dayPosition, dayVisit, showTodayShortcut } from "./dayFeedLanding";
import type { CoreDayRow } from "@/domain/trip/tripCoreV2Day";
import { tripDestinationDisplay } from "./tripDestinationDisplay";
import { useHostedDayInsertion } from "./useHostedDayInsertion";
import { TripDayHeading } from "./TripDayHeading";
import { dayHeaderDestinationRead, resolveDayHeaderDestination } from "./dayHeaderDestinationRead";
import { subscribeLedgerOperationalSyncCompletion } from "@/data/operations/ledgerActivity";
import {
  DayFeedIntroduction,
  DayFeedShellTitle,
  formatDayFeedVisibleDates,
  useDayFeedShellState,
} from "./DayFeedShell";
import { dayFeedCalendarBounds, DayFeedCalendarSheet } from "./DayFeedCalendarSheet";
import { hostedDayCalendarEnabled } from "./dayCalendarHandoff";
import { hostedTripCreateEnabled, openHostedTripCreate } from "./hostedTripCreate";
import { DayReadSkeleton } from "./DayReadSkeleton";
import type { DayListHandle } from "./WindowedDayList";
import type { DaySummary } from "./dayFeedWindow";
import {
  readLocalTripDiscoveryRepository,
  type TripListSummary,
} from "@/data/repositories/tripDiscoveryRepository";
import { LocalCoreItemPreview } from "./LocalCoreItemPreview";
import { P1PlanEditor } from "./P1PlanEditor";
import { P3StayEditor } from "./P3StayEditor";
import { P4RentalEditor } from "./P4RentalEditor";
import { P5TransportEditor } from "./P5TransportEditor";
import {
  createDefaultManualPlanRepository,
  createDefaultManualStayRepository,
  type ManualPlanDraft,
  type ManualPlanRepository,
  readTripDayFeed,
  type createTripDayFeedReader,
} from "@/data/auth/localTripAccess";
import {
  type ManualStayDraft,
  type ManualStayRepository,
} from "@/data/repositories/manualStayRepository";
import {
  createDefaultManualRentalRepository,
  type ManualRentalDraft,
  type ManualRentalRepository,
} from "@/data/repositories/manualRentalRepository";
import {
  createDefaultManualTransportRepository,
  type ManualTransportDraft,
  type ManualTransportRepository,
} from "@/data/repositories/manualTransportRepository";
import type { LocalManualRead } from "@/data/repositories/tripLocalManualReadRepository";
import {
  readTripTodaysJourney,
  createTripTodaysJourneyReader,
} from "@/data/repositories/tripTodaysJourneyRepository";
import { localCalendarDate, validateCalendarDate } from "@/domain/trip/dayReadModel";
import { journeySnapshotDayCandidates } from "@/domain/trip/journeySnapshot";
import { referenceTripHomePerspective } from "./referenceTripHomePerspective";
import { TodaysJourneyWidget } from "./TodaysJourneyWidget";
import { useBottomShellHeight } from "@/ui/useBottomShellHeight";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  AppState,
  Image,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import tripXoWordmark from "../../../assets/TripXO-TopBar.png";
import {
  router,
  useLocalSearchParams,
  useNavigation,
  usePathname,
  useFocusEffect,
} from "expo-router";
import { useHeaderHeight, useRoute } from "expo-router/react-navigation";
import {
  getAccountGeneration,
  subscribeAccountGeneration,
} from "@/data/auth/accountGeneration";
import { UiButton, UiText as ThemedText } from "@/ui/controls";
import { t, formatUiDate, formatUiNumber } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles, useUiAppearance, useUiTheme } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";
import { boundaryZone, viewContext } from "./presentation";
import { DayFeed } from "./DayFeed";
import { groupLocalTrips, wholeTripCalendarDates } from "./tripListPresentation";
import { readTripHomeDiscovery } from "./tripHomeDiscoveryRead";
import { tripCoreDayNumber } from "./tripCoreDayNumber";
import { createCoreExperienceRenderer } from "./coreExperienceRenderer";
import { acceptedHomeHeader, useTripView } from "./TripViewContext";
import type { MyTripsSignInIntent } from "@/features/auth/hostedSignIn";
import { LocalTripWorkspace } from "./LocalTripWorkspace";
import type { TodayEntry } from "./MyTripsList";
import {
  observeForegroundTrip,
  refreshTripFromCloud,
} from "@/data/operations/tripReadActivity";
import {
  resolvedWorkspaceKind,
  type WorkspaceKind,
  type WorkspaceResolution,
} from "./tripWorkspaceRoute";
import { JourneySnapshotWidget } from "./JourneySnapshotWidget";
import { journeyRecapContext } from "@/data/repositories/journeyRecapSource";
import { calendarDate } from "./TripCalendarField";
import { createRetainedTripSection } from "./retainedTripSection";
import { createRetainedTripHomeSnapshots } from "./retainedTripHomeSnapshot";
import { shareCoreDisplayRead } from "@/data/repositories/coreDayProjectionContext";
import type { AccountRequestContext } from "@/data/auth/accountRequestContext";
import {
  readTripJourneySnapshot,
  type createTripJourneySnapshotReader,
} from "@/data/repositories/tripJourneySnapshotRepository";
type SnapshotReader = ReturnType<typeof createTripJourneySnapshotReader>;
type SnapshotItem = NonNullable<Awaited<ReturnType<SnapshotReader["resolveItem"]>>>;
type SnapshotRead = Omit<NonNullable<Awaited<ReturnType<SnapshotReader["read"]>>>, "snapshot">;
type LocalItem = NonNullable<
  Awaited<
    ReturnType<ReturnType<typeof createTripTodaysJourneyReader>["resolveLocalItem"]>
  >
>;
type Reader = ReturnType<typeof createTripDayFeedReader>;
type TripRead = Awaited<ReturnType<Reader["trip"]>>;
function matchesSnapshotSource(snapshot: SnapshotRead | null, read: TripRead, tripId: string) {
  if (!snapshot || snapshot.scope.accountId !== read.scope.accountId ||
      snapshot.scope.generation !== read.scope.generation || snapshot.scope.tripId !== tripId)
    return false;
  if (snapshot.localSource && !read.observed) {
    const local = snapshot.localSource;
    return snapshot.epoch === null && !!local && !!read.localManual &&
      local.scope.accountId === read.scope.accountId && local.scope.tripId === tripId &&
      local.scope.generation === read.scope.generation &&
      local.source.fingerprint === read.localManual.source.fingerprint;
  }
  const observed = read.observed;
  if (!snapshot.coreSource || observed?.sourceStatus !== "CURRENTLY_MATCHES_SOURCE" || observed.projection.version !== 2)
    return false;
  const source = observed.projection.source;
  const pin = snapshot.coreSource;
  return snapshot.epoch === source.epoch && pin.epoch === source.epoch &&
    pin.revision === source.revision && pin.accessRevision === source.accessRevision &&
    pin.actorPersonBindingHash === source.actorPersonBindingHash &&
    pin.participatingRosterHash === source.participatingRosterHash &&
    pin.manifestSha256 === source.manifestSha256 &&
    pin.localRevision === source.localRevision && pin.serverGeneration === source.serverGeneration &&
    pin.authority === source.authority;
}

const retainedHomeSnapshots = createRetainedTripHomeSnapshots();
const retainedDay = createRetainedTripSection<{ read: TripRead; facts: TripListSummary | null; guest: boolean }>();
subscribeAccountGeneration(retainedDay.clear);
subscribeLedgerOperationalSyncCompletion(retainedDay.invalidate);
subscribeAccountGeneration(retainedHomeSnapshots.clear);
subscribeLedgerOperationalSyncCompletion(retainedHomeSnapshots.invalidate);

const value = (p: string | string[] | undefined) => (typeof p === "string" ? p : "");

function savedTripZone(
  view: { tripId: string; zone: string | null; generation: number } | null,
  tripId: string,
  generation: number,
) {
  if (!view || !view.zone || view.tripId !== tripId || view.generation !== generation)
    return null;
  try {
    return viewContext("2000-01-01", view.zone).zone;
  } catch {
    return null;
  }
}

export function TripScreen({
  today = false,
  sectionDay = false,
  contentFrameManaged = false,
  hasBottomShell = false,
  onMyTripsSignIn,
}: {
  today?: boolean;
  sectionDay?: boolean;
  contentFrameManaged?: boolean;
  hasBottomShell?: boolean;
  onMyTripsSignIn?(intent: MyTripsSignInIntent): void;
}) {
  const params = useLocalSearchParams();
  const generation = useSyncExternalStore(
    subscribeAccountGeneration,
    getAccountGeneration,
  );
  const { view } = useTripView();
  return (
    <TripContent
      key={JSON.stringify([
        generation,
        today ? view?.tripId : value(params.tripId),
        params.view === "create",
      ])}
      today={today}
      sectionDay={sectionDay}
      contentFrameManaged={contentFrameManaged}
      hasBottomShell={hasBottomShell}
      onMyTripsSignIn={onMyTripsSignIn}
    />
  );
}
function useDayInsertionCallback(openInsertion: ReturnType<typeof useHostedDayInsertion>) {
  const latest = useRef(openInsertion);
  useLayoutEffect(() => { latest.current = openInsertion; }, [openInsertion]);
  return useCallback((suggestion: Parameters<typeof openInsertion>[0]) => {
    latest.current(suggestion);
  }, []);
}

function TripContent({
  today = false,
  sectionDay = false,
  contentFrameManaged = false,
  hasBottomShell = false,
  onMyTripsSignIn,
}: {
  today?: boolean;
  sectionDay?: boolean;
  contentFrameManaged?: boolean;
  hasBottomShell?: boolean;
  onMyTripsSignIn?(intent: MyTripsSignInIntent): void;
}) {
  const pathname = usePathname();
  useUiLocale();
  const styles = useThemedStyles(createStyles);
  const colors = useUiTheme();
  const appearance = useUiAppearance();
  const insets = useSafeAreaInsets();
  const { width, height, fontScale } = useWindowDimensions();
  const dayTitleMaxWidth = Math.max(
    0,
    width - insets.left - insets.right - 2 * (44 + visual.space.page + visual.space.heading),
  );
  const measuredHeader = useHeaderHeight();
  const [retainedHeader, setRetainedHeader] = useState(
    Math.max(measuredHeader, insets.top),
  );
  // UIKit reports zero after hiding the bar; keep the measured list boundary.
  if (measuredHeader > insets.top && measuredHeader !== retainedHeader)
    setRetainedHeader(measuredHeader);
  const headerBottom = Math.max(measuredHeader, retainedHeader, insets.top);
  const dayTopInset = contentFrameManaged ? 0 : headerBottom;
  const heroHeight = useRef(0);
  const homeScrollOffset = useRef(0);
  const [heroBehindStatus, setHeroBehindStatus] = useState(true);
  const [measuredHomeHeroScope, setMeasuredHomeHeroScope] = useState<string>();
  const navigation = useNavigation();
  const { key: workspaceRouteKey } = useRoute();
  const bottomBarHeight = useBottomShellHeight(hasBottomShell);
  const [headingHidden, setHeadingHidden] = useState(false);
  const headingBottom = useRef(0);
  const generation = useSyncExternalStore(
    subscribeAccountGeneration,
    getAccountGeneration,
  );
  const {
    view,
    resumeView,
    visit, bookmarkFor, endVisit,
    select,
    switchTrip,
    retireTrip,
    retiredTripIds,
    confirmTripAccess,
    entry,
    saveReading,
    enterHeader,
    publishDayShellChrome,
    quickActions,
    manualOutcome,
  } = useTripView();
  const params = useLocalSearchParams<{
    tripId?: string;
    date?: string;
    zone?: string;
    viewMode?: string;
    view?: string;
    homeQaScenario?: string;
    importJobId?: string;
    dayIntent?: string;
    dayItems?: string;
    dayRole?: string;
  }>();
  const warmTripId = value(params.tripId);
  const [warmDay] = useState(() => sectionDay && !retiredTripIds?.has(warmTripId)
    ? retainedDay.get(warmTripId, generation) : null);
  const [guest, setGuest] = useState(warmDay?.guest ?? false);
  const [dayTripFacts, setDayTripFacts] = useState<{
    generation: number;
    trip: TripListSummary;
  } | null>(warmDay?.facts ? { generation, trip: warmDay.facts } : null);
  const [calendarVisible, setCalendarVisible] = useState(params.dayIntent === "calendar");
  const [daySummaries, setDaySummaries] = useState<DaySummary[]>([]);
  const dayList = useRef<DayListHandle>(null);
  const calendarAnchor = useRef<{
    tripId: string;
    generation: number;
    anchor: NonNullable<ReturnType<DayListHandle["saveAnchor"]>>;
  } | null>(null);
  const calendarRestore = useRef<typeof calendarAnchor.current>(null);
  const dayOffset = useRef(0);
  const dayOrigin = useRef(0);
  const dayIntroductionBottom = useRef<number | null>(null);
  const [dayPastIntroduction, setDayPastIntroduction] = useState(false);
  const [dayChromeOwner] = useState(() => Symbol("day-shell"));
  const [revision, setRevision] = useState(0);
  const [localItem, setLocalItem] = useState<LocalItem | null>(null);
  const [planEditError, setPlanEditError] = useState(false);
  const [planEdit, setPlanEdit] = useState<{
    tripId: string;
    generation: number;
    repository: ManualPlanRepository;
    draft: ManualPlanDraft;
  } | null>(null);
  const [stayEdit, setStayEdit] = useState<{
    tripId: string;
    generation: number;
    repository: ManualStayRepository;
    draft: ManualStayDraft;
  } | null>(null);
  const [rentalEdit, setRentalEdit] = useState<{
    tripId: string;
    generation: number;
    repository: ManualRentalRepository;
    draft: ManualRentalDraft;
  } | null>(null);
  const [transportEdit, setTransportEdit] = useState<{
    tripId: string;
    generation: number;
    repository: ManualTransportRepository;
    draft: ManualTransportDraft;
  } | null>(null);
  const [zone, setZone] = useState(value(params.zone));
  const [trip, setTrip] = useState<TripRead | null>(warmDay?.read ?? null);
  const [status, setStatus] = useState<"LOADING" | "UNAVAILABLE" | "READY">(warmDay ? "READY" : "LOADING");
  const [homeItem, setHomeItem] = useState<{
    read: TripRead;
    date: string;
    zone: string;
    itemId: string;
    itemRevision: number;
  } | null>(null);
  const [homeSnapshot, setHomeSnapshot] = useState<SnapshotRead | null>(null);
  const [homeSnapshotReadScope, setHomeSnapshotReadScope] = useState<string>();
  const [accessLoss, setAccessLoss] = useState<{ tripId: string; generation: number } | null>(null);
  const home = !sectionDay && params.view !== "day";
  const request = useRef(0);
  const requested = today
    ? (view?.tripId ?? "")
    : params.view === "trips" || params.view === "create"
      ? ""
      : value(params.tripId);
  const dayHeadingMeasurements = useMemo(() => ({
    tripId: requested,
    generation,
    layouts: new Map<string, { y: number; height: number }>(),
  }), [requested, generation]);
  const getQuickAddDate = useCallback(() => {
    if (getAccountGeneration() !== dayHeadingMeasurements.generation) return undefined;
    return dayList.current?.firstVisibleDayHeader(date => dayHeadingMeasurements.layouts.get(date));
  }, [dayHeadingMeasurements]);
  const accessRevoked = accessLoss?.tripId === requested && accessLoss.generation === generation;
  const dayShell = useDayFeedShellState(JSON.stringify([requested, generation]));
  const dayFacts =
    dayTripFacts?.generation === generation && dayTripFacts.trip.id === requested
      ? dayTripFacts.trip
      : null;
  const dayName = dayFacts?.name ?? t("navigation.trip");
  const dayBounds = dayFeedCalendarBounds(dayFacts?.startDate, dayFacts?.endDate);
  const tripRangeLabel = (display: "full" | "active" | "short" | "numeric") => {
    if (!dayBounds) return null;
    const days =
      Math.round(
        (Date.parse(dayBounds.end + "T00:00:00Z") -
          Date.parse(dayBounds.start + "T00:00:00Z")) /
          86400000,
      ) + 1;
    return t(days === 1 ? "dayShell.range.one" : "dayShell.range.many", {
      range: formatDayFeedVisibleDates({
        first: dayBounds.start,
        last: dayBounds.end,
      }, display),
      days: formatUiNumber(days),
    });
  };
  const dayRangeLabel = tripRangeLabel("full");
  const dayActive = !!requested && (today || sectionDay || params.view === "day");
  const dayTitle =
    dayPastIntroduction && dayShell.visibleDates
      ? formatDayFeedVisibleDates(dayShell.visibleDates)
      : dayName;
  const isMyTrips = !today && !requested && params.view !== "create";
  const showTripXoWordmark = Platform.OS === "ios" && isMyTrips && !headingHidden;
  const immersiveHome = !today && home && !!requested;
  const homeHeroScope = JSON.stringify([generation, requested]);
  const onHomeHeroHeight = useCallback(
    (height: number) => {
      heroHeight.current = height;
      setMeasuredHomeHeroScope(homeHeroScope);
      setHeroBehindStatus(homeScrollOffset.current < height - headerBottom);
    },
    [headerBottom, homeHeroScope],
  );
  const homeHeroVisible = heroBehindStatus && measuredHomeHeroScope === homeHeroScope;
  const headerTitle = isMyTrips
    ? t(headingHidden ? "dayFeed.myTrips" : showTripXoWordmark ? "myTrips.iosAppTitle" : "myTrips.appTitle")
    : requested && home
      ? heroBehindStatus
        ? ""
        : quickActions?.tripId === requested && quickActions.generation === generation
          ? quickActions.tripName
          : (dayFacts?.name ?? "")
      : dayActive
        ? dayTitle
        : t("navigation.trip");
  const visibleTrip =
    trip?.scope.generation === generation &&
    (trip.observed?.projection.tripId === requested ||
      trip.localManual?.scope.tripId === requested)
      ? trip
      : null;
  const headerDestinationRead = useMemo(
    () => dayHeaderDestinationRead(visibleTrip),
    [visibleTrip],
  );
  const homePerspective = referenceTripHomePerspective(
    visibleTrip,
    params.homeQaScenario,
    generation,
  );
  const homeReferenceDate = homePerspective?.date ? String(homePerspective.date) : undefined;
  const [workspaceResolution, setWorkspaceResolution] =
    useState<WorkspaceResolution | null>(null);
  const knownTrip = useCallback(
    (kind: WorkspaceKind) => {
      if (generation !== getAccountGeneration()) return;
      setWorkspaceResolution({ tripId: requested, generation, kind });
      if (navigation.isFocused() && requested && (kind === "LOCAL" || kind === "CACHED"))
        switchTrip(requested, generation);
    },
    [requested, generation, switchTrip, navigation],
  );
  const workspaceKind = resolvedWorkspaceKind(workspaceResolution, requested, generation);
  const localChecked = workspaceKind !== null;
  const knownWorkspaceTrip = workspaceKind === "LOCAL" || workspaceKind === "CACHED";
  const hideHomePrelude = !today && home && knownWorkspaceTrip;
  const workingView = useRef(view);
  useLayoutEffect(() => { workingView.current = view; }, [view]);
  const openCalendar = useCallback(() => {
    if (generation !== getAccountGeneration()) return;
    if (hostedDayCalendarEnabled) {
      const anchor = dayList.current?.saveAnchor();
      calendarRestore.current = null;
      calendarAnchor.current = requested && anchor ? { tripId: requested, generation, anchor } : null;
    }
    setCalendarVisible(true);
  }, [generation, requested]);
  const foregroundAccount = useRef<{
    tripId: string;
    generation: number;
    accountId: string;
  } | null>(null);
  const load = useCallback(async () => {
    const captured = getAccountGeneration(),
      ticket = ++request.current;
    const dayCacheVersion = retainedDay.version(requested);
    await Promise.resolve();
    setStatus((previous) => (previous === "READY" ? previous : "LOADING"));
    let presentationScope: AccountRequestContext | null = null;
    try {
      const principal = await readLocalTripPrincipal();
      if (getAccountGeneration() !== captured || ticket !== request.current) return;
      const isGuest = principal?.kind === "GUEST";
      setGuest(isGuest);
      if (requested) {
        const accountId = principal?.kind === "ACCOUNT" ? principal.accountId
          : principal?.kind === "GUEST" ? principal.localId : null;
        presentationScope = accountId ? { accountId, generation: captured, tripId: requested } : null;
        const retained = home && !today && presentationScope
          ? retainedHomeSnapshots.get(presentationScope) : null;
        const readRoot = isGuest
          ? Promise.resolve(undefined)
          : (home && !today
              ? readTripHomeDiscovery(requested, captured)
              : readLocalTripDiscoveryRepository().then(reader => reader.readMerged(requested)))
              .then((read) => read.trips.find((row) => row.id === requested))
              .catch(() => undefined);
        const readSnapshot = home && !today && !isGuest && presentationScope
          ? shareCoreDisplayRead(presentationScope) : undefined;
        const readNonPastSummary = () => readTripJourneySnapshot().then(reader => reader.read(
          requested,
          readSnapshot ? { readSnapshot, readRoot: async () => (await readRoot) ?? null } : undefined,
        )).catch(() => null);
        const dayRead = readTripDayFeed(readSnapshot).then((reader) => reader.trip(requested));
        const readMetadata = async () => isGuest
          ? (await (await import("@/data/auth/guestLocalWorkspace")).openGuestLocalWorkspace()).trips.getTrip(requested)
          : (await readLocalTripRepository()).getTrip(requested);
        const [result, rootFacts, localMetadata] = await Promise.all([
          dayRead,
          readRoot,
          readMetadata().catch(() => null),
        ]);
        if (getAccountGeneration() !== captured || ticket !== request.current) return;
        const facts =
          rootFacts ??
          (isGuest && localMetadata
            ? {
                ...localMetadata,
                localStatus: "PENDING_CREATE" as const,
                selectedCoverAssetId: localMetadata.selectedCoverAssetId ?? null,
                remoteListed: false,
              }
            : undefined);
        const displayFacts = facts ? {
          ...facts,
          ...(localMetadata ? { destinations: localMetadata.destinations } : {}),
        } : null;
        setDayTripFacts(displayFacts ? { generation: captured, trip: displayFacts } : null);
        if (presentationScope && result.scope.accountId === presentationScope.accountId &&
            result.scope.generation === captured &&
            ((result.observed?.sourceStatus === "CURRENTLY_MATCHES_SOURCE" &&
              result.observed.projection.tripId === requested) ||
              result.localManual?.scope.tripId === requested)) {
          retainedDay.retain(presentationScope, { read: result, facts: displayFacts, guest: isGuest }, dayCacheVersion);
        } else {
          retainedDay.remove(requested, captured);
        }
        if (
          !result.observed &&
          result.localManual?.scope.tripId === requested &&
          result.scope.generation === captured
        )
          knownTrip("LOCAL");
        if (
          navigation.isFocused() &&
          result.observed?.sourceStatus === "CURRENTLY_MATCHES_SOURCE" &&
          result.observed.projection.tripId === requested &&
          result.scope.generation === captured
        ) {
          confirmTripAccess(requested, captured);
          if (workingView.current?.tripId !== requested || workingView.current.generation !== captured)
            switchTrip(requested, captured);
        }
        // Keep the focused Sync subscriber current without restarting its local read.
        foregroundAccount.current = {
          tripId: requested,
          generation: captured,
          accountId: result.scope.accountId,
        };
        // The qualified Day read must not wait for the optional Home summary.
        setTrip(result);
        setAccessLoss(null);
        setStatus(result.observed || result.localManual ? "READY" : "UNAVAILABLE");
        const restore = calendarRestore.current;
        if (restore?.tripId === requested && restore.generation === captured &&
            result.scope.generation === captured &&
            (result.observed?.projection.tripId === requested ||
              result.localManual?.scope.tripId === requested)) {
          requestAnimationFrame(() => {
            if (calendarRestore.current === restore && ticket === request.current &&
                captured === getAccountGeneration() && navigation.isFocused() &&
                dayList.current?.restoreAnchor(restore.anchor)) {
              calendarRestore.current = null;
            }
          });
        }
        const manual = result.localManual;
        const observed = result.observed;
        const projection = observed?.sourceStatus === "CURRENTLY_MATCHES_SOURCE" && observed.projection.version === 2
          ? observed.projection : null;
        const canReuseSummary = retained && matchesSnapshotSource(retained, result, requested) &&
          facts?.startDate === retained.trip?.startDate && facts?.endDate === retained.trip?.endDate &&
          retained.localSource?.source.fingerprint === manual?.source.fingerprint;
        if (!sectionDay && (projection || (isGuest && manual))) {
          const pastHome = home && !today && facts &&
            groupLocalTrips([facts], homeReferenceDate ?? calendarDate(new Date())).past.length > 0;
          const projectNavigation = (): SnapshotRead => ({
            scope: { ...result.scope, tripId: requested },
            trip: facts ?? null,
            epoch: projection?.source.epoch ?? null,
            candidateDays: journeySnapshotDayCandidates(facts ?? null, [
              ...(projection?.items ?? []).filter(item => !manual?.hasPendingItem(item.itemId)),
              ...(manual?.items ?? []),
            ]),
            ...(projection ? { coreSource: { ...projection.source, generation: captured } } : {}),
            ...(manual ? { localSource: { scope: manual.scope, source: manual.source } } : {}),
          });
          const summary = canReuseSummary ? retained : pastHome ? projectNavigation() : await readNonPastSummary();
          if (getAccountGeneration() !== captured || ticket !== request.current) return;
          if (summary && matchesSnapshotSource(summary, result, requested)) {
            setHomeSnapshot(summary);
            if (home && !today) retainedHomeSnapshots.retain(summary);
          } else {
            setHomeSnapshot(null);
            if (presentationScope) retainedHomeSnapshots.remove(presentationScope);
          }
        } else {
          setHomeSnapshot(null);
          if (presentationScope) retainedHomeSnapshots.remove(presentationScope);
        }
        setHomeSnapshotReadScope(JSON.stringify([requested, captured]));
        if (!today && result.observed)
          setZone(
            (previous) => previous || boundaryZone(result.observed!.projection) || "",
          );
      } else if (!today) {
        if (getAccountGeneration() !== captured || ticket !== request.current) return;
        setStatus("READY");
      } else setStatus("READY");
    } catch (error) {
      if (getAccountGeneration() === captured && ticket === request.current) {
        retainedDay.remove(requested, captured);
        if (requested && error instanceof Error && error.message === "CORE_ACCESS_REVOKED") {
          if (presentationScope) retainedHomeSnapshots.remove(presentationScope);
          retireTrip(requested, captured);
          setAccessLoss({ tripId: requested, generation: captured });
          setDayTripFacts(null);
          setHomeSnapshot(null);
          setHomeItem(null);
          setLocalItem(null);
          setPlanEdit(null);
          setStayEdit(null);
          setRentalEdit(null);
          setTransportEdit(null);
          setCalendarVisible(false);
        }
        setTrip(null);
        setHomeSnapshotReadScope(JSON.stringify([requested, captured]));
        setStatus("UNAVAILABLE");
      }
    }
  }, [
    requested,
    today,
    home,
    sectionDay,
    homeReferenceDate,
    switchTrip,
    retireTrip,
    confirmTripAccess,
    knownTrip,
    navigation,
  ]);
  useFocusEffect(useCallback(() => {
    if (isMyTrips) endVisit?.();
  }, [isMyTrips, endVisit]));
  const foregroundAccountId = trip?.scope.accountId;
  useFocusEffect(
    useCallback(() => {
      if (!requested || !foregroundAccountId) return;
      return observeForegroundTrip({
        accountId: foregroundAccountId,
        generation,
        tripId: requested,
      });
    }, [requested, foregroundAccountId, generation]),
  );
  useFocusEffect(
    useCallback(() => {
      let active = true;
      const loadOnFocus = () => {
        if (!active) return;
        void load().then(() => {
          if (active && requested && generation === getAccountGeneration())
            return refreshTripFromCloud(requested);
        }).catch(() => undefined);
      };
      // A quick exit should not start another full read during the native transition.
      const warmRefresh = warmDay ? setTimeout(loadOnFocus, 240) : null;
      if (warmRefresh === null) void Promise.resolve().then(loadOnFocus);
      const sub = AppState.addEventListener("change", (state) => {
        if (state === "active") void load();
      });
      const stopSync = subscribeLedgerOperationalSyncCompletion((event) => {
        if (!requested && event.discoveryChanged && event.generation === generation) {
          void readCommittedLocalSession()
            .then((session) => {
              if (
                generation === getAccountGeneration() &&
                session?.identity?.userId === event.accountId
              )
                setRevision((value) => value + 1);
            })
            .catch(() => undefined);
        }
        if (
          requested &&
          event.generation === generation &&
          generation === getAccountGeneration() &&
          (event.discoveryChanged || event.journeyIds.includes(requested))
        ) {
          const refresh = () => {
            if (!active || generation !== getAccountGeneration()) return;
            retainedHomeSnapshots.remove({ accountId: event.accountId, generation, tripId: requested });
            if (event.accessRevoked && event.journeyIds.includes(requested)) {
              retireTrip(requested, generation);
              setAccessLoss({ tripId: requested, generation });
              setHomeSnapshot(null);
            }
            setRevision((value) => value + 1);
            void load();
          };
          const account = foregroundAccount.current;
          if (account?.tripId === requested && account.generation === generation) {
            if (event.accountId === account.accountId) refresh();
          } else {
            void readLocalTripPrincipal().then((principal) => {
              if (principal?.kind === "ACCOUNT" && principal.accountId === event.accountId) refresh();
            }).catch(() => undefined);
          }
        }
      });
      return () => {
        active = false;
        if (warmRefresh !== null) clearTimeout(warmRefresh);
        stopSync();
        request.current += 1;
        sub.remove();
      };
    }, [load, generation, requested, retireTrip, warmDay]),
  );
  const open = (id: string) => {
    if (generation !== getAccountGeneration()) return;
    switchTrip(id.trim(), generation);
    if (params.view === "create") router.setParams({ view: "trips" });
    router.push({
      pathname: "/trip-home",
      params: { tripId: id.trim(), view: "home" },
    });
  };
  const backToTrips = useCallback(() => {
    if (generation !== getAccountGeneration()) return;
    select(null);
    // Create is an in-place sheet; replacing its route would animate My Trips again.
    if (pathname === "/trip" && params.view === "create")
      router.setParams({ view: "trips", tripId: "", date: "", zone: "" });
    else if (pathname === "/trip-home" || pathname === "/trip-day")
      router.dismissTo({ pathname: "/trip", params: { view: "trips" } });
    else
      router.replace({
        pathname: "/trip",
        params: { view: "trips", tripId: "" },
      });
  }, [select, generation, pathname, params.view]);
  const createTrip = () => {
    if (hostedTripCreateEnabled) {
      const state = navigation.getState();
      if (!navigation.isFocused() || state?.routes[state.index]?.key !== workspaceRouteKey) return;
      if (openHostedTripCreate(workspaceRouteKey, generation)) return;
    }
    select(null);
    router.setParams({ tripId: "", date: "", zone: "", view: "create" });
  };
  const openToday = (id: string, context: TodayEntry, remaining?: CoreDayRow) => {
    if (generation !== getAccountGeneration()) return;
    const display = viewContext(
      context.date,
      context.zone || { zone: null, viewMode: "FLOATING" },
    );
    enterHeader({ tripId: id, ...display, generation }, "EXPLICIT_TODAY_HEADER");
    router.push({
      pathname: "/trip-day",
      params: {
        view: "day",
        tripId: id,
        date: context.date,
        ...(remaining ? { dayItems: remaining.itemRef, dayRole: remaining.rowKey.projectionRole } : {}),
        zone: display.zone ?? "",
        viewMode: display.viewMode ?? "NAMED_ZONE",
        ...(homePerspective ? { homeQaScenario: value(params.homeQaScenario) } : {}),
      },
    });
  };
  const canChooseDay =
    !!visibleTrip?.localManual ||
    visibleTrip?.observed?.sourceStatus === "CURRENTLY_MATCHES_SOURCE";
  const enterDay = useCallback(
    async (requestedDate?: string | null, requestedZone: string | null = zone, choose = false) => {
      if (generation !== getAccountGeneration() || !canChooseDay || !visibleTrip) return;
      try {
        const selectedDate = requestedDate || value(params.date);
        const dateValue = selectedDate ? validateCalendarDate(selectedDate) : "";
        const context = dateValue
          ? viewContext(dateValue, requestedZone || { zone: null, viewMode: "FLOATING" })
          : null;
        const ticket = request.current;
        const result = await (await readTripDayFeed()).trip(requested);
        if (
          ticket !== request.current ||
          generation !== getAccountGeneration() ||
          (result.observed?.projection.tripId !== requested &&
            result.localManual?.scope.tripId !== requested) ||
          result.scope.accountId !== visibleTrip.scope.accountId ||
          result.scope.generation !== generation ||
          (!result.localManual &&
            result.observed?.sourceStatus !== "CURRENTLY_MATCHES_SOURCE")
        )
          return;
        if (context?.zone === null && result.observed?.projection.version === 1) {
          return;
        }
        setTrip(result);
        if (context) select({ tripId: requested, ...context, generation });
        const dayParams = {
          tripId: requested,
          dayIntent: choose ? "calendar" : "continue",
          date: dateValue,
          zone: context?.zone ?? "",
          ...(context?.zone === null
            ? { viewMode: "FLOATING" }
            : { viewMode: "NAMED_ZONE" }),
          view: "day",
        };
        if (sectionDay) router.setParams(dayParams);
        else router.push({ pathname: "/trip-day", params: dayParams });
      } catch {
        // Keep the current Trip if its scoped Day read fails.
      }
    },
    [generation, canChooseDay, visibleTrip, params.date, zone, requested, select, sectionDay],
  );
  const freshLocalRead = async (expected: Pick<LocalManualRead, "scope" | "source">) => {
    if (
      expected.scope.tripId !== requested ||
      expected.scope.generation !== generation ||
      generation !== getAccountGeneration()
    )
      throw new Error("LOCAL_NAV_SCOPE");
    const ticket = request.current;
    const result = await (await readTripDayFeed()).trip(requested);
    if (
      ticket !== request.current ||
      generation !== getAccountGeneration() ||
      result.scope.accountId !== expected.scope.accountId ||
      result.scope.generation !== generation ||
      result.localManual?.source.fingerprint !== expected.source.fingerprint
    )
      throw new Error("LOCAL_NAV_UNAVAILABLE");
    return result;
  };
  const openLocalItem = async (
    id: string,
    expected: Pick<LocalManualRead, "scope" | "source">,
    occurrence?: { role: string; date: string },
  ) => {
    const local = visibleTrip?.localManual;
    if (
      generation === getAccountGeneration() &&
      local &&
      expected.scope.tripId === requested &&
      expected.scope.generation === generation &&
      expected.scope.accountId === local.scope.accountId &&
      expected.source.fingerprint === local.source.fingerprint &&
      local.items.some(
        (item) =>
          item.itemId === id &&
          ["P1", "P2", "P3", "P4", "P5", "P6"].includes(item.family) &&
          !item.hidden,
      )
    ) {
      // The destination validates the owning read; route IDs grant no read or edit authority.
      const item = local.items.find((item) => item.itemId === id)!;
      const params = { tripId: requested, itemId: id };
      if (item.family === "P1")
        router.push({
          pathname: "/p1-detail",
          params: { ...params, occurrence: occurrence?.role === "END" ? "END" : "START" },
        });
      else if (item.family === "P2") router.push({ pathname: "/p2-detail", params });
      else if (item.family === "P3")
        router.push({
          pathname: "/p3-detail",
          params: {
            ...params,
            occurrence:
              occurrence?.role === "CHECKOUT"
                ? "CHECKOUT"
                : occurrence?.role === "CHECKIN"
                  ? "CHECKIN"
                  : "BASE",
            ...(occurrence?.date ? { date: occurrence.date } : {}),
          },
        });
      else if (item.family === "P6")
        router.push({
          pathname: "/p6-detail",
          params: {
            ...params,
            occurrence: occurrence?.role === "END" ? "END" : "START",
            ...(occurrence?.date ? { date: occurrence.date } : {}),
          },
        });
      else if (item.family === "P5")
        router.push({
          pathname: "/p5-detail",
          params: {
            ...params,
            occurrence: occurrence?.role ?? "ORIGIN",
            ...(occurrence?.date ? { date: occurrence.date } : {}),
          },
        });
      else
        router.push({
          pathname: "/p4-detail",
          params: {
            ...params,
            occurrence: occurrence?.role === "RETURN" ? "RETURN" : "PICKUP",
          },
        });
      return;
    }
    const ticket = request.current;
    const resolved = await (
      await readTripTodaysJourney()
    ).resolveLocalItem(requested, id, expected);
    if (!resolved || ticket !== request.current || generation !== getAccountGeneration())
      throw new Error("LOCAL_ITEM_UNAVAILABLE");
    const current = await freshLocalRead(resolved);
    setTrip(current);
    if (resolved.item.family === "P1") {
      router.push({
        pathname: "/p1-detail",
        params: { tripId: requested, itemId: id, occurrence: occurrence?.role === "END" ? "END" : "START" },
      });
      return;
    }
    if (resolved.item.family === "P2") {
      router.push({ pathname: "/p2-detail", params: { tripId: requested, itemId: id } });
      return;
    }
    if (resolved.item.family === "P3") {
      router.push({
        pathname: "/p3-detail",
        params: {
          tripId: requested,
          itemId: id,
          occurrence:
            occurrence?.role === "CHECKOUT"
              ? "CHECKOUT"
              : occurrence?.role === "CHECKIN"
                ? "CHECKIN"
                : "BASE",
          ...(occurrence?.date ? { date: occurrence.date } : {}),
        },
      });
      return;
    }
    if (resolved.item.family === "P4") {
      router.push({
        pathname: "/p4-detail",
        params: {
          tripId: requested,
          itemId: id,
          occurrence: occurrence?.role === "RETURN" ? "RETURN" : "PICKUP",
        },
      });
      return;
    }
    if (resolved.item.family === "P6") {
      router.push({
        pathname: "/p6-detail",
        params: {
          tripId: requested,
          itemId: id,
          occurrence: occurrence?.role === "END" ? "END" : "START",
          ...(occurrence?.date ? { date: occurrence.date } : {}),
        },
      });
      return;
    }
    if (resolved.item.family === "P5") {
      router.push({
        pathname: "/p5-detail",
        params: {
          tripId: requested,
          itemId: id,
          occurrence: occurrence?.role ?? "ORIGIN",
          ...(occurrence?.date ? { date: occurrence.date } : {}),
        },
      });
      return;
    }
    setLocalItem(resolved);
    setPlanEditError(false);
  };
  const manualItemSaved = useCallback(
    (tripId: string, captured: number) => {
      if (
        tripId !== requested ||
        captured !== generation ||
        captured !== getAccountGeneration()
      )
        return;
      retainedDay.remove(tripId, captured);
      setRevision((value) => value + 1);
      setLocalItem(null);
      void load();
    },
    [requested, generation, load],
  );
  const openInsertion = useHostedDayInsertion({
    active: dayActive || (home && canChooseDay),
    today,
    tripId: requested,
    generation,
    localOnly: guest,
    tripStartDate: dayFacts?.startDate,
    tripEndDate: dayFacts?.endDate,
    onSaved: manualItemSaved,
  });
  const tripMetadataSaved = useCallback(
    (tripId: string, captured: number) => {
      if (
        tripId !== requested ||
        captured !== generation ||
        captured !== getAccountGeneration()
      )
        return;
      retainedDay.remove(tripId, captured);
    setRevision((value) => value + 1);
      void load();
    },
    [requested, generation, load],
  );
  const handledManualOutcome = useRef<typeof manualOutcome>(null);
  useEffect(() => {
    if (
      manualOutcome?.tripId === requested &&
      manualOutcome.generation === generation &&
      handledManualOutcome.current !== manualOutcome
    ) {
      handledManualOutcome.current = manualOutcome;
      manualItemSaved(requested, generation);
    }
  }, [manualOutcome, requested, generation, manualItemSaved]);
  const freshHomeRead = async (scope: SnapshotRead["scope"], epoch: string | null) => {
    if (
      scope.tripId !== requested ||
      scope.generation !== getAccountGeneration() ||
      scope.generation !== generation
    )
      throw new Error("HOME_NAV_SCOPE");
    const ticket = request.current;
    const result = await (await readTripDayFeed()).trip(requested);
    if (
      ticket !== request.current ||
      !result.observed ||
      result.observed.sourceStatus !== "CURRENTLY_MATCHES_SOURCE" ||
      result.scope.accountId !== scope.accountId ||
      result.scope.generation !== scope.generation ||
      getAccountGeneration() !== scope.generation ||
      result.observed.projection.version !== 2 ||
      result.observed.projection.source.epoch !== epoch
    )
      throw new Error("HOME_NAV_UNAVAILABLE");
    return result;
  };
  const homeProjection =
    visibleTrip?.observed?.projection.version === 2
      ? visibleTrip.observed.projection
      : null;
  const reviewZone =
    resumeView?.tripId === requested && resumeView.generation === generation
      ? resumeView.zone
      : homeProjection
        ? (acceptedHomeHeader(homeProjection.events, (date, zone) =>
            homeProjection.query(date, zone),
          )?.zone ?? null)
        : null;
  const reviewItinerary = guest
    ? async ({ scope, epoch, candidateDays, localSource }: Pick<SnapshotRead, "scope" | "epoch" | "candidateDays" | "localSource">) => {
        if (!localSource || localSource.source.fingerprint !== homeSnapshot?.localSource?.source.fingerprint ||
            epoch !== null || scope.accountId !== localSource.scope.accountId || scope.tripId !== requested)
          throw Error("LOCAL_NAV_SCOPE");
        const result = await freshLocalRead(localSource);
        const date = candidateDays[0];
        if (!date || !homeSnapshot?.candidateDays.includes(date)) throw Error("HOME_HEADER_UNAVAILABLE");
        setTrip(result);
        const context = viewContext(date, reviewZone || { zone: null, viewMode: "FLOATING" });
        enterHeader({ tripId: requested, ...context, generation }, "FIRST_VALID_PAST_DAY_HEADER");
        router.push({
          pathname: "/trip-day",
          params: { tripId: requested, dayIntent: "top", date, zone: context.zone ?? "", viewMode: context.viewMode, view: "day" },
        });
      }
    : async ({
        scope,
        epoch,
        candidateDays,
      }: Pick<SnapshotRead, "scope" | "epoch" | "candidateDays">) => {
        if (scope.tripId !== requested || scope.generation !== generation ||
            scope.generation !== getAccountGeneration() || !navigation.isFocused() ||
            scope.accountId !== visibleTrip?.scope.accountId)
          throw new Error("HOME_NAV_SCOPE");
        const date = candidateDays[0];
        if (!date) throw new Error("HOME_HEADER_UNAVAILABLE");
        const ticket = request.current;
        const resolved = await (
          await readTripJourneySnapshot()
        ).resolveDayContext(requested, epoch, date, reviewZone || {
          zone: null,
          viewMode: "FLOATING",
        });
        if (
          !resolved ||
          ticket !== request.current ||
          !navigation.isFocused() ||
          resolved.scope.accountId !== scope.accountId ||
          resolved.scope.generation !== generation ||
          generation !== getAccountGeneration()
        )
          throw new Error("HOME_HEADER_UNAVAILABLE");
        const context = viewContext(resolved.date, resolved);
        enterHeader(
          { tripId: requested, ...context, generation },
          "FIRST_VALID_PAST_DAY_HEADER",
        );
        router.push({
          pathname: "/trip-day",
          params: {
            tripId: requested,
            dayIntent: "top",
            date: context.date,
            zone: context.zone ?? "",
            view: "day",
            ...(context.viewMode === "FLOATING" ? { viewMode: context.viewMode } : {}),
          },
        });
      };
  const openAcceptedPlan = async (
    itemId: string,
    expectedRevision: number,
    knownRead?: TripRead,
    occurrence?: { role: string; date: string },
  ) => {
    const ticket = request.current;
    const result = knownRead ?? (await (await readTripDayFeed()).trip(requested));
    const projection = result.observed?.projection;
    if (
      projection?.version !== 2 ||
      result.observed?.sourceStatus !== "CURRENTLY_MATCHES_SOURCE" ||
      projection.tripId !== requested ||
      result.scope.generation !== generation ||
      generation !== getAccountGeneration()
    )
      return;
    const item = projection.items.find(
      (i) =>
        i.itemId === itemId &&
        i.itemRevision === expectedRevision &&
        i.family === "P1" &&
        !i.hidden &&
        !["cancelled", "skipped"].includes(String(i.status)),
    );
    if (!item) return;
    if (ticket !== request.current || generation !== getAccountGeneration()) return;
    setTrip(result);
    setPlanEditError(false);
    router.push({
      pathname: "/p1-detail",
      params: {
        tripId: requested,
        itemId,
        ...(occurrence ? { occurrence: occurrence.role === "END" ? "END" : "START" } : {}),
      },
    });
  };
  const openHomeItem = async (value: SnapshotItem, occurrence?: { role: string; date: string }) => {
    if (guest) {
      const expected = value.localSource;
      if (!expected || expected.source.fingerprint !== visibleTrip?.localManual?.source.fingerprint ||
          expected.source.fingerprint !== homeSnapshot?.localSource?.source.fingerprint ||
          value.certificate || value.item.localState !== "PENDING" ||
          value.scope.accountId !== expected.scope.accountId || value.scope.tripId !== expected.scope.tripId ||
          value.scope.generation !== expected.scope.generation)
        throw Error("LOCAL_NAV_SCOPE");
      const result = await freshLocalRead(expected);
      const current = result.localManual?.items.find((item) => item.itemId === value.item.itemId && item.itemRevision === value.item.itemRevision);
      if (!current || current.hidden || ["cancelled", "skipped"].includes(String(current.status)))
        throw Error("LOCAL_ITEM_UNAVAILABLE");
      setTrip(result);
      return openLocalItem(current.itemId, expected, occurrence);
    }
    const itemRevision = value.item.itemRevision;
    if (
      typeof itemRevision !== "number" ||
      !Number.isSafeInteger(itemRevision) ||
      itemRevision < 1
    )
      throw new Error("HOME_ITEM_REVISION_UNAVAILABLE");
    const result = await freshHomeRead(value.scope, value.certificate?.epoch ?? null);
    const projection = result.observed!.projection;
    if (projection.version !== 2) throw new Error("HOME_ITEM_UNAVAILABLE");
    const current = projection.items.find(
      (item) =>
        item.itemId === value.item.itemId &&
        item.itemRevision === value.item.itemRevision,
    );
    if (!current) throw new Error("HOME_RENDERER_UNAVAILABLE");
    if (current.family === "P1")
      return openAcceptedPlan(current.itemId, itemRevision, result, occurrence);
    if (current.family === "P6") {
      if (current.hidden || ["cancelled", "skipped"].includes(String(current.status)))
        throw new Error("HOME_ITEM_UNAVAILABLE");
      setTrip(result);
      router.push({
        pathname: "/p6-detail",
        params: { tripId: requested, itemId: current.itemId, occurrence: occurrence?.role === "END" ? "END" : "START", date: occurrence?.date },
      });
      return;
    }
    const details = {
      P2: { pathname: "/p2-detail", occurrence: "ORIGIN" },
      P3: { pathname: "/p3-detail", occurrence: "CHECKIN" },
      P4: { pathname: "/p4-detail", occurrence: "PICKUP" },
      P5: { pathname: "/p5-detail", occurrence: "ORIGIN" },
    } as const;
    if (current.family in details) {
      if (current.hidden || ["cancelled", "skipped"].includes(String(current.status)))
        throw new Error("HOME_ITEM_UNAVAILABLE");
      const detail = details[current.family as keyof typeof details];
      setTrip(result);
      router.push({
        pathname: detail.pathname,
        params: {
          tripId: requested,
          itemId: current.itemId,
          occurrence: occurrence?.role.startsWith("BASE_") || occurrence?.role === "TONIGHT"
            ? "BASE" : (occurrence?.role ?? detail.occurrence),
          date: occurrence?.date,
        },
      });
      return;
    }
    const header = acceptedHomeHeader(
      projection.events,
      (date, zone) => projection.query(date, zone),
      current.itemId,
      reviewZone ?? undefined,
    );
    if (!header) throw new Error("HOME_ITEM_DATE_UNAVAILABLE");
    setTrip(result);
    setHomeItem({
      read: result,
      ...header,
      itemId: current.itemId,
      itemRevision,
    });
  };
  const readGuestTodaysJourney = useCallback(async () => {
    const principal = await readLocalTripPrincipal();
    if (principal?.kind !== "GUEST" || generation !== getAccountGeneration())
      throw new Error("LOCAL_TODAY_SCOPE_CHANGED");
    const localId = principal.localId;
    return createTripTodaysJourneyReader(
      await readTripDayFeed(),
      { resolveItem: async () => null },
      async () => {
        const current = await readLocalTripPrincipal();
        if (
          current?.kind !== "GUEST" ||
          current.localId !== localId ||
          generation !== getAccountGeneration()
        )
          throw new Error("LOCAL_TODAY_SCOPE_CHANGED");
        return localId;
      },
    );
  }, [generation]);
  const widgetsForHome = (
    id: string,
    lifecycle: "Upcoming" | "Active" | "Past" | "Undated",
    tripStartDate?: string | null,
  ) => {
    if (id !== requested) return [];
    if (lifecycle === "Active") {
      if (status === "LOADING" && !visibleTrip) return [];
      const homeZone = homePerspective?.zone ??
        savedTripZone(view, requested, generation) ??
        savedTripZone(resumeView, requested, generation) ??
        (visibleTrip?.observed ? boundaryZone(visibleTrip.observed.projection) : null);
      const planningDate = homePerspective?.date ??
        localCalendarDate(displayClock.instant, displayClock.deviceZone);
      return [
        {
          id: "todays-journey",
          title: t("tripHome.today.title"),
          content: (
            <TodaysJourneyWidget
              localOnly={guest}
              key={JSON.stringify([generation, requested])}
              tripId={requested}
              loadReader={guest ? readGuestTodaysJourney : undefined}
              zone={homeZone}
              planningDate={planningDate}
              sourceDayRead={visibleTrip}
              now={homePerspective?.now ?? displayClock.instant}
              refreshKey={revision}
              tripStartDate={tripStartDate}
              destinationForDate={(date) => headerDestinationRead ? resolveDayHeaderDestination(headerDestinationRead, date).label : null}
              onAddPlan={canChooseDay ? date => openInsertion({ date, startTime: null }) : undefined}
              onImport={canChooseDay ? () => {
                if (!navigation.isFocused() || generation !== getAccountGeneration()) return;
                router.push({ pathname: "/import-plans", params: {
                  tripId: requested, origin: "TRIP", originGeneration: String(generation),
                } });
              } : undefined}
              onOpenDayChooser={canChooseDay ? () => {
                const target = homeZone ? dayFeedAppearanceDate(
                  homePerspective?.now ?? displayClock.instant, homeZone, displayClock.deviceZone,
                ) : planningDate;
                if (target && dayBounds && target >= dayBounds.start && target <= dayBounds.end)
                  openToday(requested, { date: target, zone: homeZone ?? "" });
                else void enterDay(tripStartDate, homeZone, true);
              } : undefined}
              onOpenLocalToday={async (read, date = read.today.date, remaining) => {
                const result = await freshLocalRead(read);
                if (read.today.zone) viewContext(date, read.today.zone);
                setTrip(result);
                openToday(requested, {
                  date,
                  zone: read.today.zone ?? "",
                }, remaining);
              }}
              onOpenLocalItem={(value, occurrence) => openLocalItem(value.item.itemId, value, occurrence)}
              copy={{
                planningTitle: t("tripHome.today.planningTitle"),
                planningDate: t("tripHome.today.planningDate"),
                planningStay: t("tripHome.today.planningStay"),
                planningEmpty: t("tripHome.today.planningEmpty"),
                planningLater: t("tripHome.today.planningLater"),
                timezoneUnknown: t("tripHome.today.timezoneUnknown"),
                chooseDay: t("tripHome.today.chooseDay"),
                title: t("tripHome.today.title"),
                openToday: t("tripHome.today.open"),
                upcoming: t("tripHome.today.upcoming"),
                plans: t("tripHome.today.plans"),
                free: t("tripHome.today.free"),
                later: t("tripHome.today.later"),
                tonight: t("tripHome.today.tonight"),
                multipleStays: t("tripHome.today.multipleStays"),
                loading: t("tripHome.today.loading"),
                unavailable: t("tripHome.today.unavailable"),
              }}
              onOpenToday={async (read, date = read.today.date, remaining) => {
                await freshHomeRead(read.scope, read.source.epoch);
                openToday(requested, {
                  date,
                  zone: read.today.zone ?? "",
                }, remaining);
              }}
              onOpenItem={openHomeItem}
            />
          ),
        },
      ];
    }
    if (lifecycle !== "Past") return [];
    if (accessRevoked || !visibleTrip || !dayFacts) return [];
    const local = visibleTrip.localManual;
    const hasLocalAccess = local?.scope.tripId === requested &&
      local.scope.accountId === visibleTrip.scope.accountId && local.scope.generation === generation;
    const accepted = visibleTrip.observed?.projection;
    const hasAcceptedAccess = accepted?.tripId === requested &&
      accepted.accountId === visibleTrip.scope.accountId;
    if (!hasLocalAccess && !hasAcceptedAccess) return [];
    const scope = { ...visibleTrip.scope, tripId: requested };
    const recap = journeyRecapContext(visibleTrip, dayFacts);
    const currentNavigation = homeSnapshot && matchesSnapshotSource(homeSnapshot, visibleTrip, requested)
      ? homeSnapshot
      : null;
    return [
      {
        id: "journey-snapshot",
        title: t("tripHome.snapshot.title"),
        content: (
          <JourneySnapshotWidget
            key={JSON.stringify([generation, requested])}
            scope={scope}
            recap={recap}
            qualifiedHomeSource={{ read: visibleTrip, root: dayFacts }}
            availableHeight={height - Math.max(headerBottom, heroHeight.current || height * 0.32) -
              Math.max(bottomBarHeight, insets.bottom) - 44 - 2 * visual.space.page}
            onReviewItinerary={currentNavigation?.candidateDays.length ? () => reviewItinerary(currentNavigation) : undefined}
            readCurrentSource={async () => {
              const [current, root] = await Promise.all([
                readTripDayFeed().then(reader => reader.trip(requested)),
                guest
                  ? import("@/data/auth/guestLocalWorkspace").then(async ({ openGuestLocalWorkspace }) =>
                      (await openGuestLocalWorkspace()).trips.getTrip(requested))
                  : readLocalTripDiscoveryRepository().then(async reader =>
                      (await reader.readMerged(requested)).trips.find(trip => trip.id === requested) ?? null),
              ]);
              return root && groupLocalTrips([root], homeReferenceDate ?? calendarDate(new Date())).past.length
                ? { read: current, root }
                : null;
            }}
          />
        ),
      },
    ];
  };
  const overlayProjection = homeItem?.read.observed?.projection;
  const visibleOverlay =
    home &&
    visibleTrip?.observed &&
    homeItem?.read.scope.generation === generation &&
    overlayProjection?.tripId === requested &&
    overlayProjection.version === 2 &&
    visibleTrip.observed.sourceStatus === "CURRENTLY_MATCHES_SOURCE" &&
    visibleTrip.scope.accountId === homeItem.read.scope.accountId &&
    visibleTrip.observed.projection.version === 2 &&
    visibleTrip.observed.projection.items.some(
      (item) =>
        item.itemId === homeItem.itemId &&
        item.itemRevision === homeItem.itemRevision &&
        !item.hidden &&
        !["cancelled", "skipped"].includes(String(item.status)),
    ) &&
    overlayProjection.source.epoch === visibleTrip.observed.projection.source.epoch
      ? { ...homeItem, read: visibleTrip }
      : null;
  const savedDay = (() => {
    if (view?.tripId !== requested || view.generation !== generation) return null;
    try {
      validateCalendarDate(view.date);
      if (view.zone !== "") viewContext(view.date, view);
      return view;
    } catch {
      return null;
    }
  })();
  const currentSnapshot =
    homeSnapshot &&
    homeSnapshot.scope.tripId === requested &&
    homeSnapshot.scope.generation === generation &&
    homeSnapshot.scope.accountId === visibleTrip?.scope.accountId &&
    visibleTrip.observed?.projection.version === 2 &&
    homeSnapshot.epoch === visibleTrip.observed.projection.source.epoch
      ? homeSnapshot
      : null;
  const currentCalendarSnapshot =
    visibleTrip?.observed?.sourceStatus === "CURRENTLY_MATCHES_SOURCE"
      ? currentSnapshot
      : null;
  // Non-null readMerged localStatus identifies the existing local container,
  // including after metadata ACK. Remote-only Discovery cannot replace a newer Snapshot.
  const calendarFacts = currentCalendarSnapshot
    ? dayFacts?.localStatus
      ? dayFacts
      : currentCalendarSnapshot.trip
    : dayFacts;
  // Home reads can be cancelled on hosted-sheet blur or lag behind Day in the same epoch.
  // Use the complete, actor-scoped Core Items already available to Day.
  const projectedCalendarDates = useMemo(() => {
    const observed = visibleTrip?.observed;
    const projection = observed?.projection;
    if (
      !visibleTrip ||
      generation !== getAccountGeneration() ||
      visibleTrip.localManualStatus === "UNAVAILABLE" ||
      observed?.sourceStatus !== "CURRENTLY_MATCHES_SOURCE" ||
      projection?.version !== 2 ||
      projection.accountId !== visibleTrip.scope.accountId ||
      projection.tripId !== requested ||
      projection.generation !== generation ||
      projection.source.epoch == null ||
      projection.source.revision == null ||
      projection.source.accessRevision == null ||
      !projection.source.actorPersonBindingHash ||
      !projection.source.manifestSha256
    )
      return null;
    const manual = visibleTrip.localManual;
    if (home && homeSnapshot && matchesSnapshotSource(homeSnapshot, visibleTrip, requested) &&
        homeSnapshot.localSource?.source.fingerprint === manual?.source.fingerprint &&
        homeSnapshot.trip?.startDate === calendarFacts?.startDate &&
        homeSnapshot.trip?.endDate === calendarFacts?.endDate) return homeSnapshot.candidateDays;
    return journeySnapshotDayCandidates(calendarFacts, [
      ...projection.items.filter((item) => !manual?.hasPendingItem(item.itemId)),
      ...(manual?.items ?? []),
    ]);
  }, [visibleTrip, requested, generation, calendarFacts, home, homeSnapshot]);
  const snapshotDates = projectedCalendarDates ?? currentCalendarSnapshot?.candidateDays;
  const firstKnownDate =
    snapshotDates?.[0] ?? calendarFacts?.startDate ?? calendarFacts?.endDate;
  const dateChoices = useMemo(() => (
    snapshotDates && firstKnownDate
      ? wholeTripCalendarDates(calendarFacts, snapshotDates, firstKnownDate)
      : [
          ...new Set(
            visibleTrip?.localManual?.items.flatMap((item) => {
              const schedule = item.schedule as {
                start?: { localDate?: string };
                end?: { localDate?: string };
                origin?: { time?: { localDate?: string } };
                destination?: { time?: { localDate?: string } };
              };
              return [
                schedule.start?.localDate,
                schedule.end?.localDate,
                schedule.origin?.time?.localDate,
                schedule.destination?.time?.localDate,
              ].filter((date): date is string => !!date);
            }) ?? [],
          ),
        ].sort()
  ), [calendarFacts, firstKnownDate, snapshotDates, visibleTrip?.localManual]);
  const inferredZone = useMemo(() => visibleTrip?.observed
    ? boundaryZone(visibleTrip.observed.projection) : null, [visibleTrip]);
  const routeDay = (() => {
    if (today || home || !visibleTrip) return null;
    try {
      const explicitDate = value(params.date);
      const explicitZone = value(params.zone);
      const bookmark = [savedDay, resumeView].find(
        (saved) => saved?.tripId === requested && saved.generation === generation,
      );
      if (!explicitDate && !explicitZone && !value(params.viewMode) && bookmark) {
        validateCalendarDate(bookmark.date);
        if (bookmark.zone !== "") viewContext(bookmark.date, bookmark);
        return bookmark;
      }
      const routeDate = validateCalendarDate(
        explicitDate ||
          bookmark?.date ||
          dayFacts?.startDate ||
          currentSnapshot?.trip?.startDate ||
          projectedCalendarDates?.[0] ||
          currentSnapshot?.candidateDays[0] ||
          visibleTrip.localManual?.items
            .flatMap((item) => {
              const schedule = item.schedule as {
                start?: { localDate?: string };
                origin?: { time?: { localDate?: string } };
              };
              const first = schedule.start?.localDate ?? schedule.origin?.time?.localDate;
              return first ? [first] : [];
            })
            .sort()[0] ||
          dayFacts?.endDate ||
          currentSnapshot?.trip?.endDate ||
          localCalendarDate(new Date().toISOString(), Intl.DateTimeFormat().resolvedOptions().timeZone),
      );
      const routeZone = explicitZone || (params.viewMode === "FLOATING" ? "" : zone || inferredZone);
      if (routeZone)
        return { tripId: requested, ...viewContext(routeDate, routeZone), generation };
      if (visibleTrip.observed?.projection.version === 1)
        return params.viewMode === "FLOATING"
          ? null
          : { tripId: requested, date: routeDate, zone: "", generation };
      return {
        tripId: requested,
        ...viewContext(routeDate, { zone: null, viewMode: "FLOATING" }),
        generation,
      };
    } catch {
      return null;
    }
  })();
  const candidateDay = today || home ? savedDay : (routeDay ?? savedDay);
  const sourceDay = candidateDay?.zone === null && visibleTrip?.observed?.projection.version === 1
    ? null : candidateDay;
  const displayClock = useMinuteClock(sourceDay?.zone ?? null);
  // Floating views use the same civil day as the calendar. Keep the query zone untouched.
  const localToday = homePerspective?.date ?? dayFeedAppearanceDate(
    displayClock.instant, sourceDay?.zone, displayClock.deviceZone,
  );
  const currentVisit = sourceDay ? dayVisit(sourceDay, localToday, dayBounds) : null;
  const activeToday = currentVisit?.phase === "Active" && currentVisit.today ? String(currentVisit.today) : null;
  const start = String(dayBounds?.start ?? "");
  const validDays = useMemo(() => start && !snapshotDates
    ? wholeTripCalendarDates(calendarFacts, dateChoices, start)
    : dateChoices, [calendarFacts, dateChoices, start, snapshotDates]);
  // Resolve once per route. A clock tick, cache refresh or layout change cannot replay a jump.
  const landingKey = JSON.stringify([workspaceRouteKey, requested, generation, params.date,
    params.zone, params.viewMode, params.dayIntent, params.importJobId, params.dayItems]);
  const landed = visit?.routeKey === landingKey;
  const saved = bookmarkFor?.(requested);
  const intent = params.dayIntent === "top" ? "top"
    : params.dayIntent === "continue" || params.dayIntent === "calendar" || !value(params.date) ? "continue" : "date";
  const landing = dayActive && sourceDay && currentVisit && !landed
    ? dayLanding(currentVisit, validDays, intent, sourceDay.date,
        saved?.view.zone === sourceDay.zone ? saved?.reading : undefined, visit, saved?.phase)
    : null;
  const dayContext = landing && sourceDay
    ? { ...sourceDay, date: landing.anchoredDate! }
    : landed && savedDay ? savedDay : sourceDay;
  const selected = savedDay?.date === dayContext?.date && savedDay?.zone === dayContext?.zone &&
    savedDay?.viewMode === dayContext?.viewMode ? savedDay : null;
  useLayoutEffect(() => {
    if (!dayActive || !sourceDay || !currentVisit || !landing || !canChooseDay ||
        !navigation.isFocused() || accessRevoked) return;
    select({ ...sourceDay, date: landing.anchoredDate! }, {
      reading: landing, visit: { ...currentVisit, routeKey: landingKey },
    });
  }, [dayActive, sourceDay, currentVisit, landing, canChooseDay, navigation, select, landingKey, accessRevoked]);
  const entryTarget = useMemo(() => {
    const ids = value(params.dayItems).split(",").filter(Boolean);
    if (!ids.length) return undefined;
    return params.dayRole ? { ids, role: value(params.dayRole), date: value(params.date) } : { ids };
  }, [params.dayItems, params.dayRole, params.date]);
  const visibleLocalItem =
    localItem &&
    visibleTrip?.localManual &&
    localItem.scope.tripId === requested &&
    localItem.scope.generation === generation &&
    localItem.scope.accountId === visibleTrip.scope.accountId &&
    localItem.source.fingerprint === visibleTrip.localManual.source.fingerprint
      ? localItem
      : null;
  const localPreview =
    visibleLocalItem && !planEdit && !stayEdit && !rentalEdit && !transportEdit ? (
      <LocalCoreItemPreview
        localOnly={guest}
        item={visibleLocalItem.item}
        onClose={() => setLocalItem(null)}
        editError={planEditError}
        onEdit={
          ["P1", "P2", "P3", "P4", "P5"].includes(visibleLocalItem.item.family) &&
          visibleLocalItem.item.localState === "PENDING"
            ? () => {
                setPlanEditError(false);
                const ticket = request.current;
                void (async () => {
                  try {
                    const itemId = visibleLocalItem.item.itemId;
                    const current = (draftId: string) =>
                      ticket === request.current &&
                      generation === getAccountGeneration() &&
                      draftId === itemId;
                    if (visibleLocalItem.item.family === "P5") {
                      const repository = await createDefaultManualTransportRepository();
                      const draft = await repository.read(requested, itemId);
                      if (!current(draft.itemId)) return;
                      setTransportEdit({
                        tripId: requested,
                        generation,
                        repository,
                        draft,
                      });
                    } else if (visibleLocalItem.item.family === "P4") {
                      const repository = await createDefaultManualRentalRepository();
                      const draft = await repository.read(requested, itemId);
                      if (!current(draft.itemId)) return;
                      setRentalEdit({
                        tripId: requested,
                        generation,
                        repository,
                        draft,
                      });
                    } else if (visibleLocalItem.item.family === "P3") {
                      const repository = await createDefaultManualStayRepository();
                      const draft = await repository.read(requested, itemId);
                      if (!current(draft.itemId)) return;
                      setStayEdit({
                        tripId: requested,
                        generation,
                        repository,
                        draft,
                      });
                    } else {
                      const repository = await createDefaultManualPlanRepository();
                      const draft = await repository.read(requested, itemId);
                      if (!current(draft.itemId)) return;
                      setPlanEdit({
                        tripId: requested,
                        generation,
                        repository,
                        draft,
                      });
                    }
                  } catch {
                    if (
                      ticket === request.current &&
                      generation === getAccountGeneration()
                    )
                      setPlanEditError(true);
                  }
                })();
              }
            : undefined
        }
      />
    ) : null;
  const planEditor =
    planEdit?.tripId === requested && planEdit.generation === generation ? (
      <P1PlanEditor
        key={`${planEdit.tripId}:${planEdit.draft.itemId}:${generation}`}
        tripId={planEdit.tripId}
        itemId={planEdit.draft.itemId}
        opened={planEdit}
        onClose={() => setPlanEdit(null)}
        onSaved={() => {
          if (generation !== getAccountGeneration()) return;
          setPlanEdit(null);
          setLocalItem(null);
          setRevision((value) => value + 1);
          void load();
        }}
      />
    ) : null;
  const stayEditor =
    stayEdit?.tripId === requested && stayEdit.generation === generation ? (
      <P3StayEditor
        sourceScan={guest ? undefined : createP3SourceScanPort()}
        key={`${stayEdit.tripId}:${stayEdit.draft.itemId}:${generation}`}
        tripId={stayEdit.tripId}
        itemId={stayEdit.draft.itemId}
        opened={stayEdit}
        onClose={() => setStayEdit(null)}
        onSaved={() => {
          if (generation !== getAccountGeneration()) return;
          setStayEdit(null);
          setLocalItem(null);
          setRevision((value) => value + 1);
          void load();
        }}
      />
    ) : null;
  const rentalEditor =
    rentalEdit?.tripId === requested && rentalEdit.generation === generation ? (
      <P4RentalEditor
        key={`${rentalEdit.tripId}:${rentalEdit.draft.itemId}:${generation}`}
        tripId={rentalEdit.tripId}
        itemId={rentalEdit.draft.itemId}
        opened={rentalEdit}
        onClose={() => setRentalEdit(null)}
        onSaved={() => {
          if (generation !== getAccountGeneration()) return;
          setRentalEdit(null);
          setLocalItem(null);
          setRevision((value) => value + 1);
          void load();
        }}
      />
    ) : null;
  const transportEditor =
    transportEdit?.tripId === requested && transportEdit.generation === generation ? (
      <P5TransportEditor
        key={`${transportEdit.tripId}:${transportEdit.draft.itemId}:${generation}`}
        tripId={transportEdit.tripId}
        itemId={transportEdit.draft.itemId}
        opened={transportEdit}
        onClose={() => setTransportEdit(null)}
        onSaved={() => {
          if (generation !== getAccountGeneration()) return;
          setTransportEdit(null);
          setLocalItem(null);
          setRevision((value) => value + 1);
          void load();
        }}
      />
    ) : null;
  const firstItemDate = String(dateChoices[0] ?? "");
  const routeDate = value(params.date);
  const chooseDay = useCallback(
    (tripStartDate?: string | null) => {
      const bookmark = [resumeView, view].find(
        (saved) => saved?.tripId === requested && saved.generation === generation,
      );
      void enterDay(
        bookmark?.date || routeDate || tripStartDate || firstItemDate,
        bookmark ? bookmark.zone : zone,
      );
    },
    [view, resumeView, requested, generation, routeDate, zone, firstItemDate, enterDay],
  );
  const activeDayDate = String(dayContext?.date ?? "");
  const calendarDates = useMemo(
    () => activeDayDate && (snapshotDates || dayFacts)
      ? wholeTripCalendarDates(calendarFacts, snapshotDates ?? dateChoices, activeDayDate)
      : undefined,
    [activeDayDate, calendarFacts, dateChoices, dayFacts, snapshotDates],
  );
  const dayFeedDates = useMemo(
    () => calendarDates ?? (activeDayDate ? [activeDayDate] : undefined),
    [activeDayDate, calendarDates],
  );
  const appearanceToday = dayFeedAppearanceDate(
    displayClock.instant,
    dayContext?.zone,
    displayClock.deviceZone,
  );
  const phase = (date: string) => dayFeedPhaseColor(date, appearanceToday, colors);
  const firstDay = String(calendarDates?.[0] ?? dayContext?.date ?? "");
  const introductionEnd = firstDay ? phase(firstDay) : colors.background;
  const move = useP1CivilMove(
    dayList,
    dayActive ? visibleTrip : null,
    requested,
    generation,
    calendarDates ?? [],
    insets.top,
    insets.bottom,
    () => manualItemSaved(requested, generation),
    () => dayShell.observeReadingStopped(),
  );
  const dayMove = useDayMoveGesture(move.handlers, dayActive);
  const moveActive = move.active;
  const showLegacyMoveConfirmation = useHostedDayMoveConfirmation(
    dayActive ? move.confirmationModel : null, dayActive, today, requested, generation,
  );
  const readingOnly = dayActive && dayPastIntroduction && !dayShell.navigationVisible;
  const jump = useRef<(date: string, top?: boolean) => void>(() => {});
  useLayoutEffect(() => {
    jump.current = (date, top = false) => {
      if (!selected || generation !== getAccountGeneration() || moveActive ||
          accessRevoked || !navigation.isFocused()) return;
      if (dayList.current?.jumpToDayHeader(date, top)) {
        dayShell.observeScroll(0, false);
        saveReading(selected, dayPosition(date, top));
      }
    };
  });
  const resetDay = useCallback(() => {
    const target = activeToday ?? firstDay;
    if (target) jump.current(target, !activeToday);
  }, [firstDay, activeToday]);
  const range = dayShell.visibleDates;
  const showToday = showTodayShortcut(currentVisit, range) && !moveActive && !calendarVisible;
  const todayAction = useMemo(() => showToday ? (
    <UiGlassSurface style={styles.todayIsland}>
      <UiButton variant="text" size="compact" label={t("dayShell.calendar.today")} onPress={resetDay} />
    </UiGlassSurface>
  ) : null, [showToday, styles.todayIsland, resetDay]);
  const crossMonth = range && range.first.slice(0, 7) !== range.last.slice(0, 7);
  const titleFormat = activeToday
    ? (dayTitleMaxWidth / (fontScale || 1) < (crossMonth ? 255 : 210) ? "short" : "active")
    : crossMonth ? "numeric" : "full";
  const introLabel = activeToday
    ? tripRangeLabel(width / (fontScale || 1) < 375 ? "short" : "active")
    : dayBounds && dayBounds.start.slice(0, 7) !== dayBounds.end.slice(0, 7)
      ? tripRangeLabel("numeric") : dayRangeLabel;
  const barLabel = range && dayPastIntroduction ? formatDayFeedVisibleDates(range, titleFormat) : dayTitle;
  const dateButton = useMemo(() => (
    <UiGlassSurface style={[styles.dateIsland, { maxWidth: Math.min(250, dayTitleMaxWidth) }]}>
      <DayFeedShellTitle label={barLabel} fullLabel={dayTitle}
        openCalendarLabel={t("dayShell.calendar.open")} onOpenCalendar={openCalendar} />
    </UiGlassSurface>
  ), [styles.dateIsland, dayTitleMaxWidth, barLabel, dayTitle, openCalendar]);
  const dateControls = useMemo(() => todayAction ? (
    <View style={[styles.dateControls, { maxWidth: dayTitleMaxWidth }]}>
      {dateButton}
      {todayAction}
    </View>
  ) : dateButton, [todayAction, dateButton, styles.dateControls, dayTitleMaxWidth]);
  useLayoutEffect(() => {
    if (accessRevoked || !dayActive || !navigation.isFocused()) return;
    publishDayShellChrome(
      {
        tripId: requested,
        generation,
        owner: dayChromeOwner,
        resetDay,
        getQuickAddDate,
        navigationVisible: !dayPastIntroduction || dayShell.navigationVisible,
      },
      dayChromeOwner,
    );
    return () => publishDayShellChrome(null, dayChromeOwner);
  }, [
    accessRevoked,
    dayActive,
    requested,
    generation,
    dayChromeOwner,
    resetDay,
    getQuickAddDate,
    dayShell.navigationVisible,
    dayPastIntroduction,
    publishDayShellChrome,
    navigation,
  ]);
  useLayoutEffect(() => {
    if (today && !dayActive) return;
    if (accessRevoked) {
      navigation.setOptions({
        title: t("navigation.trip"), headerShown: true, headerTransparent: false,
        headerTitle: undefined, gestureEnabled: true, fullScreenGestureEnabled: false,
      });
      return;
    }
    const collapsedHome = immersiveHome && !heroBehindStatus;
    const blurHeader = dayActive && dayShell.navigationVisible;
    const nativeEdge =
      Platform.OS === "ios" && Number.parseInt(String(Platform.Version), 10) >= 26;
    navigation.setOptions({
      // Keep the native header and recognizers mounted throughout a held Day touch.
      title: headerTitle,
      headerTransparent: true,
      headerShown: !!params.importJobId || !dayActive || !readingOnly,
      gestureEnabled: true,
      fullScreenGestureEnabled: immersiveHome || pathname === "/trip-day",
      headerStyle: {
        backgroundColor:
          dayActive && !dayPastIntroduction
            ? colors.tripIntroduction
            : collapsedHome
              ? colors.background
              : colors.transparent,
      },
      headerShadowVisible: false,
      // Modern UIKit uses its soft scroll edge instead of the legacy rectangular bar blur.
      headerBlurEffect:
        dayActive && !dayShell.navigationVisible
          ? "none"
          : blurHeader && !nativeEdge
            ? "systemUltraThinMaterial"
            : undefined,
      scrollEdgeEffects:
        collapsedHome || (dayActive && !dayShell.navigationVisible)
          ? { top: "hidden", bottom: "hidden", left: "hidden", right: "hidden" }
          : blurHeader
            ? {
                top: nativeEdge ? "soft" : "hidden",
                bottom: "hidden",
                left: "hidden",
                right: "hidden",
              }
            : undefined,
      statusBarStyle:
        (immersiveHome && homeHeroVisible) || appearance === "dark" ? "light" : "dark",
      headerTitle: immersiveHome
          ? undefined
          : ({ onLayout }: { onLayout?: import("react-native").TextProps["onLayout"] }) =>
            dayActive ? (
              dayTitle ? (
                dayPastIntroduction ? (
                  dateControls
                ) : (
                  <ThemedText
                    onLayout={onLayout}
                    accessibilityRole="header"
                    accessibilityLabel={dayTitle}
                    numberOfLines={2}
                    ellipsizeMode="tail"
                    style={[styles.expandedDayTitle, { maxWidth: dayTitleMaxWidth }]}
                  >
                    {dayTitle}
                  </ThemedText>
                )
              ) : null
            ) : showTripXoWordmark ? (
              <Image
                // iOS reapplies template rendering when the image loads.
                key={appearance}
                accessible
                accessibilityRole="image"
                accessibilityLabel={headerTitle}
                onLayout={onLayout}
                source={tripXoWordmark}
                resizeMode="contain"
                style={styles.navWordmark}
              />
            ) : (
              <ThemedText onLayout={onLayout} numberOfLines={1} style={styles.navTitle}>
                {headerTitle}
              </ThemedText>
            ),
    });
  }, [
    accessRevoked,
    navigation,
    appearance,
    params.importJobId,
    today,
    showTripXoWordmark,
    headerTitle,
    styles.navTitle,
    styles.expandedDayTitle,
    dayTitleMaxWidth,
    styles.navWordmark,
    dateControls,
    readingOnly,
    immersiveHome,
    pathname,
    colors,
    heroBehindStatus,
    homeHeroVisible,
    dayActive,
    dayTitle,
    dayShell.navigationVisible,
    dayPastIntroduction,
    openCalendar,
  ]);
  const moveInteraction = {
    canMove: move.canMove,
    start: move.handlers.start,
    prepare: dayMove.prepare,
    wrapRow: move.wrapRow,
    wrapClock: move.wrapClock,
  };
  const homeContent = (
    <ScrollView
      scrollsToTop={!dayActive}
      keyboardShouldPersistTaps="handled"
      contentInsetAdjustmentBehavior="never"
      style={styles.root}
      contentContainerStyle={[
        styles.content,
        immersiveHome && styles.homeContent,
        { paddingBottom: (immersiveHome ? 0 : bottomBarHeight) + visual.space.page },
      ]}
      scrollIndicatorInsets={{ bottom: immersiveHome ? 0 : bottomBarHeight }}
      scrollEventThrottle={16}
      onScroll={
        isMyTrips
          ? ({ nativeEvent }) => {
              const offset = nativeEvent.contentOffset.y;
              if (headingBottom.current > 0)
                setHeadingHidden(offset >= headingBottom.current);
            }
          : immersiveHome
            ? ({ nativeEvent }) => {
                homeScrollOffset.current = nativeEvent.contentOffset.y;
                if (heroHeight.current > 0)
                  setHeroBehindStatus(
                    nativeEvent.contentOffset.y < heroHeight.current - headerBottom,
                  );
              }
            : undefined
      }
    >
      {!hideHomePrelude && !immersiveHome ? (
        <Text
          accessibilityRole="header"
          style={styles.heading}
          onLayout={
            isMyTrips
              ? ({ nativeEvent }) => {
                  headingBottom.current =
                    nativeEvent.layout.y + nativeEvent.layout.height;
                }
              : undefined
          }
        >
          {t(
            today
              ? "navigation.today"
              : visibleTrip?.observed || knownWorkspaceTrip
                ? "dayFeed.tripHome"
                : "dayFeed.myTrips",
          )}
        </Text>
      ) : null}
      {!isMyTrips && !immersiveHome && !hideHomePrelude && status === "LOADING" ? (
        <DayReadSkeleton compact />
      ) : null}
      {!hideHomePrelude &&
      status === "UNAVAILABLE" &&
      (today || (localChecked && !knownWorkspaceTrip)) ? (
        <Text style={styles.meta}>{t("dayFeed.unavailable")}</Text>
      ) : null}
      {!today ? (
        <LocalTripWorkspace
          serverParentPeopleEnabled={!guest}
          refreshKey={revision}
          onHomeHeroHeight={onHomeHeroHeight}
          tripId={requested || null}
          mode={params.view === "create" ? "CREATE" : "LIST"}
          onOpen={open}
          onCreate={createTrip}
          onMyTripsSignIn={onMyTripsSignIn}
          onOpenToday={openToday}
          onKnownTrip={knownTrip}
          onManualItemSaved={manualItemSaved}
          onTripMetadataSaved={tripMetadataSaved}
          onBackToTrips={backToTrips}
          onChooseDay={canChooseDay ? chooseDay : undefined}
          homePerspective={homePerspective}
          widgetsForHome={widgetsForHome}
          homeDayReady={status !== "LOADING" || !!visibleTrip}
          homeSnapshotRead={homeSnapshotReadScope === JSON.stringify([requested, generation])}
          onOpenLocalHomeItem={async (tripId, itemId, expected) => {
            if (tripId !== requested || generation !== getAccountGeneration()) return;
            await openLocalItem(itemId, expected);
          }}
          onOpenHomeItem={async (tripId, itemId, epoch) => {
            if (tripId !== requested || generation !== getAccountGeneration()) return;
            const item = await (
              await readTripJourneySnapshot()
            ).resolveItem(tripId, itemId, epoch);
            if (!item) throw new Error("HOME_ITEM_UNAVAILABLE");
            await openHomeItem(item);
          }}
        />
      ) : null}
      {today ? (
        <>
          <Text style={styles.meta}>{t("dayFeed.todayContext")}</Text>
          <UiButton
            label={t("dayFeed.myTrips")}
            onPress={() => router.navigate("/trip")}
          />
        </>
      ) : (
        <></>
      )}
    </ScrollView>
  );
  const insertDayItem = useDayInsertionCallback(openInsertion);
  const dayProjection = visibleTrip?.observed?.projection;
  const hasDayContext = Boolean(dayContext);
  const dayZone = String(dayContext?.zone ?? "");
  const rendererInstant = String(displayClock.instant);
  const insertionToday = appearanceToday === null ? null : String(appearanceToday);
  const dayRenderer = useMemo(() => {
    if (dayProjection?.version !== 2 || !hasDayContext) return undefined;
    const context = !dayZone
      ? { zone: null, viewMode: "FLOATING" as const }
      : dayZone;
    const insert = (itemId: string, role: string, day: string, side: "BEFORE" | "AFTER") => {
      const suggestion = localInsertionTime(
        {
          items: dayProjection.items,
          rows: (date) => dayProjection.query(date, context).coreRows ?? [],
        },
        itemId, role, day, side,
      );
      insertDayItem({ date: suggestion.startDate, startTime: suggestion.startTime });
    };
    return createCoreExperienceRenderer(dayProjection, {
      instant: rendererInstant,
      insertionToday,
      onOpenFlight: (itemId) =>
        router.push({ pathname: "/p2-detail", params: { tripId: requested, itemId } }),
      onOpenActivity: (itemId, occurrence, date) =>
        router.push({ pathname: "/p6-detail", params: { tripId: requested, itemId, occurrence, date } }),
      onOpenTransport: (itemId, occurrence, date) =>
        router.push({ pathname: "/p5-detail", params: { tripId: requested, itemId, occurrence, date } }),
      onOpenRental: (itemId, occurrence, date) =>
        router.push({ pathname: "/p4-detail", params: { tripId: requested, itemId, occurrence, date } }),
      onOpenStay: (itemId, occurrence, date) =>
        router.push({ pathname: "/p3-detail", params: { tripId: requested, itemId, occurrence, date } }),
      onInsertActivity: insert,
      onInsertTransport: insert,
      onInsertRental: insert,
      onInsertStay: insert,
      onInsert: (itemId, side, date) => insert(itemId, "START", date, side),
    });
  }, [dayProjection, dayZone, hasDayContext, insertDayItem, insertionToday, rendererInstant, requested]);
  const dayContent =
    visibleTrip && dayContext && (visibleTrip.localManual || visibleTrip.observed) ? (
      <>
        <GestureHandlerRootView style={styles.root}>
          <GestureDetector gesture={dayMove.gesture}>
          <DayFeed
            bottomInset={bottomBarHeight}
            presentation={{
              target: entryTarget,
              localOnly: guest,
              // Changing the native scroll recognizer at pickup interrupts the held touch.
              scrollEnabled: dayActive,
              p1Move: moveInteraction,
              contextForDate: (date) =>
                !appearanceToday
                  ? "UNKNOWN"
                  : date === appearanceToday
                    ? "TODAY"
                    : date < appearanceToday
                      ? "PAST"
                      : "FUTURE",
              onLocalInsert: (itemId, role, date, side) => {
                if (!visibleTrip.localManual) return;
                const suggestion = localInsertionTime(
                  visibleTrip.localManual,
                  itemId,
                  role,
                  date,
                  side,
                );
                openInsertion({
                  date: suggestion.startDate,
                  startTime: suggestion.startTime,
                });
              },
              listStyle: { backgroundColor: colors.tripIntroduction },
              listContentStyle: {
                backgroundColor: calendarDates?.length
                  ? phase(calendarDates[calendarDates.length - 1])
                  : colors.background,
              },
              footer: (date, bottomSpace) => (
                <View
                  pointerEvents="none"
                  style={{ minHeight: bottomSpace, backgroundColor: colors.tripIntroduction }}
                >
                  <View
                    style={{
                      height: Math.min(bottomSpace, visual.space.section * 2),
                      experimental_backgroundImage: [
                        {
                          type: "linear-gradient",
                          // ui-foundation-exception: string -- Native gradient direction identifier.
                          direction: "to bottom",
                          colorStops: [
                            { color: phase(date), positions: ["0%"] },
                            { color: colors.tripIntroduction, positions: ["100%"] },
                          ],
                        },
                      ],
                    }}
                  />
                </View>
              ),
              showTimeUnspecified: false,
              renderDayHeading: (date, empty) => (
                <P1MeasuredMoveRegion
                  regionKey={`day:${date}`}
                  date={date}
                  register={move.register}
                  unregister={move.unregister}
                >
                  <TripDayHeading
                    tripId={requested}
                    destinationRead={headerDestinationRead}
                    date={date}
                    start={dayFacts?.startDate ?? null}
                    today={appearanceToday ?? ""}
                    empty={empty}
                    dayColor={phase(date)}
                    previousColor={
                      date === firstDay
                        ? introductionEnd
                        : dayFeedPreviousColor(date, calendarDates ?? [], appearanceToday, colors)
                    }
                    onAdd={() => openInsertion({ date, startTime: null })}
                    onHeadingLayout={({ nativeEvent: { layout } }) => {
                      dayHeadingMeasurements.layouts.set(date, layout);
                    }}
                  />
                </P1MeasuredMoveRegion>
              ),
              wrapDayRow: (date, content) => (
                <View
                  style={{
                    backgroundColor: phase(date),
                    paddingHorizontal: visual.space.feedGutter,
                  }}
                >
                  {content}
                </View>
              ),
              formatDayHeading: (date) => {
                const day = tripCoreDayNumber(date, dayFacts);
                const label = formatUiDate(new Date(`${date}T12:00:00Z`), {
                  dateStyle: "medium",
                  timeZone: "UTC",
                });
                return day === null
                  ? label
                  : t("dayShell.coreDay", {
                      day: formatUiNumber(day),
                      date: label,
                    });
              },
              listRef: (value) => {
                dayList.current = value;
              },
              topInset: dayTopInset,
              coveredBottom: readingOnly ? insets.bottom : bottomBarHeight,
              header: (
                <View
                  style={{
                    paddingTop: dayTopInset,
                    backgroundColor: colors.tripIntroduction,
                  }}
                  onLayout={({ nativeEvent }) => {
                    dayIntroductionBottom.current = Math.max(
                      0,
                      // Fractional UIKit offsets can land just below the measured boundary.
                      nativeEvent.layout.height - dayTopInset - 0.5,
                    );
                    setDayPastIntroduction(
                      dayOrigin.current > 0 ||
                        dayOffset.current >= dayIntroductionBottom.current,
                    );
                  }}
                >
                  <DayFeedIntroduction
                    fidelity
                    backgroundEnd={introductionEnd}
                    tripName={dayName}
                    rangeLabel={introLabel}
                    fullRangeLabel={dayRangeLabel}
                    todayAction={!dayPastIntroduction ? todayAction : null}
                    locationSummary={dayFacts ? tripDestinationDisplay(dayFacts) : null}
                    openCalendarLabel={t("dayShell.calendar.open")}
                    onOpenCalendar={openCalendar}
                  />
                  {visibleTrip.observed?.sourceStatus ===
                  "HISTORICAL_ACCEPTED_PROJECTION" ? (
                    <Text style={[styles.meta, { backgroundColor: introductionEnd }]}>
                      {t("dayFeed.historical")}
                    </Text>
                  ) : null}
                </View>
              ),
              onSummaries: setDaySummaries,
              onMountedRowsChange:
                typeof __DEV__ !== "undefined" && __DEV__
                  ? (count) =>
                      console.info(
                        JSON.stringify({ event: "day_window_mount", mountedRows: count }),
                      )
                  : undefined,
              onReadingMotion: dayShell.observeReadingMotion,
              onInteraction: () => { calendarRestore.current = null; },
              onOffsetChange: (value) => {
                if (
                  dayIntroductionBottom.current !== null &&
                  (!move.active ||
                    dayOffset.current >= dayIntroductionBottom.current !==
                      value >= dayIntroductionBottom.current)
                )
                  setDayPastIntroduction(
                    dayOrigin.current > 0 || value >= dayIntroductionBottom.current,
                  );
                dayOffset.current = value;
              },
              onViewportChange: (viewport) => {
                if (viewport.originIndex === 0 && viewport.scrollOffset <= 4)
                  dayShell.observeScroll(0, false);
                if (dayOrigin.current !== viewport.originIndex) {
                  dayOrigin.current = viewport.originIndex;
                  setDayPastIntroduction(
                    viewport.originIndex > 0 ||
                      (dayIntroductionBottom.current !== null &&
                        viewport.scrollOffset >= dayIntroductionBottom.current),
                  );
                }
                dayShell.observeVisibleDates({
                  first: viewport.firstVisibleDate,
                  last: viewport.lastVisibleDate,
                }, !!activeToday);
              },
            }}
            instant={homePerspective?.now}
            key={`${requested}/${generation}`}
            entry={landing ? { ...entry, kind: "RESUME", reading: landing } : entry}
            onReadingChange={
              selected ? (reading) => {
                if (navigation.isFocused()) saveReading(selected, reading);
              } : undefined
            }
            projection={visibleTrip.observed?.projection}
            localManual={visibleTrip.localManual}
            onOpenLocalItem={(id, expected, occurrence) => {
              void openLocalItem(id, expected, occurrence).catch(() => {
                setLocalItem(null);
                void load();
              });
            }}
            date={dayContext.date}
            dates={dayFeedDates}
            zone={dayContext.zone}
            viewMode={dayContext.viewMode}
            onOpenAcceptedP1={(id, revision) => {
              void openAcceptedPlan(id, revision).catch(() => {
                void load();
              });
            }}
            services={visibleTrip.services}
            renderer={dayRenderer}
          />
          </GestureDetector>
          {readingOnly && !moveActive && dayTitle ? (
            <View
              pointerEvents="box-none"
              style={[styles.dateOverlay, { top: insets.top }]}
            >
              {dateControls}
            </View>
          ) : null}
          {move.overlay}
        </GestureHandlerRootView>
        {showLegacyMoveConfirmation ? move.confirmation : null}
        <DayFeedCalendarSheet
          hostedScope={requested}
          today={appearanceToday}
          visible={calendarVisible}
          tripName={dayName}
          rangeLabel={dayRangeLabel ?? undefined}
          tripStart={dayFacts?.startDate}
          tripEnd={dayFacts?.endDate}
          visibleDates={dayShell.visibleDates}
          selectedDate={
            !today && resumeView?.tripId === requested && resumeView.generation === generation
              ? resumeView.date
              : dayContext.date
          }
          dates={calendarDates}
          summaries={daySummaries}
          copy={{
            unknownBounds: t("dayShell.calendar.unknownBounds"),
            markers: {
              Plans: t("dayShell.calendar.plans"),
              Stay: t("dayShell.calendar.stay"),
              Transport: t("dayShell.calendar.transport"),
            },
          }}
          onClose={() => {
            calendarRestore.current = calendarAnchor.current;
            calendarAnchor.current = null;
            setCalendarVisible(false);
          }}
          onSelect={(target) => {
            calendarRestore.current = null;
            calendarAnchor.current = null;
            setCalendarVisible(false);
            jump.current(target);
          }}
        />
      </>
    ) : null;
  // A confirmed denial also retires retained Home and editor UI for this scope.
  if (accessRevoked || (dayActive && !dayContent))
    return (
      <View style={[styles.root, { paddingTop: dayTopInset }]} {...(accessRevoked ? {} : move.touchHandlers)}>
        {!accessRevoked && !visibleTrip && status !== "UNAVAILABLE" ? (
          <View style={styles.content}>
            <DayReadSkeleton layout="feed" />
          </View>
        ) : (
          <ThemedText accessibilityRole="alert" style={styles.meta}>
            {t("dayFeed.unavailable")}
          </ThemedText>
        )}
      </View>
    );
  return (
    <>
      <View
        accessibilityElementsHidden={dayActive}
        style={[
          styles.root,
          immersiveHome && { paddingBottom: bottomBarHeight },
          dayActive && styles.inactive,
        ]}
      >
        {homeContent}
      </View>
      <View
        accessibilityElementsHidden={!dayActive}
        style={[styles.root, !dayActive && styles.inactive]}
      >
        {dayContent}
      </View>
      {localPreview}
      {planEditor}
      {stayEditor}
      {rentalEditor}
      {transportEditor}
      {visibleOverlay?.read.observed ? (
        <DayFeed
          instant={homePerspective?.now}
          projection={visibleOverlay.read.observed.projection}
          date={visibleOverlay.date}
          zone={visibleOverlay.zone}
          services={visibleOverlay.read.services}
          renderer={
            visibleOverlay.read.observed.projection.version === 2
              ? createCoreExperienceRenderer(visibleOverlay.read.observed.projection)
              : undefined
          }
          directItem={{
            itemId: visibleOverlay.itemId,
            onClose: () => {
              setHomeItem(null);
              void load();
            },
          }}
        />
      ) : null}
    </>
  );
}
const createStyles = (c: UiColors) =>
  StyleSheet.create({
    inactive: { display: "none" },
    modal: { flex: 1, backgroundColor: c.background },
    choices: { flexDirection: "row", gap: visual.space.heading },
    root: { flex: 1, backgroundColor: c.background },
    content: { padding: visual.space.page, gap: visual.space.heading },
    homeContent: { paddingHorizontal: 0, paddingTop: 0 },
    header: { paddingHorizontal: visual.space.page, paddingTop: visual.space.heading },
    dateOverlay: { position: "absolute", left: 0, right: 0, alignItems: "center" },
    dateControls: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: visual.space.heading },
    todayIsland: {
      minHeight: 44, minWidth: 44, justifyContent: "center", borderRadius: visual.radius.pill,
      borderWidth: StyleSheet.hairlineWidth, borderColor: c.separator, overflow: "hidden",
    },
    dateIsland: {
      flexShrink: 1,
      minHeight: 44,
      maxWidth: 250,
      paddingHorizontal: 12,
      borderRadius: visual.radius.pill,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.separator,
      overflow: "hidden",
    },
    navTitle: { ...visual.type.section, color: c.textPrimary },
    expandedDayTitle: {
      ...visual.type.section,
      fontWeight: visual.type.tripRowTitle.fontWeight,
      color: c.textPrimary,
      textAlign: "center",
      flexShrink: 1,
    },
    navWordmark: {
      width: (24 * 402) / 110,
      height: 24,
      tintColor: c.wordmarkTint,
    },
    heading: { ...visual.type.metric, color: c.textPrimary },
    meta: { ...visual.type.meta, color: c.textSecondary },
  });
