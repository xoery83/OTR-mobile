import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AppState, Clipboard, Linking, Platform, View, StyleSheet } from "react-native";
import { requireOptionalNativeModule } from "expo";
import Constants from "expo-constants";
import { useNetworkState } from "expo-network";
import { AppIcon } from "@/components/AppIcon";
import { UiButton, UiSection, UiText } from "@/ui/controls";
import { accountPresentationName, maskEmail } from "@/components/globalMenuModel";
import { getAccountGeneration, subscribeAccountGeneration } from "@/data/auth/accountGeneration";
import { readCommittedLocalSession } from "@/data/auth/authRepository";
import {
  readMcpConnectionStatus, readSavedMcpConnectionStatus,
} from "@/data/auth/mcpConnectionStatusRepository";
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
  const onlineRef = useRef(online);
  onlineRef.current = online;
  const [request, setRequest] = useState<{ generation: number; index: number } | null>(null);
  const refreshIndex = request?.generation === generation ? request.index : 0;
  const refresh = useCallback(() => {
    const generation = getAccountGeneration();
    setRequest((previous) => ({
      generation, index: previous?.generation === generation ? previous.index + 1 : 1,
    }));
  }, []);
  const pendingRoundTrip = useRef<{ generation: number } | null>(null);
  const [snapshot, setSnapshot] = useState<{
    generation: number;
    refreshIndex: number;
    account?: string;
    providers?: Awaited<ReturnType<typeof readMcpConnectionStatus>>;
    saved?: Awaited<ReturnType<typeof readSavedMcpConnectionStatus>>;
  } | null>(null);
  const current = snapshot?.generation === generation ? snapshot : null;
  const refreshing = refreshIndex > 0 && current?.refreshIndex !== refreshIndex;

  useEffect(() => {
    let previous = AppState.currentState;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active" && previous !== "active") {
        const pending = pendingRoundTrip.current;
        pendingRoundTrip.current = null;
        if (pending?.generation === getAccountGeneration()) refresh();
      }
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
        const accountScope = { accountId: identity.userId, generation };
        const saved = await readSavedMcpConnectionStatus(accountScope).catch(() => undefined);
        if (controller.signal.aborted || generation !== getAccountGeneration()) return;
        const providers = onlineRef.current && refreshIndex > 0
          ? await readMcpConnectionStatus(accountScope, controller.signal).catch(() => undefined)
          : undefined;
        update({ ...scope, account, providers, saved });
      } catch {
        update(scope);
      }
    })();
    return () => controller.abort();
  }, [generation, refreshIndex]);

  function statusFor(provider: AiProvider["id"]) {
    if (refreshing && online) return "REFRESHING";
    const latest = current?.providers?.[provider];
    const saved = current?.saved?.[provider];
    if (latest && latest !== "UNKNOWN" && latest !== "UNAVAILABLE")
      return latest === "CONNECTED" && !online ? "LAST_CONNECTED" : latest;
    if (saved === "CONNECTED") return "LAST_CONNECTED";
    return online ? latest ?? saved ?? "UNAVAILABLE" : "UNAVAILABLE";
  }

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
    const pending = { generation };
    pendingRoundTrip.current = pending;
    try {
      await Linking.openURL(url);
    } catch {
      if (pendingRoundTrip.current === pending) pendingRoundTrip.current = null;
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
            {t(`capture.connections.status.${statusFor(provider.id)}`)}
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
