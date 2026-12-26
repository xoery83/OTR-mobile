import { captureLedgerJourneyOrigin, hostedLedgerJourneySheetEnabled, stageLedgerJourneySheet, releaseLedgerJourneySheet } from "./ledgerJourneySheet";
import {
  captureAccountScope,
  assertAccountRequestGeneration,
  type AccountRequestContext,
} from "@/data/auth/accountRequestContext";
import { readCommittedLocalPrincipal, requireActiveUserId } from "@/data/auth/authRepository";
import { readLocalTripRepository } from "@/data/repositories/tripRepository";
import { subscribeLedgerOperationalSyncCompletion } from "@/data/operations/ledgerActivity";
import { segmentedControlTokens } from "@/ui/segmented";
import type { TextInput as NativeTextInput } from "react-native";
import { UiText } from "@/ui/controls";
import { UiTextInput as TextInput } from "@/ui/forms";
import { systemMessage, categoryLabel } from "@/ui/domainLabels";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import { useBottomShellHeight } from "@/ui/useBottomShellHeight";
import type { UiColors } from "@/ui/palette";
import { MoneyText } from "./MoneyText";
import { ExpenseConflictList } from "./ExpenseConflictList";
import { readLastApiFailure } from "@/data/operations/localOperations";
import { useNetworkState } from "expo-network";
import { getDefaultLedgerFxSnapshotRepository } from "@/data/repositories/defaultLedgerFxSnapshotRepository";
import { ensureJourneyLedgerActor, refreshLedgerFxSnapshotCache } from "@/data/operations/kickLedgerSync";
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  ActivityIndicator,
  Animated,
  Modal,
  Pressable,
  ScrollView,
  SectionList,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { router, Stack, useFocusEffect, useNavigation } from "expo-router";
import { useSheetScrollDismissal } from "@/components/SheetHost";
import type { NavigationProp } from "expo-router/react-navigation";
import PagerView from "react-native-pager-view";

import { useTripView } from "@/features/day-feed/TripViewContext";
import { createRetainedTripSection } from "@/features/day-feed/retainedTripSection";
import { LedgerExpenseTargetContext, type LedgerExpenseTarget } from "./LedgerExpenseTargetContext";
import { AppIcon } from "@/components/AppIcon";
import { TripChoiceRow, TripPickerSearch, TripPickerSectionTitle, TripPickerStatus } from "@/components/TripChoiceRow";
import { visual as cv } from "@/ui/visual";
import { GlobalMenu } from "@/components/GlobalMenu";
import {
  NavigationContextTitle,
  NavigationContentFrame,
  navigationContentFrameOptions,
} from "@/components/navigationChrome";
import { getDefaultLedgerExpenseRepository } from "@/data/repositories/defaultLedgerExpenseRepository";
import { getDefaultLedgerReportingRepository } from "@/data/repositories/defaultLedgerReportingRepository";
import { getDefaultLedgerReviewRepository } from "@/data/repositories/defaultLedgerReviewRepository";
import { subscribeLedgerReview } from "@/data/repositories/ledgerReviewRepository";
import { getDefaultLedgerSettlementRepository } from "@/data/repositories/defaultLedgerSettlementRepository";
import type {
  LedgerJourneyOption,
  LedgerReportListItem,
} from "@/data/repositories/ledgerReportingRepository";
import {
  chooseJourneyEntry,
  type LedgerJourneyContext,
} from "@/domain/ledger/journeyContext";
import type {
  ReportingAggregate,
  ReportingBucket,
  ReportingScope,
} from "@/domain/ledger/reporting";
import { useLedgerActiveSync } from "@/hooks/useLedgerActiveSync";
import { settlementLoadMetrics } from "@/hooks/settlementLoadMetrics";
import {
  getAccountGeneration,
  subscribeAccountGeneration,
} from "@/data/auth/accountGeneration";

import {
  formatLedgerDate,
  formatLedgerDateRange,
  formatLedgerMoney,
  ledgerExpenseAttention,
} from "./format";
import {
  displayTotalProjection,
  estimatedComponent,
  type DisplayEstimate,
} from "./displayEstimate";
import { loadDisplayEstimates } from "./loadDisplayEstimates";
import { loadEstimatedSettlement } from "./loadEstimatedSettlement";
import { savedSettlementCardProjection } from "./settlementSummaryProjection";
import {
  SettlementReadinessScreen,
  SettlementSectionTabs,
  type SettlementSectionName,
} from "./SettlementReadinessScreen";
import {
  expenseAmountPresentation,
  journeyPickerSections,
  settlementPositionLabel,
  spendingMemberTabs,
  spendingPercentage,
} from "./dashboardPresentation";
import { createLatestRequest } from "./latestRequest";
import { retrySQLiteRollbackOnce } from "./retryLedgerRead";
import { GuestLedgerScreen } from "./GuestLedgerScreen";
import { SheetHeader } from "@/components/SheetHeader";
import { advanceScrollAnchor, rebaseHeaderCollapse, restoredScrollY } from "./settlementScrollAnchor";

type Mode = "SPENDING" | "SETTLEMENT";
const AnimatedPagerView = Animated.createAnimatedComponent(PagerView);
type SettlementSnapshot = ReturnType<typeof savedSettlementCardProjection>;
const recentExpenseLimit = 12;

type SpendingProjection = {
  journey: LedgerJourneyContext;
  memberId: string;
  scope: ReportingScope;
  summary: ReportingAggregate;
  categories: ReportingBucket[];
  members: { id: string; label: string }[];
  memberSpending: ReportingBucket[];
  reviewCount: number;
  selectedMember: {
    id: string;
    summary: ReportingAggregate;
    categories: ReportingBucket[];
  } | null;
  expenses: LedgerReportListItem[];
  estimatedMinor: number;
  estimatedCount: number;
  estimates: Map<string, DisplayEstimate>;
  estimateComponents: Map<string, number>;
  settlement: SettlementSnapshot | null;
};

const retainedSpending = createRetainedTripSection<SpendingProjection>();
subscribeAccountGeneration(retainedSpending.clear);
subscribeLedgerOperationalSyncCompletion(retainedSpending.invalidate);

type PreparedSpending = {
  projection: SpendingProjection;
  scope: AccountRequestContext;
  cacheVersion: number;
  isVersionCurrent(): boolean;
  completeSettlement?: () => Promise<SettlementSnapshot>;
};

const syncStatusCopy = {
  SYNCING: "ledger.syncing",
  UP_TO_DATE: "ledger.upToDate",
  OFFLINE: "ledger.offline",
  SYNC_FAILED: "ledger.syncUnavailable",
  CHANGES_WAITING: "ledger.changesWaiting",
} as const;

function localToday() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

const categoryIcons: Record<string, Parameters<typeof AppIcon>[0]["name"]> = {
  car: "car.fill",
  flight: "airplane",
  food: "fork.knife",
  fuel: "fuelpump.fill",
  hotel: "bed.double.fill",
  insurance: "shield.fill",
  shopping: "bag.fill",
  ticket: "ticket.fill",
  tickets: "ticket.fill",
  transport: "car.fill",
};

function categoryIcon(category: string) {
  return categoryIcons[category.toLowerCase()] ?? "tag.fill";
}

export function LedgerStage6Screen({ scopedJourneyId }: { scopedJourneyId?: string } = {}) {
  const generation = useSyncExternalStore(subscribeAccountGeneration, getAccountGeneration);
  const { workingTrip, retiredTripIds } = useTripView();
  const tripId = scopedJourneyId ?? workingTrip?.tripId;
  const warm = tripId && !retiredTripIds?.has(tripId) ? retainedSpending.get(tripId, generation) : null;
  useUiLocale();
  const [scope, setScope] = useState<{ generation: number; guest: boolean } | null>(null);
  const [failedGeneration, setFailedGeneration] = useState<number>();
  useFocusEffect(
    useCallback(() => {
      let active = true;
      void readCommittedLocalPrincipal()
        .then((principal) => {
          if (active && generation === getAccountGeneration()) {
            setFailedGeneration(undefined);
            setScope({ generation, guest: principal?.kind === "GUEST" });
          }
        })
        .catch(() => {
          if (active && generation === getAccountGeneration()) setFailedGeneration(generation);
        });
      return () => { active = false; };
    }, [generation]),
  );
  if (scope?.generation !== generation && !warm)
    return (
      <>
        <Stack.Screen options={{ ...navigationContentFrameOptions, title: t("navigation.ledger") }} />
        <NavigationContentFrame>
          <UiText>
            {t(failedGeneration === generation ? "ledger.cacheUnavailable" : "common.loading")}
          </UiText>
        </NavigationContentFrame>
      </>
    );
  if (scope?.guest && scope.generation === generation) return <GuestLedgerScreen scopedJourneyId={scopedJourneyId} />;
  return <AccountLedgerStage6Screen key={generation} scopedJourneyId={scopedJourneyId} />;
}

