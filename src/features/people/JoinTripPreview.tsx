import { Image, StyleSheet, View } from "react-native";
import { AppIcon } from "@/components/AppIcon";
import { accountPresentationName } from "@/components/globalMenuModel";
import { coreUuid } from "@/domain/trip/tripCoreV2";
import { PersonAvatar } from "./PersonRow";
import { legacyTripCover } from "@/features/trip-cover/coverDecision";
import { tripCoverSources } from "@/features/trip-cover/tripCoverSources";
import { UiText } from "@/ui/controls";
import { formatUiDate, formatUiNumber, t } from "@/ui/locale";
import type { UiColors } from "@/ui/palette";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import { visual } from "@/ui/visual";

type Summary = {
  issuerName?: string | null;
  tripName?: string | null;
  destination?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  people?: number;
};

export function JoinTripPreview({ tripId, summary }: { tripId: string; summary: Summary }) {
  const colors = useUiTheme();
  const styles = useThemedStyles(createStyles);
  const { startDate, endDate } = summary;
  const formatDay = (day: string) =>
    formatUiDate(new Date(day), { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
  const date = startDate ?? endDate;
  const validRange = startDate && endDate && endDate >= startDate;
  const dates = validRange && startDate !== endDate
    ? t("people.directedAccountJoin.dateRange", { start: formatDay(startDate), end: formatDay(endDate) })
    : date ? formatDay(date) : null;
  const days = validRange ? 1 + (Date.parse(endDate) - Date.parse(startDate)) / 86_400_000 : null;
  return (
    <>
      <View style={styles.hero}>
        <View style={styles.icon} accessibilityElementsHidden>
          <AppIcon name="person.badge.plus" color={colors.accent} size={28} />
        </View>
        <UiText accessibilityRole="header" style={styles.title}>{t("people.joinTrip.invited")}</UiText>
        {summary.issuerName ? (
          <UiText style={styles.center}>{t("people.directedAccountJoin.from", { name: summary.issuerName })}</UiText>
        ) : null}
      </View>
      <View style={styles.card}>
        <View style={styles.cover}>
          <Image source={tripCoverSources[legacyTripCover(tripId)]} style={styles.coverImage}
            resizeMode="cover" accessible={false} />
        </View>
        <View style={styles.details}>
          {summary.tripName ? <UiText accessibilityRole="header" style={styles.tripTitle}>{summary.tripName}</UiText> : null}
          {summary.destination ? (
            <View style={styles.row}>
              <AppIcon name="mappin" size={17} color={colors.accent} />
              <UiText style={styles.flex}>{summary.destination}</UiText>
            </View>
          ) : null}
          {dates ? (
            <View style={styles.row}>
              <AppIcon name="calendar" size={17} color={colors.accent} />
              <UiText style={styles.flex}>{dates}</UiText>
            </View>
          ) : null}
          {days !== null || summary.people !== undefined ? (
            <View style={styles.metrics}>
              {days !== null ? (
                <UiText>{days === 1 ? t("people.directedAccountJoin.oneDay")
                  : t("people.directedAccountJoin.days", { count: formatUiNumber(days) })}</UiText>
              ) : null}
              {summary.people !== undefined ? (
                <UiText>{summary.people === 1 ? t("people.joinTrip.oneTraveller")
                  : t("people.joinTrip.travellers", { count: formatUiNumber(summary.people) })}</UiText>
              ) : null}
            </View>
          ) : null}
        </View>
      </View>
    </>
  );
}

export function joinTripAccountLabel(displayName: string, email: string | null) {
  const name = accountPresentationName({ displayName, email });
  return name && !name.includes("@") && !coreUuid.safeParse(name).success
    ? name : t("common.currentAccount");
}

export function JoinTripAccountCard({ account }: { account: { name: string; email: string | null } }) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.account}>
      <UiText>{t("people.joinTrip.joiningAs")}</UiText>
      <View style={styles.row}>
        <PersonAvatar name={account.name} connected hidden />
        <View style={styles.flex}>
          <UiText style={styles.accountName}>{account.name}</UiText>
          {account.email ? <UiText>{account.email}</UiText> : null}
        </View>
      </View>
    </View>
  );
}

export function JoinTripSkeleton() {
  const styles = useThemedStyles(createStyles);
  return (
    <View accessible accessibilityLabel={t("people.claimResolution.loading")} accessibilityLiveRegion="polite">
      <View importantForAccessibility="no-hide-descendants" style={styles.hero}>
        <View style={styles.icon} />
        <View style={styles.skeletonLine} />
      </View>
      <View importantForAccessibility="no-hide-descendants" style={styles.skeletonCover} />
    </View>
  );
}

const createStyles = (colors: UiColors) => StyleSheet.create({
  hero: { alignItems: "center", gap: visual.space.heading, paddingVertical: visual.space.card },
  icon: { width: 54, height: 54, borderRadius: visual.radius.pill, alignItems: "center",
    justifyContent: "center", backgroundColor: colors.accentSurface },
  title: { ...visual.type.tripHeroTitle, color: colors.textPrimary, textAlign: "center" },
  center: { textAlign: "center", color: colors.textSecondary },
  card: { borderRadius: visual.radius.card, overflow: "hidden", borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.separator, backgroundColor: colors.surface },
  cover: { width: "100%", aspectRatio: 16 / 9, overflow: "hidden" },
  coverImage: { width: "100%", height: "100%" },
  details: { padding: visual.space.card, gap: visual.space.row },
  tripTitle: { ...visual.type.section, color: colors.textPrimary },
  row: { flexDirection: "row", alignItems: "center", gap: visual.space.heading },
  flex: { flex: 1, minWidth: 0 },
  metrics: { flexDirection: "row", flexWrap: "wrap", gap: visual.space.row,
    paddingTop: visual.space.row, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.separator },
  account: { backgroundColor: colors.accentSurface, borderRadius: visual.radius.card,
    padding: visual.space.card, gap: visual.space.heading },
  accountName: { ...visual.type.row, color: colors.textPrimary },
  skeletonLine: { height: 18, width: "42%", borderRadius: visual.radius.pill, backgroundColor: colors.controlTrack },
  skeletonCover: { width: "100%", aspectRatio: 16 / 9, borderRadius: visual.radius.card, backgroundColor: colors.controlTrack },
});
