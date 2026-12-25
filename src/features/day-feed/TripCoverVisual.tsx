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
  personalPhotoUri,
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
  personalPhotoUri?: string | null;
}) {
  const [failedSource, setFailedSource] = useState<ImageSourcePropType | null>(null);
  const personal = useTripCoverPhoto(tripId, rawSelection, personalPhotoUri === undefined);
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
  return (
    <View onLayout={onLayout} style={[style, styles.cover]}>
      <View style={[StyleSheet.absoluteFill, hidden && styles.hidden]} accessible={false}>
        {!effectiveSource || failedSource === effectiveSource ? (
          !resolving ? (
            <View style={[StyleSheet.absoluteFill, styles.fallback]} accessible={false}>
              <AppIcon name="suitcase" color={colors.accent} size={32} />
            </View>
          ) : null
        ) : (
          <Image
            source={effectiveSource}
            style={[StyleSheet.absoluteFill, { width: "100%", height: "100%" }]}
            // Frozen Owner22 crop policy preserves the full iceberg in every cover surface.
            resizeMode={assetId === "owner-photo-593487a64e45" ? "contain" : "cover"}
            accessible={false}
            fadeDuration={onReady ? 0 : undefined}
            onLoad={onReady}
            onError={() => setFailedSource(effectiveSource)}
          />
        )}
      </View>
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
    fallback: {
      backgroundColor: c.accentSurface,
      alignItems: "center",
      justifyContent: "center",
    },
  });
