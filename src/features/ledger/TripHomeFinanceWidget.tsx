import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { router, useFocusEffect, type Href } from "expo-router";
import { assertAccountRequestGeneration } from "@/data/auth/accountRequestContext";
import {
  getAccountGeneration,
  subscribeAccountGeneration,
} from "@/data/auth/accountGeneration";
import {
  readTripHomeLedgerRepository,
  type TripHomeLedgerSnapshot,
} from "@/data/repositories/tripHomeLedgerRepository";
import { subscribeLedgerOperationalSyncCompletion } from "@/data/operations/ledgerActivity";
import type { TripHomeWidgetSignal } from "@/features/trip/tripHomeWidgetOrder";
import type { TripHomeWidget } from "@/features/trip/TripHomeWidgetHost";
import { TripHomeWidgetActions } from "@/features/trip/TripHomeWidgetActions";
import { AppIcon } from "@/components/AppIcon";
import { UiButton, UiText } from "@/ui/controls";
import { categoryLabel } from "@/ui/domainLabels";
import { formatUiDate, formatUiPercent, t } from "@/ui/locale";
import type { UiColors } from "@/ui/palette";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import { useUiLocale } from "@/ui/useUiLocale";
import { visual } from "@/ui/visual";
import { createLatestRequest } from "./latestRequest";
import { MoneyText } from "./MoneyText";
import { formatExpenseCount } from "./searchFilters";
import {
  readSharedSettlementProjection,
  readSavedSettlementProjection,
  type SettlementSummaryProjection,
} from "./settlementSummaryProjection";

type Lifecycle = "Upcoming" | "Active" | "Past" | "Undated";
export type TripHomeFinanceData = TripHomeLedgerSnapshot & {
  settlement: SettlementSummaryProjection | null;
};

export function financeDataForHome(
  snapshot: TripHomeLedgerSnapshot,
  lifecycle: Lifecycle,
): TripHomeFinanceData | null {
  const shared =
    lifecycle === "Past"
      ? readSharedSettlementProjection(snapshot.journey.journeyId)
      : null;
  const settlement =
    shared?.actorMemberId === snapshot.memberId &&
    shared.accountGeneration === snapshot.context.generation
      ? readSavedSettlementProjection(snapshot.journey.journeyId)
      : null;
  return snapshot.expenseCount || settlement ? { ...snapshot, settlement } : null;
}

async function readActionableSettlementSignal(snapshot: TripHomeLedgerSnapshot): Promise<TripHomeWidgetSignal | undefined> {
  const journeyId = snapshot.context.tripId;
  const initial = readSharedSettlementProjection(journeyId);
  const preview = initial?.preview;
  if (!initial?.isOrganizer || initial.actorMemberId !== snapshot.memberId ||
      initial.projection.freshness !== "CURRENT" || preview?.state !== "PREVIEW_READY" ||
      preview.confirmedSettlement || !preview.transfers.length) return undefined;
  const [{ getDefaultLedgerSettlementRepository }, { loadEstimatedSettlement }] = await Promise.all([
    import("@/data/repositories/defaultLedgerSettlementRepository"), import("./loadEstimatedSettlement"),
  ]);
  const repo = await getDefaultLedgerSettlementRepository();
  const [member, organizer, authorized, pending, finalized] = await Promise.all([
    repo.getActorMemberId(journeyId), repo.isOrganizer(journeyId), repo.canFinalize(journeyId),
    repo.hasPendingFinancialOperations(journeyId), repo.listFinalized(journeyId),
  ]);
  if (member !== snapshot.memberId || !organizer || !authorized || pending || finalized.length) return undefined;
  const local = await loadEstimatedSettlement(journeyId, preview.sourceAsOf);
  assertAccountRequestGeneration(snapshot.context);
  return local.canonicalSourceFingerprint === preview.sourceFingerprint && readSharedSettlementProjection(journeyId) === initial
    ? { priority: 0, at: Date.parse(preview.sourceAsOf) } : undefined;
}