function AccountLedgerStage6Screen({ scopedJourneyId }: { scopedJourneyId?: string }) {
  useUiLocale();
  const owningNavigation = useNavigation<NavigationProp<Record<string, { journeyId?: string } | undefined>>>();
  const rootNavigation = useNavigation("/");
  const { workingTrip, switchTrip, retiredTripIds } = useTripView();
  const styles = useThemedStyles(createStyles);
  const colors = useUiTheme();
  const largeText = useWindowDimensions().fontScale > 1.5;
  const bottomShellHeight = useBottomShellHeight();
  const spendingScroll = useRef<ScrollView>(null);
  const spendingAnchor = useRef({ y: 0, body: 0 });
  const sharedCollapse = useRef(0);
  const [spendingHeaderHeight, setSpendingHeaderHeight] = useState(0);
  const [modeTransitionSeq, setModeTransitionSeq] = useState(0);
  const journeySearch = useRef<NativeTextInput>(null);
  const manualJourneyId = useRef<string | undefined>(undefined);
  const journeySelection = useRef<{ id: string; generation: number; tripId?: string } | null>(null);
  const explicitTrip = scopedJourneyId ?? workingTrip?.tripId;
  const [warm] = useState(() => explicitTrip && !retiredTripIds?.has(explicitTrip)
    ? retainedSpending.get(explicitTrip, getAccountGeneration()) : null);
  const explicitTripRef = useRef(explicitTrip);
  useLayoutEffect(() => {
    explicitTripRef.current = explicitTrip;
  }, [explicitTrip]);
  useEffect(() => {
    manualJourneyId.current = undefined;
  }, [scopedJourneyId, workingTrip?.tripId]);
  const [request] = useState(createLatestRequest);
  const [contextRequest] = useState(createLatestRequest);
  const [memberRequest] = useState(createLatestRequest);
  const [accountGeneration, setAccountGeneration] = useState(getAccountGeneration);
  const accountGenerationRef = useRef(accountGeneration);
  const scopeRef = useRef<ReportingScope>(warm?.scope ?? "MINE");
  const selectedMemberIdRef = useRef<string | null>(warm?.selectedMember?.id ?? null);
  const selectedJourneyIdRef = useRef<string | null>(warm?.journey.journeyId ?? null);
  const [journeys, setJourneys] = useState<LedgerJourneyOption[]>([]);
  const [projection, setProjection] = useState<SpendingProjection | null>(warm);
  const [verifiedExpenseJourney, setVerifiedExpenseJourney] = useState<string | null>(null);
  const settlementTask = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelSettlement = useCallback(() => {
    if (settlementTask.current !== null) clearTimeout(settlementTask.current);
    settlementTask.current = null;
  }, []);
  const [mode, setMode] = useState<Mode>("SPENDING");
  const modeRef = useRef(mode);
  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);
  const modePager = useRef<PagerView>(null);
  const [modePageProgress] = useState(() => ({
    position: new Animated.Value(0),
    offset: new Animated.Value(0),
  }));
  const [settlementActivatedJourneyId, setSettlementActivatedJourneyId] = useState<
    string | null
  >(null);
  const [settlementPageProgress] = useState(() => ({
    position: new Animated.Value(0),
    offset: new Animated.Value(0),
  }));
  const [settlementHeaderOffset] = useState(() => new Animated.Value(0));
  const [settlementHeaderHeight, setSettlementHeaderHeight] = useState(0);
  const [settlementViewportHeight, setSettlementViewportHeight] = useState(0);
  const [modeNavHidden, setModeNavHidden] = useState(false);
  const [settlementSection, setSettlementSection] =
    useState<SettlementSectionName>("Summary");
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(!warm);
  const [journeyPickerOpen, setJourneyPickerOpen] = useState(false);
  const [journeyQuery, setJourneyQuery] = useState("");
  const [journeySearchVisible, setJourneySearchVisible] = useState(false);
  const [selectingJourney, setSelectingJourney] = useState<{ id: string; generation: number; tripId?: string } | null>(null);
  const selectingJourneyId = selectingJourney?.generation === accountGeneration &&
    selectingJourney.tripId === explicitTrip ? selectingJourney.id : null;
  const [debugMode, setDebugMode] = useState(false);
  const [ledgerChangeSeq, setLedgerChangeSeq] = useState(0);
  const journey =
    projection && (!explicitTrip || projection.journey.journeyId === explicitTrip)
      ? projection.journey
      : null;
  const bindLedgerExpenseTarget = useContext(LedgerExpenseTargetContext);
  const expenseJourneyId = journey?.journeyId === verifiedExpenseJourney ? verifiedExpenseJourney : null;
  useFocusEffect(useCallback(() => {
    if (!bindLedgerExpenseTarget || !expenseJourneyId) return;
    let active = true;
    const target: LedgerExpenseTarget = {
      journeyId: expenseJourneyId,
      isCurrent: () => active && owningNavigation.isFocused() &&
        accountGeneration === getAccountGeneration() &&
        journeySelection.current === null &&
        (!explicitTripRef.current || explicitTripRef.current === expenseJourneyId) &&
        selectedJourneyIdRef.current === expenseJourneyId,
    };
    bindLedgerExpenseTarget(target);
    return () => {
      active = false;
      bindLedgerExpenseTarget((current) => current === target ? null : current);
    };
  }, [accountGeneration, bindLedgerExpenseTarget, expenseJourneyId, owningNavigation]));
  const collapseDistance = spendingHeaderHeight;
  const previousCollapseDistance = useRef(0);
  useLayoutEffect(() => {
    const collapse = rebaseHeaderCollapse(
      sharedCollapse.current, previousCollapseDistance.current, collapseDistance,
    );
    previousCollapseDistance.current = collapseDistance;
    setModeNavHidden(collapseDistance > 0 && collapse >= collapseDistance - 1);
    if (sharedCollapse.current === collapse) return;
    sharedCollapse.current = collapse;
    settlementHeaderOffset.setValue(collapse);
    const y = restoredScrollY(collapse, spendingAnchor.current.body);
    spendingAnchor.current.y = y;
    spendingScroll.current?.scrollTo({ y, animated: false });
    setModeTransitionSeq((value) => value + 1);
  }, [collapseDistance, settlementHeaderOffset]);
  useEffect(() => {
    settlementHeaderOffset.setValue(0);
    modePageProgress.position.setValue(modeRef.current === "SPENDING" ? 0 : 1);
    modePageProgress.offset.setValue(0);
    sharedCollapse.current = 0;
    spendingAnchor.current = { y: 0, body: 0 };
  }, [accountGeneration, journey?.journeyId, modePageProgress, settlementHeaderOffset]);
  const memberId = projection?.memberId ?? null;
  const scope = projection?.scope ?? "MINE";
  const summary = projection?.summary ?? null;
  const categories = projection?.categories ?? [];
  const categorySelection = scope === "GROUP" ? projection?.selectedMember : null;
  const displayedCategories = categorySelection?.categories ?? categories;
  const categorySummary = categorySelection?.summary ?? summary;
  const recentExpenses = projection?.expenses ?? [];
  const expenses = recentExpenses.slice(0, recentExpenseLimit);
  const settlement = projection?.settlement;
  const journeySections = useMemo(
    () =>
      journeyPickerSections(
        journeys,
        localToday(),
        journey?.journeyId ?? null,
        journeyQuery,
        debugMode,
      ),
    [debugMode, journey?.journeyId, journeyQuery, journeys],
  );

  const publishProjection = useCallback((prepared: PreparedSpending) => {
    const { projection: next, scope, cacheVersion, isVersionCurrent, completeSettlement } = prepared;
    memberRequest.cancel();
    cancelSettlement();
    scopeRef.current = next.scope;
    selectedJourneyIdRef.current = next.journey.journeyId;
    selectedMemberIdRef.current = next.selectedMember?.id ?? null;
    setProjection(next);
    setVerifiedExpenseJourney(next.journey.journeyId);
    retainedSpending.retain(scope, next, cacheVersion);
    if (completeSettlement) {
      // Let Spending paint before requesting the optional settlement comparison.
      settlementTask.current = setTimeout(() => {
        settlementTask.current = null;
        if (!owningNavigation.isFocused() || !isVersionCurrent()) return;
        void completeSettlement().then((settlement) => {
          if (!isVersionCurrent() || !owningNavigation.isFocused()) return;
          setProjection((current) =>
            isVersionCurrent() && current?.journey.journeyId === scope.tripId &&
              current.settlement === next.settlement && current.summary === next.summary
              ? { ...current, settlement } : current);
        }).catch(() => {
          setProjection((current) =>
            isVersionCurrent() && owningNavigation.isFocused() && current?.summary === next.summary
              ? { ...current, settlement: { kind: "PREVIEW" } } : current);
        });
      }, 240);
    }
  }, [cancelSettlement, memberRequest, owningNavigation]);

  const prepareProjection = useCallback(
    async (nextJourney: LedgerJourneyContext, nextScope: ReportingScope, ownsSelection: () => boolean = () => true) => {
      const id = request.begin();
      const generation = getAccountGeneration();
      const cacheVersion = retainedSpending.version(nextJourney.journeyId);
      const isVersionCurrent = () => generation === getAccountGeneration() &&
        retainedSpending.version(nextJourney.journeyId) === cacheVersion;
      const current = () => request.isCurrent(id) && isVersionCurrent() && ownsSelection();
      if (!current()) return undefined;
      setMessage(null);
      try {
        return await retrySQLiteRollbackOnce(async () => {
          const repository = await getDefaultLedgerReportingRepository();
          const context = await captureAccountScope(requireActiveUserId);
          if (context.generation !== generation || !current()) return undefined;
          const actor = await ensureJourneyLedgerActor(
            nextJourney.journeyId,
            Object.freeze({ ...context, tripId: nextJourney.journeyId }),
          );
          const nextMemberId = actor?.memberId ?? null;
          if (!nextMemberId) throw new Error(t("extra.copy13"));
          const query = {
            journeyId: nextJourney.journeyId,
            memberId: nextMemberId,
            scope: nextScope,
          };
          const selectedMemberId =
            nextScope === "GROUP" &&
            selectedJourneyIdRef.current === nextJourney.journeyId
              ? selectedMemberIdRef.current
              : null;
          const [
            nextSummary,
            nextCategories,
            nextExpenses,
            options,
            memberSpending,
            reviewCounts,
            selectedMember,
          ] = await Promise.all([
            repository.summarize(query),
            repository.analyze(query, "CATEGORY"),
            repository.listExpenses({ ...query, order: "UPDATED" }, recentExpenseLimit + 1),
            repository.listFilterOptions(nextJourney.journeyId),
            nextScope === "GROUP"
              ? repository.analyze({ ...query, scope: "GROUP" }, "PARTICIPANT")
              : Promise.resolve([]),
            getDefaultLedgerReviewRepository().then((review) =>
              review.counts(nextJourney.journeyId),
            ),
            selectedMemberId
              ? Promise.all([
                  repository.summarize({
                    ...query,
                    memberId: selectedMemberId,
                    scope: "MINE",
                  }),
                  repository.analyze(
                    { ...query, memberId: selectedMemberId, scope: "MINE" },
                    "CATEGORY",
                  ),
                ]).then(([summary, categories]) => ({
                  id: selectedMemberId,
                  summary,
                  categories: categories.slice(0, 5),
                }))
              : Promise.resolve(null),
          ]);
          if (!current()) return undefined;
          // Only unresolved-rate rows participate in the display estimate.
          const needsEstimates = nextSummary.unresolvedRateCount > 0 ||
            nextExpenses.some((expense) => expense.businessStatus === "RATE_REQUIRED");
          const [allRows, rawExpenses] = needsEstimates ? await Promise.all([
            repository.countExpenses(query).then((count) => repository.listExpenses(query, count)),
            getDefaultLedgerExpenseRepository().then((repo) =>
              repo.listExpensesForJourney(nextJourney.journeyId)),
          ]) : [[], []];
          if (!current()) return undefined;
          const rawById = new Map(rawExpenses.map((expense) => [expense.id, expense]));
          const estimates = needsEstimates ? await loadDisplayEstimates(
            nextJourney.journeyId,
            nextJourney.settlementCurrency,
            nextJourney.settlementScale,
            rawExpenses,
          ) : new Map<string, DisplayEstimate>();
          const display = displayTotalProjection(
            allRows,
            rawById,
            estimates,
            nextScope,
            nextMemberId,
          );
          if (!Number.isSafeInteger(nextSummary.totalMinor + display.estimatedMinor))
            throw new Error(t("extra.copy14"));
          const estimateComponents = new Map(
            nextExpenses.flatMap((row) => {
              if (row.hasOpenConflict || row.businessStatus !== "RATE_REQUIRED")
                return [];
              const raw = rawById.get(row.id);
              const estimate = estimates.get(row.id);
              const minor =
                raw && estimate
                  ? nextScope === "GROUP"
                    ? estimate.money.minor
                    : estimatedComponent(raw, estimate, nextMemberId)
                  : null;
              return minor === null ? [] : [[row.id, minor] as const];
            }),
          );
          if (!current()) return undefined;
          const validSelectedMember =
            selectedMember &&
            options.members.some((member) => member.id === selectedMember.id)
              ? selectedMember
              : null;
          const projection: SpendingProjection = {
            journey: nextJourney,
            memberId: nextMemberId,
            scope: nextScope,
            summary: nextSummary,
            categories: nextCategories.slice(0, 5),
            members: options.members,
            memberSpending,
            reviewCount: reviewCounts.pending,
            selectedMember: validSelectedMember,
            expenses: nextExpenses,
            estimatedMinor: display.estimatedMinor,
            estimatedCount: display.estimatedCount,
            estimates,
            estimateComponents,
            settlement: null,
          };
          return {
            projection,
            scope: { ...context, tripId: nextJourney.journeyId },
            cacheVersion,
            isVersionCurrent,
            isCurrent: current,
            completeSettlement: async () => {
              const settlements = await getDefaultLedgerSettlementRepository();
              const finalized = await settlements.listFinalized(nextJourney.journeyId);
              if (!finalized.length || !isVersionCurrent())
                return savedSettlementCardProjection(finalized, nextMemberId, null, false);
              const [preview, pending] = await Promise.all([
                loadEstimatedSettlement(nextJourney.journeyId).catch(() => null),
                settlements.hasPendingFinancialOperations(nextJourney.journeyId),
              ]);
              return savedSettlementCardProjection(finalized, nextMemberId, preview, pending);
            },
          };
        });
      } catch {
        if (current()) setMessage(t("ledger.refreshFailed"));
        return undefined;
      }
    },
    [request],
  );

  const loadProjection = useCallback(async (nextJourney: LedgerJourneyContext, nextScope: ReportingScope) => {
    const next = await prepareProjection(nextJourney, nextScope, () => journeySelection.current === null);
    if (!next?.isCurrent()) return false;
    publishProjection(next);
    return true;
  }, [prepareProjection, publishProjection]);

  const selectCategoryMember = async (selectedId: string | null) => {
    if (!journey || scope !== "GROUP" || !projection) return;
    request.cancel();
    const id = memberRequest.begin();
    const previousId = selectedMemberIdRef.current;
    selectedMemberIdRef.current = selectedId;
    if (!selectedId) {
      setProjection((current) =>
        current ? { ...current, selectedMember: null } : current,
      );
      return;
    }
    try {
      const repository = await getDefaultLedgerReportingRepository();
      const query = {
        journeyId: journey.journeyId,
        memberId: selectedId,
        scope: "MINE" as const,
      };
      const [memberSummary, memberCategories] = await Promise.all([
        repository.summarize(query),
        repository.analyze(query, "CATEGORY"),
      ]);
      if (!memberRequest.isCurrent(id)) return;
      selectedMemberIdRef.current = selectedId;
      setProjection((current) =>
        current?.journey.journeyId === journey.journeyId && current.scope === "GROUP"
          ? {
              ...current,
              selectedMember: {
                id: selectedId,
                summary: memberSummary,
                categories: memberCategories.slice(0, 5),
              },
            }
          : current,
      );
    } catch {
      if (memberRequest.isCurrent(id)) {
        selectedMemberIdRef.current = previousId;
        setMessage(t("ledger.memberFailed"));
      }
    }
  };

  const loadContext = useCallback(async () => {
    if (journeySelection.current) return;
    const id = contextRequest.begin();
    const generation = getAccountGeneration();
    const isCurrent = () =>
      contextRequest.isCurrent(id) &&
      journeySelection.current === null &&
      generation === getAccountGeneration() &&
      explicitTripRef.current === explicitTrip;
    const clear = () => {
      request.cancel();
      memberRequest.cancel();
      cancelSettlement();
      if (explicitTrip) retainedSpending.remove(explicitTrip, generation);
      setVerifiedExpenseJourney(null);
      setProjection(null);
      setJourneys([]);
      setJourneyPickerOpen(false);
      selectedJourneyIdRef.current = null;
      selectedMemberIdRef.current = null;
    };
    if (explicitTrip && explicitTrip !== selectedJourneyIdRef.current) {
      clear();
      setLoading(true);
      setMessage(null);
    }
    try {
      await captureAccountScope(requireActiveUserId);
      if (!isCurrent()) return;
      if (explicitTrip && !retainedSpending.get(explicitTrip, generation))
        await (await readLocalTripRepository()).initializeLocalLedger(explicitTrip);
      const repository = await getDefaultLedgerReportingRepository();
      const [available, selected] = await Promise.all([
        repository.listJourneys(),
        repository.getSelectedJourneyId(),
      ]);
      if (!isCurrent()) return;
      if (explicitTrip && !available.some((item) => item.journeyId === explicitTrip))
        throw new Error(t("entry.contextUnavailable"));
      const entry = chooseJourneyEntry(
        available,
        localToday(),
        selected,
        explicitTrip,
        manualJourneyId.current,
      );
      setJourneys(available);
      const nextJourney =
        entry.kind === "JOURNEY"
          ? (available.find((item) => item.journeyId === entry.journeyId) ?? null)
          : null;
      if (nextJourney) {
        const loaded = await loadProjection(nextJourney, scopeRef.current);
        if (!loaded && explicitTrip && isCurrent())
          throw new Error(t("entry.contextUnavailable"));
      } else {
        request.cancel();
        setProjection(null);
        setMessage(null);
      }
    } catch (error) {
      if (!isCurrent()) return;
      if (!explicitTrip) throw error;
      clear();
      setMessage(t("entry.contextUnavailable"));
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [cancelSettlement, contextRequest, explicitTrip, loadProjection, memberRequest, request]);

  useEffect(
    () =>
      subscribeAccountGeneration(() => {
        request.cancel();
        memberRequest.cancel();
        manualJourneyId.current = undefined;
        selectedJourneyIdRef.current = null;
        selectedMemberIdRef.current = null;
        setProjection(null);
        setJourneys([]);
        setLoading(true);
        setAccountGeneration(getAccountGeneration());
      }),
    [request, memberRequest],
  );

  useEffect(
    () =>
      subscribeLedgerOperationalSyncCompletion((event) => {
        if (event.generation !== getAccountGeneration()) return;
        const candidate = journeySelection.current?.id;
        if (candidate && event.journeyIds.includes(candidate)) request.cancel();
        const target = explicitTripRef.current ?? selectedJourneyIdRef.current;
        const relevant = target ? event.journeyIds.includes(target) : !!event.discoveryChanged;
        if (relevant && event.accessRevoked) {
          contextRequest.cancel();
          request.cancel();
          memberRequest.cancel();
          cancelSettlement();
          setVerifiedExpenseJourney(null);
          setProjection(null);
          setJourneys([]);
          setLoading(false);
          setMessage(t("entry.contextUnavailable"));
        } else if (relevant && owningNavigation.isFocused()) {
          void loadContext().catch(() => undefined);
        }
      }),
    [cancelSettlement, contextRequest, loadContext, memberRequest, owningNavigation, request],
  );

  const handleLedgerChanged = useCallback(async () => {
    setLedgerChangeSeq((value) => value + 1);
    await loadContext();
  }, [loadContext]);

  useEffect(
    () =>
      subscribeLedgerReview((changedJourneyId) => {
        if (changedJourneyId !== journey?.journeyId) return;
        void getDefaultLedgerReviewRepository()
          .then((repository) => repository.counts(changedJourneyId))
          .then(({ pending }) =>
            setProjection((current) =>
              current?.journey.journeyId === changedJourneyId
                ? { ...current, reviewCount: pending }
                : current,
            ),
          )
          .catch(() => undefined);
      }),
    [journey?.journeyId],
  );

  const network = useNetworkState();
  const syncStatus = useLedgerActiveSync(expenseJourneyId, handleLedgerChanged);
  const syncNotice = journey && (syncStatus === "OFFLINE" || syncStatus === "SYNC_FAILED" || syncStatus === "CHANGES_WAITING") ? (
    <UiText accessibilityLiveRegion="polite" style={styles.syncNotice}>
      {t(syncStatusCopy[syncStatus])}
    </UiText>
  ) : null;

  useFocusEffect(
    useCallback(() => {
      let active = true;
      const generation = getAccountGeneration();
      if (generation !== accountGenerationRef.current) {
        accountGenerationRef.current = generation;
        request.cancel();
        memberRequest.cancel();
        selectedJourneyIdRef.current = null;
        selectedMemberIdRef.current = null;
        manualJourneyId.current = undefined;
        setAccountGeneration(generation);
        setProjection(null);
        setJourneys([]);
        setSettlementActivatedJourneyId(null);
        setSettlementSection("Summary");
        setMode("SPENDING");
        setModeNavHidden(false);
        setSpendingHeaderHeight(0);
        setSettlementHeaderHeight(0);
        setSettlementViewportHeight(0);
        setLoading(true);
      }
      let maintenanceTimer: ReturnType<typeof setTimeout> | undefined;
      const startReads = () => {
        if (!active) return;
        void loadContext().catch(() => {
          if (active) setMessage(t("ledger.cacheUnavailable"));
        }).then(() => {
          if (!active) return;
          maintenanceTimer = setTimeout(() => {
            if (!active) return;
            void getDefaultLedgerFxSnapshotRepository()
              .then(async (repository) => {
                const before = await repository.list();
                if (!active) return;
                const updated = await refreshLedgerFxSnapshotCache();
                if (active && updated?.snapshots[0]?.observedAt !== before?.snapshots[0]?.observedAt)
                  await loadContext();
              })
              .catch(() => undefined);
            void getDefaultLedgerReportingRepository()
              .then((repository) => repository.getPreferences())
              .then((preferences) => {
                if (active) setDebugMode(preferences.debugMode);
              })
              .catch(() => undefined);
          }, 240);
        });
      };
      const startTimer = warm ? setTimeout(startReads, 240) : null;
      if (startTimer === null) startReads();
      return () => {
        active = false;
        if (startTimer !== null) clearTimeout(startTimer);
        if (maintenanceTimer !== undefined) clearTimeout(maintenanceTimer);
        contextRequest.cancel();
        if (!journeySelection.current) request.cancel();
        cancelSettlement();
      };
    }, [cancelSettlement, contextRequest, loadContext, memberRequest, request, warm]),
  );

  useEffect(
    () => () => {
      cancelSettlement();
      contextRequest.cancel();
      request.cancel();
      memberRequest.cancel();
    },
    [cancelSettlement, contextRequest, memberRequest, request],
  );

  const journeyInvocation = useRef<string | undefined>(undefined);
  const journeyOwner = useRef<object | null>(null);
  useLayoutEffect(() => {
    journeyOwner.current = {};
    return () => {
      journeyOwner.current = null;
      journeySelection.current = null;
      releaseLedgerJourneySheet(journeyInvocation.current);
    };
  }, [accountGeneration, explicitTrip, scopedJourneyId]);

  const chooseJourney = async (selected: LedgerJourneyContext, isCurrent = () => true) => {
    const owner = journeyOwner.current;
    if (!owner || journeySelection.current || !isCurrent()) return false;
    const generation = getAccountGeneration();
    const tripAtStart = explicitTripRef.current;
    const selection = { id: selected.journeyId, generation, tripId: tripAtStart };
    journeySelection.current = selection;
    const ownsSelection = () => journeyOwner.current === owner &&
      journeySelection.current === selection && generation === getAccountGeneration() &&
      explicitTripRef.current === tripAtStart;
    const canCommit = () => ownsSelection() && isCurrent();
    contextRequest.cancel();
    setSelectingJourney(selection);
    try {
      const context = await captureAccountScope(requireActiveUserId);
      if (!canCommit() || context.generation !== generation) return false;
      const next = await prepareProjection(selected, scopeRef.current, canCommit);
      if (!next?.isCurrent()) return false;
      const repository = await getDefaultLedgerReportingRepository();
      if (!next.isCurrent()) return false;
      await repository.selectJourney(selected.journeyId, context);
      assertAccountRequestGeneration(context);
      // The preference committed. Finish on its original screen even if the picker lost focus.
      if (!ownsSelection() || !next.isVersionCurrent()) return true;
      manualJourneyId.current = selected.journeyId;
      publishProjection(next);
      setSettlementSection("Summary");
      setModeNavHidden(false);
      switchTrip(selected.journeyId, context.generation);
      if (scopedJourneyId) owningNavigation.setParams({ journeyId: selected.journeyId });
      setJourneyPickerOpen(false);
      setJourneyQuery("");
      return true;
    } catch {
      if (ownsSelection()) setMessage(t("ledger.selectionFailed"));
      return false;
    } finally {
      if (journeySelection.current === selection) {
        journeySelection.current = null;
      }
      setSelectingJourney(current => current === selection ? null : current);
    }
  };

  const openJourneyPicker = () => {
    if (!hostedLedgerJourneySheetEnabled) {
      setJourneyPickerOpen(true);
      return;
    }
    const owner = journeyOwner.current;
    if (!owner || !owningNavigation.isFocused() || !journey) return;
    const root = rootNavigation.getState();
    const originKey = root?.routes[root.index]?.key;
    if (!root || !originKey) return;
    const originRemainsSelected = captureLedgerJourneyOrigin(owningNavigation, root.key);
    if (!originRemainsSelected) return;
    const tripAtOpen = explicitTrip;
    const isCurrent = () => journeyOwner.current === owner && getAccountGeneration() === accountGeneration &&
      explicitTripRef.current === tripAtOpen && originRemainsSelected();
    const invocation = stageLedgerJourneySheet({
      selected: journey.journeyId,
      initialQuery: journeyQuery,
      sections: query => journeyPickerSections(journeys, localToday(), journey.journeyId, query, debugMode),
      isCurrent,
      originKey,
      originFocused: () => owningNavigation.isFocused(),
      choose: (item, isPresent) => chooseJourney(item, () => isCurrent() && isPresent()),
    });
    if (!invocation) return;
    journeyInvocation.current = invocation;
    router.push({ pathname: "/ledger-journey-picker", params: { invocation } });
  };

  const openSearch = (extra: Record<string, string> = {}) => {
    if (!journey || !memberId) return;
    router.push({
      pathname: "/expenses/search",
      params: { journeyId: journey.journeyId, memberId, scope, ...extra },
    });
  };

  const openJourneyLedger = (journeyId: string) =>
    router.push({
      pathname: "/expenses/journey/[journeyId]",
      params: { journeyId },
    } as never);

  const openNewExpense = () => {
    if (!expenseJourneyId || accountGeneration !== getAccountGeneration() ||
        !owningNavigation.isFocused()) return;
    router.push({
      pathname: "/expenses/new",
      params: { journeyId: expenseJourneyId },
    });
  };

  const [openSettlementPdf, setOpenSettlementPdf] = useState<(() => void) | null>(null);
  const registerSettlementPdf = useCallback((open: (() => void) | null) => {
    setOpenSettlementPdf(() => open);
  }, []);

  const changeMode = (nextMode: Mode) => {
    if (nextMode === "SETTLEMENT" && journey)
      setSettlementActivatedJourneyId(journey.journeyId);
    if (nextMode === "SPENDING" && journey) {
      const y = restoredScrollY(sharedCollapse.current, spendingAnchor.current.body);
      spendingAnchor.current.y = y;
      spendingScroll.current?.scrollTo({ y, animated: false });
    }
    if (nextMode === "SETTLEMENT") setModeTransitionSeq((value) => value + 1);
    if (journey) modePager.current?.setPage(nextMode === "SPENDING" ? 0 : 1);
    else setMode(nextMode);
  };

  return (
    <>
      <Stack.Screen
        options={{
          ...navigationContentFrameOptions,
          gestureEnabled: !journey,
          headerShown: true,
          headerTitle: () => (
            <NavigationContextTitle
              title={t("navigation.ledger")}
              subtitle={
                journey && modeNavHidden
                  ? mode === "SPENDING"
                    ? t("ledger.spending")
                    : t("ledger.settlement")
                  : null
              }
            />
          ),
          headerLeft: () => <GlobalMenu journeyId={journey?.journeyId} module="LEDGER" />,
        }}
      />
      <Stack.Toolbar placement="right">
        {mode === "SETTLEMENT" && openSettlementPdf ? (
          <Stack.Toolbar.Button icon="square.and.arrow.up" accessibilityLabel={t("settlementPdf.export")}
            onPress={openSettlementPdf} />
        ) : null}
        <Stack.Toolbar.Button
          hidden={Boolean(explicitTrip) && !journey}
          accessibilityLabel={
            journey
              ? t("ledger.searchExpenses")
              : journeySearchVisible
                ? t("ledger.hideJourneySearch")
                : t("ledger.searchJourneys")
          }
          icon="magnifyingglass"
          onPress={() => {
            if (journey) {
              openSearch();
              return;
            }
            if (journeySearchVisible) {
              journeySearch.current?.blur();
              setJourneyQuery("");
              setJourneySearchVisible(false);
              return;
            }
            setJourneySearchVisible(true);
            requestAnimationFrame(() => journeySearch.current?.focus());
          }}
        />
        <Stack.Toolbar.Button
          accessibilityLabel={t("ledger.addExpense")}
          hidden={!expenseJourneyId || (!scopedJourneyId && Boolean(workingTrip))}
          icon="plus"
          onPress={openNewExpense}
        />
      </Stack.Toolbar>
      <NavigationContentFrame>
        <View style={styles.page}>
          <AnimatedPagerView
            initialPage={mode === "SPENDING" ? 0 : 1}
            key={`${accountGeneration}:${journey?.journeyId ?? "no-journey"}`}
            onPageScroll={Animated.event(
              [
                {
                  nativeEvent: {
                    position: modePageProgress.position,
                    offset: modePageProgress.offset,
                  },
                },
              ],
              { useNativeDriver: true },
            )}
            onPageScrollStateChanged={(event) => {
              if (event.nativeEvent.pageScrollState !== "dragging" || !journey) return;
              if (mode === "SPENDING") {
                setSettlementActivatedJourneyId(journey.journeyId);
                setModeTransitionSeq((value) => value + 1);
              } else {
                const y = restoredScrollY(
                  sharedCollapse.current,
                  spendingAnchor.current.body,
                );
                spendingAnchor.current.y = y;
                spendingScroll.current?.scrollTo({ y, animated: false });
              }
            }}
            onPageSelected={(event) => {
              const nextMode =
                event.nativeEvent.position === 0 ? "SPENDING" : "SETTLEMENT";
              setMode(nextMode);
              setModeNavHidden(
                collapseDistance > 0 && sharedCollapse.current >= collapseDistance - 1,
              );
            }}
            overdrag={false}
            ref={modePager}
            scrollEnabled={Boolean(journey) && collapseDistance > 0 && !modeNavHidden}
            style={styles.modePager}
          >
            <View collapsable={false} style={styles.modePage}>
              <ScrollView
                contentContainerStyle={[
                  styles.content,
                  { paddingBottom: bottomShellHeight + cv.space.section },
                  journey && { paddingTop: spendingHeaderHeight + 14 },
                ]}
                bounces={false}
                contentInsetAdjustmentBehavior="never"
                directionalLockEnabled
                onScroll={(event) => {
                  const y = Math.max(0, event.nativeEvent.contentOffset.y);
                  const anchor = spendingAnchor.current;
                  const delta = y - anchor.y;
                  anchor.y = y;
                  if (
                    mode !== "SPENDING" ||
                    collapseDistance <= 0 ||
                    Math.abs(delta) < 0.5
                  )
                    return;
                  const next = advanceScrollAnchor(
                    { collapse: sharedCollapse.current, body: anchor.body },
                    delta,
                    collapseDistance,
                  );
                  anchor.body = next.body;
                  sharedCollapse.current = next.collapse;
                  settlementHeaderOffset.setValue(next.collapse);
                  setModeNavHidden(next.collapse >= collapseDistance - 1);
                }}
                ref={spendingScroll}
                scrollEventThrottle={16}
                style={styles.modePage}
              >
                {journey && !message && !loading ? null : (
                  <View style={styles.topControls}>
                    {message ? (
                      <Text
                        accessibilityLiveRegion="polite"
                        maxFontSizeMultiplier={2}
                        style={styles.message}
                      >
                        {systemMessage(message)}
                      </Text>
                    ) : null}
                    {loading ? <ActivityIndicator /> : null}
                  </View>
                )}
                {journey ? (
                  <>
                    <View style={styles.spendingSections}>
                      <View style={styles.total}>
                        <View style={[styles.totalHeader, largeText && styles.stack]}>
                          <Text
                            maxFontSizeMultiplier={2}
                            style={[styles.eyebrow, styles.totalEyebrow]}
                          >
                            {scope === "MINE"
                              ? t("ledger.youSpentHeading")
                              : t("ledger.groupSpentHeading")}
                          </Text>
                          <Segment
                            compact
                            value={scope}
                            options={["MINE", "GROUP"]}
                            onChange={(nextScope) => {
                              selectedMemberIdRef.current = null;
                              memberRequest.cancel();
                              void loadProjection(journey, nextScope);
                            }}
                          />
                        </View>
                        <MoneyText
                          variant="hero"
                          accessibilityLabel={t("ledger.amountDescription", {
                            scope:
                              scope === "MINE"
                                ? t("ledger.youSpent")
                                : t("ledger.groupSpent"),
                            estimate: projection?.estimatedCount
                              ? t("ledger.estimatePrefix")
                              : "",
                            amount: summary
                              ? formatLedgerMoney(
                                  summary.totalMinor + (projection?.estimatedMinor ?? 0),
                                  journey.settlementCurrency,
                                  journey.settlementScale,
                                )
                              : t("ledger.unavailable"),
                          })}
                          style={styles.totalValue}
                          minor={
                            summary
                              ? summary.totalMinor + (projection?.estimatedMinor ?? 0)
                              : null
                          }
                          currency={journey.settlementCurrency}
                          scale={journey.settlementScale}
                          prefix={projection?.estimatedCount ? t("ledger.estimatePrefix") : ""}
                        />
                        <Text maxFontSizeMultiplier={2} style={styles.meta}>
                          {summary?.expenseCount ?? 0} {t("ledger.valuedExpenses")}
                          {projection?.estimatedCount
                            ? t("ledger.estimatedCount", {
                                count: projection.estimatedCount,
                              })
                            : ""}
                        </Text>
                      </View>

                      <DashboardSection
                        action={t("ledger.seeAnalysis")}
                        onAction={() =>
                          router.push({
                            pathname: "/expenses/analysis",
                            params: {
                              journeyId: journey.journeyId,
                              memberId: memberId ?? "",
                              scope,
                              ...(categorySelection
                                ? { selectedMemberId: categorySelection.id }
                                : {}),
                            },
                          })
                        }
                        title={
                          scope === "GROUP"
                            ? t("ledger.byMember")
                            : t("ledger.categories")
                        }
                      >
                        {scope === "GROUP" ? (
                          <ScrollView
                            contentContainerStyle={styles.memberSelector}
                            horizontal
                            showsHorizontalScrollIndicator={false}
                            style={styles.memberScroller}
                          >
                            {spendingMemberTabs(
                              projection?.members ?? [],
                              projection?.memberSpending ?? [],
                              t("ledger.group"),
                              t("common.traveller"),
                            ).map((item) => {
                              const selected = (categorySelection?.id ?? "") === item.id;
                              return (
                                <Pressable
                                  accessibilityLabel={item.label}
                                  accessibilityRole="tab"
                                  accessibilityState={{ selected }}
                                  key={item.id || "group"}
                                  onPress={() =>
                                    void selectCategoryMember(item.id || null)
                                  }
                                  style={[
                                    styles.memberTab,
                                    selected && styles.memberTabSelected,
                                  ]}
                                >
                                  <Text
                                    numberOfLines={1}
                                    style={[
                                      styles.memberTabText,
                                      !item.expanded && styles.memberTabCompactText,
                                      selected && styles.memberTabTextSelected,
                                    ]}
                                  >
                                    {item.visibleLabel}
                                  </Text>
                                </Pressable>
                              );
                            })}
                          </ScrollView>
                        ) : null}
                        <View
                          style={scope === "GROUP" ? styles.groupCategories : undefined}
                        >
                          {displayedCategories.map((category) => {
                            const percentage = spendingPercentage(
                              category.totalMinor,
                              categorySummary?.totalMinor ?? 0,
                            );
                            return (
                              <Pressable
                                accessibilityLabel={t("ledger.categoryAmount", {
                                  category: categoryLabel(category.label),
                                  amount: formatLedgerMoney(
                                    category.totalMinor,
                                    journey.settlementCurrency,
                                    journey.settlementScale,
                                  ),
                                  percentage,
                                })}
                                accessibilityRole="button"
                                key={category.key}
                                onPress={() =>
                                  openSearch({
                                    authoritative: "1",
                                    category: category.key,
                                    ...(categorySelection
                                      ? { selectedMemberId: categorySelection.id }
                                      : {}),
                                    origin: `Category: ${categoryLabel(category.label)}`,
                                  })
                                }
                                style={styles.categoryRow}
                              >
                                <View
                                  style={[
                                    styles.categoryHeading,
                                    largeText && styles.stack,
                                  ]}
                                >
                                  <Text
                                    maxFontSizeMultiplier={2}
                                    numberOfLines={2}
                                    style={styles.rowTitle}
                                  >
                                    {categoryLabel(category.label)}
                                  </Text>
                                  <Text
                                    adjustsFontSizeToFit
                                    maxFontSizeMultiplier={1.35}
                                    minimumFontScale={0.7}
                                    numberOfLines={1}
                                    style={styles.categoryAmount}
                                  >
                                    <MoneyText
                                      accessible={false}
                                      style={styles.categoryAmount}
                                      minor={category.totalMinor}
                                      currency={journey.settlementCurrency}
                                      scale={journey.settlementScale}
                                    />
                                    <Text style={styles.categoryPercentage}>
                                      {` · ${percentage}%`}
                                    </Text>
                                  </Text>
                                </View>
                                <View style={styles.categoryTrack}>
                                  <View
                                    style={[
                                      styles.categoryFill,
                                      { width: `${percentage}%` },
                                    ]}
                                  />
                                </View>
                              </Pressable>
                            );
                          })}
                          {displayedCategories.length === 0 ? (
                            <Text style={styles.empty}>{t("ledger.noCategories")}</Text>
                          ) : null}
                        </View>
                        {scope === "GROUP" ? (
                          <View style={styles.categoryTotal}>
                            <Text style={styles.categoryTotalLabel}>
                              {categorySelection
                                ? t("ledger.totalSpending")
                                : t("ledger.totalGroupSpending")}
                            </Text>
                            <MoneyText
                              style={styles.categoryTotalAmount}
                              variant="standard"
                              minor={categorySummary?.totalMinor ?? 0}
                              currency={journey.settlementCurrency}
                              scale={journey.settlementScale}
                            />
                          </View>
                        ) : null}
                      </DashboardSection>

                      <Pressable
                        accessibilityRole="button"
                        onPress={() => changeMode("SETTLEMENT")}
                        style={styles.snapshot}
                      >
                        <View style={styles.grow}>
                          <Text maxFontSizeMultiplier={2} style={styles.eyebrow}>
                            {t("ledger.settlementHeading")}
                          </Text>
                          {!settlement ? (
                            <Text accessibilityLiveRegion="polite" style={styles.snapshotTitle}>
                              {t("common.loading")}
                            </Text>
                          ) : settlement.kind === "FINAL" ? (
                            <>
                              <Text
                                maxFontSizeMultiplier={2}
                                style={styles.snapshotTitle}
                              >
                                {settlement.positionMinor === null
                                  ? t("ledger.balanceUnavailable")
                                  : settlementPositionLabel(settlement.positionMinor)}
                              </Text>
                              {settlement.positionMinor !== null ? (
                                <MoneyText
                                  maxFontSizeMultiplier={2}
                                  style={styles.snapshotAmount}
                                  variant="standard"
                                  minor={Math.abs(settlement.positionMinor)}
                                  currency={settlement.currency}
                                  scale={settlement.scale}
                                />
                              ) : null}
                              <Text maxFontSizeMultiplier={2} style={styles.meta}>
                                {settlement.positionMinor === null
                                  ? t("ledger.openSettlement")
                                  : settlement.needsUpdate
                                    ? t("ledger.updateRequired")
                                    : t("ledger.savedCalculation")}
                              </Text>
                            </>
                          ) : (
                            <>
                              <Text
                                maxFontSizeMultiplier={2}
                                style={styles.snapshotTitle}
                              >
                                {t("ledger.settlementPreview")}
                              </Text>
                              <Text maxFontSizeMultiplier={2} style={styles.meta}>
                                {t("ledger.checkReadiness")}
                              </Text>
                            </>
                          )}
                        </View>
                        <AppIcon color={colors.accent} name="chevron.right" size={16} />
                      </Pressable>

                      {projection?.reviewCount ? (
                        <Pressable
                          accessibilityLabel={t("ledger.reviewCount", {
                            count: projection.reviewCount,
                          })}
                          accessibilityRole="button"
                          onPress={() =>
                            router.push({
                              pathname: "/expenses/review",
                              params: {
                                journeyId: journey.journeyId,
                                journeyTitle: journey.title,
                              },
                            })
                          }
                          style={styles.attention}
                        >
                          <View style={styles.grow}>
                            <Text maxFontSizeMultiplier={2} style={styles.attentionTitle}>
                              {t("ledger.needsAttention")}
                            </Text>
                            <Text maxFontSizeMultiplier={2} style={styles.attentionMeta}>
                              {t("ledger.attentionCount", {
                                count: projection.reviewCount,
                              })}
                            </Text>
                            <Text maxFontSizeMultiplier={2} style={styles.reviewLink}>
                              {t("common.review")}
                              {t("settlement.reviewItems", {
                                count: projection.reviewCount,
                              })}
                            </Text>
                          </View>
                        </Pressable>
                      ) : null}

                      <ExpenseConflictList
                        journeyId={journey.journeyId}
                        title={t("ledger.attentionReview")}
                      />

                      <DashboardSection
                        action={t("ledger.seeAll")}
                        onAction={() => openSearch({ origin: t("extra.copy15") })}
                        title={t("ledger.recentExpenses")}
                      >
                        {expenses.map((expense) => {
                          const attention = ledgerExpenseAttention(expense, scope);
                          const amounts = expenseAmountPresentation(
                            expense,
                            scope,
                            projection?.estimateComponents.get(expense.id) ?? null,
                          );
                          return (
                            <Pressable
                              accessibilityLabel={t("ledger.expenseDescription", {
                                title: expense.title,
                                amount: amounts.primary,
                                total: amounts.total ? `, ${amounts.total}` : "",
                                original: amounts.original ? `, ${amounts.original}` : "",
                                split: amounts.splitLabel
                                  ? t("ledger.splitDescription")
                                  : "",
                                receipt: expense.hasReceipt
                                  ? t("ledger.receiptDescription")
                                  : "",
                                attention: attention ? `, ${attention}` : "",
                              })}
                              accessibilityRole="button"
                              key={expense.id}
                              onPress={() =>
                                router.push(`/expenses/expense/${expense.id}`)
                              }
                              style={[styles.row, largeText && styles.stack]}
                            >
                              <View style={styles.categoryIcon}>
                                <AppIcon
                                  color={colors.accent}
                                  name={categoryIcon(expense.category)}
                                  size={18}
                                />
                              </View>
                              <View style={styles.grow}>
                                <View style={styles.rowTitleLine}>
                                  <Text
                                    maxFontSizeMultiplier={2}
                                    numberOfLines={2}
                                    style={styles.rowTitle}
                                  >
                                    {expense.title}
                                  </Text>
                                  {expense.hasReceipt ? (
                                    <AppIcon
                                      color={colors.textSecondary}
                                      name="paperclip"
                                      size={14}
                                    />
                                  ) : null}
                                </View>
                                <View style={styles.rowMetaLine}>
                                  <Text maxFontSizeMultiplier={2} style={styles.meta}>
                                    {formatLedgerDate(expense.occurredAt)}
                                    {amounts.total ? ` · ${amounts.total}` : ""}
                                  </Text>
                                  {amounts.splitLabel ? (
                                    <View style={styles.splitTag}>
                                      <Text
                                        maxFontSizeMultiplier={2}
                                        style={styles.splitTagText}
                                      >
                                        {amounts.splitLabel}
                                      </Text>
                                    </View>
                                  ) : null}
                                </View>
                                {attention ? (
                                  <Text maxFontSizeMultiplier={2} style={styles.warning}>
                                    {attention}
                                  </Text>
                                ) : null}
                              </View>
                              <View
                                style={[
                                  styles.amountColumn,
                                  largeText && styles.largeRowAmount,
                                ]}
                              >
                                <MoneyText
                                  style={styles.rowAmount}
                                  minor={
                                    (scope === "MINE"
                                      ? expense.componentMinor
                                      : expense.settlementMinor) ??
                                    projection?.estimateComponents.get(expense.id) ??
                                    null
                                  }
                                  currency={expense.settlementCurrency}
                                  scale={expense.settlementScale}
                                  prefix={
                                    (scope === "MINE"
                                      ? expense.componentMinor
                                      : expense.settlementMinor) === null &&
                                    projection?.estimateComponents.has(expense.id)
                                      ? t("ledger.estimatePrefix")
                                      : ""
                                  }
                                />
                                {amounts.original ? (
                                  <MoneyText
                                    variant="compact"
                                    style={styles.amountMeta}
                                    minor={
                                      scope === "MINE"
                                        ? expense.originalComponentMinor
                                        : expense.originalMinor
                                    }
                                    currency={expense.originalCurrency}
                                    scale={expense.originalScale}
                                  />
                                ) : null}
                              </View>
                            </Pressable>
                          );
                        })}
                        {expenses.length === 0 ? (
                          <View style={styles.emptyState}>
                            <Text maxFontSizeMultiplier={2} style={styles.empty}>
                              {t("ledger.noExpenses")}
                            </Text>
                          </View>
                        ) : null}
                        {recentExpenses.length > recentExpenseLimit ? (
                          <Pressable
                            accessibilityRole="button"
                            onPress={() => openSearch({ origin: t("extra.copy15") })}
                            style={styles.viewMore}
                          >
                            <Text maxFontSizeMultiplier={2} style={styles.link}>
                              {t("ledger.viewMore")}
                            </Text>
                            <AppIcon
                              color={colors.accent}
                              name="chevron.right"
                              size={15}
                            />
                          </Pressable>
                        ) : null}
                      </DashboardSection>
                    </View>
                  </>
                ) : !explicitTrip ? (
                  <View style={styles.destinationList}>
                    <Pressable
                      accessibilityLabel={t("ledger.allJourneys")}
                      accessibilityRole="button"
                      onPress={() => router.push("/expenses/all-journeys")}
                      style={styles.myLedgerRow}
                    >
                      <View style={styles.destinationIcon}>
                        <AppIcon
                          color={colors.accent}
                          name="list.bullet.rectangle"
                          size={20}
                        />
                      </View>
                      <View style={styles.grow}>
                        <Text maxFontSizeMultiplier={2} style={styles.destinationTitle}>
                          {t("navigation.myLedger")}
                        </Text>
                        <Text maxFontSizeMultiplier={2} style={styles.meta}>
                          {t("ledger.acrossJourneys")}
                        </Text>
                      </View>
                      <AppIcon
                        color={colors.textSecondary}
                        name="chevron.right"
                        size={15}
                      />
                    </Pressable>
                    {journeySearchVisible ? (
                      <TextInput
                        accessibilityLabel={t("ledger.searchJourneys")}
                        autoCapitalize="none"
                        autoCorrect={false}
                        onChangeText={setJourneyQuery}
                        placeholder={t("ledger.searchJourneys")}
                        ref={journeySearch}
                        returnKeyType="search"
                        style={styles.landingSearch}
                        value={journeyQuery}
                      />
                    ) : null}
                    {journeySections.map((section) => (
                      <View key={section.title} style={styles.sectionBlock}>
                        <Text
                          accessibilityRole="header"
                          style={styles.journeySectionTitle}
                        >
                          {t(journeyPickerSectionLabels[section.title])}
                        </Text>
                        <View style={styles.surface}>
                          {section.data.map((item) => (
                            <JourneyRow
                              item={item}
                              key={item.journeyId}
                              onPress={() => openJourneyLedger(item.journeyId)}
                            />
                          ))}
                        </View>
                      </View>
                    ))}
                    {!loading && journeySections.length === 0 ? (
                      <Text style={styles.empty}>
                        {journeyQuery
                          ? t("ledger.noMatchingJourneys")
                          : t("ledger.noJourneys")}
                      </Text>
                    ) : null}
                  </View>
                ) : null}
                {debugMode ? (
                  <View style={styles.debugSection}>
                    <Text accessibilityRole="header" style={styles.debugTitle}>
                      {t("ledger.debug")}
                    </Text>
                    <View style={styles.debugSurface}>
                      <DebugRow
                        label={t("ledger.settlementLoads")}
                        value={`controller ${settlementLoadMetrics.controller} · pull ${settlementLoadMetrics.ledgerPull} · preview ${settlementLoadMetrics.serverPreview} · sections ${settlementLoadMetrics.sections} · review ${settlementLoadMetrics.personalReview}`}
                      />
                      <DebugRow
                        label={t("ledger.network")}
                        value={
                          network.isConnected === false ||
                          network.isInternetReachable === false
                            ? "Offline"
                            : network.isConnected === true
                              ? "Online"
                              : "Checking"
                        }
                      />
                      <DebugRow
                        attention={
                          syncStatus === "OFFLINE" ||
                          syncStatus === "SYNC_FAILED" ||
                          syncStatus === "CHANGES_WAITING"
                        }
                        label={t("ledger.sync")}
                        value={
                          syncStatus ? t(syncStatusCopy[syncStatus]) : t("common.loading")
                        }
                      />
                      {readLastApiFailure() ? (
                        <DebugRow
                          label={t("ledger.apiFailure")}
                          value={`${readLastApiFailure()!.method} ${readLastApiFailure()!.route} · ${readLastApiFailure()!.code ?? readLastApiFailure()!.kind} · ${readLastApiFailure()!.at}`}
                        />
                      ) : null}
                      <DebugRow
                        label={t("ledger.environment")}
                        value={
                          process.env.EXPO_PUBLIC_OTR_SYNC_TRANSPORT === "dev"
                            ? "Development"
                            : "Local"
                        }
                      />
                      {journey ? (
                        <DebugRow label={t("ledger.journey")} value={journey.title} />
                      ) : null}
                    </View>
                  </View>
                ) : null}
              </ScrollView>
              {journey ? (
                <Animated.View
                  onLayout={(event) =>
                    setSpendingHeaderHeight(event.nativeEvent.layout.height)
                  }
                  style={[
                    styles.settlementHeader,
                    {
                      transform: [
                        { translateY: Animated.multiply(settlementHeaderOffset, -1) },
                      ],
                    },
                  ]}
                >
                  <View style={styles.stickyContext}>
                    <Pressable
                      accessibilityHint={t("ledger.chooseJourney")}
                      accessibilityLabel={`${journey.title}, ${formatLedgerDateRange(journey.startDate, journey.endDate)}`}
                      accessibilityRole="button"
                      onPress={openJourneyPicker}
                      style={styles.context}
                    >
                      <View style={styles.tripBadge}>
                        <UiText style={styles.tripBadgeText}>
                          {t("ledger.tripHeading")}
                        </UiText>
                      </View>
                      <UiText
                        maxFontSizeMultiplier={2}
                        numberOfLines={1}
                        style={styles.contextTitle}
                      >
                        {journey.title}
                      </UiText>
                      <AppIcon
                        color={colors.textSecondary}
                        name="chevron.right"
                        size={15}
                      />
                    </Pressable>
                    {syncNotice}
                  </View>
                  <View style={styles.settlementModeNav}>
                    <Segment
                      value={mode}
                      options={["SPENDING", "SETTLEMENT"]}
                      onChange={changeMode}
                      progress={modePageProgress}
                    />
                  </View>
                </Animated.View>
              ) : null}
            </View>
            <View collapsable={false} style={styles.modePage}>
              {journey &&
              (mode === "SETTLEMENT" ||
                settlementActivatedJourneyId === journey.journeyId) ? (
                <View
                  key={`${accountGeneration}:${journey.journeyId}`}
                  onLayout={(event) =>
                    setSettlementViewportHeight(event.nativeEvent.layout.height)
                  }
                  style={[styles.settlementShell, { marginBottom: bottomShellHeight }]}
                >
                  <SettlementReadinessScreen
                    activeSection={settlementSection}
                    collapseDistance={collapseDistance}
                    debugMode={debugMode}
                    embedded
                    headerHeight={settlementHeaderHeight}
                    journeyId={journey.journeyId}
                    journeyTitle={journey.title}
                    ledgerChangeSeq={ledgerChangeSeq}
                    modeTransitionSeq={modeTransitionSeq}
                    onCollapseChange={(collapsed) => {
                      if (mode === "SETTLEMENT") setModeNavHidden(collapsed);
                    }}
                    onSectionChange={setSettlementSection}
                    onPdfExportChange={registerSettlementPdf}
                    pdfEnabled={mode === "SETTLEMENT"}
                    pageProgress={settlementPageProgress}
                    sharedHeaderOffset={settlementHeaderOffset}
                    sharedCollapseRef={sharedCollapse}
                    showNavigation={false}
                    viewportHeight={settlementViewportHeight}
                  />
                  <Animated.View
                    onLayout={(event) =>
                      setSettlementHeaderHeight(event.nativeEvent.layout.height)
                    }
                    style={[
                      styles.settlementHeader,
                      {
                        transform: [
                          {
                            translateY: Animated.multiply(settlementHeaderOffset, -1),
                          },
                        ],
                      },
                    ]}
                  >
                    <View style={styles.stickyContext}>
                      <Pressable
                        accessibilityLabel={`${journey.title}, ${formatLedgerDateRange(journey.startDate, journey.endDate)}`}
                        accessibilityRole="button"
                        onPress={openJourneyPicker}
                        style={styles.context}
                      >
                        <View style={styles.tripBadge}>
                          <UiText style={styles.tripBadgeText}>
                            {t("ledger.tripHeading")}
                          </UiText>
                        </View>
                        <UiText
                          maxFontSizeMultiplier={2}
                          numberOfLines={1}
                          style={styles.contextTitle}
                        >
                          {journey.title}
                        </UiText>
                        <AppIcon
                          color={colors.textSecondary}
                          name="chevron.right"
                          size={15}
                        />
                      </Pressable>
                      {syncNotice}
                    </View>
                    <View style={styles.settlementModeNav}>
                      <Segment
                        value={mode}
                        options={["SPENDING", "SETTLEMENT"]}
                        onChange={changeMode}
                        progress={modePageProgress}
                      />
                    </View>
                    <View>
                      <SettlementSectionTabs
                        active={settlementSection}
                        onChange={setSettlementSection}
                        progress={settlementPageProgress}
                      />
                    </View>
                  </Animated.View>
                </View>
              ) : null}
            </View>
          </AnimatedPagerView>
        </View>
      </NavigationContentFrame>

      <Modal
        allowSwipeDismissal
        animationType="slide"
        onRequestClose={() => setJourneyPickerOpen(false)}
        presentationStyle="pageSheet"
        visible={journeyPickerOpen && (!explicitTrip || Boolean(journey))}
      >
        <View style={styles.picker}>
          <SheetHeader
            leftLabel={t("common.cancel")}
            onLeft={() => setJourneyPickerOpen(false)}
            onRight={() => {
              setJourneyPickerOpen(false);
              router.push("/expenses/all-journeys");
            }}
            rightLabel={t("navigation.myLedger")}
            title={t("ledger.chooseJourneyTitle")}
            wrapActions
          />
          <LedgerJourneyPickerFields
            query={journeyQuery}
            onQuery={setJourneyQuery}
            sections={journeySections}
            selectedJourney={journey?.journeyId ?? null}
            selectingJourneyId={selectingJourneyId}
            onChoose={item => { void chooseJourney(item); }}
          />
        </View>
      </Modal>
    </>
  );
}

export function LedgerJourneyPickerFields({
  query, onQuery, sections, selectedJourney, selectingJourneyId, onChoose, hosted = false, disabled = false,
}: {
  query: string;
  onQuery(query: string): void;
  sections: ReturnType<typeof journeyPickerSections>;
  selectedJourney: string | null;
  selectingJourneyId: string | null;
  onChoose(item: LedgerJourneyContext): void;
  hosted?: boolean;
  disabled?: boolean;
}) {
  useUiLocale();
  const styles = useThemedStyles(createStyles);
  const dismissal = useSheetScrollDismissal(hosted);
  return (
    <View style={styles.picker}>
      <TripPickerSearch label={t("ledger.searchJourneys")} value={query} onChangeText={onQuery} />
      <SectionList
        {...dismissal}
        automaticallyAdjustKeyboardInsets={hosted}
        contentContainerStyle={styles.pickerList}
        sections={sections}
        keyExtractor={(item) => item.journeyId}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          <Text style={styles.empty}>{t("ledger.noMatchingJourneys")}</Text>
        }
        renderSectionHeader={({ section }) => (
          <TripPickerSectionTitle>
            {t(journeyPickerSectionLabels[section.title])}
          </TripPickerSectionTitle>
        )}
        renderItem={({ item }) => {
          const selected = item.journeyId === selectedJourney;
          const selecting = item.journeyId === selectingJourneyId;
          return (
            <JourneyRow
              busy={selecting}
              disabled={disabled || selectingJourneyId !== null}
              item={item}
              onPress={() => onChoose(item)}
              selected={selected}
            />
          );
        }}
        stickySectionHeadersEnabled={false}
      />
    </View>
  );
}

