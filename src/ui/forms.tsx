import { useLayoutEffect, type ReactNode } from "react";
import { View, Pressable, ScrollView, Text, StyleSheet, useWindowDimensions } from "react-native";
import DateTimePicker, {
  type IOSNativeProps,
} from "@react-native-community/datetimepicker";
import { useUiTheme, useUiAppearance, useThemedStyles } from "./theme";
import type { UiColors } from "./palette";
import { useUiLocale } from "./useUiLocale";
import { getFormatLocale } from "./locale";
import { visual } from "./visual";
import { UiText } from "./controls";
import { textInputStyles } from "./textInput";
export { UiTextInput } from "./textInput";

export function UiFilterChipRow({
  children,
  onTouching,
}: {
  children: ReactNode;
  onTouching?(touching: boolean): void;
}) {
  const styles = useThemedStyles(createStyles);
  useLayoutEffect(() => () => onTouching?.(false), [onTouching]);
  return (
    <ScrollView
      horizontal
      keyboardShouldPersistTaps="handled"
      showsHorizontalScrollIndicator={false}
      style={styles.filterChipRow}
      contentContainerStyle={styles.filterChipContent}
      onTouchStart={() => onTouching?.(true)}
      onTouchEnd={() => onTouching?.(false)}
      onTouchCancel={() => onTouching?.(false)}
    >
      {children}
    </ScrollView>
  );
}
// Keep the installed native picker. System-derived props update mounted modal hosts.
// Locale override is reliable for the spinner mode used by these date sheets.
export function UiDatePicker(
  props: Omit<IOSNativeProps, "themeVariant" | "textColor" | "accentColor" | "locale">,
) {
  useUiLocale();
  const colors = useUiTheme();
  const appearance = useUiAppearance();
  return (
    <DateTimePicker
      {...props}
      themeVariant={appearance}
      textColor={colors.textPrimary}
      accentColor={colors.accent}
      locale={props.display === "spinner" ? getFormatLocale() : undefined}
    />
  );
}
export function UiFormRow({
  compact = false,
  singleLineHint = false,
  label,
  value,
  accessibilityLabel,
  onPress,
  disabled = false,
  stacked = false,
  horizontalInset,
  variant = "row",
  leading,
  trailing,
  placeholder = false,
}: {
  compact?: boolean;
  singleLineHint?: boolean;
  placeholder?: boolean;
  leading?: ReactNode;
  trailing?: ReactNode;
  label: string;
  value: string;
  accessibilityLabel?: string;
  onPress: () => void;
  disabled?: boolean;
  stacked?: boolean;
  horizontalInset?: number;
  variant?: "row" | "field" | "action";
}) {
  const styles = useThemedStyles(createStyles);

  const largeText = useWindowDimensions().fontScale > 2;
  if (variant === "action")
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={value}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={onPress}
        style={[
          styles.actionCard,
          compact && styles.compactActionCard,
          largeText && styles.rowLargeText,
        ]}
      >
        {leading}
        <View style={styles.actionCopy}>
          <UiText style={[styles.actionTitle, disabled && styles.disabledText]}>
            {label}
          </UiText>
          <UiText numberOfLines={singleLineHint ? 1 : undefined} style={[styles.actionHint, disabled && styles.disabledText]}>
            {value}
          </UiText>
        </View>
        {trailing}
      </Pressable>
    );
  const field = variant === "field";
  const button = (
    <Pressable
      accessibilityLabel={accessibilityLabel ?? (value ? `${label}, ${value}` : label)}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[
        field ? styles.input : styles.row,
        field && styles.fieldButton,
        field && !!trailing && styles.fieldWithAccessory,
        !field && (largeText || stacked) && styles.rowLargeText,
        disabled && styles.disabledSurface,
        !field && horizontalInset !== undefined && { paddingHorizontal: horizontalInset },
      ]}
    >
      {!field && (
        <UiText
          style={[
            styles.rowLabel,
            stacked && styles.rowLabelStacked,
            disabled && styles.disabledText,
          ]}
        >
          {label}
        </UiText>
      )}
      {field || value ? <UiText
        numberOfLines={2}
        style={[
          field ? styles.fieldValue : styles.rowValue,
          field && placeholder && styles.placeholderValue,
          field && !!trailing && styles.fieldAccessoryValue,
          !field && (largeText || stacked) && styles.rowValueLargeText,
          disabled && styles.disabledText,
        ]}
      >
        {value}
      </UiText> : null}
      {trailing}
    </Pressable>
  );
  return field ? (
    <View style={styles.fieldGroup}>
      <UiText style={styles.fieldLabel}>{label}</UiText>
      {button}
    </View>
  ) : (
    button
  );
}

