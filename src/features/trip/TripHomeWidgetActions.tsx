import type { ComponentProps } from "react";
import { StyleSheet, View, useWindowDimensions } from "react-native";
import { AppIcon } from "@/components/AppIcon";
import { UiButton } from "@/ui/controls";
import { useUiTheme } from "@/ui/theme";
import { visual } from "@/ui/visual";

type WidgetAction = {
  key: string;
  label: string;
  icon: ComponentProps<typeof AppIcon>["name"];
  press(): void;
  disabled?: boolean;
};

export function TripHomeWidgetActions({ actions }: { actions: readonly WidgetAction[] }) {
  const colors = useUiTheme();
  const { fontScale } = useWindowDimensions();
  if (!actions.length) return null;
  const paired = actions.length === 2 && fontScale < 1.6;

  return (
    <View style={[styles.actions, paired && styles.paired]}>
      {actions.map(({ key, label, icon, press, disabled }, index) => (
        <View key={key} style={paired ? styles.column : undefined}>
          <UiButton
            size="compact"
            variant={index === 0 ? "primary" : "outline"}
            label={label}
            icon={<AppIcon name={icon} size={14} color={index === 0 ? colors.onAccent : colors.accent} />}
            disabled={disabled}
            onPress={press}
          />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  actions: { gap: visual.space.heading },
  paired: { flexDirection: "row" },
  column: { flex: 1, minWidth: 0 },
});
