import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import { visual } from "@/ui/visual";
import type { UiColors } from "@/ui/palette";
import { useRef, useState } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";

import { AppIcon } from "./AppIcon";
import { Stack } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";

export type AppNavigationMenuItem = {
  icon: Parameters<typeof AppIcon>[0]["name"];
  label: string;
  onPress: () => void;
  selected?: boolean;
  disabled?: boolean;
  destructive?: boolean;
  badge?: { label: string; accessibilityHint: string };
};

export type AppNavigationMenuIdentity = {
  primary: string;
  secondary?: string | null;
  initial?: string;
};

export function AppNavigationMenu({
  identity,
  onIdentityPress,
  sections,
  nativeToolbar = false,
  onVisibilityChange,
}: {
  identity?: AppNavigationMenuIdentity;
  onIdentityPress: () => void;
  sections: AppNavigationMenuItem[][];
  nativeToolbar?: boolean;
  onVisibilityChange?: (visible: boolean) => void;
}) {
  useUiLocale();
  const styles = useThemedStyles(createStyles);
  const colors = useUiTheme();
  const trigger = useRef<View>(null);
  const headerHeight = useHeaderHeight();
  const { height: windowHeight, width } = useWindowDimensions();
  const [anchor, setAnchor] = useState({ x: 12, y: 80, height: 44 });
  const [visible, setVisible] = useState(false);
  const show = (next: boolean) => {
    setVisible(next);
    onVisibilityChange?.(next);
  };
  const menuWidth = Math.min(280, width - 24);
  const menuLeft = Math.max(12, Math.min(anchor.x, width - menuWidth - 12));
  const menuTop = anchor.y + anchor.height + 4;
  const open = () =>
    trigger.current?.measureInWindow((x, y, _width, height) => {
      setAnchor({ x, y, height });
      show(true);
    });

  return (
    <>
      {nativeToolbar ? (
        <Stack.Toolbar placement="left">
          <Stack.Toolbar.Button
            tintColor={colors.accent}
            icon="line.3.horizontal"
            separateBackground
            accessibilityLabel={t("navigation.openMenu")}
            onPress={() => {
              setAnchor({ x: 12, y: headerHeight, height: 0 });
              show(true);
            }}
          />
        </Stack.Toolbar>
      ) : (
        <View ref={trigger} collapsable={false}>
          <Pressable
            accessibilityLabel={t("navigation.openMenu")}
            accessibilityRole="button"
            onPress={open}
            style={styles.trigger}
          >
            <AppIcon color={colors.accent} name="line.3.horizontal" size={20} />
          </Pressable>
        </View>
      )}
      <Modal
        animationType="fade"
        onRequestClose={() => show(false)}
        transparent
        visible={visible}
      >
        <View style={styles.overlay}>
          <Pressable
            accessible={false}
            onPress={() => show(false)}
            style={StyleSheet.absoluteFill}
          />
          <View
            accessibilityLabel={t("navigation.menu")}
            accessibilityRole="menu"
            accessibilityViewIsModal
            style={[
              styles.menu,
              {
                left: menuLeft,
                maxHeight: Math.max(220, windowHeight - menuTop - 12),
                top: menuTop,
                width: menuWidth,
              },
            ]}
          >
            <ScrollView
              keyboardShouldPersistTaps="handled"
              bounces={false}
              contentContainerStyle={styles.menuContent}
            >
              {identity ? (
                <Pressable
                  accessibilityLabel={[identity.primary, identity.secondary]
                    .filter(Boolean)
                    .join(", ")}
                  accessibilityHint={t("navigation.openAccount")}
                  accessibilityRole="button"
                  onPress={() => {
                    show(false);
                    onIdentityPress();
                  }}
                  style={styles.identity}
                >
                  {identity.initial ? (
                    <Text style={styles.identityInitial} accessible={false} numberOfLines={1} maxFontSizeMultiplier={1.2}>{identity.initial}</Text>
                  ) : <AppIcon color={colors.accent} name="person.crop.circle" size={24} />}
                  <View style={styles.identityCopy}>
                    <Text
                      accessibilityRole="header"
                      numberOfLines={2}
                      style={styles.identityPrimary}
                    >
                      {identity.primary}
                    </Text>
                    {identity.secondary ? (
                      <Text numberOfLines={1} style={styles.identitySecondary}>
                        {identity.secondary}
                      </Text>
                    ) : null}
                  </View>
                  <AppIcon color={colors.textSecondary} name="chevron.right" size={14} />
                </Pressable>
              ) : null}
              {sections.map((items, sectionIndex) => (
                <View key={sectionIndex} style={identity || sectionIndex > 0 ? styles.section : undefined}>
                  {items.map((item) => {
                    const color = item.disabled
                      ? colors.disabled
                      : item.destructive
                        ? colors.destructive
                        : item.selected
                          ? colors.accent
                          : colors.textTertiary;
                    return (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={item.label}
                        accessibilityHint={item.badge?.accessibilityHint}
                        accessibilityState={{
                          selected: Boolean(item.selected),
                          disabled: !!item.disabled,
                        }}
                        disabled={item.disabled}
                        key={item.label}
                        onPress={() => {
                          if (item.disabled) return;
                          show(false);
                          item.onPress();
                        }}
                        style={[styles.row, item.selected && styles.selectedRow]}
                      >
                        <AppIcon color={color} name={item.icon} size={18} />
                        <Text
                          style={[
                            styles.label,
                            item.selected && styles.selectedLabel,
                            item.destructive && styles.destructiveLabel,
                            item.disabled && styles.disabledLabel,
                          ]}
                        >
                          {item.label}
                        </Text>
                        {item.badge ? (
                          <View
                            accessibilityElementsHidden
                            importantForAccessibility="no-hide-descendants"
                            style={styles.badge}
                          >
                            <Text style={styles.badgeText}>{item.badge.label}</Text>
                          </View>
                        ) : null}
                        {item.selected ? (
                          <AppIcon color={colors.accent} name="checkmark" size={14} />
                        ) : null}
                      </Pressable>
                    );
                  })}
                </View>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </>
  );
}

const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    trigger: {
      alignItems: "center",
      justifyContent: "center",
      minHeight: 44,
      minWidth: 44,
    },
    overlay: { backgroundColor: colors.overlay, flex: 1 },
    menu: {
      backgroundColor: colors.surface,
      borderColor: colors.separator,
      borderRadius: 12,
      borderWidth: StyleSheet.hairlineWidth,
      position: "absolute",
      shadowColor: colors.shadow,
      shadowOffset: { width: 0, height: 5 },
      shadowOpacity: 0.16,
      shadowRadius: 14,
      zIndex: 1,
    },
    menuContent: { padding: 6 },
    identityInitial: {
      ...visual.type.row,
      color: colors.accent,
      minWidth: 24,
      textAlign: "center",
    },
    identity: {
      alignItems: "center",
      flexDirection: "row",
      gap: 11,
      minHeight: 56,
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    identityCopy: { flex: 1 },
    identityPrimary: { color: colors.textPrimary, fontSize: 16, fontWeight: "700" },
    identitySecondary: { color: colors.textSecondary, fontSize: 13, marginTop: 2 },
    section: {
      borderTopColor: colors.separator,
      borderTopWidth: StyleSheet.hairlineWidth,
      marginTop: 5,
      paddingTop: 5,
    },
    row: {
      alignItems: "center",
      borderRadius: 7,
      flexDirection: "row",
      gap: 11,
      minHeight: 44,
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    badge: {
      borderRadius: visual.radius.pill,
      backgroundColor: colors.destructiveSurface,
      paddingHorizontal: visual.space.heading,
    },
    badgeText: { ...visual.type.meta, color: colors.destructive },
    selectedRow: { backgroundColor: colors.selected },
    label: { color: colors.textPrimary, flex: 1, fontSize: 16, fontWeight: "500" },
    selectedLabel: { color: colors.accent, fontWeight: "700" },
    disabledLabel: { color: colors.disabled },
    destructiveLabel: { color: colors.destructive, fontWeight: "600" },
  });
