import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { UiButton, UiText as Text } from "@/ui/controls";
import { AppIcon } from "@/components/AppIcon";
import {
  formatUiDate,
  formatUiNumber,
  getFormatLocale,
  t,
  type MessageKey,
} from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import {
  materializeJourneyRecap,
  readJourneyRecapStore,
  type SavedJourneyRecap,
} from "@/data/repositories/journeyRecapRepository";
import type { JourneyRecapContext } from "@/data/repositories/journeyRecapSource";
import type { AccountRequestContext } from "@/data/auth/accountRequestContext";
import { recapFamilies, type RecapFacts } from "@/domain/trip/journeyRecap";

type Mode =
  "reading" | "readFailed" | "available" | "generating" | "failed" | "refreshing" | "refreshFailed";
type State = { key: string; mode: Mode; value: SavedJourneyRecap | null };
const categories = [
  ["flight", "airplane", "tripHome.recap.flight"],
  ["stay", "bed.double", "tripHome.recap.stay"],
  ["car", "car", "tripHome.recap.car"],
  ["transport", "ferry", "tripHome.recap.transport"],
  ["activity", "figure.walk", "tripHome.snapshot.activities"],
] as const satisfies readonly [(typeof recapFamilies)[number], string, MessageKey][];
function dateRange(start: string, end: string, full: boolean) {
  const formatter = new Intl.DateTimeFormat(getFormatLocale(), {
    year: full || start.slice(0, 4) !== end.slice(0, 4) ? "numeric" : undefined,
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  const a = new Date(`${start}T12:00:00Z`),
    b = new Date(`${end}T12:00:00Z`);
  if (start === end) return formatter.format(a);
  return typeof formatter.formatRange === "function"
    ? formatter.formatRange(a, b)
    : `${formatter.format(a)} – ${formatter.format(b)}`;
}

function RecapBody({
  facts,
  compact,
  stacked,
}: {
  facts: RecapFacts;
  compact: boolean;
  stacked: boolean;
}) {
  const styles = useThemedStyles(createStyles);
  const theme = useUiTheme();
  const { footprint } = facts;
  const counts = categories.filter(([family]) => facts.counts[family] > 0);
  // Count resolved areas, not nights, individual POIs or stage rows on a return trip.
  const destinations =
    footprint.mode === "stages"
      ? footprint.destinationCount
      : footprint.mode === "single"
        ? 1
        : footprint.mode === "places"
          ? footprint.total
          : null;
  const tiles =
    counts.length > 1
      ? [
          ...counts.map(([key, icon, label]) => ({
            key,
            icon,
            label: t(label),
            count: facts.counts[key],
          })),
          ...(destinations
            ? [
                {
                  key: "destinations",
                  icon: "mappin.circle" as const,
                  label: t("tripForm.destinations"),
                  count: destinations,
                },
              ]
            : []),
        ]
      : [];
  const metrics = [
    ...(facts.calendar
      ? [[t("tripHome.snapshot.days"), facts.calendar.days] as const]
      : []),
    ...(facts.participantCount && facts.participantCount > 1
      ? [[t("tripHome.recap.members"), facts.participantCount] as const]
      : []),
    [
      counts.length === 1 ? t(counts[0][2]) : t("tripHome.recap.items"),
      facts.itemCount,
    ] as const,
  ];
  const stageItems = footprint.mode === "stages" ? footprint.stages : [];
  const condensed = compact && stageItems.length > 3;
  const rows = condensed ? [stageItems[0], stageItems.at(-1)!] : stageItems;
  const stageTotal = footprint.mode === "stages" ? footprint.total : 0;
  const omitted = stageTotal - rows.length;
  return (
    <>
      <View style={stacked || metrics.length === 1 ? styles.stacked : styles.stats}>
        {metrics.map(([label, count]) =>
          stacked || metrics.length === 1 ? (
            <Text key={label} style={styles.detail}>
              {t("tripHome.recap.metric", { label, count: formatUiNumber(count) })}
            </Text>
          ) : (
            <View key={label} style={styles.stat}>
              <Text style={styles.metric}>{formatUiNumber(count)}</Text>
              <Text style={styles.meta}>{label}</Text>
            </View>
          ),
        )}
      </View>
      {tiles.length ? (
        <View style={[styles.grid, compact && styles.tightSection]}>
          {tiles.map(({ key, icon, label, count }) => (
            <View
              key={key}
              accessible
              accessibilityLabel={t("tripHome.recap.metric", {
                label,
                count: formatUiNumber(count),
              })}
              style={[
                styles.tile,
                tiles.length === 2 || tiles.length === 4 ? styles.half : styles.third,
                stacked && styles.full,
              ]}
            >
              <View style={styles.inline}>
                <AppIcon name={icon} size={16} color={theme.accent} />
                <Text style={styles.tileNumber}>{formatUiNumber(count)}</Text>
              </View>
              <Text style={styles.tileLabel}>{label}</Text>
            </View>
          ))}
        </View>
      ) : null}
      {footprint.mode !== "none" ? (
        <View style={[styles.footprint, compact && styles.tightSection]}>
          <Text accessibilityRole="header" style={styles.subheading}>
            {footprint.mode === "stages"
              ? t(
                  footprint.partial
                    ? "tripHome.recap.partialTrail"
                    : "tripHome.recap.trail",
                )
              : t(
                  footprint.mode === "single"
                    ? "tripHome.recap.place"
                    : "tripHome.recap.places",
                )}
          </Text>
          {footprint.mode === "single" ? (
            <Text style={styles.detail}>{footprint.name}</Text>
          ) : null}
          {footprint.mode === "places" ? (
            <Text style={styles.detail}>
              {[
                ...footprint.names,
                ...(footprint.total > footprint.names.length
                  ? [
                      t("tripHome.recap.morePlaces", {
                        count: formatUiNumber(footprint.total - footprint.names.length),
                      }),
                    ]
                  : []),
              ].join(" · ")}
            </Text>
          ) : null}
          {rows.map((row, index) => {
            const shortDate = dateRange(row.start, row.end, false);
            const gap = omitted > 0 && index === rows.length - 1;
            return (
              <View key={`${row.start}-${row.name}`} style={styles.stage}>
                {gap ? (
                  <Text style={styles.meta}>
                    {t("tripHome.recap.moreStages", { count: formatUiNumber(omitted) })}
                  </Text>
                ) : null}
                <View
                  accessible
                  accessibilityLabel={t("tripHome.recap.stage", {
                    date: dateRange(row.start, row.end, true),
                    place: row.name,
                  })}
                  style={stacked ? styles.stacked : styles.stageLine}
                >
                  {!stacked ? (
                    <View style={styles.marker}>
                      {index > 0 && !gap ? <View style={styles.lineBefore} /> : null}
                      {index + 1 < rows.length &&
                      !(omitted && index === rows.length - 2) ? (
                        <View style={styles.lineAfter} />
                      ) : null}
                      <View style={styles.dot} />
                    </View>
                  ) : null}
                  <Text
                    style={[styles.place, !stacked && styles.fill]}
                    numberOfLines={stacked ? undefined : 2}
                  >
                    {row.name}
                  </Text>
                  <Text style={styles.meta}>{shortDate}</Text>
                </View>
              </View>
            );
          })}
        </View>
      ) : null}
    </>
  );
}

export function JourneySnapshotWidget({
  scope,
  recap,
  qualifiedHomeSource,
  availableHeight,
  onReviewItinerary,
  readCurrentSource,
}: {
  qualifiedHomeSource?: Parameters<typeof materializeJourneyRecap>[2];
  scope: AccountRequestContext;
  recap: JourneyRecapContext | null;
  availableHeight?: number;
  onReviewItinerary?: () => Promise<void>;
  readCurrentSource: Parameters<typeof materializeJourneyRecap>[1];
}) {
  useUiLocale();
  const { height, fontScale } = useWindowDimensions();
  const styles = useThemedStyles(createStyles);
  const theme = useUiTheme();
  const compact = (availableHeight ?? height) < 470 && fontScale <= 1.35;
  const [state, setState] = useState<State | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [navError, setNavError] = useState(false);
  const [openingDay, setOpeningDay] = useState<string | null>(null);
  const openingTask = useRef<string | null>(null);
  const key = JSON.stringify([scope.generation, scope.accountId, scope.tripId]);
  const live = useRef(key);
  useLayoutEffect(() => {
    live.current = key;
    return () => {
      live.current = "";
    };
  }, [key]);
  const activeTask = useRef<string | null>(null);
  useEffect(() => {
    let active = true;
    const showRead = (mode: Mode, value: SavedJourneyRecap | null) => {
      if (active && live.current === key && getAccountGeneration() === scope.generation)
        setState({ key, mode, value });
    };
    void readJourneyRecapStore()
      .then((store) => store.read(scope))
      .then((value) => showRead("available", value))
      .catch(() => showRead("readFailed", null));
    return () => {
      active = false;
    };
    // The resource identity is the input; render-time context objects can be recreated freely.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const current = state?.key === key ? state : null;
  const value = current?.value;
  const ready = !!value && value.facts.itemCount > 0;
  const empty = !!value && !value.facts.itemCount;
  const mode = current?.mode ?? "reading";
  const busy = mode === "generating" || mode === "refreshing";
  const generate = () => {
    if (
      !recap ||
      busy ||
      activeTask.current === key ||
      getAccountGeneration() !== recap.scope.generation
    )
      return;
    activeTask.current = key;
    setMenu(null);
    setState({ key, mode: value ? "refreshing" : "generating", value: value ?? null });
    void materializeJourneyRecap(recap, readCurrentSource, qualifiedHomeSource)
      .then((next) => {
        if (live.current === key && getAccountGeneration() === recap.scope.generation)
          setState({ key, mode: "available", value: next });
      })
      .catch(() => {
        if (live.current === key && getAccountGeneration() === scope.generation)
          setState({ key, mode: value ? "refreshFailed" : "failed", value: value ?? null });
      })
      .finally(() => {
        if (activeTask.current === key) activeTask.current = null;
      });
  };
  return (
    <View style={[styles.widget, compact && styles.tight]}>
      <View style={styles.headingRow}>
        <Text accessibilityRole="header" style={styles.heading}>
          {t("tripHome.snapshot.title")}
        </Text>
        {value ? (
          <View style={styles.inline}>
            <View style={styles.inline}>
              <AppIcon name="checkmark.circle" color={theme.accent} size={15} />
              <Text style={styles.ended}>{t("tripHome.recap.ended")}</Text>
            </View>
            <UiButton
              label={t("tripHome.recap.more")}
              variant="text"
              iconOnly
              onPress={() => setMenu(menu === key ? null : key)}
              disabled={busy}
              icon={<AppIcon name="ellipsis" color={theme.textSecondary} size={18} />}
            />
          </View>
        ) : null}
      </View>
      {menu === key && value ? (
        <View style={styles.menu}>
          <Text style={styles.meta}>
            {t("tripHome.recap.generatedAt", {
              date: formatUiDate(new Date(value.generatedAt), {
                dateStyle: "medium",
                timeStyle: "short",
              }),
            })}
          </Text>
          <UiButton
            label={t("tripHome.recap.regenerate")}
            variant="text"
            disabled={!recap}
            onPress={generate}
          />
        </View>
      ) : null}
      {ready ? (
        <RecapBody facts={value.facts} stacked={fontScale > 1.35} compact={compact} />
      ) : null}
      {!ready && !busy ? (
        <Text style={styles.detail}>
          {mode === "readFailed"
            ? t("tripHome.snapshot.unavailable")
            : mode === "failed"
              ? t("tripHome.recap.failed")
              : empty
                ? t("tripHome.recap.empty")
                : !recap
                  ? t("tripHome.snapshot.unavailable")
                  : t("tripHome.recap.intro")}
        </Text>
      ) : null}
      {busy || mode === "refreshFailed" ? (
        <Text accessibilityLiveRegion="polite" style={styles.meta}>
          {t(
            mode === "refreshFailed"
              ? "tripHome.recap.refreshFailed"
              : value
                ? "tripHome.recap.refreshing"
                : "tripHome.recap.generating",
          )}
        </Text>
      ) : null}
      {!value && !busy && recap && (mode === "available" || mode === "failed") ? (
        <UiButton
          label={t(
            mode === "failed" ? "tripHome.recap.retry" : "tripHome.recap.generate",
          )}
          onPress={generate}
        />
      ) : null}
      {onReviewItinerary ? (
        <UiButton
          label={t(openingDay === key ? "common.loading" : "tripHome.snapshot.review")}
          disabled={openingDay === key}
          variant={ready || empty ? "primary" : "text"}
          size="compact"
          icon={
            <AppIcon
              name="book"
              size={17}
              color={ready || empty ? theme.onAccent : theme.accent}
            />
          }
          onPress={() => {
            if (openingTask.current === key || live.current !== key) return;
            openingTask.current = key;
            setNavError(false);
            setOpeningDay(key);
            void onReviewItinerary()
              .catch(() => { if (live.current === key) setNavError(true); })
              .finally(() => {
                if (openingTask.current === key) openingTask.current = null;
                if (live.current === key) setOpeningDay(null);
              });
          }}
        />
      ) : null}
      {navError ? (
        <Text accessibilityLiveRegion="polite" style={styles.meta}>
          {t("tripHome.snapshot.unavailable")}
        </Text>
      ) : null}
    </View>
  );
}

const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    widget: { gap: visual.space.card },
    tight: { gap: visual.space.heading },
    inline: { flexDirection: "row", alignItems: "center", gap: visual.space.card / 2 },
    ended: { ...visual.type.meta, color: colors.accent },
    grid: {
      flexDirection: "row",
      flexWrap: "wrap",
      justifyContent: "center",
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.separator,
      paddingTop: visual.space.page,
      rowGap: visual.space.row,
    },
    tightSection: { paddingTop: visual.space.heading, rowGap: visual.space.heading },
    tile: { alignItems: "center", gap: visual.space.heading / 2 },
    half: { width: "50%" },
    third: { width: "33.33%" },
    full: { width: "100%", flexDirection: "row", gap: visual.space.heading },
    tileLabel: {
      ...visual.type.meta,
      textAlign: "center",
      color: colors.textSecondary,
      flexShrink: 1,
    },
    tileNumber: {
      ...visual.type.section,
      color: colors.textPrimary,
      fontVariant: ["tabular-nums"],
    },
    fill: { flex: 1 },
    headingRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      gap: visual.space.heading,
    },
    heading: { ...visual.type.section, color: colors.textPrimary, flexShrink: 1 },
    subheading: { ...visual.type.row, color: colors.textPrimary, fontWeight: "600" },
    stats: { flexDirection: "row", gap: visual.space.heading },
    stat: { alignItems: "center", flex: 1, gap: visual.space.heading },
    stacked: { gap: visual.space.heading },
    metric: { ...visual.type.metric, color: colors.textPrimary },
    meta: { ...visual.type.meta, color: colors.textSecondary },
    detail: { ...visual.type.row, color: colors.textPrimary },
    footprint: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.separator,
      paddingTop: visual.space.card,
      gap: visual.space.card,
    },
    stage: { gap: visual.space.heading },
    stageLine: { flexDirection: "row", alignItems: "center", gap: visual.space.heading },
    marker: {
      width: 6,
      alignSelf: "stretch",
      alignItems: "center",
      justifyContent: "center",
    },
    lineBefore: {
      position: "absolute",
      width: StyleSheet.hairlineWidth,
      backgroundColor: colors.separator,
      top: -visual.space.card / 2,
      bottom: "50%",
    },
    lineAfter: {
      position: "absolute",
      width: StyleSheet.hairlineWidth,
      backgroundColor: colors.separator,
      top: "50%",
      bottom: -visual.space.card / 2,
    },
    dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.accent },
    place: { ...visual.type.action, color: colors.textPrimary, flexShrink: 1 },
    menu: {
      padding: visual.space.heading,
      alignItems: "flex-end",
      backgroundColor: colors.elevatedSurface,
      borderRadius: visual.radius.card,
    },
  });