// This is a read-only subscriber: startup and Ledger's existing sync owner remain authoritative.
export function useTripHomeFinanceWidget(
  tripId: string | null,
  lifecycle: Lifecycle | null,
): TripHomeWidget | null | undefined {
  useUiLocale();
  const generation = useSyncExternalStore(
    subscribeAccountGeneration,
    getAccountGeneration,
  );
  const request = useMemo(() => createLatestRequest(), []);
  const [loaded, setLoaded] = useState<{
    key: string; snapshot: TripHomeLedgerSnapshot | null; signal?: TripHomeWidgetSignal;
  } | null>(null);
  const key = JSON.stringify([tripId, generation]);
  const load = useCallback(async () => {
    const ticket = request.begin();
    if (!tripId || !lifecycle) return;
    try {
      const snapshot = await (await readTripHomeLedgerRepository()).read(tripId);
      const signal = lifecycle === "Past" && snapshot && request.isCurrent(ticket)
        ? await readActionableSettlementSignal(snapshot).catch(() => undefined) : undefined;
      if (request.isCurrent(ticket) && generation === getAccountGeneration())
        setLoaded({ key, snapshot, signal });
    } catch {
      if (request.isCurrent(ticket)) setLoaded({ key, snapshot: null });
    }
  }, [tripId, lifecycle, generation, key, request]);
  useFocusEffect(
    useCallback(() => {
      void load();
      return () => request.cancel();
    }, [load, request]),
  );
  useEffect(
    () =>
      subscribeLedgerOperationalSyncCompletion((event) => {
        if (
          event.generation === generation &&
          (event.discoveryChanged || (tripId && event.journeyIds.includes(tripId)))
        )
          void load();
      }),
    [generation, tripId, load],
  );
  if (!tripId || !lifecycle) return null;
  if (loaded?.key !== key) return undefined;
  const snapshot = loaded.snapshot;
  const data = snapshot?.context.tripId === tripId && snapshot.context.generation === generation
    ? financeDataForHome(snapshot, lifecycle) : null;
  return data && lifecycle
    ? {
        id: "ledger-finance",
        title: t("tripHome.finance.tab"),
        signals: lifecycle === "Past" && loaded.signal ? [loaded.signal] : undefined,
        content: <TripHomeFinanceWidget data={data} lifecycle={lifecycle} />,
      }
    : null;
}

