import { DayReadSkeleton } from "./DayReadSkeleton";
import { PendingSyncDot } from "./PendingSyncDot";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useIsFocused } from "expo-router/react-navigation";
import { AppState, Pressable, StyleSheet, View } from "react-native";
import { AppIcon } from "@/components/AppIcon";
import {
  getAccountGeneration,
  subscribeAccountGeneration,
} from "@/data/auth/accountGeneration";
import {
  readTripTodaysJourney,
  type createTripTodaysJourneyReader,
} from "@/data/repositories/tripTodaysJourneyRepository";
import { readDiagnosticsDebugMode } from "@/data/repositories/defaultLedgerReportingRepository";
import { UiButton, UiText as Text } from "@/ui/controls";
import { formatUiDate, formatUiNumber, t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";
import {
  coreNeutralInterval,
  type CoreBoundaryView,
  type CorePlaceView,
  type CoreDayRow,
} from "@/domain/trip/tripCoreV2Day";

import type { TodaysJourney, TodayItem } from "@/domain/trip/todaysJourney";
import { dayHeaderPresentation } from "./dayHeaderPresentation";
import { manualItineraryTypes } from "./manualItineraryTypes";
import { transportMode } from "./ScheduledTransportRow";
import { durationLabel } from "./FlightRows";

type Reader = ReturnType<typeof createTripTodaysJourneyReader>;
export type TodaysJourneyRead = NonNullable<Awaited<ReturnType<Reader["read"]>>>;
export type LocalTodaysJourneyRead = NonNullable<
  Awaited<ReturnType<Reader["readLocal"]>>
>;
type AnyTodayRead = TodaysJourneyRead | LocalTodaysJourneyRead;
function localRead(value: AnyTodayRead): value is LocalTodaysJourneyRead {
  return "kind" in value.source && value.source.kind === "LOCAL_MANUAL_COMMITTED";
}
type Item = NonNullable<Awaited<ReturnType<Reader["resolveItem"]>>>;
export type TodaysJourneyCopy = {
  title: string;
  openToday: string;
  upcoming: string;
  plans: string;
  free: string;
  later: string;
  tonight: string;
  multipleStays: string;
  loading: string;
  unavailable: string;
  planningTitle?: string;
  planningDate?: string;
  planningStay?: string;
  planningEmpty?: string;
  planningLater?: string;
  timezoneUnknown?: string;
  chooseDay?: string;
};
type Occurrence = { role: string; date: string };
export type TodaysJourneyWidgetProps = {
  localOnly?: boolean;
  loadReader?: typeof readTripTodaysJourney;
  tripId: string;
  zone: string | null;
  planningDate?: string | null;
  // Only the owning, identity-guarded DEV Reference perspective supplies this.
  now?: string;
  copy: TodaysJourneyCopy;
  refreshKey?: number;
  tripStartDate?: string | null;
  destinationForDate?: (date: string) => string | null;
  onAddPlan?: (date: string) => void;
  onImport?: () => void;
  onOpenLocalItem?: (
    item: NonNullable<Awaited<ReturnType<Reader["resolveLocalItem"]>>>,
    occurrence: Occurrence,
  ) => Promise<void> | void;
  onOpenDayChooser?: () => Promise<void> | void;
  onOpenLocalToday?: (read: LocalTodaysJourneyRead, date: string) => Promise<void> | void;
  onOpenToday: (read: TodaysJourneyRead, date: string) => Promise<void> | void;
  onOpenItem: (item: Item, occurrence: Occurrence) => Promise<void> | void;
};
const timeLabel = (time?: CoreBoundaryView) => {
  const local = time?.localTime?.match(/^([0-2][0-9]:[0-5][0-9])/);
  const clock = local ? new Date(`2000-01-01T${local[1]}:00Z`) : null;
  const at =
    clock ??
    (time?.comparable && time.instant && time.zoneId ? new Date(time.instant) : null);
  return at && Number.isFinite(at.getTime())
    ? formatUiDate(at, {
        hour: "numeric",
        minute: "2-digit",
        timeZone: clock ? "UTC" : time?.zoneId,
      })
    : null;
};
const text = (value: unknown) =>
  typeof value === "string" && value.trim() ? value : null;
const placeLabel = (place?: CorePlaceView) =>
  place?.authoredLabel ??
  place?.authoredText ??
  place?.acceptedAddress ??
  place?.authoredAddress ??
  null;
const joined = (parts: (string | null | undefined)[]) =>
  parts.filter(Boolean).join(" · ");
const arrow = (from: string | null, to: string | null) =>
  from && to ? `${from} → ${to}` : (from ?? to);
const endpointName = (endpoint?: NonNullable<TodayItem["schedule"]["origin"]>) =>
  text(endpoint?.airportCode) ?? placeLabel(endpoint?.place);
function summarize(row: CoreDayRow, item?: TodayItem) {
  const role = row.rowKey.projectionRole;
  const details = item?.details;
  const origin = item?.schedule.origin;
  const destination = item?.schedule.destination;
  const service = details?.service as
    { transportSubtype?: string; serviceLiteral?: string } | undefined;
  const mode =
    row.family === "P5" && service?.transportSubtype
      ? transportMode(service.transportSubtype)
      : null;
  const icon =
    mode?.icon ??
    manualItineraryTypes.find((type) => type.id === row.family)?.icon ??
    ("calendar" as const);
  const flightServices = details?.services as
    { attribution?: string; serviceLiteral?: string }[] | undefined;
  const flightNumber =
    text(
      (flightServices?.find((s) => s.attribution === "MARKETING") ?? flightServices?.[0])
        ?.serviceLiteral,
    ) ?? text(details?.flightNumberLiteral);
  const flight =
    row.family === "P2" && origin && destination ? { origin, destination } : null;
  const route = arrow(endpointName(origin), endpointName(destination));
  const start = origin?.time ?? item?.schedule.start;
  const end = destination?.time ?? item?.schedule.end;
  const interval =
    ["P1", "P2", "P5"].includes(row.family) &&
    !["END", "DESTINATION"].includes(role) &&
    start &&
    end;
  const startLabel = timeLabel(interval ? start : row.displayTime);
  const endLabel = interval ? timeLabel(end) : null;
  const time = startLabel && endLabel ? `${startLabel}–${endLabel}` : startLabel;
  const event =
    row.family === "P3"
      ? t(
          role === "CHECKIN"
            ? "p3.role.checkin"
            : role === "CHECKOUT"
              ? "p3.role.checkout"
              : "p3.role.stay",
        )
      : row.family === "P4"
        ? t(role === "RETURN" ? "p4.return" : "p4.pickup")
        : null;
  const nights =
    row.family === "P3" && typeof details?.nights === "number" && details.nights > 0
      ? t(details.nights === 1 ? "tripHome.today.oneNight" : "tripHome.today.nights", {
          count: formatUiNumber(details.nights),
        })
      : null;
  const title =
    (row.family === "P2"
      ? flightNumber
      : row.family === "P3"
        ? text(details?.propertyName)
        : row.family === "P5"
          ? text(service?.serviceLiteral)
          : null) ?? row.title;
  const place = placeLabel(row.place);
  const subtitle = joined([
    event,
    route ?? place,
    nights,
    row.family === "P4"
      ? (text(details?.actualVehicleModel) ?? text(details?.reservedCategory))
      : null,
    mode ? t(mode.key) : null,
  ]);
  const facts = details?.operationalFacts as
    { role: string; time: CoreBoundaryView }[] | undefined;
  const meeting =
    row.family === "P5"
      ? timeLabel(facts?.find((fact) => fact.role === "MEETING")?.time)
      : null;
  const flightInterval = flight
    ? coreNeutralInterval(flight.origin.time, flight.destination.time)
    : null;
  const flightMinutes = flightInterval
    ? Number(flightInterval.microseconds) / 60000000
    : null;
  const flightDuration =
    flightMinutes && Number.isSafeInteger(flightMinutes)
      ? durationLabel(flightMinutes)
      : null;
  return { icon, flight, flightDuration, title, subtitle, time, meeting };
}
export function TodaysJourneyWidget({
  localOnly = false,
  tripId,
  zone,
  planningDate,
  loadReader = readTripTodaysJourney,
  now,
  copy,
  onOpenToday,
  onOpenLocalToday,
  onOpenLocalItem,
  onOpenDayChooser,
  refreshKey = 0,
  tripStartDate = null,
  destinationForDate,
  onAddPlan,
  onImport,
  onOpenItem,
}: TodaysJourneyWidgetProps) {
  useUiLocale();
  const focused = useIsFocused();
  const styles = useThemedStyles(createStyles);
  const colors = useUiTheme();
  const generation = useSyncExternalStore(
    subscribeAccountGeneration,
    getAccountGeneration,
  );
  const readKey = `${generation}/${tripId}/${zone}/${planningDate ?? ""}/${now ?? ""}`;
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [read, setRead] = useState<AnyTodayRead | null>(null);
  const [status, setStatus] = useState<"LOADING" | "READY" | "UNAVAILABLE">("LOADING");
  const [debug, setDebug] = useState<{
    key: string;
    generation: number;
    enabled: boolean;
  } | null>(null);
  const request = useRef(0);
  const clock = useCallback(
    () => ({ now: now ?? new Date().toISOString(), zone, planningDate }),
    [now, zone, planningDate],
  );
  const load = useCallback(async () => {
    const ticket = ++request.current;
    try {
      const reader = await loadReader();
      const [value, debugMode] = await Promise.all([
        reader
          .readLocal(tripId, clock())
          .then<AnyTodayRead | null>((local) => local ?? reader.read(tripId, clock())),
        readDiagnosticsDebugMode().catch(() => false),
      ]);
      if (ticket !== request.current || generation !== getAccountGeneration()) return;
      setDebug({ key: readKey, generation, enabled: debugMode });
      setLoadedKey(readKey);
      setRead(value);
      setStatus(value ? "READY" : "UNAVAILABLE");
    } catch {
      if (ticket === request.current && generation === getAccountGeneration()) {
        setDebug(null);
        setLoadedKey(readKey);
        setRead(null);
        setStatus("UNAVAILABLE");
      }
    }
  }, [tripId, clock, generation, readKey, loadReader]);
  const cancelPending = useCallback(() => {
    request.current++;
  }, []);
  useEffect(() => {
    if (!focused) return;
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void load();
    });
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") void load();
    });
    return () => {
      active = false;
      cancelPending();
      sub.remove();
    };
  }, [focused, load, cancelPending, refreshKey]);
  const visible =
    loadedKey === readKey &&
    read?.scope.tripId === tripId &&
    read.scope.generation === generation &&
    read.today.zone === zone
      ? read
      : null;
  const open = useCallback(
    async (row?: CoreDayRow, targetDate?: string) => {
      if (!visible || generation !== getAccountGeneration()) return;
      const ticket = request.current;
      try {
        const reader = await loadReader();
        if (row) {
          const itemId = row.itemRef;
          const occurrence = {
            role: row.rowKey.projectionRole,
            date: row.rowKey.localDate,
          };
          if (localRead(visible)) {
            const item = await reader.resolveLocalItem(tripId, itemId, visible);
            if (!item || !onOpenLocalItem) throw new Error("TODAY_ITEM_UNAVAILABLE");
            if (ticket === request.current && generation === getAccountGeneration())
              await onOpenLocalItem(item, occurrence);
          } else {
            const item = await reader.resolveItem(tripId, itemId, visible, clock());
            if (!item) throw new Error("TODAY_ITEM_UNAVAILABLE");
            if (ticket === request.current && generation === getAccountGeneration())
              await onOpenItem(item, occurrence);
          }
        } else {
          const current = localRead(visible)
            ? await reader.readLocal(tripId, clock())
            : await reader.read(tripId, clock());
          if (
            !current ||
            current.scope.accountId !== visible.scope.accountId ||
            current.today.date !== visible.today.date ||
            (targetDate && current.today.tomorrow?.rowKey.localDate !== targetDate) ||
            JSON.stringify(current.source) !== JSON.stringify(visible.source)
          )
            throw new Error("TODAY_HEADER_UNAVAILABLE");
          if (ticket === request.current && generation === getAccountGeneration()) {
            const date = targetDate ?? current.today.date;
            if (localRead(current)) await onOpenLocalToday?.(current, date);
            else await onOpenToday(current, date);
          }
        }
      } catch {
        if (ticket === request.current && generation === getAccountGeneration()) {
          setRead(null);
          setStatus("UNAVAILABLE");
        }
      }
    },
    [
      visible,
      generation,
      loadReader,
      clock,
      tripId,
      onOpenLocalItem,
      onOpenItem,
      onOpenLocalToday,
      onOpenToday,
    ],
  );
  const today = visible?.today;
  const calendar =
    today &&
    dayHeaderPresentation({
      date: today.date,
      start: tripStartDate,
      today: today.date,
      style: "B",
    });
  const at = today ? new Date(`${today.date}T12:00:00Z`) : null;
  const dateName = at
    ? formatUiDate(at, { dateStyle: "full", timeZone: "UTC" })
    : undefined;
  const weekday = at ? formatUiDate(at, { weekday: "short", timeZone: "UTC" }) : null;
  const destination = today && destinationForDate?.(today.date);
  const canOpenDay = visible && (!localRead(visible) || onOpenLocalToday);
  const localPending = !!visible && !localOnly && localRead(visible);
  const timed =
    today?.later.filter((row) => !today.secondaryUntimed?.includes(row.itemRef)) ?? [];
  const unscheduled =
    today?.later.filter((row) => today.secondaryUntimed?.includes(row.itemRef)) ?? [];
  return (
    <View style={styles.widget}>
      <View style={styles.line}>
        {calendar && today ? (
          <View style={styles.calendar} accessibilityLabel={dateName}>
            <Text style={styles.calendarWeek}>{weekday}</Text>
            <Text style={styles.calendarDay}>{calendar.badgeBottom}</Text>
          </View>
        ) : null}
        <View style={styles.copy}>
          <Text accessibilityRole="header" style={styles.heading}>
            {calendar?.ordinal && today?.zone
              ? t("tripHome.today.day", { day: formatUiNumber(calendar.ordinal) })
              : copy.title}
          </Text>
          {destination ? <Text style={styles.meta}>{destination}</Text> : null}
        </View>
        {canOpenDay || (!today && onOpenDayChooser) ? (
          <UiButton
            label={copy.openToday}
            variant="text"
            size="compact"
            onPress={() => (canOpenDay ? void open() : void onOpenDayChooser?.())}
          />
        ) : null}
      </View>
      {today ? (
        <>
          {debug?.enabled &&
          debug.key === readKey &&
          debug.generation === generation &&
          today.zone === null ? (
            <>
              {copy.timezoneUnknown ? (
                <Text style={styles.meta}>{copy.timezoneUnknown}</Text>
              ) : null}
              {copy.planningDate ? (
                <Text style={styles.meta}>{copy.planningDate}</Text>
              ) : null}
            </>
          ) : null}
          {today.primary ? (
            <TodayPlanCard
              row={today.primary}
              today={today}
              variant="hero"
              copy={copy}
              localPending={localPending}
              onPress={() => void open(today.primary!)}
            />
          ) : (
            <View style={styles.context}>
              <Text style={styles.item}>
                {today.primaryKind === "EARLIER"
                  ? t("tripHome.today.noMore")
                  : today.zone === null
                    ? (copy.planningEmpty ?? copy.free)
                    : copy.free}
              </Text>
              {today.empty && onAddPlan ? (
                <Text style={styles.meta}>{t("tripHome.today.emptyHint")}</Text>
              ) : null}
            </View>
          )}
          {timed.length ? (
            <View>
              <Text style={styles.section}>
                {today.primaryKind === "NOW"
                  ? t("tripHome.today.coming")
                  : today.zone
                    ? copy.later
                    : copy.plans}
              </Text>
              {timed.map((row) => (
                <TodayPlanCard
                  key={row.itemRef}
                  row={row}
                  today={today}
                  variant="row"
                  copy={copy}
                  localPending={localPending}
                  onPress={() => void open(row)}
                />
              ))}
            </View>
          ) : null}
          {unscheduled.length ? (
            <View>
              <Text style={styles.section}>{t("tripHome.today.untimed")}</Text>
              {unscheduled.map((row) => (
                <TodayPlanCard
                  key={row.itemRef}
                  row={row}
                  today={today}
                  variant="row"
                  copy={copy}
                  localPending={localPending}
                  onPress={() => void open(row)}
                />
              ))}
            </View>
          ) : null}
          {canOpenDay && today.remainingCount ? (
            <UiButton
              label={t("tripHome.today.remaining", {
                count: formatUiNumber(today.remainingCount),
              })}
              size="compact"
              variant="text"
              onPress={() => void open()}
            />
          ) : null}
          {canOpenDay && today.earlierCount ? (
            <View style={styles.line}>
              <Text style={[styles.meta, styles.copy]}>
                {t(
                  today.earlierCount === 1
                    ? "tripHome.today.earlierOne"
                    : "tripHome.today.earlier",
                  { count: formatUiNumber(today.earlierCount) },
                )}
              </Text>
              <UiButton
                label={t("tripHome.today.view")}
                size="compact"
                variant="text"
                onPress={() => void open()}
              />
            </View>
          ) : null}
          {today.tonight ? (
            <TodayPlanCard
              row={today.tonight}
              today={today}
              variant="tonight"
              copy={copy}
              localPending={localPending}
              onPress={() => void open(today.tonight!)}
            />
          ) : null}
          {today.multipleStays ? (
            <Text style={styles.meta}>{copy.multipleStays}</Text>
          ) : null}
          {canOpenDay && today.tomorrow ? (
            <Pressable
              accessibilityRole="button"
              style={[styles.context, styles.line]}
              onPress={() => void open(undefined, today.tomorrow?.rowKey.localDate)}
            >
              <AppIcon name="calendar" size={18} color={colors.accent} />
              <View style={styles.copy}>
                <Text style={styles.meta}>{t("fidelity.tomorrow")}</Text>
                <Text style={styles.item} numberOfLines={2}>
                  {today.tomorrow.title}
                </Text>
              </View>
              <AppIcon name="chevron.right" size={14} color={colors.textSecondary} />
            </Pressable>
          ) : null}
          {(today.empty && (onAddPlan || onImport)) ||
          (today.primary && !today.later.length && !today.earlierCount && onAddPlan) ? (
            <View style={styles.actions}>
              {onAddPlan ? (
                <View style={styles.copy}>
                  <UiButton
                    label={t("tripHome.today.add")}
                    variant={today.empty ? "primary" : "text"}
                    size="compact"
                    onPress={() => onAddPlan(today.date)}
                  />
                </View>
              ) : null}
              {today.empty && onImport ? (
                <View style={styles.copy}>
                  <UiButton
                    label={t("tripHome.today.import")}
                    variant={onAddPlan ? "outline" : "primary"}
                    size="compact"
                    onPress={onImport}
                  />
                </View>
              ) : null}
            </View>
          ) : null}
        </>
      ) : loadedKey !== readKey || status === "LOADING" ? (
        <DayReadSkeleton compact />
      ) : (
        <Text accessibilityRole="alert" style={styles.meta}>
          {copy.unavailable}
        </Text>
      )}
    </View>
  );
}
function TodayPlanCard({
  row,
  today,
  variant,
  copy,
  localPending,
  onPress,
}: {
  row: CoreDayRow;
  today: TodaysJourney;
  variant: "hero" | "row" | "tonight";
  copy: TodaysJourneyCopy;
  localPending: boolean;
  onPress: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const colors = useUiTheme();
  const summary = summarize(
    row,
    today.items?.find((item) => item.itemId === row.itemRef),
  );
  const hero = variant === "hero";
  const flight = hero ? summary.flight : null;
  const pending = localPending && row.certificateGeneration === 0;
  const dayTime =
    row.rowKey.projectionRole === "DESTINATION" &&
    hero &&
    today.primaryKind === "NOW" &&
    flight
      ? [timeLabel(flight.origin.time), timeLabel(flight.destination.time)]
          .filter(Boolean)
          .join("–")
      : summary.time;
  const ends = (end: NonNullable<TodayItem["schedule"]["origin"]>, right: boolean) => {
    const name = endpointName(end);
    const time = timeLabel(end.time);
    const terminal = text(end.terminal);
    return (
      <View style={[styles.copy, right && styles.endRight]}>
        {name ? <Text style={styles.airport}>{name}</Text> : null}
        {time ? <Text style={styles.item}>{time}</Text> : null}
        {terminal ? (
          <Text style={styles.meta}>{t("flight.terminal", { terminal })}</Text>
        ) : null}
      </View>
    );
  };
  return (
    <Pressable
      key={row.itemRef}
      accessibilityRole="button"
      accessibilityLabel={joined([
        variant === "tonight" ? copy.tonight : null,
        summary.title,
        summary.subtitle,
        dayTime,
      ])}
      style={hero ? styles.hero : [styles.row, variant === "tonight" && styles.context]}
      onPress={onPress}
    >
      {hero ? (
        <View style={styles.line}>
          <Text style={styles.accent}>{heroLabel(today, copy)}</Text>
          {dayTime ? <Text style={styles.accent}>{dayTime}</Text> : null}
        </View>
      ) : null}
      {flight ? (
        <View style={styles.line}>
          {ends(flight.origin, false)}
          <View style={styles.flightCenter}>
            <Text style={styles.item}>
              {summary.title}
              {pending ? <PendingSyncDot /> : null}
            </Text>
            <AppIcon name={summary.icon} size={22} color={colors.accent} />
            {summary.flightDuration ? (
              <Text style={styles.meta}>{summary.flightDuration}</Text>
            ) : null}
          </View>
          {ends(flight.destination, true)}
        </View>
      ) : (
        <View style={hero ? styles.line : styles.rowBody}>
          {variant === "row" && summary.time ? (
            <Text style={styles.meta}>{summary.time}</Text>
          ) : null}
          <AppIcon name={summary.icon} size={hero ? 22 : 18} color={colors.accent} />
          <View style={styles.copy}>
            {variant === "tonight" ? (
              <Text style={styles.meta}>{copy.tonight}</Text>
            ) : null}
            <Text style={hero ? styles.heading : styles.item} numberOfLines={2}>
              {summary.title}
              {pending ? <PendingSyncDot /> : null}
            </Text>
            {variant !== "tonight" && summary.subtitle ? (
              <Text style={styles.meta} numberOfLines={2}>
                {summary.subtitle}
              </Text>
            ) : null}
            {hero && summary.meeting ? (
              <Text style={styles.meta}>
                {t("tripHome.today.meet", { time: summary.meeting })}
              </Text>
            ) : null}
          </View>
          <AppIcon name="chevron.right" size={14} color={colors.textSecondary} />
        </View>
      )}
    </Pressable>
  );
}
function heroLabel(today: TodaysJourney, copy: TodaysJourneyCopy) {
  switch (today.primaryKind) {
    case "NOW":
      return t("tripHome.today.now");
    case "UPCOMING":
      return copy.upcoming;
    case "TIME_NOT_SET":
      return t("tripHome.today.untimed");
    default:
      return copy.plans;
  }
}
const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    widget: { gap: visual.space.card },
    heading: { ...visual.type.section, color: colors.textPrimary },
    section: {
      ...visual.type.action,
      color: colors.textPrimary,
      paddingBottom: visual.space.heading,
    },
    item: { ...visual.type.row, color: colors.textPrimary, flexShrink: 1 },
    meta: { ...visual.type.meta, color: colors.textSecondary },
    accent: { ...visual.type.meta, color: colors.accent, flexShrink: 1 },
    airport: { ...visual.type.section, color: colors.textPrimary },
    actions: { flexDirection: "row", gap: visual.space.heading },
    calendar: {
      minWidth: 44,
      padding: visual.space.heading,
      alignItems: "center",
      backgroundColor: colors.accent,
      borderRadius: visual.radius.control,
    },
    calendarWeek: { ...visual.type.meta, color: colors.onAccent },
    calendarDay: { ...visual.type.section, color: colors.onAccent },
    copy: { flex: 1, gap: 3 },
    endRight: { alignItems: "flex-end" },
    flightCenter: { alignItems: "center", gap: visual.space.heading, flexShrink: 1 },
    line: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      gap: visual.space.heading,
    },
    hero: {
      backgroundColor: colors.accentSurface,
      borderRadius: visual.radius.card,
      padding: visual.space.card,
      gap: visual.space.card,
    },
    context: {
      backgroundColor: colors.groupedBackground,
      borderRadius: visual.radius.control,
      padding: visual.space.card,
      gap: visual.space.heading,
    },
    rowBody: {
      flexDirection: "row",
      alignItems: "center",
      gap: visual.space.heading,
      flex: 1,
    },
    row: {
      minHeight: 44,
      justifyContent: "center",
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.separator,
      paddingVertical: visual.space.heading,
    },
  });
