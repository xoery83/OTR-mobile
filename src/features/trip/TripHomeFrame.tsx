import type { TripCoverAssetId } from "@/domain/trip/tripCoverAssets";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useCallback, useState, type ReactNode } from "react";
import {
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
  type ImageSourcePropType,
} from "react-native";
import { UiText } from "@/ui/controls";
import { useThemedStyles } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { DayReadSkeleton } from "@/features/day-feed/DayReadSkeleton";
import { TripCoverVisual } from "@/features/day-feed/TripCoverVisual";
import { TripHomeWidgetHost, type TripHomeWidget } from "./TripHomeWidgetHost";

export function TripHomeFrame({
  title,
  tripId,
  rawCoverSelection,
  personalCoverLoading = false,
  personalPhotoUri,
  metadata,
  cover,
  coverAssetId,
  widgets = [],
  widgetsReady = true,
  assembleFirstFrame = false,
  widgetScope,
  modules,
  notice,
  noticeAccessibilityRole,
  onHeroHeight,
  onEdit,
  canChooseCover = false,
  onChooseCover,
}: {
  title: string;
  tripId?: string;
  rawCoverSelection?: string | null;
  personalCoverLoading?: boolean;
  personalPhotoUri?: string | null;
  metadata: readonly string[];
  cover: ImageSourcePropType;
  coverAssetId?: TripCoverAssetId;
  widgets?: readonly TripHomeWidget[];
  widgetsReady?: boolean;
  assembleFirstFrame?: boolean;
  widgetScope?: string;
  modules?: ReactNode;
  notice?: string;
  noticeAccessibilityRole?: "alert";
  onHeroHeight?: (height: number) => void;
  onEdit?: () => void;
  canChooseCover?: boolean;
  onChooseCover?: () => void;
}) {
  useUiLocale();
  const styles = useThemedStyles(createStyles);
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const scope = widgetScope ?? tripId;
  const coverKey = JSON.stringify([scope, coverAssetId, rawCoverSelection, personalPhotoUri]);
  const [decodedCover, setDecodedCover] = useState<string>();
  const [revealed, setRevealed] = useState<{ scope: string | undefined }>();
  const onCoverReady = useCallback(() => setDecodedCover(coverKey), [coverKey]);
  const ready = widgetsReady && !personalCoverLoading && decodedCover === coverKey;
  // Once revealed, keep the current presentation in place during ordinary refresh.
  const hasRevealed = revealed !== undefined && revealed.scope === scope;
  if (assembleFirstFrame && ready && !hasRevealed) setRevealed({ scope });
  const staged = assembleFirstFrame && !ready && !hasRevealed;
  return (
    <View>
      {staged ? (
        <View style={[styles.placeholder, { minHeight: height * 0.6 }]}>
          <DayReadSkeleton compact />
        </View>
      ) : null}
      <View
        style={[styles.frame, staged && [StyleSheet.absoluteFill, styles.staged]]}
        accessibilityElementsHidden={staged}
        importantForAccessibility={staged ? "no-hide-descendants" : "auto"}
        pointerEvents={staged ? "none" : "auto"}
      >
        <TripCoverVisual
          key={assembleFirstFrame ? (personalCoverLoading ? "resolving" : "resolved") : undefined}
          onReady={assembleFirstFrame && !personalCoverLoading ? onCoverReady : undefined}
          onLayout={
            onHeroHeight
              ? (event) => onHeroHeight(event.nativeEvent.layout.height)
              : undefined
          }
          tripId={tripId}
          rawSelection={rawCoverSelection}
          hidden={personalCoverLoading}
          personalPhotoUri={personalPhotoUri}
          source={cover}
          assetId={coverAssetId}
          style={[styles.hero, { width, minHeight: height * 0.32 }]}
        >
          <Pressable
            onPress={canChooseCover ? onChooseCover : undefined}
            disabled={!canChooseCover || !onChooseCover}
            accessible={canChooseCover && !!onChooseCover}
            accessibilityRole={canChooseCover && onChooseCover ? "button" : undefined}
            accessibilityLabel={
              canChooseCover && onChooseCover ? t("myTrips.chooseCover") : undefined
            }
            style={[styles.imageAction, { minHeight: insets.top + 60 }]}
          />
          <Pressable
            onPress={onEdit}
            disabled={!onEdit}
            accessible={!!onEdit}
            accessibilityRole={onEdit ? "button" : undefined}
            accessibilityLabel={
              onEdit
                ? `${t("tripHome.edit")}: ${[title, ...metadata].join(", ")}`
                : undefined
            }
            style={[
              styles.copy,
              {
                paddingLeft: Math.max(visual.space.page, insets.left),
                paddingRight: Math.max(visual.space.page, insets.right),
                paddingTop: 0,
              },
            ]}
          >
            <UiText accessibilityRole="header" style={styles.title}>
              {title}
            </UiText>
            {metadata.map((line, index) => (
              <UiText key={index} style={index === 0 ? styles.date : styles.meta}>
                {line}
              </UiText>
            ))}
          </Pressable>
        </TripCoverVisual>
        {notice ? <UiText accessibilityRole={noticeAccessibilityRole} style={styles.notice}>{notice}</UiText> : null}
        {widgets.length ? (
          <View style={styles.workspace}>
            <TripHomeWidgetHost key={widgetScope ?? tripId} widgets={widgets} initialReadsReady={widgetsReady} />
          </View>
        ) : null}
        {modules ? (
          <View style={styles.workspace}>
            <UiText accessibilityRole="header" style={styles.heading}>
              {t("tripHome.tools")}
            </UiText>
            {modules}
          </View>
        ) : null}
      </View>
    </View>
  );
}
const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    frame: { gap: visual.space.section },
    staged: { opacity: 0 },
    placeholder: { padding: visual.space.page, justifyContent: "center" },
    hero: { alignSelf: "center", borderRadius: 0 },
    imageAction: { flexGrow: 1, minHeight: 44 },
    copy: {
      paddingHorizontal: visual.space.page,
      paddingVertical: visual.space.card,
      gap: visual.space.heading / 2,
    },
    title: {
      ...visual.type.tripHeroTitle,
      color: colors.mediaText,
      textShadowColor: colors.mediaBackground,
      textShadowRadius: 4,
      textShadowOffset: { width: 0, height: 1 },
    },
    meta: { ...visual.type.meta, color: colors.mediaText, opacity: 0.85 },
    date: { ...visual.type.tripDate, color: colors.mediaText },
    notice: {
      ...visual.type.meta,
      color: colors.textSecondary,
      paddingHorizontal: visual.space.page,
    },
    workspace: { gap: visual.space.card, paddingHorizontal: visual.space.page },
    heading: { ...visual.type.section, color: colors.textPrimary },
  });