const journeyPickerSectionLabels = {
  Active: "ledger.active",
  Upcoming: "ledger.upcoming",
  Past: "ledger.past",
  Undated: "myTrips.undated",
} as const;

function JourneyRow({
  busy = false,
  disabled = false,
  item,
  onPress,
  selected = false,
}: {
  busy?: boolean;
  disabled?: boolean;
  item: ReturnType<typeof journeyPickerSections>[number]["data"][number];
  onPress: () => void;
  selected?: boolean;
}) {
  useUiLocale();
  const styles = useThemedStyles(createStyles);
  const colors = useUiTheme();
  const dates = formatLedgerDateRange(item.startDate, item.endDate);
  const description = { title: item.title, dates, count: item.memberCount };
  const status = item.status === "UNDATED" ? null : item.status;
  const statusKey = status === "ACTIVE" ? "ledger.active"
    : status === "UPCOMING" ? "ledger.upcoming" : "ledger.past";
  const accessibilityLabel = status
    ? t("ledger.journeyDescription", {
        ...description,
        status: t(statusKey),
        selected: selected ? t("ledger.selectedDescription") : "",
      })
    : t("ledger.undatedJourneyDescription", description);
  return (
    <TripChoiceRow
      title={item.title}
      accessibilityLabel={accessibilityLabel}
      selected={selected}
      busy={busy}
      disabled={disabled}
      onPress={onPress}
      status={status ? <JourneyStatusTag status={status} /> : undefined}
    >
      <View style={styles.journeyMetaLine}>
        <Text maxFontSizeMultiplier={2} style={styles.meta}>
          {dates}
        </Text>
        <AppIcon color={colors.textSecondary} name="person.2.fill" size={12} />
        <Text maxFontSizeMultiplier={2} style={styles.meta}>
          {item.memberCount}
        </Text>
      </View>
    </TripChoiceRow>
  );
}

