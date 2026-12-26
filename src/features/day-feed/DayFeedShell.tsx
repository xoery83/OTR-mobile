import { useCallback, useEffect, useRef, useState } from "react";
import { Image, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { AppIcon } from "@/components/AppIcon";
import { UiText } from "@/ui/controls";
import { getFormatLocale } from "@/ui/locale";
import { useThemedStyles, useUiAppearance, useUiTheme } from "@/ui/theme";
import { useUiLocale } from "@/ui/useUiLocale";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";
import dayFeedMountains from "../../../assets/tripxo-dayfeed-mountains.png";
import {
  initialDayFeedShellDates,
  initialDayFeedShellScroll,
  updateDayFeedShellDates,
  updateDayFeedShellScroll,
  updateDayFeedShellReadingMotion,
  type DayFeedShellVisibleDates,
} from "./dayFeedShellState";

// Root keeps native Menu/Search/material and existing Capture action ownership.
export function DayFeedShellTitle({
  label,
  fullLabel,
  openCalendarLabel,
  onOpenCalendar,
}: {
  label: string;
  fullLabel?: string;
  openCalendarLabel: string;
  onOpenCalendar(): void;
}) {
  useUiLocale();
  const styles = useThemedStyles(createStyles);
  const colors = useUiTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={openCalendarLabel}
      accessibilityValue={{ text: fullLabel ?? label }}
      onPress={onOpenCalendar}
      style={styles.titleTarget}
    >
      <UiText
        style={styles.title}
        numberOfLines={1}
        ellipsizeMode="tail"
        adjustsFontSizeToFit
        maxFontSizeMultiplier={1.35}
        minimumFontScale={0.75}
      >
        {label}
      </UiText>
      <AppIcon name="chevron.down" size={12} color={colors.textSecondary} />
    </Pressable>
  );
}

