import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { AppIcon } from "./AppIcon";
import { UiText } from "@/ui/controls";
import type { UiColors } from "@/ui/palette";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import { visual } from "@/ui/visual";

export function TripChoiceRow({
  title,
  accessibilityLabel = title,
  selected = false,
  busy = false,
  disabled = false,
  onPress,
  children,
  status,
}: {
  title: string;
  accessibilityLabel?: string;
  selected?: boolean;
  busy?: boolean;
  disabled?: boolean;
  onPress(): void;
  children?: ReactNode;
  status?: ReactNode;
}) {
  const styles = useThemedStyles(createStyles);
  const colors = useUiTheme();
  const { fontScale } = useWindowDimensions();
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ selected, busy, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.row, selected && styles.selected, fontScale > 1.5 && styles.stacked]}
    >
      <View style={styles.copy}>
        <UiText maxFontSizeMultiplier={2} numberOfLines={2} style={styles.title}>{title}</UiText>
        {children}
      </View>
      {status || busy || selected ? (
        <View style={styles.status}>
          {status}
          {busy ? <ActivityIndicator /> : selected ? <AppIcon color={colors.accent} name="checkmark" /> : null}
        </View>
      ) : null}
    </Pressable>
  );
}

const createStyles = (colors: UiColors) => StyleSheet.create({
  row: {
    alignItems: "center",
    backgroundColor: colors.surface,
    borderBottomColor: colors.separator,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    gap: visual.space.card,
    minHeight: 68,
    padding: visual.space.row,
  },
  selected: { backgroundColor: colors.selected },
  stacked: { alignItems: "stretch", flexDirection: "column" },
  copy: { flex: 1 },
  title: { color: colors.textPrimary, flexShrink: 1, ...visual.type.row },
  status: { alignItems: "flex-end", gap: 8 },
});
