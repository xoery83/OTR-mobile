import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Image,
  StyleSheet,
  View,
  type ImageSourcePropType,
  type ImageStyle,
  type StyleProp,
  type ViewProps,
} from "react-native";
import { parseTripPhotoCoverRef, type TripCoverAssetId } from "@/domain/trip/tripCoverAssets";
import { useTripCoverPhoto } from "./useTripCoverPhoto";
import { AppIcon } from "@/components/AppIcon";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";

export function TripCoverVisual({
  source,
  tripId,
  rawSelection,
  assetId,
  style,
  children,
  onLayout,
  hidden = false,
  onReady,
  onVisibleSource,
  personalPhotoUri,
  compact = false,
}: {
  source: ImageSourcePropType;
  tripId?: string;
  rawSelection?: string | null;
  assetId?: TripCoverAssetId;
  style: StyleProp<ImageStyle>;
  children?: ReactNode;
  onLayout?: ViewProps["onLayout"];
  hidden?: boolean;
  onReady?: () => void;
  onVisibleSource?: (source: ImageSourcePropType) => void;
  personalPhotoUri?: string | null;
  compact?: boolean;
}) {
  const [failedSource, setFailedSource] = useState<ImageSourcePropType | null>(null);
  const [loadedSource, setLoadedSource] = useState<ImageSourcePropType | null>(null);
  const [failedThumbnail, setFailedThumbnail] = useState<string | null>(null);
  const thumbnailKey = JSON.stringify([tripId, rawSelection]);
  const personal = useTripCoverPhoto(
    tripId, rawSelection, personalPhotoUri === undefined,
    compact && failedThumbnail !== thumbnailKey,
  );
  const requested = personalPhotoUri === undefined
    ? personal.requested
    : parseTripPhotoCoverRef(rawSelection) !== null;
  const uri = personalPhotoUri === undefined ? personal.photo?.localUri : personalPhotoUri;
  const personalSource = useMemo(() => (uri ? { uri } : null), [uri]);
  const effectiveSource = requested ? personalSource : source;
  const resolving = requested && personalPhotoUri === undefined && !personal.settled;
  useEffect(() => {
    if (!resolving && (!effectiveSource || failedSource === effectiveSource)) onReady?.();
  }, [effectiveSource, failedSource, onReady, resolving]);
  const colors = useUiTheme();
  const styles = useThemedStyles(createStyles);
  const missing = !resolving && (!effectiveSource || failedSource === effectiveSource);
  const showImage = !hidden && !!effectiveSource && !missing && loadedSource === effectiveSource;
  return (
    <View onLayout={onLayout} style={[style, styles.cover]}>
      {!showImage ? (
        <View style={[StyleSheet.absoluteFill, styles.placeholder, missing && styles.fallback]}
          accessible={false} importantForAccessibility="no-hide-descendants">
          <AppIcon name="suitcase" color={missing ? colors.accent : colors.textSecondary} size={32} />
        </View>
      ) : null}
      {effectiveSource && !missing ? (
        <Image
          source={effectiveSource}
          style={[StyleSheet.absoluteFill, { width: "100%", height: "100%" }, !showImage && styles.hidden]}
          // Frozen Owner22 crop policy preserves the full iceberg in every cover surface.
          resizeMode={assetId === "owner-photo-593487a64e45" ? "contain" : "cover"}
          accessible={false}
          fadeDuration={0}
          onLoad={() => {
            setLoadedSource(effectiveSource);
            if (!hidden) onVisibleSource?.(effectiveSource);
            onReady?.();
          }}
          onError={() => {
            if (personal.photo?.thumbnail) setFailedThumbnail(thumbnailKey);
            else setFailedSource(effectiveSource);
          }}
        />
      ) : null}
      {children ? <View style={styles.overlay}>{children}</View> : null}
    </View>
  );
}

const createStyles = (c: UiColors) =>
  StyleSheet.create({
    cover: { overflow: "hidden", backgroundColor: c.mediaBackground },
    hidden: { opacity: 0 },
    overlay: {
      flexGrow: 1,
      justifyContent: "flex-end",
      experimental_backgroundImage: [
        {
          type: "linear-gradient",
          // ui-foundation-exception: string -- Native gradient direction identifier, not user-facing copy.
          direction: "to bottom",
          colorStops: [
            { color: c.transparent, positions: ["0%"] },
            { color: c.mediaScrim, positions: ["25%"] },
            { color: c.mediaBackground, positions: ["100%"] },
          ],
        },
      ],
    },
    placeholder: {
      backgroundColor: c.controlTrack,
      alignItems: "center",
      justifyContent: "center",
    },
    fallback: { backgroundColor: c.accentSurface },
  });
