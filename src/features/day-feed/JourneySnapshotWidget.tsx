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
import {
  journeyRecapContext,
  type JourneyRecapContext,
} from "@/data/repositories/journeyRecapSource";
import { recapFamilies, type RecapFacts } from "@/domain/trip/journeyRecap";

type Mode =
  "reading" | "available" | "generating" | "failed" | "refreshing" | "refreshFailed";
type State = { key: string; mode: Mode; value: SavedJourneyRecap | null };
const familyCopy: Record<(typeof recapFamilies)[number], MessageKey> = {
  activity: "tripHome.snapshot.activities",
  flight: "tripHome.recap.flight",
  stay: "tripHome.recap.stay",
  car: "tripHome.recap.car",
  transport: "tripHome.recap.transport",
};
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
  const counts = recapFamilies
    .map((family) => [t(familyCopy[family]), facts.counts[family]] as const)
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1]);
  const metrics = [
    ...(facts.calendar
      ? [[t("tripHome.snapshot.days"), facts.calendar.days] as const]
      : []),
    ...(facts.participantCount && facts.participantCount > 1
      ? [[t("tripHome.recap.members"), facts.participantCount] as const]
      : []),
    [
      counts.length === 1 ? counts[0][0] : t("tripHome.recap.items"),
      facts.itemCount,
    ] as const,
  ];
  const detailLimit = compact ? 2 : 3;
  const types =
    counts.length > (compact ? 3 : 4)
      ? [
          ...counts.slice(0, detailLimit),
          [
            t("tripHome.recap.other"),
            counts.slice(detailLimit).reduce((sum, [, count]) => sum + count, 0),
          ] as const,
        ]
      : counts;
  const { footprint } = facts;
  const stageItems = footprint.mode === "stages" ? footprint.stages : [];
  const condensed = compact && stageItems.length > 2;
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
      {types.length > 1 ? (
        <Text style={styles.meta}>
          {types
            .map(([label, count]) =>
              t("tripHome.recap.metric", {
                label,
                count: formatUiNumber(count),
              }),
            )
            .join(" · ")}
        </Text>
      ) : null}
      {footprint.mode !== "none" ? (
        <View style={styles.footprint}>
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
                ...footprint.names.slice(0, compact ? 2 : 3),
                ...(footprint.total > (compact ? 2 : 3)
                  ? [
                      t("tripHome.recap.morePlaces", {
                        count: formatUiNumber(footprint.total - (compact ? 2 : 3)),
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
                  <Text style={styles.meta}>{shortDate}</Text>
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
                  <Text style={styles.place} numberOfLines={stacked ? undefined : 2}>
                    {row.name}
                  </Text>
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
  recap,
  qualifiedHomeSource,
  availableHeight,
  onReviewItinerary,
  readCurrentSource,
}: {
  qualifiedHomeSource?: Parameters<typeof materializeJourneyRecap>[2];
  recap: JourneyRecapContext | null;
  availableHeight?: number;
  onReviewItinerary?: () => Promise<void>;
  readCurrentSource: Parameters<typeof materializeJourneyRecap>[1];
}) {
  useUiLocale();
  const { height, fontScale } = useWindowDimensions();
  const styles = useThemedStyles(createStyles);
  const theme = useUiTheme();
  const [state, setState] = useState<State | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [navError, setNavError] = useState(false);
  const key = recap
    ? JSON.stringify([
        recap.scope.generation,
        recap.scope.accountId,
        recap.scope.tripId,
        recap.sourceStamp,
      ])
    : "";
  const live = useRef(key);
  useLayoutEffect(() => {
    live.current = key;
    return () => {
      live.current = "";
    };
  }, [key]);
  const activeTask = useRef<string | null>(null);
  useEffect(() => {
    if (!recap) return;
    let active = true;
    const showRead = (value: SavedJourneyRecap | null) => {
      if (
        active &&
        live.current === key &&
        getAccountGeneration() === recap.scope.generation
      )
        setState({ key, mode: "available", value });
    };
    void readJourneyRecapStore()
      .then((store) => store.read(recap))
      .then(showRead)
      .catch(() => showRead(null));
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
      .catch(async () => {
        // Re-read only on failure. A failed regeneration retains an authorized snapshot.
        const fresh = await readCurrentSource().catch(() => null);
        const authority = fresh && journeyRecapContext(fresh.read, fresh.root);
        const stillValid =
          authority &&
          authority.sourceStamp === recap.sourceStamp &&
          authority.scope.accountId === recap.scope.accountId &&
          authority.scope.generation === recap.scope.generation;
        if (live.current === key && getAccountGeneration() === recap.scope.generation)
          setState({
            key,
            mode: value && stillValid ? "refreshFailed" : "failed",
            value: stillValid ? (value ?? null) : null,
          });
      })
      .finally(() => {
        if (activeTask.current === key) activeTask.current = null;
      });
  };
  return (
    <View style={styles.widget}>
      <View style={styles.headingRow}>
        <Text accessibilityRole="header" style={styles.heading}>
          {t("tripHome.snapshot.title")}
        </Text>
        {ready ? (
          <UiButton
            label={t("tripHome.recap.more")}
            variant="text"
            iconOnly
            onPress={() => setMenu(menu === key ? null : key)}
            disabled={busy}
            icon={<AppIcon name="ellipsis" color={theme.textSecondary} size={18} />}
          />
        ) : null}
      </View>
      {menu === key && ready ? (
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
            onPress={generate}
          />
        </View>
      ) : null}
      {ready ? (
        <RecapBody
          facts={value.facts}
          stacked={fontScale > 1.35}
          compact={(availableHeight ?? height) < 430}
        />
      ) : null}
      {!ready && !busy ? (
        <Text style={styles.detail}>
          {mode === "failed"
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
              : ready
                ? "tripHome.recap.refreshing"
                : "tripHome.recap.generating",
          )}
        </Text>
      ) : null}
      {!ready && !empty && !busy && recap && mode !== "reading" ? (
        <UiButton
          label={t(
            mode === "failed" ? "tripHome.recap.retry" : "tripHome.recap.generate",
          )}
          onPress={generate}
        />
      ) : null}
      {onReviewItinerary ? (
        <UiButton
          label={t("tripHome.snapshot.review")}
          variant={ready || empty ? "primary" : "text"}
          onPress={() => {
            setNavError(false);
            void onReviewItinerary().catch(() => setNavError(true));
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
    place: { ...visual.type.row, color: colors.textPrimary, flexShrink: 1 },
    menu: {
      padding: visual.space.heading,
      alignItems: "flex-end",
      backgroundColor: colors.elevatedSurface,
      borderRadius: visual.radius.card,
    },
  });
