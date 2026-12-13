import { Pressable, StyleSheet } from "react-native";
import { UiText } from "@/ui/controls";
import type { UiColors } from "@/ui/palette";
import { useThemedStyles } from "@/ui/theme";
import { visual } from "@/ui/visual";

export function ReadFactTag({ label, onPress }: { label: string; onPress?: () => void }) {
  const styles = useThemedStyles(createStyles);
  const tag = <UiText style={styles.tag}>{label}</UiText>;
  return onPress ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      style={styles.tagTarget}
      onPress={onPress}
    >
      {tag}
    </Pressable>
  ) : (
    tag
  );
}
const createStyles = (c: UiColors) =>
  StyleSheet.create({
    tag: {
      ...visual.type.feedTag,
      color: c.accent,
      backgroundColor: c.selected,
      paddingVertical: 4,
      paddingHorizontal: 9,
      borderRadius: visual.radius.pill,
      overflow: "hidden",
      alignSelf: "flex-start",
    },
    tagTarget: { minHeight: 44, justifyContent: "center", alignSelf: "flex-start" },
  });