// This belongs inside the owning virtualized list header, not a second vertical ScrollView.
export function DayFeedIntroduction({
  fidelity = false,
  tripName,
  rangeLabel,
  fullRangeLabel,
  locationSummary,
  todayAction,
  openCalendarLabel,
  onOpenCalendar,
  backgroundEnd,
}: {
  fidelity?: boolean;
  tripName: string;
  rangeLabel?: string | null;
  fullRangeLabel?: string | null;
  locationSummary?: string | null;
  todayAction?: React.ReactNode;
  openCalendarLabel?: string;
  onOpenCalendar?(): void;
  backgroundEnd?: string;
}) {
  useUiLocale();
  const styles = useThemedStyles(createStyles);
  const colors = useUiTheme();
  const appearance = useUiAppearance();
  const { width } = useWindowDimensions();
  const mountainsHeight = Math.max(60, Math.min(80, width / 6));
  const location = locationSummary?.trim();
  const locationRow = location ? (
    <View style={fidelity ? styles.expandedDestination : styles.contextRow}>
      <AppIcon
        name="mappin.and.ellipse"
        size={18}
        color={fidelity ? colors.accent : colors.textSecondary}
      />
      <UiText style={fidelity ? styles.expandedDestinationLabel : [styles.meta, styles.flexible]}>
        {location}
      </UiText>
    </View>
  ) : null;
  const rangeIconColor = fidelity ? colors.accent : colors.textSecondary;
  const rangeContent = rangeLabel ? (
    <>
      <AppIcon name="calendar" size={18} color={rangeIconColor} />
      <UiText
        style={fidelity ? styles.expandedRangeLabel : [styles.meta, styles.flexible]}
        numberOfLines={fidelity ? 1 : undefined}
        adjustsFontSizeToFit={fidelity || undefined}
        minimumFontScale={0.75}
        maxFontSizeMultiplier={1.35}
      >
        {rangeLabel}
      </UiText>
    </>
  ) : null;
  return (
    <View
      style={[
        styles.introduction,
        fidelity && styles.expandedIntroduction,
        fidelity && !rangeLabel && !location && styles.emptyExpandedIntroduction,
        fidelity && backgroundEnd ? [
          styles.expandedWithMountains,
          {
            experimental_backgroundImage: [{
              type: "linear-gradient",
              // ui-foundation-exception: string -- Native gradient direction identifier.
              direction: "to bottom",
              colorStops: [
                { color: colors.tripIntroduction, positions: ["0%"] },
                { color: colors.accentSurface, positions: ["54%"] },
                { color: backgroundEnd, positions: ["100%"] },
              ],
            }],
          },
        ] : null,
      ]}
    >
      {!fidelity ? (
        <>
          <View
            pointerEvents="none"
            accessible={false}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={styles.decoration}
          />
          <UiText accessibilityRole="header" style={styles.heading}>
            {tripName}
          </UiText>
        </>
      ) : locationRow}
      {rangeLabel ? (
        <View style={styles.introControls}>
          {onOpenCalendar ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={openCalendarLabel}
              accessibilityValue={{ text: fullRangeLabel ?? rangeLabel }}
              onPress={onOpenCalendar}
              style={fidelity ? [styles.rangeTarget, styles.expandedRange] : styles.rangeTarget}
            >
              {rangeContent}
              <AppIcon name="chevron.down" size={12} color={rangeIconColor} />
            </Pressable>
          ) : (
            <View style={styles.contextRow}>{rangeContent}</View>
          )}
          {todayAction}
        </View>
      ) : null}
      {!fidelity ? locationRow : null}
      {fidelity && backgroundEnd ? (
        <View
          pointerEvents="none"
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={styles.mountainsBand}
        >
          <Image
            accessible={false}
            source={dayFeedMountains}
            resizeMode="stretch"
            style={[
              styles.mountains,
              { height: mountainsHeight },
              appearance === "dark" && styles.darkMountains,
            ]}
          />
          <View style={[StyleSheet.absoluteFill, {
            experimental_backgroundImage: [{
              type: "linear-gradient",
              // ui-foundation-exception: string -- Native gradient direction identifier.
              direction: "to bottom",
              colorStops: [
                // Keep the same RGB at both ends so native interpolation stays neutral.
                { color: `${backgroundEnd}00`, positions: ["0%", "55%"] },
                { color: backgroundEnd, positions: ["100%"] },
              ],
            }],
          }]} />
        </View>
      ) : null}
    </View>
  );
}

