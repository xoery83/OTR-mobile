import { useThemedStyles } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { useRef, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { AppIcon } from "./AppIcon";
import { isSheetDismissal } from "./sheetDrag";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { UiText } from "@/ui/controls";

export const sheetIndicatorHeight = 22;

export function SheetHeader({
  title,
  titleContent,
  leftLabel,
  leadingIcon,
  category = "legacy",
  onLeft,
  leftDisabled = false,
  rightLabel = t("common.done"),
  onRight,
  rightDisabled = false,
  wrapActions = false,
  closeOnLeft = false,
  safeTop = true,
  surface = "surface",
}: {
  title: string;
  titleContent?: ReactNode;
  category?: "legacy" | "action" | "composer" | "form" | "picker";
  leftLabel?: string;
  leadingIcon?: "back" | "close";
  onLeft: () => void;
  leftDisabled?: boolean;
  rightLabel?: string;
  onRight?: () => void;
  rightDisabled?: boolean;
  wrapActions?: boolean;
  closeOnLeft?: boolean;
  safeTop?: boolean;
  surface?: "surface" | "background";
}) {
  useUiLocale();
  const styles = useThemedStyles(createStyles);
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale > 2 || (wrapActions && fontScale >= 1.3);
  const touchOrigin = useRef<{ x: number; y: number } | null>(null);
  const lightweight = category === "action" || category === "composer";
  const standard = category !== "legacy";
  const hasTitleContent = lightweight && titleContent != null;
  const close = lightweight ? (
    <Pressable accessibilityRole="button" accessibilityLabel={t("common.close")}
      accessibilityState={{ disabled: leftDisabled }} disabled={leftDisabled} onPress={onLeft} style={styles.close}>
      <AppIcon name="xmark" size={20} color={styles.closeIcon.color} />
    </Pressable>
  ) : null;
  const left = leadingIcon ? (
    <Pressable accessibilityRole="button" accessibilityLabel={t(leadingIcon === "back" ? "common.back" : "common.close")}
      accessibilityState={{ disabled: leftDisabled }} disabled={leftDisabled} onPress={onLeft}
      style={[styles.close, styles.roundLeading, leftDisabled && styles.disabled]}>
      <AppIcon name={leadingIcon === "back" ? "chevron.left" : "xmark"} size={20} color={styles.closeIcon.color} />
    </Pressable>
  ) : lightweight ? (closeOnLeft ? close : null) : (
    <Action
      disabled={leftDisabled}
      label={leftLabel ?? t(standard ? "common.cancel" : "common.close")}
      onPress={onLeft}
      regular={standard}
      wrap={wrapActions}
    />
  );
  const right = lightweight ? (closeOnLeft ? null : close) : onRight ? (
    <Action disabled={rightDisabled} label={rightLabel} onPress={onRight} wrap={wrapActions} />
  ) : null;
  // Accessibility exception: large text keeps two title lines above the actions.
  return (
    <SafeAreaView
      edges={safeTop ? ["top"] : []}
      style={[styles.safe, surface === "background" && styles.background]}
    >
      <View
        onTouchEnd={({ nativeEvent }) => {
          const origin = touchOrigin.current;
          touchOrigin.current = null;
          if (!leftDisabled && origin && isSheetDismissal({
            dx: nativeEvent.pageX - origin.x,
            dy: nativeEvent.pageY - origin.y,
          })) onLeft();
        }}
        onTouchStart={({ nativeEvent }) => {
          touchOrigin.current = nativeEvent.touches.length === 1
            ? { x: nativeEvent.pageX, y: nativeEvent.pageY }
            : null;
        }}
        onTouchCancel={() => { touchOrigin.current = null; }}
      >
        {standard ? (
          <View
            accessible={false}
            accessibilityElementsHidden
            style={styles.indicatorSpace}
          >
            <View style={styles.indicator} />
          </View>
        ) : null}
        <View
          style={[
            styles.header,
            standard && styles.standardHeader,
            largeText && styles.largeHeader,
          ]}
        >
          {hasTitleContent ? (
            <>
              {closeOnLeft ? left : null}
              <View style={[styles.customTitle, largeText && styles.largeCustomTitle]}>{titleContent}</View>
              {right && (largeText ? <View style={[styles.actions, styles.closeActions]}>{right}</View> : right)}
            </>
          ) : largeText ? (
            <>
              <Text
                key={fontScale}
                accessibilityRole="header"
                numberOfLines={2}
                style={styles.largeTitle}
              >
                {title}
              </Text>
              <View style={[styles.actions, wrapActions && styles.wrappedActions, lightweight && styles.closeActions]}>
                {left}
                {right}
              </View>
            </>
          ) : (
            <>
              <View style={[styles.side, standard && styles.standardSide, leadingIcon && styles.iconSide]}>{left}</View>
              <Text key={fontScale} accessibilityRole="header" numberOfLines={1} style={styles.title}>
                {title}
              </Text>
              <View
                style={[styles.side, standard && styles.standardSide, leadingIcon && styles.iconSide, styles.rightSide]}
              >
                {right}
              </View>
            </>
          )}
        </View>
      </View>
    </SafeAreaView>
  );
}

function Action({
  disabled = false,
  label,
  onPress,
  regular = false,
  wrap = false,
}: {
  regular?: boolean;
  wrap?: boolean;
  disabled?: boolean;
  label: string;
  onPress: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.button, wrap && styles.wrappedAction, disabled && styles.disabled]}
    >
      <UiText
        numberOfLines={wrap ? undefined : 1}
        style={[
          styles.buttonText,
          wrap && styles.wrappedActionText,
          regular && styles.regularText,
          disabled && styles.disabledText,
        ]}
      >
        {label}
      </UiText>
    </Pressable>
  );
}