export function TripHomeFinanceWidget({
  data,
  lifecycle,
}: {
  data: TripHomeFinanceData;
  lifecycle: Lifecycle;
}) {
  useUiLocale();
  const styles = useThemedStyles(createStyles);
  const { accent } = useUiTheme();
  const { fontScale } = useWindowDimensions();
  const { journey, group, mine } = data;
  const stackMetrics = fontScale >= 1.6;
  const open = (href: Href) => {
    try {
      assertAccountRequestGeneration(data.context);
    } catch {
      return;
    }
    router.push(href);
  };
  const openSpending = () =>
    open({
      pathname: "/expenses/journey/[journeyId]",
      params: { journeyId: journey.journeyId },
    });
  return (
    <View style={styles.content}>
      <View style={[styles.metrics, stackMetrics && styles.stackedMetrics]}>
        {[
          { label: t("ui.mySpending"), summary: mine, personal: true },
          { label: t("ui.groupSpending"), summary: group, personal: false },
        ].map(({ label, summary, personal }) => (
          <View key={label} style={styles.metric}>
            <UiText style={styles.secondary}>{label}</UiText>
            {summary.expenseCount ? (
              <MoneyText
                minor={summary.totalMinor}
                currency={journey.settlementCurrency}
                scale={journey.settlementScale}
                variant="headline"
                style={personal ? styles.personalAmount : undefined}
              />
            ) : (
              <UiText style={styles.body}>{t("ui.spendingTotalUnavailable")}</UiText>
            )}
          </View>
        ))}
      </View>
      <View style={styles.summaryMeta}>
        <UiText style={styles.secondary}>
          {t("tripHome.finance.expenseCount", { count: formatExpenseCount(data.expenseCount) })}
        </UiText>
        <UiText style={styles.secondary}>{journey.settlementCurrency}</UiText>
      </View>
      {group.expenseCount < data.expenseCount ? (
        <UiText style={styles.secondary}>
          {t("analysis.excludedDescription", {
            count: data.expenseCount - group.expenseCount,
          })}
        </UiText>
      ) : null}
      {group.unresolvedRateCount ? (
        <UiText style={styles.secondary}>
          {t("ui.waitingForConfirmedJourneyCurrencyValue")}
        </UiText>
      ) : null}
      {group.openConflictCount ? (
        <UiText style={styles.secondary}>{t("ui.changesNeedReview")}</UiText>
      ) : null}
      {data.categories.length ? (
        <View style={styles.categories}>
          {data.categories.map(({ category, count, totalMinor }) => (
            <View key={category} style={styles.category}>
              <UiText style={styles.categoryName}>{categoryLabel(category)}</UiText>
              {totalMinor === null ? (
                <UiText style={styles.categoryFallback}>{formatExpenseCount(count)}</UiText>
              ) : (
                <MoneyText
                  minor={totalMinor}
                  currency={journey.settlementCurrency}
                  scale={journey.settlementScale}
                  variant="standard"
                  style={styles.categoryAmount}
                />
              )}
              <UiText style={styles.percentage}>
                {totalMinor !== null && group.expenseCount > 0 && group.totalMinor > 0
                  ? formatUiPercent(totalMinor / group.totalMinor)
                  : null}
              </UiText>
            </View>
          ))}
        </View>
      ) : null}
      {lifecycle !== "Past" && data.recent.length ? (
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <UiText accessibilityRole="header" style={styles.heading}>{t("ledger.recentExpenses")}</UiText>
            <UiButton
              label={t("tripHome.finance.all")}
              accessibilityLabel={t("ui.viewAll")}
              variant="text"
              size="compact"
              icon={<AppIcon name="chevron.right" size={14} color={accent} />}
              onPress={openSpending}
            />
          </View>
          {data.recent.map((expense, index) => {
            const day = expense.economicDate ?? expense.occurredAt.slice(0, 10);
            const date = new Date(day + "T00:00:00Z");
            const category = categoryLabel(expense.category);
            const metadata = Number.isFinite(date.getTime())
              ? t("tripHome.finance.recentMetadata", {
                  category,
                  date: formatUiDate(date, { timeZone: "UTC", month: "short", day: "numeric" }),
                })
              : category;
            return (
              <Pressable
                key={expense.id}
                accessibilityRole="button"
                onPress={() =>
                  open({
                    pathname: "/trip-expense/[id]",
                    params: { id: expense.id },
                  })
                }
                style={[styles.recentRow, index > 0 && styles.recentDivider]}
              >
                <View style={styles.recentTitle}>
                  <UiText style={styles.body}>{expense.title}</UiText>
                  <UiText style={styles.secondary}>{metadata}</UiText>
                </View>
                <MoneyText
                  minor={expense.originalMinor}
                  currency={expense.originalCurrency}
                  scale={expense.originalScale}
                  variant="standard"
                  style={styles.recentAmount}
                />
              </Pressable>
            );
          })}
        </View>
      ) : null}
      {lifecycle === "Past" && data.settlement ? (
        <View style={styles.section}>
          <UiText style={styles.heading}>{t("ledger.settlement")}</UiText>
          <UiText style={styles.secondary}>
            {t(
              data.settlement.balanceMinor < 0
                ? "settlement.youOwe"
                : data.settlement.balanceMinor > 0
                  ? "settlement.youAreOwed"
                  : "settlement.balance",
            )}
          </UiText>
          <MoneyText
            minor={data.settlement.balanceMinor}
            currency={data.settlement.currency}
            scale={data.settlement.scale}
            signed
            variant="headline"
          />
          <UiText style={styles.secondary}>
            {t(
              data.settlement.freshness === "LOCAL_PENDING"
                ? "ledger.changesWaiting"
                : "ledger.savedCalculation",
            )}
          </UiText>
        </View>
      ) : null}
      <View style={styles.actions}>
        <TripHomeWidgetActions actions={[
          {
            key: "spending",
            label: t("tripHome.finance.openSpending"),
            icon: "list.bullet.rectangle",
            press: openSpending,
          },
          ...(lifecycle === "Past" ? [{
            key: "settlement",
            label: t("ledger.settlement"),
            icon: "arrow.left.arrow.right" as const,
            press: () => open({
              pathname: "/expenses/settlement",
              params: { journeyId: journey.journeyId, journeyTitle: journey.title },
            }),
          }] : []),
          {
            key: "analysis",
            label: t("ledger.seeAnalysis"),
            icon: "chart.bar",
            press: () => open({
              pathname: "/expenses/analysis",
              params: { journeyId: journey.journeyId, memberId: data.memberId, scope: "MINE" },
            }),
          },
        ]} />
      </View>
    </View>
  );
}
const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    content: { gap: visual.space.card },
    actions: { paddingTop: visual.space.card },
    section: { gap: visual.space.heading },
    sectionHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: visual.space.heading },
    metrics: { gap: visual.space.card, flexDirection: "row" },
    stackedMetrics: { flexDirection: "column" },
    metric: { gap: visual.space.heading, minWidth: 0, flex: 1 },
    personalAmount: { color: colors.accent },
    summaryMeta: { flexDirection: "row", justifyContent: "space-between", gap: visual.space.card },
    categories: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: colors.separator,
      paddingVertical: visual.space.heading,
    },
    category: {
      minHeight: 40,
      gap: visual.space.heading,
      flexDirection: "row",
      alignItems: "center",
      paddingVertical: 4,
    },
    categoryName: { ...visual.type.row, color: colors.textPrimary, flex: 1, minWidth: 0 },
    categoryAmount: { width: "44%", textAlign: "right" },
    categoryFallback: { ...visual.type.meta, color: colors.textSecondary, width: "44%", textAlign: "right" },
    percentage: { ...visual.type.percent, color: colors.textSecondary, width: "21%", textAlign: "right" },
    recentRow: {
      minHeight: 44,
      gap: visual.space.heading,
      flexDirection: "row",
      alignItems: "flex-start",
      paddingVertical: visual.space.row,
    },
    recentDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.separator },
    recentTitle: { flex: 1, minWidth: 0, gap: 3 },
    recentAmount: { maxWidth: "45%", textAlign: "right" },
    heading: { ...visual.type.section, color: colors.textPrimary, flexShrink: 1 },
    body: { ...visual.type.row, color: colors.textPrimary, flexShrink: 1 },
    secondary: { ...visual.type.meta, color: colors.textSecondary, flexShrink: 1 },
  });
