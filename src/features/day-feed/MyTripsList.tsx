import { useMemo, useSyncExternalStore } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { router } from "expo-router";
import type { MyTripsSignInIntent } from "@/features/auth/hostedSignIn";
import { getAccountGeneration, subscribeAccountGeneration } from "@/data/auth/accountGeneration";
import { AppIcon } from "@/components/AppIcon";
import { StartTripChoices } from "@/components/StartTripSheet";
import { MyTripsHero } from "./MyTripsHero";
import { FlatList, Pressable, StyleSheet, View } from "react-native";
import type { ImageSourcePropType } from "react-native";
import type { Trip } from "@/domain/trip/types";
import { parseTripPhotoCoverRef } from "@/domain/trip/tripCoverAssets";
import { stageTripHomeLaunchPreview } from "./tripHomeLaunchPreview";
import { validateCalendarDate } from "@/domain/trip/dayReadModel";
import type { TripListSummary } from "@/data/repositories/tripDiscoveryRepository";
import { UiButton, UiText as Text } from "@/ui/controls";
import { formatUiDate, t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";
import { tripCoverId, tripCoverSource } from "./tripCovers";
import { groupLocalTrips } from "./tripListPresentation";
import { TripCoverVisual } from "./TripCoverVisual";
import { tripDestinationDisplay } from "./tripDestinationDisplay";

export type TodayEntry = Readonly<{ date: string; zone: string }>;
type Props = {
  pastOnly?: boolean;
  emptyAccountKind?: "ACCOUNT" | "GUEST" | "SIGNED_OUT";
  trips: readonly Trip[];
  remoteTrips: readonly TripListSummary[];
  today: string;
  eligibleToday: Readonly<Record<string, TodayEntry>>;
  onOpen(id: string): void;
  onOpenToday(id: string): void;
  onCreate(): void;
  importOriginRouteKey?: string;
  onSignIn?(intent: MyTripsSignInIntent): void;
};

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
const dateLabel = (
  trip: Readonly<{ startDate: string | null; endDate: string | null }>,
) => {
  const start = knownDate(trip.startDate),
    end = knownDate(trip.endDate);
  return start && end
    ? t("myTrips.dateRange", {
        start: displayDate(start),
        end: displayDate(end),
      })
    : start
      ? t("myTrips.starts", { date: displayDate(start) })
      : end
        ? t("myTrips.ends", { date: displayDate(end) })
        : t("myTrips.datesToBeDecided");
};
type ListedTrip = Trip | TripListSummary;
const initialCoverCount = 10;
const coverKey = (trip: ListedTrip) =>
  JSON.stringify([trip.id, trip.selectedCoverAssetIdRaw, tripCoverId(trip)]);
const cardLabel = (trip: ListedTrip) =>
  tripDestinationDisplay(trip)
    ? t("myTrips.openTripDetails", {
        name: trip.name,
        date: dateLabel(trip),
        destination: tripDestinationDisplay(trip)!,
      })
    : t("myTrips.openTripDated", { name: trip.name, date: dateLabel(trip) });

export function MyTripsList({
  pastOnly = false,
  emptyAccountKind,
  trips,
  remoteTrips,
  today,
  eligibleToday,
  onOpen,
  onOpenToday,
  onCreate,
  onSignIn,
  importOriginRouteKey,
}: Props) {
  useUiLocale();
  const styles = useThemedStyles(createStyles);
  const colors = useUiTheme();
  const insets = useSafeAreaInsets();
  const localIds = useMemo(() => new Set(trips.map((trip) => trip.id)), [trips]);
  const groups = useMemo(() => groupLocalTrips<ListedTrip>(
    [...trips, ...remoteTrips],
    today,
    new Set(Object.keys(eligibleToday).filter((id) => localIds.has(id))),
  ), [trips, remoteTrips, today, eligibleToday, localIds]);
  const generation = useSyncExternalStore(
    subscribeAccountGeneration, getAccountGeneration, getAccountGeneration,
  );
  const visiblePhotos = useMemo(() => new Map<string, ImageSourcePropType>(), [generation]);
  const photoKey = (trip: ListedTrip) => JSON.stringify([generation, coverKey(trip)]);
  const rememberPersonalCover = (trip: ListedTrip, source: ImageSourcePropType) => {
    if (generation !== getAccountGeneration() || !parseTripPhotoCoverRef(trip.selectedCoverAssetIdRaw)) return;
    const recent = visiblePhotos;
    const key = photoKey(trip);
    recent.delete(key);
    recent.set(key, source);
    if (recent.size > 12) recent.delete(recent.keys().next().value!);
  };
  const open = (trip: ListedTrip) => {
    if (generation !== getAccountGeneration()) return;
    const destination = tripDestinationDisplay(trip);
    stageTripHomeLaunchPreview({
      tripId: trip.id, generation, title: trip.name,
      metadata: destination ? [dateLabel(trip), destination] : [dateLabel(trip)],
      cover: parseTripPhotoCoverRef(trip.selectedCoverAssetIdRaw)
        ? visiblePhotos.get(photoKey(trip)) : tripCoverSource(trip),
      coverAssetId: tripCoverId(trip),
    });
    onOpen(trip.id);
  };
  if (!pastOnly && !trips.length && !remoteTrips.length) {
    return (
      <View style={styles.empty}>
        <MyTripsHero />
        {emptyAccountKind === "ACCOUNT" ? (
          <View style={styles.emptyIntro}>
            <Text accessibilityRole="header" style={styles.emptyTitle}>{t("myTrips.emptyTitle")}</Text>
            <Text style={styles.meta}>{t("myTrips.emptyHint")}</Text>
          </View>
        ) : null}
        <StartTripChoices
          inline
          onImport={() => {
            if (generation !== getAccountGeneration()) return;
            if (emptyAccountKind === "SIGNED_OUT" && onSignIn) return onSignIn("IMPORT");
            router.push({
              pathname: "/import-plans",
              params: {
                origin: "TRIPS", originGeneration: String(generation),
                ...(importOriginRouteKey ? { importOriginRouteKey } : {}),
              },
            });
          }}
          onCreate={() => {
            if (generation !== getAccountGeneration()) return;
            if (emptyAccountKind === "SIGNED_OUT" && onSignIn) return onSignIn("CREATE");
            onCreate();
          }}
          onPlanWithAi={emptyAccountKind === "ACCOUNT" ? () => {
            if (generation === getAccountGeneration()) router.push("/settings-ai-connections");
          } : undefined}
        />
        {(emptyAccountKind === "GUEST" || emptyAccountKind === "SIGNED_OUT") && onSignIn ? (
          <View style={styles.guestCard}>
            <View style={styles.guestIntro}>
              <AppIcon name="sparkles" color={colors.accent} size={25} />
              <View style={styles.guestCopy}>
                <Text accessibilityRole="header" style={styles.emptyTitle}>{t("myTrips.guestTitle")}</Text>
                <Text style={styles.meta}>{t("myTrips.guestHint")}</Text>
              </View>
            </View>
            <UiButton
              label={t("myTrips.guestSignIn")}
              onPress={() => { if (generation === getAccountGeneration()) onSignIn("SIGN_IN"); }}
            />
          </View>
        ) : null}
      </View>
    );
  }

  const compact = (trip: ListedTrip) => (
    <Pressable
      key={trip.id}
      accessibilityRole="button"
      accessibilityLabel={cardLabel(trip)}
      onPress={() => open(trip)}
      style={styles.compact}
    >
      <TripCoverVisual
        key={coverKey(trip)}
        tripId={trip.id}
        rawSelection={trip.selectedCoverAssetIdRaw}
        source={tripCoverSource(trip)}
        assetId={tripCoverId(trip)}
        compact
        onVisibleSource={source => rememberPersonalCover(trip, source)}
        style={styles.thumbnail}
      />
      <View style={styles.compactBody}>
        <Text style={styles.title} numberOfLines={2}>
          {trip.name}
        </Text>
        <Text style={styles.date} numberOfLines={1}>
          {dateLabel(trip)}
        </Text>
        {tripDestinationDisplay(trip) ? (
          <Text style={styles.meta} numberOfLines={1}>
            {tripDestinationDisplay(trip)}
          </Text>
        ) : null}
      </View>
      <View style={styles.chevron} accessible={false}>
        <AppIcon name="chevron.right" color={colors.textSecondary} size={16} />
      </View>
    </Pressable>
  );
  if (pastOnly)
    return (
      <FlatList
        keyboardShouldPersistTaps="handled"
        style={styles.pastRoot}
        contentContainerStyle={[
          styles.pastContent,
          { paddingBottom: insets.bottom + visual.space.page },
        ]}
        data={groups.past}
        initialNumToRender={initialCoverCount}
        keyExtractor={(trip) => trip.id}
        renderItem={({ item }) => compact(item)}
        ItemSeparatorComponent={() => <View style={styles.rowGap} />}
        ListEmptyComponent={<Text style={styles.meta}>{t("myTrips.noPast")}</Text>}
      />
    );
  return (
    <View style={styles.list}>
      {groups.active.length ? (
        <View style={styles.section}>
          <Text accessibilityRole="header" style={styles.sectionHeading}>
            {t("myTrips.active")}
          </Text>
          <View style={styles.groupContent}>
            {groups.active.map((trip) => (
              <TripCoverVisual
                key={coverKey(trip)}
                tripId={trip.id}
                rawSelection={trip.selectedCoverAssetIdRaw}
                source={tripCoverSource(trip)}
                assetId={tripCoverId(trip)}
                onVisibleSource={source => rememberPersonalCover(trip, source)}
                style={styles.heroImage}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={cardLabel(trip)}
                  onPress={() => open(trip)}
                  style={styles.heroDetails}
                >
                  <Text style={styles.heroTitle} numberOfLines={2}>
                    {trip.name}
                  </Text>
                  <Text style={styles.heroDate}>{dateLabel(trip)}</Text>
                  {tripDestinationDisplay(trip) ? (
                    <Text style={styles.heroMeta} numberOfLines={1}>
                      {tripDestinationDisplay(trip)}
                    </Text>
                  ) : null}
                </Pressable>
                {localIds.has(trip.id) && eligibleToday[trip.id] ? (
                  <View style={styles.heroAction}>
                    <UiButton
                      label={t("myTrips.openToday")}
                      variant="secondary"
                      onPress={() => onOpenToday(trip.id)}
                    />
                  </View>
                ) : null}
              </TripCoverVisual>
            ))}
          </View>
        </View>
      ) : null}
      {groups.upcoming.length ? (
        <View style={styles.section}>
          <Text accessibilityRole="header" style={styles.sectionHeading}>
            {t("myTrips.upcoming")}
          </Text>
          <View style={styles.groupContent}>{groups.upcoming.map(compact)}</View>
        </View>
      ) : null}
      {groups.undated.length ? (
        <View style={styles.section}>
          <Text accessibilityRole="header" style={styles.sectionHeading}>
            {t("myTrips.undated")}
          </Text>
          <View style={styles.groupContent}>{groups.undated.map(compact)}</View>
        </View>
      ) : null}
      {groups.past.length ? (
        <View style={styles.section}>
          <Text accessibilityRole="header" style={styles.sectionHeading}>
            {t("myTrips.past")}
          </Text>
          <View style={styles.groupContent}>
            {groups.past.slice(0, 3).map(compact)}
            {groups.past.length > 3 ? (
              <UiButton
                label={t("myTrips.seeAllPastCount", { count: groups.past.length })}
                variant="text"
                onPress={() => router.push("/past-trips")}
              />
            ) : null}
          </View>
        </View>
      ) : null}
    </View>
  );
}

const createStyles = (c: UiColors) =>
  StyleSheet.create({
    pastRoot: { flex: 1, backgroundColor: c.background },
    pastContent: { padding: visual.space.page },
    rowGap: { height: visual.space.card },
    list: { gap: visual.space.section },
    section: { gap: visual.space.heading },
    sectionHeading: { ...visual.type.tripSectionLabel, color: c.textSecondary },
    groupContent: { gap: visual.space.card },
    empty: { gap: visual.space.page },
    emptyIntro: { gap: visual.space.heading },
    emptyTitle: { ...visual.type.section, color: c.textPrimary },
    guestCard: { gap: visual.space.page, padding: visual.space.page, borderRadius: visual.radius.hero, backgroundColor: c.accentSurface },
    guestIntro: { flexDirection: "row", gap: visual.space.card },
    guestCopy: { flex: 1, gap: visual.space.heading },
    meta: { ...visual.type.meta, color: c.textSecondary },
    date: { ...visual.type.tripDate, color: c.textSecondary },
    title: { ...visual.type.tripRowTitle, color: c.textPrimary },
    compact: {
      minHeight: 88,
      flexDirection: "row",
      gap: visual.space.card,
      alignItems: "center",
      backgroundColor: c.surface,
      borderRadius: visual.radius.card,
      overflow: "hidden",
    },
    thumbnail: { width: 88, alignSelf: "stretch" },
    chevron: { paddingRight: visual.space.card },
    compactBody: {
      flex: 1,
      minWidth: 0,
      gap: visual.space.heading / 2,
      paddingVertical: visual.space.card,
    },
    heroImage: { width: "100%", minHeight: 240, borderRadius: visual.radius.hero },
    heroDetails: {
      flexGrow: 1,
      minHeight: 240,
      justifyContent: "flex-end",
      gap: visual.space.heading / 2,
      padding: visual.space.page,
      paddingTop: 96,
    },
    heroTitle: {
      ...visual.type.tripHeroTitle,
      color: c.mediaText,
      textShadowColor: c.mediaBackground,
      textShadowRadius: 4,
      textShadowOffset: { width: 0, height: 1 },
    },
    heroDate: {
      ...visual.type.tripDate,
      color: c.mediaText,
    },
    heroMeta: {
      ...visual.type.meta,
      color: c.mediaText,
      opacity: 0.85,
      textShadowColor: c.mediaBackground,
      textShadowRadius: 4,
      textShadowOffset: { width: 0, height: 1 },
    },
    heroAction: {
      paddingHorizontal: visual.space.page,
      paddingBottom: visual.space.page,
      alignItems: "flex-start",
    },
  });