const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    safe: { backgroundColor: colors.surface },
    background: { backgroundColor: colors.background },
    header: {
      alignItems: "center",
      flexDirection: "row",
      gap: 8,
      minHeight: 58,
      paddingHorizontal: 12,
      paddingVertical: 6,
    },
    customTitle: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 8 },
    largeCustomTitle: { flex: 0, alignSelf: "stretch" },
    largeHeader: { alignItems: "stretch", flexDirection: "column" },
    standardHeader: { minHeight: 50, paddingHorizontal: 20, paddingVertical: 0 },
    standardSide: { width: 80 },
    indicatorSpace: { height: sheetIndicatorHeight, alignItems: "center", paddingTop: 8 },
    indicator: {
      width: 36,
      height: 5,
      borderRadius: 3,
      backgroundColor: colors.textTertiary,
    },
    close: {
      minHeight: 44,
      minWidth: 44,
      alignItems: "center",
      justifyContent: "center",
    },
    iconSide: { width: 44 },
  roundLeading: { borderRadius: 22, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.separator },
  closeIcon: { color: colors.textSecondary },
    regularText: { fontWeight: "400" },
    disabledText: { color: colors.disabled },
    side: { width: 112 },
    rightSide: { alignItems: "flex-end" },
    title: {
      color: colors.textPrimary,
      flex: 1,
      fontSize: 17,
      fontWeight: "600",
      textAlign: "center",
    },
    largeTitle: {
      color: colors.textPrimary,
      fontSize: 18,
      fontWeight: "600",
      textAlign: "center",
    },
    actions: { flexDirection: "row", justifyContent: "space-between" },
    wrappedActions: { flexDirection: "column" },
    wrappedAction: { flexShrink: 1, maxWidth: "100%", paddingHorizontal: 4 },
    wrappedActionText: { textAlign: "center" },
    closeActions: { justifyContent: "flex-end" },
    button: {
      alignItems: "center",
      justifyContent: "center",
      minHeight: 44,
      minWidth: 72,
      paddingHorizontal: 10,
    },
    buttonText: { color: colors.accent, fontSize: 16, fontWeight: "600" },
    disabled: { opacity: 0.45 },
  });