function JourneyStatusTag({ status }: { status: "ACTIVE" | "UPCOMING" | "PAST" }) {
  useUiLocale();
  const key = status === "ACTIVE" ? "active" : status === "UPCOMING" ? "upcoming" : "past";
  return <TripPickerStatus status={key} label={t(`ledger.${key}`)} />;
}

function DebugRow({
  attention,
  label,
  value,
}: {
  attention?: boolean;
  label: string;
  value: string;
}) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.debugRow}>
      <Text style={styles.debugLabel}>{label}</Text>
      <Text style={[styles.debugValue, attention && styles.debugAttention]}>{value}</Text>
    </View>
  );
}

function DashboardSection({
  action,
  children,
  onAction,
  title,
}: {
  action: string;
  children: React.ReactNode;
  onAction: () => void;
  title: string;
}) {
  const styles = useThemedStyles(createStyles);
  const largeText = useWindowDimensions().fontScale > 1.5;
  return (
    <View style={styles.sectionBlock}>
      <View style={[styles.sectionHeader, largeText && styles.stack]}>
        <Text accessibilityRole="header" maxFontSizeMultiplier={2} style={styles.section}>
          {title}
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={onAction}
          style={styles.sectionAction}
        >
          <Text maxFontSizeMultiplier={2} style={styles.link}>
            {action}
          </Text>
        </Pressable>
      </View>
      <View style={styles.surface}>{children}</View>
    </View>
  );
}

