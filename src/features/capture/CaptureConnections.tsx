import { useState } from "react";
import { Linking, View, StyleSheet } from "react-native";
import { requireOptionalNativeModule } from "expo";
import { AppIcon } from "@/components/AppIcon";
import { UiButton, UiText } from "@/ui/controls";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";

function AiConnectionOptions() {
  useUiLocale();
  const [error, setError] = useState(false);
  const styles = useThemedStyles(createStyles);
  const starter = t("capture.connections.chatGptReadPrompt");

  async function openPlatform(
    url: "https://chatgpt.com/" | "https://chatgpt.com/plugins" | "https://claude.ai/customize/connectors",
  ) {
    setError(false);
    try {
      await Linking.openURL(url);
    } catch {
      setError(true);
    }
  }

  async function startChatGPT() {
    setError(false);
    try {
      const app = requireOptionalNativeModule<{ openDraft(prompt: string): Promise<boolean> }>(
        "OtrChatGptDraft",
      );
      if (await app?.openDraft(starter)) return;
    } catch {
      // The browser fallback must never receive the prompt.
    }
    await openPlatform("https://chatgpt.com/");
  }

  return (
    <>
      <UiButton
        label={t("capture.connections.startChatGPT")}
        onPress={() => void startChatGPT()}
      />
      <UiText style={styles.detail}>{t("capture.connections.chatGptStartHelp")}</UiText>
      <UiText selectable style={styles.prompt}>{starter}</UiText>
      <UiText style={styles.detail}>{t("capture.connections.chatGptAccountHelp")}</UiText>
      <UiButton
        variant="secondary"
        label={t("capture.connections.openChatGPT")}
        onPress={() => void openPlatform("https://chatgpt.com/plugins")}
      />
      <UiButton variant="secondary" label={t("capture.connections.openClaude")} onPress={() => void openPlatform("https://claude.ai/customize/connectors")} />
      <UiText style={styles.detail}>{t("capture.connections.manageAuthorization")}</UiText>
      {error ? (
        <UiText accessibilityRole="alert" style={styles.detail}>{t("capture.connections.openFailed")}</UiText>
      ) : null}
    </>
  );
}
export function CaptureConnections({
  page,
  onBack,
}: {
  page: "email" | "ai";
  onBack?(): void;
}) {
  useUiLocale();
  const styles = useThemedStyles(createStyles),
    colors = useUiTheme();
  return (
    <View style={styles.page}>
      {page === "email" ? (
        <>
          <View style={styles.row}>
            <AppIcon name="envelope" size={24} color={colors.accent} />
            <View style={styles.copy}>
              <UiText style={styles.title}>{t("capture.connections.forwarding")}</UiText>
              <UiText style={styles.detail}>
                {t("capture.connections.notConfigured")}
              </UiText>
            </View>
          </View>
          <UiButton
            label={t("capture.connections.setupForwarding")}
            disabled
            onPress={() => undefined}
          />
          <View style={styles.row}>
            <AppIcon name="tray" size={24} color={colors.accent} />
            <View style={styles.copy}>
              <UiText style={styles.title}>{t("capture.connections.mailbox")}</UiText>
              <UiText style={styles.detail}>
                {t("capture.connections.notConnected")}
              </UiText>
            </View>
          </View>
          <UiButton
            label={t("capture.connections.connectMailbox")}
            disabled
            onPress={() => undefined}
          />
        </>
      ) : <AiConnectionOptions />}
      {page === "email" ? (
        <UiText style={styles.detail}>{t("capture.composer.emailUnavailable")}</UiText>
      ) : null}
      {onBack ? <UiButton variant="text" label={t("common.back")} onPress={onBack} /> : null}
    </View>
  );
}
const createStyles = (c: UiColors) =>
  StyleSheet.create({
    page: { padding: visual.space.page, gap: 10 },
    row: { flexDirection: "row", alignItems: "center", gap: 12 },
    copy: { flex: 1 },
    title: { ...visual.type.row, color: c.textPrimary },
    detail: { ...visual.type.meta, color: c.textSecondary },
    prompt: {
      ...visual.type.row,
      color: c.textPrimary,
      backgroundColor: c.controlTrack,
      borderRadius: visual.radius.card,
      padding: visual.space.card,
    },
  });
