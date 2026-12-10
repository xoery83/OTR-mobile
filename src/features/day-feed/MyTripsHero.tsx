import { useCallback, useRef, useState } from "react";
import { AccessibilityInfo, AppState, Image, StyleSheet, View, useWindowDimensions } from "react-native";
import { useFocusEffect } from "expo-router";
import PagerView from "react-native-pager-view";
import { UiText } from "@/ui/controls";
import { t } from "@/ui/locale";
import { useThemedStyles } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { useUiLocale } from "@/ui/useUiLocale";
import { visual } from "@/ui/visual";
import alpine from "../../../assets/trips/welcome/alpine.jpg";
import tuscany from "../../../assets/trips/welcome/tuscany.jpg";
import { builtInTripCoverSource } from "./tripCovers";

const pages = [
  { photo: builtInTripCoverSource("coast"), titleKey: "myTrips.hero.brandTitle", body: "myTrips.hero.brandBody" },
  { photo: alpine, titleKey: "myTrips.hero.offlineTitle", body: "myTrips.hero.offlineBody" },
  { photo: tuscany, titleKey: "myTrips.hero.togetherTitle", body: "myTrips.hero.togetherBody" },
] as const;
const automaticAdvanceLimit = pages.length * 2;

export function MyTripsHero() {
  useUiLocale();
  const styles = useThemedStyles(createStyles);
  const { fontScale, width: windowWidth } = useWindowDimensions();
  const compact = windowWidth < 600;
  const pager = useRef<PagerView>(null);
  const manuallyControlled = useRef(false);
  const automaticAdvances = useRef(0);
  const [page, setPage] = useState(0);
  const [width, setWidth] = useState(0);
  useFocusEffect(useCallback(() => {
    if (manuallyControlled.current || automaticAdvances.current >= automaticAdvanceLimit) return;
    let focused = true;
    let reduced = true;
    let screenReader = true;
    const motion = AccessibilityInfo.addEventListener("reduceMotionChanged", (value) => { reduced = value; });
    const reader = AccessibilityInfo.addEventListener("screenReaderChanged", (value) => { screenReader = value; });
    void AccessibilityInfo.isReduceMotionEnabled().then((value) => { reduced = value; }).catch(() => undefined);
    void AccessibilityInfo.isScreenReaderEnabled().then((value) => { screenReader = value; }).catch(() => undefined);
    const timer = setInterval(() => {
      if (manuallyControlled.current) {
        clearInterval(timer);
        return;
      }
      if (!focused || reduced || screenReader || AppState.currentState !== "active") return;
      if (!pager.current) return;
      automaticAdvances.current += 1;
      const finished = automaticAdvances.current >= automaticAdvanceLimit;
      if (finished) clearInterval(timer);
      if (finished || page === pages.length - 1) {
        pager.current.setPageWithoutAnimation(0);
        setPage(0);
      } else pager.current.setPage(page + 1);
    }, 6000);
    return () => {
      focused = false;
      clearInterval(timer);
      motion.remove();
      reader.remove();
    };
  }, [page]));
  const height = Math.min(320, Math.max(160, (width || windowWidth - visual.space.page * 2) / 2.2));
  return (
    <View
      style={[styles.hero, { height: height + Math.max(0, fontScale - 1) * 120 }]}
      onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={t("myTrips.hero.page", {
        position: page + 1, count: pages.length, title: t(pages[page].titleKey).replace("\n", " "), body: t(pages[page].body),
      })}
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={({ nativeEvent }) => {
        manuallyControlled.current = true;
        const step = nativeEvent.actionName === "increment" ? 1 : -1;
        if (!pager.current) return;
        const next = (page + step + pages.length) % pages.length;
        pager.current.setPageWithoutAnimation(next);
        setPage(next);
      }}
    >
      <PagerView
        ref={pager}
        style={styles.pager}
        initialPage={0}
        onPageSelected={({ nativeEvent }) => setPage(nativeEvent.position)}
        onPageScrollStateChanged={({ nativeEvent }) => {
          if (nativeEvent.pageScrollState === "dragging") manuallyControlled.current = true;
        }}
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
      >
        {pages.map(({ photo, titleKey, body }) => (
          <View key={titleKey} collapsable={false} style={styles.page}>
            <Image resizeMode="cover" source={photo} style={styles.photo} accessible={false} />
            <View style={styles.scrim} pointerEvents="none" />
            <View style={styles.copy} pointerEvents="none">
              <View style={styles.titleLines}>
                {t(titleKey).split("\n").map((clause) => (
                  <UiText key={clause} style={[styles.title, compact && styles.compactTitle]}>
                    {clause}
                  </UiText>
                ))}
              </View>
              <UiText style={[styles.body, compact && styles.compactBody]}>{t(body)}</UiText>
            </View>
          </View>
        ))}
      </PagerView>
      <View pointerEvents="none" style={styles.dots} accessible={false}>
        {pages.map(({ titleKey }, index) => <View key={titleKey} style={[styles.dot, index === page && styles.selected]} />)}
      </View>
    </View>
  );
}

const createStyles = (colors: UiColors) => StyleSheet.create({
  hero: { borderRadius: visual.radius.hero, overflow: "hidden", backgroundColor: colors.mediaBackground },
  pager: { flex: 1 },
  page: { width: "100%", height: "100%" },
  photo: { ...StyleSheet.absoluteFill, width: "100%", height: "100%" },
  scrim: {
    ...StyleSheet.absoluteFill,
    experimental_backgroundImage: [{
      type: "linear-gradient",
      // ui-foundation-exception: string -- native gradient direction identifier.
      direction: "to bottom",
      colorStops: [
        { color: colors.transparent, positions: ["20%"] },
        { color: colors.mediaScrim, positions: ["65%"] },
        { color: colors.mediaBackground, positions: ["100%"] },
      ],
    }],
  },
  copy: { position: "absolute", left: visual.space.page, right: visual.space.page, bottom: visual.space.page, gap: 4 },
  titleLines: { flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", columnGap: 4 },
  title: { ...visual.type.tripHeroTitle, flexShrink: 1, fontSize: 24, color: colors.mediaText },
  body: { ...visual.type.meta, marginRight: 36, fontSize: 14, color: colors.mediaText },
  compactTitle: { fontSize: 20 },
  compactBody: { fontSize: 12 },
  dots: { position: "absolute", flexDirection: "row", bottom: visual.space.page, right: visual.space.page, gap: 5 },
  dot: { width: 6, height: 6, borderRadius: 3, borderWidth: 1, borderColor: colors.mediaText },
  selected: { backgroundColor: colors.mediaText },
});
