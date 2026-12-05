import type { ComponentProps, ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { AppIcon } from "@/components/AppIcon";
import { UiButton, UiSection, UiText } from "@/ui/controls";
import { formatUiNumber, t } from "@/ui/locale";
import type { UiColors } from "@/ui/palette";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import { visual } from "@/ui/visual";

export type ImmersiveIcon = ComponentProps<typeof AppIcon>["name"];

export function ImmersiveSectionCard({ title, icon, count, manage, onPress, accessibilityValue, children }: {
  title?: string;
  icon?: ImmersiveIcon;
  count?: number;
  manage?: { label: string; onPress: () => void };
  onPress?: () => void;
  accessibilityValue?: string;
  children: ReactNode;
}) {
  const styles = useThemedStyles(createStyles);
  const colors = useUiTheme();
  const content = (
      <UiSection>
        {title ? (
          <View style={styles.heading}>
            {icon ? <AppIcon name={icon} size={20} color={colors.accent} /> : null}
            <View style={styles.headingText}>
              <UiText accessibilityRole="header" style={styles.title}>{title}</UiText>
              {count ? <UiText style={styles.meta}>{t("fidelity.sectionCount", { count: formatUiNumber(count) })}</UiText> : null}
            </View>
            {manage ? <UiButton variant="text" label={t("fidelity.manage")} accessibilityLabel={manage.label} onPress={manage.onPress} /> : null}
          </View>
        ) : null}
        {children}
      </UiSection>
  );
  return onPress ? (
    <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityValue={accessibilityValue ? { text: accessibilityValue } : undefined} style={styles.card} onPress={onPress}>
      {content}
    </Pressable>
  ) : <View style={styles.card}>{content}</View>;
}

export function ImmersiveSectionRow({ title, meta, icon, amount, amountLabel, onPress, action, disabled, menu }: {
  title: string;
  meta?: string;
  icon?: ImmersiveIcon;
  amount?: ReactNode;
  amountLabel?: string;
  menu?: { label: string; onPress: () => void; disabled?: boolean };
  onPress?: () => void;
  action?: boolean;
  disabled?: boolean;
}) {
  const styles = useThemedStyles(createStyles);
  const colors = useUiTheme();
  const row = (
    <>
      {icon ? (
        <View style={!action && styles.badge}>
          <AppIcon name={icon} size={18} color={colors.accent} />
        </View>
      ) : null}
      <View style={styles.copy}>
        <UiText style={action ? styles.action : styles.rowTitle} numberOfLines={2}>{title}</UiText>
        {meta ? <UiText style={styles.meta} numberOfLines={2}>{meta}</UiText> : null}
      </View>
      {amount ? <View style={styles.amount}>{amount}</View> : null}
      {menu ? (
        <Pressable accessibilityRole="button" accessibilityLabel={menu.label}
          accessibilityState={{ disabled: menu.disabled }} disabled={menu.disabled}
          onPress={menu.onPress} style={[styles.more, menu.disabled && styles.disabled]}>
          <AppIcon name="ellipsis" size={20} color={colors.textSecondary} />
        </Pressable>
      ) : onPress ? <AppIcon name="chevron.right" size={13} color={colors.textSecondary} /> : null}
    </>
  );
  return onPress ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[title, meta, amountLabel].filter(Boolean).join(", ")}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.row, disabled && styles.disabled]}
    >
      {row}
    </Pressable>
  ) : <View style={styles.row}>{row}</View>;
}

export function ImmersiveSectionBody({ children }: { children: ReactNode }) {
  const styles = useThemedStyles(createStyles);
  return <View style={styles.body}>{children}</View>;
}

const createStyles = (colors: UiColors) => StyleSheet.create({
  card: { marginBottom: visual.space.card },
  heading: { flexDirection: "row", alignItems: "center", gap: visual.space.heading, minHeight: 44 },
  headingText: { flex: 1, flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", gap: visual.space.heading },
  title: { ...visual.type.section, color: colors.textPrimary },
  body: { gap: visual.space.card, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.separator, paddingTop: visual.space.card },
  row: { flexDirection: "row", alignItems: "center", gap: visual.space.heading, minHeight: 48,
    paddingVertical: visual.space.card, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.separator },
  badge: { borderRadius: visual.radius.control, backgroundColor: colors.accentSurface, padding: visual.space.heading },
  copy: { flex: 1, gap: 3 },
  rowTitle: { ...visual.type.row, color: colors.textPrimary },
  action: { ...visual.type.action, color: colors.accent },
  meta: { ...visual.type.meta, color: colors.textSecondary },
  amount: { flexShrink: 1, maxWidth: "48%", alignItems: "flex-end" },
  more: { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
  disabled: { opacity: 0.45 },
});
