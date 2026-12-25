import { StyleSheet, View, useWindowDimensions } from "react-native";
import { TripCoverVisual } from "@/features/day-feed/TripCoverVisual";
import type { TripHomeLaunchPreview } from "@/features/day-feed/tripHomeLaunchPreview";
import { UiText } from "@/ui/controls";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";

export function TripHomeLoading({
  includeHero = false, preview, onPreviewHeroHeight,
}: {
  includeHero?: boolean;
  preview?: TripHomeLaunchPreview;
  onPreviewHeroHeight?: (height: number) => void;
}) {
  useUiLocale();
  const styles = useThemedStyles(createStyles);
  const { height } = useWindowDimensions();
  return (
    <View style={styles.frame}>
      {includeHero && preview?.cover ? (
        <TripCoverVisual source={preview.cover} assetId={preview.coverAssetId}
          onVisibleSource={() => onPreviewHeroHeight?.(height * 0.32)}
          style={{ width: "100%", minHeight: height * 0.32 }}>
          <View style={styles.mediaCopy}>
            <UiText accessibilityRole="header" style={styles.mediaTitle}>{preview.title}</UiText>
            {preview.metadata.map((line, index) => <UiText key={line} style={index === 0 ? styles.mediaDate : styles.mediaMeta}>{line}</UiText>)}
          </View>
        </TripCoverVisual>
      ) : includeHero ? (
        <View style={[styles.hero, { minHeight: height * 0.32 }]}>
          {preview ? <>
            <UiText accessibilityRole="header" style={styles.title}>{preview.title}</UiText>
            {preview.metadata.map(line => <UiText key={line} style={styles.meta}>{line}</UiText>)}
          </> : <>
            <View style={[styles.line, styles.heroTitle]} />
            <View style={[styles.line, styles.heroDate]} />
          </>}
        </View>
      ) : null}
      <View
        style={styles.workspace}
        accessible
        accessibilityRole="progressbar"
        accessibilityState={{ busy: true }}
        accessibilityLabel={t("dayFeed.loading")}
      >
        <View style={styles.tabs}>
          <View style={[styles.line, styles.tab]} />
          <View style={[styles.line, styles.shortTab]} />
        </View>
        <View style={styles.card}>
          <View style={[styles.line, styles.cardHeading]} />
          <View style={styles.cardBody}>
            <View style={[styles.line, styles.cardDetail]} />
            <View style={[styles.line, styles.cardDetailShort]} />
          </View>
        </View>
      </View>
    </View>
  );
}

const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    frame: { gap: visual.space.section },
    hero: {
      justifyContent: "flex-end",
      paddingHorizontal: visual.space.page,
      paddingBottom: visual.space.card,
      gap: visual.space.heading,
      experimental_backgroundImage: [{
        type: "linear-gradient",
        // ui-foundation-exception: string -- Native gradient direction identifier.
        direction: "to bottom",
        colorStops: [{ color: colors.background, positions: ["0%"] },
          { color: colors.accentSurface, positions: ["100%"] }],
      }],
    },
    title: { ...visual.type.tripHeroTitle, color: colors.textPrimary },
    meta: { ...visual.type.meta, color: colors.textSecondary },
    mediaCopy: { paddingHorizontal: visual.space.page, paddingVertical: visual.space.card, gap: visual.space.heading / 2 },
    mediaTitle: { ...visual.type.tripHeroTitle, color: colors.mediaText },
    mediaDate: { ...visual.type.tripDate, color: colors.mediaText },
    mediaMeta: { ...visual.type.meta, color: colors.mediaText, opacity: 0.85 },
    heroTitle: { width: "40%", height: 19, backgroundColor: colors.surface, opacity: 0.78 },
    heroDate: { width: "27%", height: 10, backgroundColor: colors.surface, opacity: 0.62 },
    workspace: { gap: visual.space.card, paddingHorizontal: visual.space.page },
    line: { borderRadius: visual.radius.pill, backgroundColor: colors.controlTrack },
    tabs: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: visual.space.heading },
    tab: { width: 65, height: 20 },
    shortTab: { width: 43, height: 20 },
    card: { padding: visual.space.page, gap: visual.space.section, borderRadius: visual.radius.hero, backgroundColor: colors.surface },
    cardHeading: { width: "35%", height: 15 },
    cardBody: { gap: visual.space.heading, paddingBottom: visual.space.card },
    cardDetail: { width: "72%", height: 8 },
    cardDetailShort: { width: "46%", height: 8 },
  });