export function formatDayFeedVisibleDates(
  range: DayFeedShellVisibleDates,
  display: "full" | "active" | "short" | "numeric" = "full",
): string {
  const date = (value: string) => new Date(`${value}T12:00:00Z`);
  if (display === "short" || display === "numeric") {
    const short = new Intl.DateTimeFormat(getFormatLocale(), {
      month: "numeric", day: "numeric", timeZone: "UTC",
    });
    const numeric = display === "numeric" ? new Intl.DateTimeFormat(getFormatLocale(), {
      year: "numeric", month: "numeric", day: "numeric", timeZone: "UTC",
    }) : short;
    const start = numeric.format(date(range.first));
    if (range.first === range.last) return start;
    const end = range.first.slice(0, 4) === range.last.slice(0, 4) ? short : numeric;
    return start + "–" + end.format(date(range.last));
  }
  const formatter = new Intl.DateTimeFormat(getFormatLocale(), {
    ...(display === "active" ? {} : { year: "numeric" }),
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  if (range.first === range.last) return formatter.format(date(range.first));
  if (display === "active" && range.first.slice(0, 7) !== range.last.slice(0, 7))
    return formatter.format(date(range.first)) + "–" + formatter.format(date(range.last));
  if (range.first.slice(0, 4) !== range.last.slice(0, 4))
    return `${formatter.format(date(range.first))} – ${formatter.format(date(range.last))}`;
  // Native formatRange can repeat Chinese years/months; share parts in locale order.
  if (display === "active" && getFormatLocale().startsWith("zh"))
    return formatter.format(date(range.first)).replace(/日$/, "") + "–" + Number(range.last.slice(8)) + "日";
  const parts = (value: string): Intl.DateTimeFormatPart[] => {
    const raw = formatter.formatToParts(date(value));
    if (
      !getFormatLocale().startsWith("zh") ||
      (raw.some((part) => part.type === "month") &&
        raw.some((part) => part.type === "day"))
    )
      return raw;
    // Native can label the whole Chinese date as year; retain Intl literals and verify civil fields.
    const match = formatter.format(date(value)).match(/^(\d+)(\D+)(\d+)(\D+)(\d+)(\D*)$/);
    const civil = value.split("-").map(Number);
    if (!match || [1, 3, 5].some((at, i) => Number(match[at]) !== civil[i])) return raw;
    return [
      { type: "year", value: match[1] },
      { type: "literal", value: match[2] },
      { type: "month", value: match[3] },
      { type: "literal", value: match[4] },
      { type: "day", value: match[5] },
      { type: "literal", value: match[6] },
    ];
  };
  const first = parts(range.first);
  const last = parts(range.last);
  const sameMonth = range.first.slice(0, 7) === range.last.slice(0, 7);
  const shared = (a: Intl.DateTimeFormatPart, b: Intl.DateTimeFormatPart) =>
    a.type === b.type &&
    a.value === b.value &&
    (a.type === "literal" || a.type === "year" || (sameMonth && a.type === "month"));
  let head = 0,
    tail = 0;
  while (head < first.length && head < last.length && shared(first[head], last[head]))
    head++;
  while (
    tail < first.length - head &&
    tail < last.length - head &&
    shared(first[first.length - tail - 1], last[last.length - tail - 1])
  )
    tail++;
  const text = (parts: Intl.DateTimeFormatPart[]) =>
    parts.map((part) => part.value).join("");
  return (
    text(first.slice(0, head)) +
    text(first.slice(head, first.length - tail)) +
    (sameMonth ? "–" : " – ") +
    text(last.slice(head, last.length - tail)) +
    text(first.slice(first.length - tail))
  );
}

export function useDayFeedShellState(resetKey: string) {
  const scroll = useRef({ key: resetKey, value: initialDayFeedShellScroll });
  const dates = useRef({ key: resetKey, value: initialDayFeedShellDates });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [navigation, setNavigation] = useState({ key: resetKey, visible: true });
  const [visible, setVisible] = useState({
    key: resetKey,
    range: initialDayFeedShellDates.visible,
  });
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [resetKey],
  );
  const observeScroll = useCallback(
    (offset: number, userDriven: boolean) => {
      const previous = scroll.current;
      const next = updateDayFeedShellScroll(
        previous.key === resetKey ? previous.value : initialDayFeedShellScroll,
        offset,
        userDriven,
      );
      scroll.current = { key: resetKey, value: next };
      if (
        previous.key !== resetKey ||
        previous.value.navigationVisible !== next.navigationVisible
      )
        setNavigation({ key: resetKey, visible: next.navigationVisible });
    },
    [resetKey],
  );
  const observeVisibleDates = useCallback(
    (range: DayFeedShellVisibleDates | null, immediate = false) => {
      if (timer.current !== null) clearTimeout(timer.current);
      const publish = () => {
        const previous = dates.current;
        const next = range
          ? updateDayFeedShellDates(
              previous.key === resetKey ? previous.value : initialDayFeedShellDates,
              range,
              Date.now(),
              immediate,
            )
          : initialDayFeedShellDates;
        dates.current = { key: resetKey, value: next };
        if (previous.key !== resetKey || previous.value.visible !== next.visible)
          setVisible({ key: resetKey, range: next.visible });
      };
      publish();
      if (range && dates.current.value.pending)
        timer.current = setTimeout(() => {
          if (dates.current.key === resetKey) publish();
        }, 120);
    },
    [resetKey],
  );
  return {
    observeScroll,
    observeReadingMotion: (delta: number) => {
      const previous = scroll.current;
      const next = updateDayFeedShellReadingMotion(
        previous.key === resetKey ? previous.value : initialDayFeedShellScroll,
        delta,
      );
      scroll.current = { key: resetKey, value: next };
      if (
        previous.key !== resetKey ||
        previous.value.navigationVisible !== next.navigationVisible
      )
        setNavigation({ key: resetKey, visible: next.navigationVisible });
    },
    observeReadingStopped: () => {
      const previous = scroll.current;
      if (previous.key !== resetKey) return;
      scroll.current = {
        key: resetKey,
        value: {
          ...initialDayFeedShellScroll,
          offset: previous.value.offset,
          turnOffset: previous.value.offset,
        },
      };
      if (!previous.value.navigationVisible)
        setNavigation({ key: resetKey, visible: true });
    },
    observeVisibleDates,
    navigationVisible: navigation.key === resetKey ? navigation.visible : true,
    visibleDates: visible.key === resetKey ? visible.range : null,
  };
}
const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    introControls: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      maxWidth: "100%",
      gap: visual.space.heading,
    },
    titleTarget: {
      minHeight: 44,
      minWidth: 44,
      maxWidth: "100%",
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: visual.space.heading,
    },
    title: {
      ...visual.type.tripRowTitle,
      color: colors.textPrimary,
      textAlign: "center",
      flexShrink: 1,
    },
    emptyExpandedIntroduction: { paddingTop: 0, paddingBottom: visual.space.heading },
    expandedIntroduction: {
      paddingTop: visual.space.heading,
      paddingBottom: visual.space.card,
      alignItems: "center",
      borderBottomLeftRadius: 0,
      borderBottomRightRadius: 0,
      backgroundColor: colors.tripIntroduction,
    },
    expandedWithMountains: { paddingBottom: 0 },
    mountainsBand: {
      alignSelf: "stretch",
      height: 44,
      marginHorizontal: -visual.space.page,
      marginTop: -visual.space.heading,
      overflow: "hidden",
    },
    mountains: { position: "absolute", top: 0, width: "100%" },
    darkMountains: { tintColor: colors.accent, opacity: 0.42 },
    expandedDestination: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: visual.space.heading,
      maxWidth: "100%",
    },
    expandedDestinationLabel: {
      ...visual.type.row,
      color: colors.accent,
      textAlign: "center",
      flexShrink: 1,
    },
    expandedRange: {
      flexShrink: 1,
      justifyContent: "center",
      maxWidth: "100%",
      paddingHorizontal: visual.space.page,
      paddingVertical: visual.space.heading,
      borderRadius: visual.radius.pill,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.floatingSurface,
      backgroundColor: colors.floatingSelected,
    },
    expandedRangeLabel: {
      ...visual.type.row,
      color: colors.accent,
      textAlign: "center",
      flexShrink: 1,
    },
    introduction: {
      paddingHorizontal: visual.space.page,
      paddingVertical: visual.space.card,
      gap: visual.space.heading,
      backgroundColor: colors.accentSurface,
      borderBottomLeftRadius: visual.radius.card,
      borderBottomRightRadius: visual.radius.card,
      overflow: "hidden",
    },
    decoration: {
      position: "absolute",
      right: "-15%",
      bottom: "-70%",
      width: "75%",
      aspectRatio: 1,
      borderRadius: 999,
      backgroundColor: colors.accent,
      opacity: 0.035,
    },
    flexible: { flex: 1, flexShrink: 1 },
    contextRow: { flexDirection: "row", alignItems: "center", gap: visual.space.heading },
    rangeTarget: {
      minHeight: 44,
      flexDirection: "row",
      alignItems: "center",
      gap: visual.space.heading,
    },
    heading: { ...visual.type.tripHeroTitle, color: colors.textPrimary },
    meta: { ...visual.type.meta, color: colors.textSecondary },
  });
