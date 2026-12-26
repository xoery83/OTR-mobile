import { router } from "expo-router";
import { SheetScrollView } from "@/components/SheetScrollView";
import { hostedDayCalendarEnabled, stageDayCalendar, releaseDayCalendar, readDayCalendar, updateDayCalendarDates } from "./dayCalendarHandoff";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { SheetHeader } from "@/components/SheetHeader";
import { UiText } from "@/ui/controls";
import { getFormatLocale, t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";
import { validateCalendarDate } from "@/domain/trip/dayReadModel";
import { wholeTripCalendarDates } from "./tripListPresentation";
import type { DayFeedShellVisibleDates } from "./dayFeedShellState";

export type DayFeedCalendarMarker = "Plans" | "Stay" | "Transport";
export type DayFeedCalendarSummary = Readonly<{
  date: string;
  placeTransitionLabel?: string;
  markers: readonly DayFeedCalendarMarker[];
}>;
export type DayFeedCalendarCopy = Readonly<{
  unknownBounds: string;
  markers: Record<DayFeedCalendarMarker, string>;
}>;
type Bounds = { start: string; end: string };
export function dayFeedCalendarBounds(
  start?: string | null,
  end?: string | null,
): Bounds | null {
  try {
    if (!start || !end || validateCalendarDate(start) > validateCalendarDate(end))
      return null;
    return { start, end };
  } catch {
    return null;
  }
}
export function dayFeedCalendarMonths(bounds: Bounds): string[] {
  const first = +bounds.start.slice(0, 4) * 12 + +bounds.start.slice(5, 7) - 1;
  const last = +bounds.end.slice(0, 4) * 12 + +bounds.end.slice(5, 7) - 1;
  return Array.from({ length: last - first + 1 }, (_, offset) => {
    const month = first + offset;
    return `${String(Math.floor(month / 12)).padStart(4, "0")}-${String((month % 12) + 1).padStart(2, "0")}`;
  });
}
export function dayFeedCalendarCells(month: string): (string | null)[] {
  const first = new Date(`${month}-01T12:00:00Z`);
  const leading = (first.getUTCDay() + 6) % 7;
  const end = new Date(first);
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  const count = end.getUTCDate();
  return Array.from({ length: Math.ceil((leading + count) / 7) * 7 }, (_, index) => {
    const day = index - leading + 1;
    return day >= 1 && day <= count ? `${month}-${String(day).padStart(2, "0")}` : null;
  });
}
// Core bounds stay the confirmed Trip range; coverage only exposes supplied reader dates.
export function dayFeedCalendarCoverage(
  start: string | null | undefined,
  end: string | null | undefined,
  readerDates: readonly string[],
  selected?: string | null,
) {
  const core = dayFeedCalendarBounds(start, end);
  const candidates = readerDates.flatMap((date) => {
    try {
      return [validateCalendarDate(date)];
    } catch {
      return [];
    }
  });
  let anchor = core?.start ?? candidates[0];
  try {
    if (selected) anchor = validateCalendarDate(selected);
  } catch {
    // Invalid route state cannot create a selectable date.
  }
  const dates = anchor
    ? wholeTripCalendarDates(
        { startDate: core?.start ?? null, endDate: core?.end ?? null },
        candidates,
        anchor,
      )
    : [];
  return {
    core,
    dates: new Set(dates),
    months: dates.length
      ? dayFeedCalendarMonths({ start: dates[0], end: dates[dates.length - 1] })
      : [],
  };
}
const dateValue = (date: string) => new Date(`${date}T12:00:00Z`);
const noCalendarDates: readonly string[] = [];
const markers: readonly DayFeedCalendarMarker[] = ["Plans", "Stay", "Transport"];

export type DayFeedCalendarProps = {
  visible: boolean;
  onClose(): void;
  onSelect(date: string): void;
  tripName: string;
  rangeLabel?: string;
  tripStart?: string | null;
  tripEnd?: string | null;
  selectedDate?: string | null;
  visibleDates?: DayFeedShellVisibleDates | null;
  today?: string | null;
  dates?: readonly string[];
  summaries: readonly DayFeedCalendarSummary[];
  copy: DayFeedCalendarCopy;
  hostedScope?: string;
};

export function DayFeedCalendarSheet(props: DayFeedCalendarProps) {
  return hostedDayCalendarEnabled && props.hostedScope ? <HostedDayCalendarLink {...props} /> :
    <DayFeedCalendarContent {...props} />;
}

function HostedDayCalendarLink(props: DayFeedCalendarProps) {
  const { hostedScope, visible } = props;
  const owner = useRef<DayFeedCalendarProps | null>(null);
  const invocation = useRef<string>(undefined);
  useLayoutEffect(() => {
    owner.current = props;
    updateDayCalendarDates(invocation.current, props);
    return () => { owner.current = null; };
  }, [props]);
  useEffect(() => {
    if (!visible || !owner.current || readDayCalendar(invocation.current)) return;
    const initial = owner.current;
    const generation = getAccountGeneration();
    let finished = false;
    const isCurrent = () => !finished && Boolean(owner.current?.visible) &&
      owner.current?.hostedScope === hostedScope && generation === getAccountGeneration();
    const canSelect = (date: string) => {
      const current = owner.current;
      if (!current || !isCurrent()) return false;
      return dayFeedCalendarCoverage(current.tripStart, current.tripEnd, current.dates ?? [], current.selectedDate)
        .dates.has(date);
    };
    const id = stageDayCalendar({
      ...initial,
      isCurrent,
      canSelect,
      onSelect: date => {
        if (!canSelect(date)) return;
        finished = true;
        owner.current?.onSelect(date);
      },
      onClose: () => {
        if (!isCurrent()) return;
        finished = true;
        owner.current?.onClose();
      },
    });
    invocation.current = id;
    router.navigate({ pathname: "/day-calendar", params: { invocation: id } });
    return () => {
      releaseDayCalendar(id);
      if (invocation.current === id) invocation.current = undefined;
    };
  }, [hostedScope, visible]);
  return null;
}

// Summaries are already authorized and assigned by the owning Day reader, never inferred here.
export function DayFeedCalendarContent({
  visible, onClose, onSelect, tripName, rangeLabel, tripStart, tripEnd,
  selectedDate, visibleDates, today, dates = noCalendarDates, summaries, copy, hosted = false,
}: DayFeedCalendarProps & { hosted?: boolean }) {
  const locale = useUiLocale();
  const styles = useThemedStyles(createStyles);
  const todayLabel = t("dayShell.calendar.today");
  const formatter = useMemo(() => {
    const region = getFormatLocale();
    const fullDate = new Intl.DateTimeFormat(region, { dateStyle: "full", timeZone: "UTC" });
    const month = new Intl.DateTimeFormat(region, { year: "numeric", month: "long", timeZone: "UTC" });
    const weekday = new Intl.DateTimeFormat(region, { weekday: "narrow", timeZone: "UTC" });
    const number = new Intl.NumberFormat(region);
    return {
      fullDate,
      month,
      weekdays: Array.from({ length: 7 }, (_, day) =>
        weekday.format(dateValue(`2021-11-0${day + 1}`))),
      days: Array.from({ length: 31 }, (_, day) => number.format(day + 1)),
    };
  // UI locale updates also change the active format locale.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locale]);
  const insets = useSafeAreaInsets();
  const { width, fontScale } = useWindowDimensions();
  const [sheetWidth, setSheetWidth] = useState(width);
  const gridWidth = Math.max(
    sheetWidth - visual.space.page * 2,
    Math.max(44, Math.ceil(32 * fontScale)) * 7,
  );
  const scroll = useRef<ScrollView>(null);
  const positioned = useRef(false);
  const offsets = useRef<Record<string, number>>({});
  const coverage = useMemo(
    () => dayFeedCalendarCoverage(tripStart, tripEnd, dates, selectedDate),
    [tripStart, tripEnd, dates, selectedDate],
  );
  const bounds = coverage.core;
  const months = coverage.months;
  const visibleFirst = visibleDates?.first ?? selectedDate;
  const visibleLast = visibleDates?.last ?? selectedDate;
  const inViewport = (date: string | null | undefined) =>
    !!date && !!visibleFirst && !!visibleLast &&
    date >= visibleFirst && date <= visibleLast && coverage.dates.has(date);
  const openingDate = visibleDates && coverage.dates.has(visibleDates.first)
    ? visibleDates.first
    : selectedDate;
  const selectedMonth = months.includes(openingDate?.slice(0, 7) ?? "")
    ? openingDate!.slice(0, 7)
    : months[0];
  const summaryByDate = useMemo(
    () => new Map(summaries.map((summary) => [summary.date, summary])),
    [summaries],
  );
  useEffect(() => {
    positioned.current = false;
  }, [visible, selectedMonth, tripStart, tripEnd]);
  const position = () => {
    if (
      !visible ||
      positioned.current ||
      !scroll.current ||
      offsets.current[selectedMonth] === undefined
    )
      return;
    scroll.current.scrollTo({ y: offsets.current[selectedMonth], animated: false });
    positioned.current = true;
  };
  const CalendarScroll = hosted ? SheetScrollView : ScrollView;
  const content = (
    <View
      style={styles.sheet}
      onLayout={({ nativeEvent }) => setSheetWidth(nativeEvent.layout.width)}
    >
      {hosted ? null : <SheetHeader title={tripName} onLeft={onClose} safeTop={false} />}
      {rangeLabel ? <UiText style={styles.range}>{rangeLabel}</UiText> : null}
      <CalendarScroll
        keyboardShouldPersistTaps="handled"
        ref={scroll}
        style={styles.sheet}
        contentContainerStyle={[
          styles.content,
          { paddingBottom: (hosted ? 0 : insets.bottom) + visual.space.page },
        ]}
        onScrollBeginDrag={() => {
          positioned.current = true;
        }}
        onContentSizeChange={position}
      >
        {!bounds ? (
          <UiText style={styles.secondary}>{copy.unknownBounds}</UiText>
        ) : null}
        {months.map((month) => (
          <View
            key={month}
            style={styles.month}
            onLayout={({ nativeEvent }) => {
              offsets.current[month] = nativeEvent.layout.y;
              position();
            }}
          >
            <UiText accessibilityRole="header" style={styles.monthTitle}>
              {formatter.month.format(dateValue(`${month}-01`))}
            </UiText>
            <ScrollView
              keyboardShouldPersistTaps="handled"
              horizontal
              style={styles.horizontal}
              showsHorizontalScrollIndicator={
                gridWidth > sheetWidth - visual.space.page * 2
              }
            >
              <View style={[styles.grid, { width: gridWidth }]}>
                {formatter.weekdays.map((weekday, day) => (
                  <UiText key={day} style={styles.weekday}>{weekday}</UiText>
                ))}
                {dayFeedCalendarCells(month).map((date, index, cells) => {
                  if (!date)
                    return <View key={`blank-${index}`} style={styles.blank} />;
                  const allowed = coverage.dates.has(date);
                  const inCoreRange =
                    !!bounds && date >= bounds.start && date <= bounds.end;
                  const summary = allowed ? summaryByDate.get(date) : undefined;
                  const hints = markers.filter((marker) =>
                    summary?.markers.includes(marker),
                  );
                  const inView = inViewport(date);
                  const isToday = date === today;
                  const column = index % 7;
                  return (
                    <Pressable
                      key={date}
                      style={[
                        styles.cell,
                        inCoreRange && styles.inRange,
                      ]}
                      accessibilityRole="button"
                      accessibilityState={{ disabled: !allowed }}
                      disabled={!allowed}
                      accessibilityLabel={[
                        formatter.fullDate.format(dateValue(date)),
                        isToday && todayLabel,
                        inView && t("dayShell.calendar.inView"),
                        summary?.placeTransitionLabel,
                        ...hints.map((marker) => copy.markers[marker]),
                      ]
                        .filter(Boolean)
                        .join(", ")}
                      onPress={() => {
                        if (!allowed) return;
                        if (!hosted) onClose();
                        onSelect(date);
                      }}
                    >
                      {inView ? (
                        <View
                          pointerEvents="none"
                          accessible={false}
                          style={[
                            styles.viewportOutline,
                            (column === 0 || !inViewport(cells[index - 1])) && styles.viewportStart,
                            (column === 6 || !inViewport(cells[index + 1])) && styles.viewportEnd,
                          ]}
                        />
                      ) : null}
                      <UiText style={[styles.day, !allowed && styles.muted]}>
                        {formatter.days[+date.slice(8) - 1]}
                      </UiText>
                      <View style={styles.markers}>
                        {hints.map((marker) => (
                          <View key={marker} style={[styles.marker, styles[marker]]} />
                        ))}
                      </View>
                      <UiText
                        accessible={false}
                        accessibilityElementsHidden
                        importantForAccessibility="no-hide-descendants"
                        numberOfLines={1}
                        style={[styles.todayLabel, !isToday && styles.hiddenLabel]}
                      >
                        {todayLabel}
                      </UiText>
                      {summary?.placeTransitionLabel ? (
                        <UiText numberOfLines={1} style={styles.place}>
                          {summary.placeTransitionLabel}
                        </UiText>
                      ) : null}
                    </Pressable>
                  );
                })}
              </View>
            </ScrollView>
          </View>
        ))}
      </CalendarScroll>
    </View>
  );
  if (hosted) return content;
  return (
    <Modal
      visible={visible}
      presentationStyle="pageSheet"
      animationType="slide"
      allowSwipeDismissal
      onRequestClose={onClose}
      onShow={position}
    >
      {content}
    </Modal>
  );
}
const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    sheet: { flex: 1, backgroundColor: colors.surface },
    content: { paddingHorizontal: visual.space.page, gap: visual.space.section },
    range: {
      ...visual.type.meta,
      color: colors.textSecondary,
      paddingHorizontal: visual.space.page,
      paddingBottom: visual.space.card,
    },
    secondary: { ...visual.type.meta, color: colors.textSecondary },
    month: { gap: visual.space.card },
    monthTitle: { ...visual.type.section, color: colors.textPrimary },
    horizontal: { flexGrow: 0 },
    grid: { flexDirection: "row", flexWrap: "wrap", alignItems: "stretch" },
    weekday: {
      ...visual.type.meta,
      color: colors.textSecondary,
      width: `${100 / 7}%`,
      textAlign: "center",
      paddingVertical: visual.space.heading,
    },
    blank: { width: `${100 / 7}%` },
    cell: {
      width: `${100 / 7}%`,
      minHeight: 60,
      paddingVertical: visual.space.heading,
      alignItems: "center",
      gap: 3,
    },
    inRange: { backgroundColor: colors.accentSurface },
    viewportOutline: {
      position: "absolute",
      top: 2,
      bottom: 2,
      left: 0,
      right: 0,
      borderColor: colors.accent,
      borderTopWidth: 1,
      borderBottomWidth: 1,
    },
    viewportStart: {
      left: 2,
      borderLeftWidth: 1,
      borderTopLeftRadius: visual.radius.control,
      borderBottomLeftRadius: visual.radius.control,
    },
    viewportEnd: {
      right: 2,
      borderRightWidth: 1,
      borderTopRightRadius: visual.radius.control,
      borderBottomRightRadius: visual.radius.control,
    },
    day: { ...visual.type.tripRowTitle, color: colors.textPrimary, textAlign: "center" },
    muted: { color: colors.disabled },
    place: { ...visual.type.navigation, color: colors.textSecondary, maxWidth: "100%" },
    markers: { height: 5, flexDirection: "row", gap: 3 },
    todayLabel: { ...visual.type.navigation, color: colors.accent, maxWidth: "100%" },
    hiddenLabel: { opacity: 0 },
    marker: { width: 5, height: 5, borderRadius: visual.radius.pill },
    Plans: { backgroundColor: colors.chart1 },
    Stay: { backgroundColor: colors.chart2 },
    Transport: { backgroundColor: colors.textSecondary },
  });
