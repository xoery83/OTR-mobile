import type { ReactNode } from "react";
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type TextProps,
} from "react-native";
import { useThemedStyles } from "./theme";
import type { UiColors } from "./palette";
import { visual } from "./visual";
export function UiText(props: TextProps) {
  const { fontScale } = useWindowDimensions();
  // shortcut: observed native hot text sizing can retain stale measurement; remove after a host update passes hot-resize QA.
  return <Text key={fontScale} {...props} />;
}
export function UiEmptyMessage({ children }: { children: string }) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.emptyMessage}>
      <UiText style={styles.emptyLabel}>{children}</UiText>
    </View>
  );
}
export function UiButton({
  label,
  accessibilityLabel = label,
  detail,
  onPress,
  variant = "primary",
  disabled = false,
  size = "regular",
  icon,
  iconOnly = false,
}: {
  label: string;
  accessibilityLabel?: string;
  detail?: string;
  onPress: () => void;
  variant?: "primary" | "secondary" | "outline" | "text" | "destructive";
  disabled?: boolean;
  size?: "regular" | "large" | "tile" | "row" | "compact" | "tag";
  icon?: ReactNode;
  iconOnly?: boolean;
}) {
  const styles = useThemedStyles(createStyles);
  const row = size === "row";
  const tag = size === "tag";
  const title = (
    <UiText style={[
      styles.label,
      size === "tile" && styles.tileLabel,
      size === "compact" && styles.compactLabel,
      tag && styles.tagLabel,
      row && styles.rowLabel,
      variant === "primary" && !row && styles.onPrimary,
      variant === "destructive" && styles.danger,
    ]}>{label}</UiText>
  );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={detail}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[
        styles.button,
        size === "large" && styles.largeButton,
        size === "tile" && styles.tileButton,
        size === "compact" && styles.compactButton,
        row ? styles.rowButton : tag ? styles.tagTarget : styles[variant],
        size === "tile" && variant === "secondary" && styles.tileSurface,
        iconOnly && styles.iconOnly,
        disabled && styles.disabled,
      ]}
    >
      {!tag && icon}
      {iconOnly ? null : row ? (
        <View style={styles.rowCopy}>
          {title}
          {detail ? <UiText style={styles.rowDetail}>{detail}</UiText> : null}
        </View>
      ) : tag ? (
        <View style={[styles.tagSurface, styles[variant]]}>
          {icon}
          {title}
        </View>
      ) : title}
    </Pressable>
  );
}
export function UiSection({ title, children }: { title?: string; children: ReactNode }) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.section}>
      {title ? (
        <UiText accessibilityRole="header" style={styles.heading}>
          {title}
        </UiText>
      ) : null}
      <View style={styles.surface}>{children}</View>
    </View>
  );
}
const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    emptyMessage: { flexGrow: 1, alignItems: "center", justifyContent: "center", padding: visual.space.page },
    emptyLabel: { ...visual.type.row, color: colors.textSecondary, textAlign: "center" },
    button: {
      minHeight: 44,
      justifyContent: "center",
      alignItems: "center",
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderRadius: visual.radius.control,
    },
    iconOnly: { width: 44, minWidth: 44 },
    compactButton: { flexDirection: "row", gap: 6, paddingHorizontal: 8 },
    compactLabel: { ...visual.type.action, flexShrink: 1, textAlign: "center" },
    tagTarget: { minWidth: 44, paddingHorizontal: 0, paddingVertical: 0, flexShrink: 1 },
    tagSurface: {
      flexDirection: "row", alignItems: "center", gap: 6, borderRadius: visual.radius.pill,
      paddingHorizontal: visual.space.heading, paddingVertical: 5,
    },
    tagLabel: { ...visual.type.tripSectionLabel, fontWeight: "600", flexShrink: 1, textAlign: "center" },
    tileButton: {
      minHeight: 58,
      borderRadius: visual.radius.feedFocus,
      flexDirection: "row",
      justifyContent: "flex-start",
      gap: 10,
      paddingVertical: 8,
      paddingHorizontal: 11,
    },
    tileSurface: {
      backgroundColor: colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.separator,
    },
    tileLabel: {
      ...visual.type.meta,
      fontWeight: "600",
      flexShrink: 1,
      color: colors.textPrimary,
    },
    rowButton: {
      minHeight: 54,
      flexDirection: "row",
      justifyContent: "flex-start",
      gap: visual.space.row,
      paddingHorizontal: 0,
      paddingVertical: visual.space.heading,
      borderRadius: 0,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.separator,
    },
    rowCopy: { flex: 1, minWidth: 0 },
    rowLabel: { color: colors.textPrimary },
    rowDetail: { ...visual.type.meta, color: colors.textSecondary },
    largeButton: { minHeight: 88 },
    primary: { backgroundColor: colors.accent },
    secondary: { backgroundColor: colors.selected },
    outline: { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.accent },
    text: {},
    destructive: { backgroundColor: colors.destructiveSurface },
    disabled: { opacity: 0.45 },
    label: { color: colors.accent, ...visual.type.row },
    onPrimary: { color: colors.onAccent },
    danger: { color: colors.destructive },
    section: { gap: visual.space.heading },
    heading: { color: colors.textPrimary, ...visual.type.section },
    surface: {
      backgroundColor: colors.surface,
      borderRadius: visual.radius.card,
      padding: visual.space.card,
      gap: visual.space.card,
    },
  });
