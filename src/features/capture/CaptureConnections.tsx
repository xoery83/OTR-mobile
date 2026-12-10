import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { AppState, Clipboard, Linking, Platform, View, StyleSheet } from "react-native";
import { requireOptionalNativeModule } from "expo";
import Constants from "expo-constants";
import { useNetworkState } from "expo-network";
import { AppIcon } from "@/components/AppIcon";
import { UiButton, UiSection, UiText } from "@/ui/controls";
import { accountPresentationName, maskEmail } from "@/components/globalMenuModel";
import { getAccountGeneration, subscribeAccountGeneration } from "@/data/auth/accountGeneration";
import { readCommittedLocalSession } from "@/data/auth/authRepository";
import { readMcpConnectionStatus } from "@/data/auth/mcpConnectionStatusRepository";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";

const providers = [
  {
    id: "chatgpt",
    name: "ChatGPT",
    openLabel: "capture.connections.startChatGPT",
    manageLabel: "capture.connections.openChatGPT",
    platformUrl: "https://chatgpt.com/",
    managementUrl: "https://chatgpt.com/plugins",
  },
  {
    id: "claude",
    name: "Claude",
    openLabel: "capture.connections.startClaude",
    manageLabel: "capture.connections.openClaude",
    platformUrl: "https://claude.ai/new",
    managementUrl: "https://claude.ai/customize/connectors",
  },
] as const;
type AiProvider = (typeof providers)[number];

function AiConnectionOptions() {
  useUiLocale();
  const [feedback, setFeedback] = useState<"promptCopied" | "promptAvailable" | "openFailed" | "openFailedWithPrompt" | null>(null);
  const styles = useThemedStyles(createStyles);

  const generation = useSyncExternalStore(
    subscribeAccountGeneration, getAccountGeneration, getAccountGeneration,
  );
  const network = useNetworkState();
  const online = network.isConnected !== false && network.isInternetReachable !== false;
  const [readScope, setReadScope] = useState({ online, refreshIndex: 0 });
  const networkChanged = readScope.online !== online;
  const refreshIndex = readScope.refreshIndex + (networkChanged ? 1 : 0);
  if (networkChanged) {
    // A quick reconnect must reject the previous Reader result even if it resolves late.
    setReadScope({ online, refreshIndex });
  }
  const refresh = useCallback(() => setReadScope((scope) => ({
    ...scope, refreshIndex: scope.refreshIndex + 1,
  })), []);
  const [snapshot, setSnapshot] = useState<{
    generation: number;
    refreshIndex: number;
    account?: string;
    providers?: Awaited<ReturnType<typeof readMcpConnectionStatus>>;
  } | null>(null);
  const current = snapshot?.generation === generation ? snapshot : null;
  const refreshing = current?.refreshIndex !== refreshIndex;

  useEffect(() => {
    let previous = AppState.currentState;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active" && previous !== "active") refresh();
      previous = state;
    });
    return () => subscription.remove();
  }, [refresh]);

  useEffect(() => {
    const controller = new AbortController();
    const update = (value: NonNullable<typeof snapshot>) => {
      if (!controller.signal.aborted && generation === getAccountGeneration()) {
        setSnapshot((previous) =>
          previous && (previous.generation > generation ||
            (previous.generation === generation && previous.refreshIndex > refreshIndex))
            ? previous
            : value,
        );
      }
    };
    void (async () => {
      const scope = { generation, refreshIndex };
      try {
        const session = await readCommittedLocalSession();
        const identity = session?.identity;
        if (!identity || controller.signal.aborted || generation !== getAccountGeneration()) {
          update(scope);
          return;
        }
        const account = accountPresentationName(identity) || maskEmail(identity.email) || undefined;
        const statuses = online
          ? await readMcpConnectionStatus({ accountId: identity.userId, generation }, controller.signal)
              .catch(() => undefined)
          : undefined;
        update({ ...scope, account, providers: statuses });
      } catch {
        update(scope);
      }
    })();
    return () => controller.abort();
  }, [generation, refreshIndex, online]);

  async function openPlatform(provider: AiProvider) {
    setFeedback(null);
    const prompt = t("capture.connections.chatGptReadPrompt");
    if (provider.id === "claude" && Platform.OS !== "web") {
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
        if (provider.id === "chatgpt" ? await app?.openDraft(prompt) : await app?.openClaudeDraft?.(prompt)) return;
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
      await Linking.openURL(provider.platformUrl);
    } catch {
      setFeedback((current) => current === "promptAvailable" ? "openFailedWithPrompt" : "openFailed");
    }
  }

  const privateChatGptPluginUrl: unknown = Constants.expoConfig?.extra?.privateChatGptPluginUrl;
  async function openLink(url: string) {
    setFeedback(null);
    try {
      await Linking.openURL(url);
    } catch {
      setFeedback("openFailed");
    }
  }

  return (
    <>
      {current?.account && (
        <UiText style={styles.detail}>
          {t("capture.connections.currentAccount", { account: current.account })}
        </UiText>
      )}
      <UiButton label={t("capture.connections.refresh")} onPress={refresh} />
      {providers.map((provider) => (
        <UiSection key={provider.id} title={provider.name}>
          <UiText style={styles.detail}>
            {t(`capture.connections.status.${!online ? "UNAVAILABLE" : refreshing ? "REFRESHING" : (current?.providers?.[provider.id] ?? "UNAVAILABLE")}`)}
          </UiText>
          {provider.id === "chatgpt" && typeof privateChatGptPluginUrl === "string" && (
            <UiButton
              label={t("capture.connections.connectChatGpt")}
              onPress={() => void openLink(privateChatGptPluginUrl)}
            />
          )}
          <UiButton label={t(provider.manageLabel)} onPress={() => void openLink(provider.managementUrl)} />
          <UiButton label={t(provider.openLabel)} onPress={() => void openPlatform(provider)} />
        </UiSection>
      ))}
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
