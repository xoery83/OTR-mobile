import { useEffect, useState } from "react";
import { AccessibilityInfo, Animated, Easing, StyleSheet, View } from "react-native";
import { useUiTheme } from "@/ui/theme";
import { visual } from "@/ui/visual";

export function CaptureVoiceActivity({ label, listening }: { label: string; listening: boolean }) {
  const { accent } = useUiTheme();
  const [motion] = useState(() => new Animated.Value(0));
  useEffect(() => {
    let active = true;
    let animation: Animated.CompositeAnimation | undefined;
    const setMotion = (reduced: boolean) => {
      if (!active) return;
      animation?.stop();
      motion.setValue(0);
      if (reduced || !listening) return;
      animation = Animated.loop(Animated.timing(motion, {
        toValue: 1,
        duration: 1050,
        easing: Easing.linear,
        useNativeDriver: true,
        isInteraction: false,
      }));
      animation.start();
    };
    const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", setMotion);
    void AccessibilityInfo.isReduceMotionEnabled().then(setMotion).catch(() => undefined);
    return () => {
      active = false;
      subscription.remove();
      animation?.stop();
    };
  }, [listening, motion]);

  return (
    <View accessible accessibilityLabel={label} accessibilityLiveRegion="polite" style={styles.wave}>
      {[[0.45, 0.9, 0.55], [0.85, 0.5, 1], [0.55, 1, 0.6], [0.75, 0.45, 0.85]].map((levels, i) => (
        <Animated.View
          key={i}
          style={[styles.bar, {
            backgroundColor: accent,
            transform: [{ scaleY: motion.interpolate({ inputRange: [0, 0.33, 0.67, 1], outputRange: [...levels, levels[0]] }) }],
          }]}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wave: { height: 32, flexDirection: "row", alignItems: "center", gap: 4 },
  bar: { height: 19, width: 3, borderRadius: visual.radius.pill },
});