function Segment<T extends string>({
  compact,
  value,
  options,
  onChange,
  progress,
}: {
  compact?: boolean;
  value: T;
  options: T[];
  onChange: (value: T) => void;
  progress?: { position: Animated.Value; offset: Animated.Value };
}) {
  useUiLocale();
  const colors = useUiTheme();
  const styles = useThemedStyles(createStyles);
  const segment = segmentedControlTokens(colors);
  const largeText = useWindowDimensions().fontScale > 1.5;
  const page =
    progress && !largeText ? Animated.add(progress.position, progress.offset) : null;
  return (
    <View
      accessibilityRole="tablist"
      style={[
        styles.segment,
        compact && styles.compactSegment,
        largeText && styles.segmentLarge,
      ]}
    >
      {options.map((option, index) => (
        <Pressable
          accessibilityRole="tab"
          accessibilityState={{ selected: value === option }}
          key={option}
          onPress={() => onChange(option)}
          style={[
            styles.segmentItem,
            compact && styles.compactSegmentItem,
            !page && value === option && styles.segmentSelected,
          ]}
        >
          {page ? (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.segmentSelectedOverlay,
                {
                  opacity: Animated.subtract(page, index).interpolate({
                    inputRange: [-1, 0, 1],
                    outputRange: [0, 1, 0],
                    extrapolate: "clamp",
                  }),
                },
              ]}
            />
          ) : null}
          <View style={styles.segmentLabel}>
            <Animated.Text
              adjustsFontSizeToFit
              maxFontSizeMultiplier={1.35}
              minimumFontScale={0.75}
              numberOfLines={1}
              style={[
                styles.segmentText,
                !page && value === option && styles.segmentTextSelected,
                page && {
                  color: page.interpolate({
                    inputRange: [index - 1, index, index + 1],
                    outputRange: [segment.label, segment.selectedLabel, segment.label],
                    extrapolate: "clamp",
                  }),
                },
              ]}
            >
              {option === "MINE"
                ? t("ledger.mine")
                : option === "GROUP"
                  ? t("ledger.group")
                  : option === "SPENDING"
                    ? t("ledger.spending")
                    : t("ledger.settlement")}
            </Animated.Text>
          </View>
        </Pressable>
      ))}
    </View>
  );
}

