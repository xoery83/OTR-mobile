import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AppState, Clipboard, Linking, Platform, Pressable, Image, View, StyleSheet } from "react-native";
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

// Local monochrome artwork from Simple Icons, with theme-aware ink.
import chatgptLogo from "../../../assets/ai-providers/openai.png";
import claudeLogo from "../../../assets/ai-providers/claude.png";
import geminiLogo from "../../../assets/ai-providers/googlegemini.png";
import museLogo from "../../../assets/ai-providers/meta.png";

const providers = [
  { id: "chatgpt", name: "ChatGPT", logo: chatgptLogo },
  { id: "claude", name: "Claude", logo: claudeLogo },
  { id: "gemini", name: "Gemini", logo: geminiLogo },
  { id: "muse", name: "Muse", logo: museLogo },
] as const;
type ActiveProvider = "chatgpt" | "claude";

function AiConnectionOptions() {
  useUiLocale();
  const [feedback, setFeedback] = useState<"promptCopied" | "promptAvailable" | "openFailed" | "openFailedWithPrompt" | null>(null);
  const styles = useThemedStyles(createStyles);
  const colors = useUiTheme();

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
    signedIn?: true;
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
        update({ ...scope, account, providers, saved, signedIn: true });
      } catch {
        update(scope);
      }
    })();
    return () => controller.abort();
  }, [generation, refreshIndex]);

  function statusFor(provider: ActiveProvider) {
    if (refreshing && online) return "REFRESHING";
    const latest = current?.providers?.[provider];
    const saved = current?.saved?.[provider];
    if (latest && latest !== "UNKNOWN" && latest !== "UNAVAILABLE")
      return latest === "CONNECTED" && !online ? "LAST_CONNECTED" : latest;
    if (saved === "CONNECTED") return "LAST_CONNECTED";
    return online ? latest ?? saved ?? "UNAVAILABLE" : "UNAVAILABLE";
  }

  const prompt = t("capture.connections.tripXoDraft");
  async function openClaudeChat() {
    try {
      if (Platform.OS !== "web") {
        await Linking.openURL(`claude://claude.ai/new?q=${encodeURIComponent(prompt)}`);
        return;
      }
    } catch {
      // Claude's HTTPS draft handoff may still be available on iOS.
    }
    if (Platform.OS === "ios") {
      try {
        const app = requireOptionalNativeModule<{
          openClaudeDraft?(prompt: string): Promise<boolean>;
        }>("OtrChatGptDraft");
        if (await app?.openClaudeDraft?.(prompt)) return;
      } catch {
        // Keep the preset available to paste from the supported browser entry.
      }
    }
    try {
      Clipboard.setString(prompt);
      setFeedback("promptCopied");
    } catch {
      setFeedback("promptAvailable");
    }
    try {
      await Linking.openURL("https://claude.ai/new");
    } catch {
      setFeedback((current) => current === "promptAvailable" ? "openFailedWithPrompt" : "openFailed");
    }
  }

  const privateChatGptPluginUrl: unknown = Constants.expoConfig?.extra?.privateChatGptPluginUrl;
  async function openLink(url: string, verifyOnReturn = true) {
    setFeedback(null);
    const pending = { generation };
    pendingRoundTrip.current = verifyOnReturn ? pending : null;
    try {
      await Linking.openURL(url);
    } catch {
      if (pendingRoundTrip.current === pending) pendingRoundTrip.current = null;
      setFeedback("openFailed");
    }
  }

  return (
    <>
      <View style={styles.providerGroup}>
        {providers.map(({ id, name, logo }, index) => {
          const supported = id === "chatgpt" || id === "claude";
          const status = supported ? statusFor(id) : undefined;
          const connected = status === "CONNECTED" || status === "LAST_CONNECTED";
          const available = supported && (id !== "chatgpt" || typeof privateChatGptPluginUrl === "string");
          const checking = status === "REFRESHING";
          const disabled = !current?.signedIn || !available || checking;
          return (
            <Pressable
              key={id}
              accessibilityRole="button"
              accessibilityLabel={name}
              accessibilityValue={{ text: status
                ? t(`capture.connections.status.${status}`)
                : t("capture.connections.comingLater") }}
              accessibilityState={{ disabled, busy: checking }}
              disabled={disabled}
              onPress={() => {
                if (disabled || current?.generation !== getAccountGeneration()) return;
                setFeedback(null);
                if (id === "chatgpt" && typeof privateChatGptPluginUrl === "string") {
                  void openLink(privateChatGptPluginUrl, !connected);
                } else if (id === "claude") {
                  if (connected) void openClaudeChat();
                  else void openLink("https://claude.ai/customize/connectors");
                }
              }}
              style={({ pressed }) => [styles.providerRow, index > 0 && styles.divider, pressed && styles.pressed]}
            >
              <View style={styles.logoBox}>
                <Image source={logo} style={[styles.providerLogo, { tintColor: colors.textPrimary }]} accessible={false} />
              </View>
              <UiText style={[styles.title, styles.providerName]}>{name}</UiText>
              {connected ? (
                <View style={styles.connectedTag}>
                  <UiText style={styles.connectedText}>{t("capture.connections.status.CONNECTED")}</UiText>
                </View>
              ) : !available && (!supported || current?.signedIn) ? (
                <UiText style={styles.detail}>{t("capture.connections.comingLater")}</UiText>
              ) : null}
              {!disabled ? <AppIcon name="chevron.right" size={13} color={colors.textSecondary} /> : null}
            </Pressable>
          );
        })}
      </View>
      {current?.signedIn ? (
        <>
          {current.account ? <UiText style={styles.detail}>
            {t("capture.connections.currentAccount", { account: current.account })}
          </UiText> : null}
          <UiButton variant="text" label={t("capture.connections.refresh")} disabled={refreshing} onPress={refresh} />
        </>
      ) : current ? <UiText style={styles.detail}>{t("capture.guest.connectionHint")}</UiText> : null}
      {(feedback === "promptAvailable" || feedback === "openFailedWithPrompt") && (
        <UiText selectable style={styles.detail}>{prompt}</UiText>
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
    providerGroup: { backgroundColor: c.surface, borderRadius: visual.radius.card, overflow: "hidden" },
    providerRow: {
      flexDirection: "row", alignItems: "center", minHeight: 58,
      paddingHorizontal: visual.space.row, paddingVertical: visual.space.heading, gap: visual.space.card,
    },
    divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.separator },
    pressed: { backgroundColor: c.accentSurface },
    logoBox: { width: 34, height: 34, borderRadius: visual.radius.control, backgroundColor: c.groupedBackground, alignItems: "center", justifyContent: "center" },
    providerLogo: { width: 21, height: 21 },
    providerName: { flex: 1, flexShrink: 1 },
    connectedTag: { borderRadius: visual.radius.pill, backgroundColor: c.accentSurface, paddingHorizontal: visual.space.heading, paddingVertical: 4 },
    connectedText: { ...visual.type.meta, color: c.accent },
  });
