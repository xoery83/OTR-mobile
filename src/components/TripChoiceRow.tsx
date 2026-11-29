import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { AppIcon } from "./AppIcon";
import { UiText } from "@/ui/controls";
import { UiTextInput } from "@/ui/forms";
import type { UiColors } from "@/ui/palette";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import { visual } from "@/ui/visual";

export function TripPickerSearch({ label, value, onChangeText }: {
  label: string;
  value: string;
  onChangeText(value: string): void;
}) {
  const styles = useThemedStyles(createStyles);
  return (
    <UiTextInput
      accessibilityLabel={label}
      autoCapitalize="none"
      autoCorrect={false}
      onChangeText={onChangeText}
      placeholder={label}
      returnKeyType="search"
      style={styles.search}
      value={value}
      variant="bare"
    />
  );
}

export function TripPickerSectionTitle({ children }: { children: string }) {
  const styles = useThemedStyles(createStyles);
  return <UiText accessibilityRole="header" style={styles.sectionTitle}>{children}</UiText>;
}

export function TripPickerStatus({ status, label }: {
  status: "active" | "upcoming" | "past";
  label: string;
}) {
  const styles = useThemedStyles(createStyles);
  const colors = useUiTheme();
  const [backgroundColor, color] = {
    active: [colors.successSurface, colors.success],
    upcoming: [colors.infoSurface, colors.info],
    past: [colors.separator, colors.textSecondary],
  }[status];
  return (
    <View style={[styles.tag, { backgroundColor }]}>
      <UiText style={[styles.tagText, { color }]}>{label}</UiText>
    </View>
  );
}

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
  search: {
    backgroundColor: colors.separator,
    borderRadius: 10,
    fontSize: 16,
    marginHorizontal: visual.space.page,
    marginVertical: 10,
    minHeight: 44,
    paddingHorizontal: 12,
  },
  sectionTitle: {
    color: colors.textSecondary,
    fontSize: 12,
    fontWeight: "800",
    paddingBottom: 7,
    paddingTop: 12,
    textTransform: "uppercase",
  },
  tag: { borderRadius: 5, paddingHorizontal: 7, paddingVertical: 3 },
  tagText: { fontSize: 10, fontWeight: "800" },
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
