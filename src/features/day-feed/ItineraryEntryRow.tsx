import type { ComponentProps } from "react";
import { StyleSheet, View } from "react-native";
import { AppIcon } from "@/components/AppIcon";
import { UiFormRow } from "@/ui/forms";
import type { UiColors } from "@/ui/palette";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import { visual } from "@/ui/visual";

const createStyles = (colors: UiColors) => StyleSheet.create({
  icon: { padding: visual.space.heading, borderRadius: visual.radius.card, backgroundColor: colors.accentSurface },
});

export function ItineraryEntryRow({ label, hint, icon, disabled, onPress }: {
  label: string;
  hint: string;
  icon: ComponentProps<typeof AppIcon>["name"];
  disabled?: boolean;
  onPress(): void;
}) {
  const colors = useUiTheme();
  const styles = useThemedStyles(createStyles);
  return (
    <UiFormRow
      variant="action"
      compact
      label={label}
      value={hint}
      disabled={disabled}
      leading={<View style={styles.icon}><AppIcon name={icon} color={colors.accent} /></View>}
      trailing={<AppIcon name="chevron.right" size={14} color={colors.textSecondary} />}
      onPress={onPress}
    />
  );
}
