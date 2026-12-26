import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Alert, AppState, Clipboard, Linking, Platform, Pressable, Image, View, StyleSheet } from "react-native";
import { requireOptionalNativeModule } from "expo";
import Constants from "expo-constants";
import { useNetworkState } from "expo-network";
import { PrivateFileConsent } from "./PrivateFileConsent";
import { AppIcon } from "@/components/AppIcon";
import { SheetRoutePanel } from "@/components/SheetRoutePanel";
import { UiButton, UiText } from "@/ui/controls";
import { getAccountGeneration, subscribeAccountGeneration } from "@/data/auth/accountGeneration";
import { readCommittedLocalSession } from "@/data/auth/authRepository";
import {
  readMcpConnectionStatus, readSavedMcpConnectionStatus, revokeMcpConnection,
} from "@/data/auth/mcpConnectionStatusRepository";
import type { McpConnectionProvider, McpConnectionSnapshot } from "@/data/auth/mcpConnectionStatus";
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

type AiConnectionsSheetOptions = { title: string; onBack?: () => void };

export function AiConnectionsSheet(sheet: AiConnectionsSheetOptions) {
  return <AiConnectionOptions sheet={sheet} />;
}

function AiConnectionOptions({ sheet }: { sheet?: AiConnectionsSheetOptions }) {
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
  useEffect(() => { onlineRef.current = online; }, [online]);
  const [request, setRequest] = useState<{ generation: number; index: number } | null>(null);
  const refreshIndex = request?.generation === generation ? request.index : 0;
  const refresh = useCallback(() => {
    const generation = getAccountGeneration();
    setRequest((previous) => ({
      generation, index: previous?.generation === generation ? previous.index + 1 : 1,
    }));
  }, []);
  const pendingRoundTrip = useRef<{ generation: number } | null>(null);
  const revokeLifetime = useRef<{
    controller: AbortController;
    busy: boolean;
    read?: AbortController;
  } | null>(null);
  const [revocation, setRevocation] = useState<{
    generation: number;
    provider: McpConnectionProvider;
    state: "busy" | "unconfirmed";
  } | null>(null);
  const [snapshot, setSnapshot] = useState<{
    generation: number;
    refreshIndex: number;
    accountId?: string;
    live?: McpConnectionSnapshot;
    saved?: McpConnectionSnapshot;
  } | null>(null);
  const current = snapshot?.generation === generation ? snapshot : null;
  const refreshing = refreshIndex > 0 && current?.refreshIndex !== refreshIndex;
  const currentRevocation = revocation?.generation === generation ? revocation : null;
  const revocableProviders = (current?.live ?? current?.saved)?.revocableProviders;

  useEffect(() => {
    const controller = new AbortController();
    revokeLifetime.current = { controller, busy: false };
    return () => controller.abort();
  }, [generation]);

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
    if (revokeLifetime.current) revokeLifetime.current.read = controller;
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
        const accountScope = { accountId: identity.userId, generation };
        const saved = await readSavedMcpConnectionStatus(accountScope).catch(() => undefined);
        if (controller.signal.aborted || generation !== getAccountGeneration()) return;
        const live = onlineRef.current && refreshIndex > 0
          ? await readMcpConnectionStatus(accountScope, controller.signal).catch(() => undefined)
          : undefined;
        update({ ...scope, live, saved, accountId: identity.userId });
      } catch {
        update(scope);
      }
    })();
    return () => controller.abort();
  }, [generation, refreshIndex]);

  function statusFor(provider: McpConnectionProvider) {
    if (currentRevocation?.provider === provider && currentRevocation.state === "busy") return "REVOKING";
    if (refreshing && online) return "REFRESHING";
    const latest = current?.live?.providers[provider];
    const saved = current?.saved?.providers[provider];
    if (latest && latest !== "UNKNOWN" && latest !== "UNAVAILABLE")
      return latest === "CONNECTED" && !online ? "LAST_CONNECTED" : latest;
    if (saved === "CONNECTED") return "LAST_CONNECTED";
    return online ? latest ?? saved ?? "UNAVAILABLE" : "UNAVAILABLE";
  }

  function confirmRevoke(provider: McpConnectionProvider, name: string) {
    const accountId = current?.accountId;
    const lifetime = revokeLifetime.current;
    if (!accountId || !revocableProviders?.includes(provider) || !lifetime || lifetime.busy ||
      refreshing || generation !== getAccountGeneration()) return;
    const { signal } = lifetime.controller;
    Alert.alert(
      t("capture.connections.revokeQuestion", { provider: name }),
      t("capture.connections.revokeDescription", { provider: name }),
      [
        { text: t("common.cancel"), style: "cancel" },
        {
          text: t("capture.connections.revoke"),
          style: "destructive",
          onPress: () => {
            if (signal.aborted || lifetime.busy || generation !== getAccountGeneration()) return;
            lifetime.busy = true;
            lifetime.read?.abort();
            pendingRoundTrip.current = null;
            setFeedback(null);
            setRevocation({ generation, provider, state: "busy" });
            const forgetPriorStatus = (evidence: McpConnectionSnapshot | undefined) => evidence && ({
              ...evidence,
              providers: { ...evidence.providers, [provider]: "UNKNOWN" as const },
            });
            setSnapshot((value) => value?.generation === generation ? {
              ...value,
              live: forgetPriorStatus(value.live),
              saved: forgetPriorStatus(value.saved),
            } : value);
            const stillCurrent = () => !signal.aborted && generation === getAccountGeneration();
            const scope = { accountId, generation };
            const isRevoked = (evidence?: McpConnectionSnapshot) => {
              const status = evidence?.providers[provider];
              return status === "REVOKED" || status === "NOT_CONNECTED";
            };
            void (async () => {
              try {
                let live = await revokeMcpConnection(scope, provider, signal).catch(() => undefined);
                if (!stillCurrent()) return;
                if (!isRevoked(live)) {
                  live = await readMcpConnectionStatus(scope, signal).catch(() => live);
                }
                if (!stillCurrent()) return;
                if (live) {
                  setSnapshot((value) => value?.generation === generation ? { ...value, live } : value);
                }
                setRevocation(isRevoked(live) ? null : { generation, provider, state: "unconfirmed" });
              } finally {
                lifetime.busy = false;
              }
            })();
          },
        },
      ],
    );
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

  const options = (
    <>
      <View style={styles.providerGroup}>
        {providers.map(({ id, name, logo }, index) => {
          const supported = id === "chatgpt" || id === "claude";
          const status = supported ? statusFor(id) : undefined;
          const connected = status === "CONNECTED" || status === "LAST_CONNECTED";
          const available = supported && (id !== "chatgpt" || typeof privateChatGptPluginUrl === "string");
          const checking = status === "REFRESHING";
          const needsSignIn = supported && current !== null && !current.accountId;
          const managing = supported && !!current?.accountId && revocableProviders?.includes(id);
          const busy = currentRevocation?.state === "busy";
          const rowDetail = needsSignIn
            ? t("capture.connections.signInRequired")
            : !available && !managing && (!supported || current?.accountId)
              ? t("capture.connections.comingLater")
              : managing && (status === "REVOKING" || status === "REVOKED" || status === "NOT_CONNECTED")
                ? t(`capture.connections.status.${status}`)
                : undefined;
          const disabled = !current?.accountId || !available || checking || busy;
          return (
            <View key={id} style={[styles.providerLine, index > 0 && styles.divider]}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={name}
                accessibilityValue={{ text: status && (connected || !rowDetail)
                  ? t(`capture.connections.status.${status}`)
                  : rowDetail }}
                accessibilityState={{ disabled, busy: checking || status === "REVOKING" }}
                disabled={disabled}
                onPress={() => {
                  if (disabled || revokeLifetime.current?.busy || current?.generation !== getAccountGeneration()) return;
                  setFeedback(null);
                  setRevocation(null);
                  if (id === "chatgpt" && typeof privateChatGptPluginUrl === "string") {
                    void openLink(privateChatGptPluginUrl);
                  } else if (id === "claude") {
                    if (connected) void openClaudeChat();
                    else void openLink("https://claude.ai/customize/connectors");
                  }
                }}
                style={({ pressed }) => [styles.providerRow, !managing && styles.fullRow, pressed && styles.pressed]}
              >
                <View style={styles.logoBox}>
                  <Image source={logo} style={[styles.providerLogo, { tintColor: colors.textPrimary }]} accessible={false} />
                </View>
                <UiText style={[styles.title, styles.providerName]}>{name}</UiText>
                {connected ? (
                  <View style={styles.connectedTag}>
                    <UiText style={styles.connectedText}>{t("capture.connections.status.CONNECTED")}</UiText>
                  </View>
                ) : rowDetail ? (
                  <UiText style={styles.detail}>{rowDetail}</UiText>
                ) : null}
                {!disabled ? <AppIcon name="chevron.right" size={13} color={colors.textSecondary} /> : null}
              </Pressable>
              {managing && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("capture.connections.revokeAction", { provider: name })}
                  accessibilityState={{ disabled: refreshing || busy }}
                  disabled={refreshing || busy}
                  onPress={() => confirmRevoke(id, name)}
                  style={({ pressed }) => [styles.revokeAction, pressed && styles.pressed]}
                >
                  <AppIcon name="ellipsis" size={17} color={colors.textSecondary} />
                </Pressable>
              )}
            </View>
          );
        })}
      </View>
      {current?.accountId && current.accountId === process.env.EXPO_PUBLIC_OTR_ATTACHMENT_QA_ACCOUNT &&
        process.env.EXPO_PUBLIC_OTR_ATTACHMENT_QA_CLIENT && process.env.EXPO_PUBLIC_OTR_ATTACHMENT_QA_TRIP &&
        online && !currentRevocation ? (
        <PrivateFileConsent key={generation} scope={{ generation, accountId: current.accountId }} />
      ) : null}
      {currentRevocation?.state === "unconfirmed" && (
        <UiText accessibilityRole="alert" style={styles.detail}>
          {t("capture.connections.revokeUnconfirmed")}
        </UiText>
      )}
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
  const info = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("capture.connections.accessInfo")}
      onPress={() => Alert.alert(
        t("capture.connections.accessInfo"),
        t(current?.accountId && revocableProviders?.length
          ? "capture.connections.disconnectNoticeWithRevoke"
          : "capture.connections.disconnectNotice"),
        [{ text: t("common.close") }],
      )}
      style={({ pressed }) => [styles.infoAction, pressed && styles.pressed]}
    >
      <AppIcon name="info.circle" size={18} color={colors.textSecondary} />
    </Pressable>
  );
  if (sheet) {
    return (
      <SheetRoutePanel {...sheet} footer={<View style={styles.infoFooter}>{info}</View>}>
        <View style={styles.page}>{options}</View>
      </SheetRoutePanel>
    );
  }
  return <>{options}{info}</>;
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
    providerLine: { flexDirection: "row", alignItems: "stretch" },
    providerRow: {
      flex: 1, flexDirection: "row", alignItems: "center", minHeight: 58,
      paddingLeft: visual.space.row, paddingVertical: visual.space.heading, gap: visual.space.card,
    },
    fullRow: { paddingRight: visual.space.row },
    revokeAction: { minWidth: 44, alignItems: "center", justifyContent: "center" },
    infoFooter: { paddingRight: visual.space.page },
    infoAction: {
      alignSelf: "flex-end", minWidth: 44, minHeight: 44,
      alignItems: "center", justifyContent: "center",
      borderRadius: visual.radius.control,
    },
    divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.separator },
    pressed: { backgroundColor: c.accentSurface },
    logoBox: { width: 34, height: 34, borderRadius: visual.radius.control, backgroundColor: c.groupedBackground, alignItems: "center", justifyContent: "center" },
    providerLogo: { width: 21, height: 21 },
    providerName: { flex: 1, flexShrink: 1 },
    connectedTag: { borderRadius: visual.radius.pill, backgroundColor: c.accentSurface, paddingHorizontal: visual.space.heading, paddingVertical: 4 },
    connectedText: { ...visual.type.meta, color: c.accent },
  });
