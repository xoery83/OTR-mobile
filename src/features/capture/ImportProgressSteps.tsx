import { ActivityIndicator, StyleSheet, View } from "react-native";
import { UiText } from "@/ui/controls";
import { t } from "@/ui/locale";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";

const steps = [
  "capture.steps.receive",
  "capture.steps.analyze",
  "capture.steps.review",
  "capture.steps.add",
] as const;

export function ImportProgressSteps({ completed, paused = false, signInRequired = false, waiting = false }: {
  completed: number;
  paused?: boolean;
  signInRequired?: boolean;
  waiting?: boolean;
}) {
  const styles = useThemedStyles(createStyles);
  const { accent } = useUiTheme();
  return (
    <View style={styles.list}>
      {steps.map((label, index) => {
        const active = index === completed && !paused && !signInRequired && !waiting;
        return (
          <View key={label} style={styles.row}>
            <UiText style={styles.number}>{index + 1}</UiText>
            <UiText style={styles.label}>{t(label)}</UiText>
            {active ? <ActivityIndicator color={accent} size="small" accessible={false} /> : null}
            <UiText style={styles.status} accessibilityLiveRegion={index === completed ? "polite" : "none"}>
              {t(index < completed ? "capture.steps.done" :
                index > completed ? "capture.steps.next" :
                  paused ? "capture.steps.paused" :
                    signInRequired ? "capture.steps.signInRequired" :
                      waiting ? "capture.steps.next" : "capture.steps.current")}
            </UiText>
          </View>
        );
      })}
    </View>
  );
}

const createStyles = (colors: UiColors) => StyleSheet.create({
  list: { gap: visual.space.heading },
  row: { flexDirection: "row", alignItems: "center", gap: visual.space.heading },
  number: { ...visual.type.meta, color: colors.textSecondary },
  label: { ...visual.type.row, flex: 1 },
  status: { ...visual.type.meta, color: colors.textSecondary, flexShrink: 1 },
});