export function UiChoiceChip({
  label,
  selected,
  onPress,
  compact = false,
  disabled = false,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  compact?: boolean;
  disabled?: boolean;
}) {
  const styles = useThemedStyles(createStyles);
  const { fontScale } = useWindowDimensions();

  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[
        styles.choiceChip,
        compact && styles.compactChip,
        selected && !compact && styles.choiceChipSelected,
        disabled && styles.disabledSurface,
      ]}
    >
      <Text
        // shortcut: hot native font changes can retain stale chip width; remove after native measurement is verified.
        key={fontScale}
        style={[
          styles.choiceChipText,
          compact && styles.compactChipText,
          compact && selected && styles.compactSelected,
          selected && !compact && styles.choiceChipTextSelected,
          disabled && styles.disabledText,
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    filterChipRow: { flexGrow: 0, backgroundColor: colors.background },
    filterChipContent: { gap: visual.space.card, paddingHorizontal: visual.space.page, paddingVertical: 2 },
    actionCard: {
      flexGrow: 1,
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 12,
      minHeight: 100,
      padding: 12,
      borderRadius: visual.radius.card,
      backgroundColor: colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.separator,
    },
    compactActionCard: { flexGrow: 0, minHeight: 64, alignItems: "center" },
    actionCopy: { flex: 1, minWidth: 0, gap: 5 },
    actionTitle: { ...visual.type.row, color: colors.textPrimary },
    actionHint: { ...visual.type.meta, color: colors.textSecondary },
    ...textInputStyles(colors),
    fieldGroup: { gap: visual.space.heading },
    fieldLabel: { ...visual.type.action, color: colors.textPrimary },
    fieldButton: { justifyContent: "center", paddingVertical: visual.space.heading },
    fieldValue: { ...visual.type.row, color: colors.textPrimary },
    placeholderValue: { color: colors.textSecondary },
    fieldWithAccessory: {
      flexDirection: "row",
      alignItems: "center",
      gap: visual.space.heading,
    },
    fieldAccessoryValue: { flex: 1 },
    disabledSurface: { backgroundColor: colors.groupedBackground },
    disabledText: { color: colors.disabled },
    row: {
      alignItems: "center",
      backgroundColor: colors.surface,
      borderRadius: 8,
      flexDirection: "row",
      gap: 12,
      justifyContent: "space-between",
      minHeight: 52,
      paddingHorizontal: 14,
      paddingVertical: 10,
    },
    rowLargeText: { alignItems: "flex-start", flexDirection: "column" },
    rowLabel: { color: colors.textPrimary, flex: 1, fontSize: 17, fontWeight: "600" },
    rowLabelStacked: { flex: 0, fontSize: 14 },
    rowValue: {
      color: colors.textTertiary,
      flexShrink: 1,
      fontSize: 16,
      textAlign: "right",
    },
    rowValueLargeText: { textAlign: "left" },
    choiceChip: {
      borderColor: colors.separator,
      borderRadius: 12,
      borderWidth: 1,
      justifyContent: "center",
      minHeight: 44,
      paddingHorizontal: 12,
      backgroundColor: colors.surface,
    },
    compactChip: {
      borderWidth: 0,
      paddingHorizontal: 0,
      backgroundColor: colors.transparent,
    },
    compactChipText: {
      ...visual.type.tripSectionLabel,
      fontSize: 12,
      color: colors.textSecondary,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: visual.radius.control,
      overflow: "hidden",
    },
    compactSelected: {
      backgroundColor: colors.elevatedSurface,
      color: colors.textPrimary,
    },
    choiceChipSelected: { backgroundColor: colors.accent, borderColor: colors.accent },
    choiceChipText: { color: colors.textPrimary, fontSize: 15, fontWeight: "600" },
    choiceChipTextSelected: { color: colors.onAccent },
  });
