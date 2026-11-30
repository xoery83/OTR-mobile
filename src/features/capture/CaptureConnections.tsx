import { useState } from "react";
import { Clipboard, Linking, Platform, View, StyleSheet } from "react-native";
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
  const [feedback, setFeedback] = useState<"promptCopied" | "promptAvailable" | "openFailed" | "openFailedWithPrompt" | null>(null);
  const styles = useThemedStyles(createStyles);

  async function openPlatform(platform: "chatgpt" | "claude") {
    setFeedback(null);
    const prompt = t("capture.connections.chatGptReadPrompt");
    if (platform === "claude" && Platform.OS !== "web") {
      try {
        await Linking.openURL(`claude://claude.ai/new?q=${encodeURIComponent(prompt)}`);
        return;
      } catch {
        // Use the app-only HTTPS handoff if the explicit app scheme is unavailable.
      }
    }
    if (Platform.OS === "ios") {
      try {
        const app = requireOptionalNativeModule<{
          openDraft(prompt: string): Promise<boolean>;
          openClaudeDraft(prompt: string): Promise<boolean>;
        }>("OtrChatGptDraft");
        if (platform === "chatgpt" ? await app?.openDraft(prompt) : await app?.openClaudeDraft?.(prompt)) return;
      } catch {
        // The browser fallback must never receive a prompt in its URL.
      }
    }
    try {
      Clipboard.setString(prompt);
      setFeedback("promptCopied");
    } catch {
      setFeedback("promptAvailable");
    }
    try {
      await Linking.openURL(platform === "chatgpt" ? "https://chatgpt.com/" : "https://claude.ai/new");
    } catch {
      setFeedback((current) => current === "promptAvailable" ? "openFailedWithPrompt" : "openFailed");
    }
  }

  return (
    <>
      <UiButton
        label={t("capture.connections.providerStatusUnknown", { provider: "ChatGPT" })}
        onPress={() => void openPlatform("chatgpt")}
      />
      <UiButton
        label={t("capture.connections.providerStatusUnknown", { provider: "Claude" })}
        onPress={() => void openPlatform("claude")}
      />
      {(feedback === "promptAvailable" || feedback === "openFailedWithPrompt") && (
        <UiText selectable style={styles.detail}>{t("capture.connections.chatGptReadPrompt")}</UiText>
      )}
      {feedback && feedback !== "promptAvailable" && (
        <UiText accessibilityRole="alert" style={styles.detail}>
          {t(feedback === "promptCopied" ? "capture.connections.promptCopied" : "capture.connections.openFailed")}
        </UiText>
      )}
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
      {page === "email" && onBack ? <UiButton variant="text" label={t("common.back")} onPress={onBack} /> : null}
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
  });
