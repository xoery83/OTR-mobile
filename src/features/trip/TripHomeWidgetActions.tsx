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
};

export function TripHomeWidgetActions({ actions }: { actions: readonly WidgetAction[] }) {
  const colors = useUiTheme();
  const { fontScale } = useWindowDimensions();
  if (!actions.length) return null;

  return (
    <View style={styles.row}>
      {actions.map(({ key, label, icon, press }, index) => (
        <View key={key} style={[styles.action, fontScale >= 1.6 && styles.fullWidth]}>
          <UiButton
            size="compact"
            variant={index === 0 ? "primary" : "outline"}
            label={label}
            icon={<AppIcon name={icon} size={14} color={index === 0 ? colors.onAccent : colors.accent} />}
            onPress={press}
          />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", gap: visual.space.heading },
  action: { flexBasis: "45%", flexGrow: 1, minWidth: 0 },
  fullWidth: { flexBasis: "100%" },
});
