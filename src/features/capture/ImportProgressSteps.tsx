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

export function ImportProgressSteps({ completed, paused = false, unavailable = false, waiting = false, stopAfterRecognition = false }: {
  completed: number;
  paused?: boolean;
  unavailable?: boolean;
  waiting?: boolean;
  stopAfterRecognition?: boolean;
}) {
  const styles = useThemedStyles(createStyles);
  const colors = useUiTheme();
  const statusColors = {
    done: colors.success,
    current: colors.info,
    next: colors.textSecondary,
    paused: colors.warning,
    unavailable: colors.warning,
  };
  return (
    <View style={styles.list}>
      {(stopAfterRecognition ? steps.slice(0, 2) : steps).map((label, index) => {
        const status = index < completed ? "done" :
          index > completed ? "next" :
            paused ? "paused" :
              unavailable ? "unavailable" :
                waiting ? "next" : "current";
        return (
          <View key={label} style={styles.row}>
            <UiText style={styles.number}>{index + 1}</UiText>
            <UiText style={styles.label}>{t(label)}</UiText>
            {status === "current" ? (
              <ActivityIndicator color={statusColors.current} size="small" accessible={false} />
            ) : null}
            <UiText
              style={[styles.status, { color: statusColors[status] }]}
              accessibilityLiveRegion={index === completed ? "polite" : "none"}
            >
              {t(`capture.steps.${status}`)}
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
  status: { ...visual.type.meta, flexShrink: 1 },
});