const createStyles = (colors: UiColors) => {
  const segment = segmentedControlTokens(colors);
  return StyleSheet.create({
    page: { backgroundColor: colors.background, flex: 1 },
    modePager: { flex: 1 },
    modePage: { flex: 1 },
    hiddenPage: { display: "none" },
    content: {
      backgroundColor: colors.background,
      flexGrow: 1,
      gap: cv.space.section,
      padding: cv.space.page,
      paddingTop: 14,
    },
    destinationIcon: {
      alignItems: "center",
      backgroundColor: colors.selected,
      borderRadius: 18,
      height: 36,
      justifyContent: "center",
      width: 36,
    },
    destinationList: { gap: 14 },
    destinationTitle: { color: colors.textPrimary, fontSize: 17, fontWeight: "700" },
    stickyContext: {
      backgroundColor: colors.groupedBackground,
      paddingHorizontal: 16,
    },
    syncNotice: { ...cv.type.meta, color: colors.textSecondary, paddingBottom: 8 },
    topControls: { gap: 14 },
    settlementShell: { flex: 1 },
    settlementHeader: {
      left: 0,
      position: "absolute",
      right: 0,
      top: 0,
      zIndex: 2,
    },
    settlementModeNav: { backgroundColor: colors.background, padding: 16 },
    disabled: { opacity: 0.35 },
    context: {
      alignItems: "center",
      flexDirection: "row",
      gap: 8,
      minHeight: 48,
      paddingVertical: 10,
    },
    contextTitle: { color: colors.textPrimary, flex: 1, fontSize: 15, fontWeight: "700" },
    tripBadge: {
      borderColor: colors.disabled,
      borderRadius: 4,
      borderWidth: StyleSheet.hairlineWidth,
      paddingHorizontal: 5,
      paddingVertical: 2,
    },
    tripBadgeText: { color: colors.textSecondary, fontSize: 10, fontWeight: "800" },
    meta: { color: colors.textSecondary, fontSize: 13 },
    message: { color: colors.warning, fontSize: 14 },
    segment: {
      backgroundColor: segment.trackSurface,
      borderRadius: 9,
      flexDirection: "row",
      padding: 2,
    },
    segmentLarge: { alignSelf: "stretch", flexDirection: "column" },
    compactSegment: { alignSelf: "flex-start", minWidth: 146 },
    segmentItem: {
      alignItems: "center",
      borderRadius: 7,
      flex: 1,
      justifyContent: "center",
      minHeight: 44,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    compactSegmentItem: { minHeight: 44, paddingHorizontal: 10, paddingVertical: 5 },
    segmentSelected: { backgroundColor: segment.selectedSurface },
    segmentSelectedOverlay: {
      backgroundColor: segment.selectedSurface,
      borderRadius: 7,
      bottom: 0,
      left: 0,
      position: "absolute",
      right: 0,
      top: 0,
    },
    segmentLabel: { alignSelf: "stretch" },
    segmentText: { color: segment.label, fontWeight: "600", textAlign: "center" },
    segmentTextOverlay: {
      bottom: 0,
      color: segment.selectedLabel,
      left: 0,
      position: "absolute",
      right: 0,
      top: 0,
    },
    segmentTextSelected: { color: segment.selectedLabel },
    total: { backgroundColor: colors.surface, borderRadius: cv.radius.hero, padding: 18 },
    totalHeader: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
    },
    eyebrow: { color: colors.textSecondary, fontSize: 12, fontWeight: "700" },
    totalEyebrow: { color: colors.accent, ...cv.type.eyebrow },
    totalValue: {
      marginVertical: 6,
    },
    sectionBlock: { gap: cv.space.heading, width: "100%" },
    spendingSections: { gap: cv.space.section },
    sectionHeader: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
      minHeight: 32,
    },
    section: { color: colors.textPrimary, ...cv.type.section },
    sectionAction: { justifyContent: "center", minHeight: 44, paddingLeft: 16 },
    link: { color: colors.accent, ...cv.type.action },
    landingSearch: {
      backgroundColor: colors.separator,
      borderRadius: 10,
      color: colors.textPrimary,
      fontSize: 16,
      minHeight: 44,
      paddingHorizontal: 12,
    },
    surface: {
      backgroundColor: colors.surface,
      borderRadius: cv.radius.card,
      overflow: "hidden",
    },
    memberScroller: { flexGrow: 0, width: "100%" },
    memberSelector: { gap: 8, paddingHorizontal: 14, paddingVertical: 12 },
    memberTab: {
      backgroundColor: colors.groupedBackground,
      borderRadius: 16,
      justifyContent: "center",
      minHeight: 38,
      paddingHorizontal: 14,
    },
    memberTabSelected: { backgroundColor: colors.selected },
    memberTabText: {
      color: colors.textSecondary,
      fontSize: 13,
      fontWeight: "600",
    },
    memberTabCompactText: { maxWidth: 100 },
    memberTabTextSelected: { color: colors.accent, fontWeight: "700" },
    groupCategories: { minHeight: 290 },
    categoryTotal: {
      alignItems: "center",
      borderTopColor: colors.separator,
      borderTopWidth: StyleSheet.hairlineWidth,
      flexDirection: "row",
      justifyContent: "space-between",
      minHeight: 50,
      paddingHorizontal: 14,
    },
    categoryTotalLabel: { color: colors.textTertiary, fontSize: 14, fontWeight: "600" },
    categoryTotalAmount: { color: colors.textPrimary, fontSize: 14, fontWeight: "700" },
    categoryRow: {
      borderBottomColor: colors.separator,
      borderBottomWidth: StyleSheet.hairlineWidth,
      gap: 7,
      minHeight: 58,
      paddingHorizontal: 14,
      paddingVertical: 10,
    },
    categoryHeading: {
      alignItems: "center",
      flexDirection: "row",
      gap: 10,
      justifyContent: "space-between",
    },
    categoryAmount: { color: colors.textPrimary, ...cv.type.rowAmount },
    categoryPercentage: { color: colors.textSecondary, ...cv.type.percent },
    categoryTrack: {
      backgroundColor: colors.separator,
      borderRadius: 2,
      height: 4,
      overflow: "hidden",
    },
    categoryFill: { backgroundColor: colors.accent, borderRadius: 2, height: 4 },
    snapshot: {
      alignItems: "center",
      backgroundColor: colors.surface,
      borderRadius: cv.radius.card,
      flexDirection: "row",
      gap: 12,
      minHeight: 96,
      padding: 16,
    },
    snapshotTitle: {
      color: colors.textPrimary,
      fontSize: 19,
      fontWeight: "600",
      marginTop: 4,
    },
    snapshotAmount: {
      color: colors.textPrimary,
      ...cv.type.metric,
      marginVertical: 2,
    },
    attention: {
      alignItems: "center",
      backgroundColor: colors.warningSurface,
      borderRadius: cv.radius.card,
      flexDirection: "row",
      gap: 6,
      minHeight: 64,
      padding: 14,
    },
    attentionTitle: { color: colors.warning, fontSize: 16, fontWeight: "700" },
    attentionMeta: {
      color: colors.textTertiary,
      fontSize: 15,
      lineHeight: 22,
      marginTop: 2,
    },
    reviewLink: { color: colors.accent, ...cv.type.action, marginTop: 4 },
    row: {
      alignItems: "center",
      borderBottomColor: colors.separator,
      borderBottomWidth: StyleSheet.hairlineWidth,
      flexDirection: "row",
      gap: 10,
      minHeight: 72,
      padding: cv.space.row,
    },
    rowTitleLine: { alignItems: "center", flexDirection: "row", gap: 6 },
    rowMetaLine: {
      alignItems: "center",
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 5,
      marginTop: 1,
    },
    grow: { flex: 1 },
    rowTitle: { color: colors.textPrimary, flexShrink: 1, ...cv.type.row },
    rowAmount: { color: colors.textPrimary, ...cv.type.rowAmount, textAlign: "right" },
    largeRowAmount: { alignSelf: "flex-start" },
    categoryIcon: {
      alignItems: "center",
      backgroundColor: colors.selected,
      borderRadius: 17,
      height: 34,
      justifyContent: "center",
      width: 34,
    },
    amountColumn: { alignItems: "flex-end", flexShrink: 0, maxWidth: "48%" },
    amountMeta: {
      color: colors.textSecondary,
      ...cv.type.secondaryAmount,
      marginTop: 2,
      textAlign: "right",
    },
    splitTag: {
      backgroundColor: colors.groupedBackground,
      borderColor: colors.separator,
      borderRadius: 4,
      borderWidth: StyleSheet.hairlineWidth,
      paddingHorizontal: 5,
      paddingVertical: 1,
    },
    splitTagText: { color: colors.textSecondary, fontSize: 10, fontWeight: "700" },
    warning: {
      color: colors.warningIndicator,
      fontSize: 12,
      fontWeight: "700",
      marginTop: 3,
    },
    viewMore: {
      alignItems: "center",
      flexDirection: "row",
      gap: 4,
      justifyContent: "center",
      minHeight: 48,
      paddingHorizontal: 14,
    },
    emptyState: { alignItems: "center", gap: 12, padding: 20 },
    empty: { color: colors.textSecondary, padding: 20, textAlign: "center" },
    stack: { alignItems: "stretch", flexDirection: "column" },
    primary: {
      alignItems: "center",
      backgroundColor: colors.accent,
      borderRadius: 10,
      justifyContent: "center",
      minHeight: 50,
      paddingHorizontal: 18,
      paddingVertical: 12,
    },
    primaryText: { color: colors.onAccent, fontSize: 16, fontWeight: "700" },
    debugSection: { gap: 6, marginTop: 14 },
    debugTitle: { color: colors.textSecondary, fontSize: 13, fontWeight: "700" },
    debugSurface: {
      backgroundColor: colors.groupedBackground,
      borderRadius: 10,
      paddingHorizontal: 12,
    },
    debugRow: {
      alignItems: "center",
      borderBottomColor: colors.separator,
      borderBottomWidth: StyleSheet.hairlineWidth,
      flexDirection: "row",
      gap: 12,
      justifyContent: "space-between",
      minHeight: 38,
    },
    debugLabel: { color: colors.textSecondary, fontSize: 12 },
    debugValue: { color: colors.textTertiary, flex: 1, fontSize: 12, textAlign: "right" },
    debugAttention: { color: colors.warning },
    myLedgerRow: {
      alignItems: "center",
      backgroundColor: colors.surface,
      borderRadius: 12,
      flexDirection: "row",
      gap: 12,
      minHeight: 72,
      padding: 14,
    },
    picker: { backgroundColor: colors.background, flex: 1 },
    pickerList: { padding: 16, paddingBottom: 40 },
    journeySectionTitle: {
      backgroundColor: colors.background,
      color: colors.textSecondary,
      fontSize: 12,
      fontWeight: "800",
      paddingBottom: 7,
      paddingTop: 12,
      textTransform: "uppercase",
    },
    journeyMetaLine: {
      alignItems: "center",
      flexDirection: "row",
      gap: 5,
      marginTop: 4,
    },

  });
};
