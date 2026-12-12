import { useCallback, useRef, useState } from "react";
import { useFocusEffect } from "expo-router";
import { Alert, Modal, StyleSheet, View } from "react-native";
import { AppIcon } from "@/components/AppIcon";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { SupabaseDevAuthError } from "@/data/auth/devSupabaseAuth";
import { createAppleSignInAdapter } from "@/data/auth/appleSignIn";
import { createGoogleSignInAdapter } from "@/data/auth/googleSignIn";
import { linkProviderToCurrentAccount, readCurrentLoginMethods } from "@/data/auth/linkAppleAccount";
import type { AccountSignInMethod } from "@/domain/auth/localSession";
import { UiButton, UiSection, UiText } from "@/ui/controls";
import { t, type MessageKey } from "@/ui/locale";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";
import { AccountEmailConnectionSheet } from "./AccountEmailConnectionSheet";

type Snapshot = Awaited<ReturnType<typeof readCurrentLoginMethods>>;
export type AccountLoginMethodsView = { generation: number; snapshot: Snapshot | null };
type Provider = Exclude<AccountSignInMethod, "email">;
const statusMessages = {
  failed: "account.methodLinkFailed",
  conflict: "account.methodConflict",
} as const;
type Status = keyof typeof statusMessages;

export function AccountLoginMethods({ generation, onSnapshot }: {
  generation: number;
  onSnapshot?: (view: AccountLoginMethodsView) => void;
}) {
  const colors = useUiTheme();
  const methods = [
    { id: "apple", icon: "apple.logo", label: t("account.methodApple") },
    { id: "google", icon: "g.circle", label: t("account.methodGoogle") },
    { id: "email", icon: "envelope", label: t("account.methodEmail") },
  ] as const;
  const styles = useThemedStyles(createStyles);
  const scope = useRef<AbortController | null>(null);
  const mutating = useRef(false);
  const [view, setView] = useState<AccountLoginMethodsView>();
  const [available, setAvailable] = useState<ReadonlySet<Provider>>(new Set());
  const [busy, setBusy] = useState<Provider | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [emailConnectionGeneration, setEmailConnectionGeneration] = useState<number>();

  const current = useCallback((owner: AbortController) =>
    !owner.signal.aborted && scope.current === owner && getAccountGeneration() === generation,
  [generation]);

  const refresh = useCallback(async (owner: AbortController) => {
    const snapshot = await readCurrentLoginMethods(owner.signal).catch(() => null);
    if (current(owner)) {
      const next = { generation, snapshot };
      setView(next);
      onSnapshot?.(next);
    }
    return snapshot;
  }, [current, generation, onSnapshot]);

  useFocusEffect(useCallback(() => {
    const owner = new AbortController();
    scope.current = owner;
    setView(undefined);
    onSnapshot?.({ generation, snapshot: null });
    setBusy(null);
    setStatus(null);
    setAvailable(new Set());
    setEmailConnectionGeneration(undefined);
    void refresh(owner);
    void Promise.allSettled([
      createAppleSignInAdapter().capability(),
      createGoogleSignInAdapter().capability(),
    ]).then(([apple, google]) => {
      if (!current(owner)) return;
      const result = new Set<Provider>();
      if (apple.status === "fulfilled" && apple.value.available) result.add("apple");
      if (google.status === "fulfilled" && google.value.available) result.add("google");
      setAvailable(result);
    });
    return () => owner.abort();
  }, [current, generation, onSnapshot, refresh]));

  async function connect(provider: Provider, owner: AbortController) {
    if (!current(owner) || mutating.current) return;
    mutating.current = true;
    setBusy(provider);
    setStatus(null);
    try {
      await linkProviderToCurrentAccount(provider, owner.signal);
      const verified = await refresh(owner);
      if (current(owner) && !verified?.methods.includes(provider)) setStatus("failed");
    } catch (error) {
      if (!current(owner)) return;
      if (error instanceof Error && ["APPLE_SIGN_IN_CANCELLED", "GOOGLE_SIGN_IN_CANCELLED"].includes(error.message)) return;
      const verified = await refresh(owner);
      if (current(owner) && !verified?.methods.includes(provider))
        setStatus(error instanceof SupabaseDevAuthError && error.identityConflict ? "conflict" : "failed");
    } finally {
      mutating.current = false;
      if (current(owner)) setBusy(null);
    }
  }

  const visible = view?.generation === generation ? view : undefined;
  const snapshot = visible?.snapshot;
  const emailConnectionOpen = emailConnectionGeneration === generation;
  return (
    <UiSection title={t("account.loginMethods")}>
      <UiText style={styles.detail}>{t("account.loginMethodsHint")}</UiText>
      <Modal visible={emailConnectionOpen} presentationStyle="fullScreen" animationType="slide"
        onRequestClose={() => setEmailConnectionGeneration(undefined)}>
        {emailConnectionOpen ? <AccountEmailConnectionSheet
          onClose={() => setEmailConnectionGeneration(undefined)}
          onConnected={() => {
            setEmailConnectionGeneration(undefined);
            const owner = scope.current;
            if (owner && current(owner)) void refresh(owner);
          }}
        /> : null}
      </Modal>
      {methods.map(({ id, icon, label }) => {
        const connected = snapshot?.methods.includes(id);
        const currentSignIn = snapshot?.currentMethod === id;
        let description: MessageKey = visible ? "account.methodUnavailable" : "common.loading";
        if (snapshot) description = "account.methodNotConnected";
        if (connected) description = "account.methodConnected";
        if (currentSignIn) description = connected ? "account.methodCurrent" : "account.methodCurrentOnly";
        return (
          <View key={id} style={styles.row}>
            <AppIcon name={icon} color={colors.textSecondary} size={20} />
            <View style={styles.labels}>
              <UiText style={styles.label}>{label}</UiText>
              <UiText style={styles.detail}>{t(description)}</UiText>
              {id === "email" && snapshot?.emailAddress ? (
                <UiText selectable style={styles.detail}>{snapshot.emailAddress}</UiText>
              ) : null}
            </View>
            {connected || currentSignIn ? <AppIcon name="checkmark.circle" color={colors.accent} size={20} /> : null}
            {snapshot && !connected && !currentSignIn && id !== "email" && available.has(id) ? (
              <UiButton
                size="tag"
                variant="secondary"
                label={t(busy === id ? "common.loading" : "account.methodConnect")}
                disabled={busy !== null}
                onPress={() => {
                  const owner = scope.current;
                  if (!owner || !current(owner)) return;
                  Alert.alert(t("account.methodConnectTitle", { name: label }), t("account.methodConnectHint"), [
                    { text: t("account.cancel"), style: "cancel" },
                    { text: t("account.methodConnect"), onPress: () => void connect(id, owner) },
                  ]);
                }}
              />
            ) : null}
            {id === "email" && snapshot && !connected && !currentSignIn ? (
              <UiButton size="tag" variant="secondary" label={t("account.methodConnect")}
                disabled={busy !== null} onPress={() => {
                  const owner = scope.current;
                  if (owner && current(owner)) setEmailConnectionGeneration(generation);
                }} />
            ) : null}
          </View>
        );
      })}
      {visible && !snapshot ? <UiButton variant="text" label={t("common.tryAgain")} onPress={() => {
        const owner = scope.current;
        if (owner && current(owner)) void refresh(owner);
      }} /> : null}
      {status ? <UiText accessibilityRole="alert" style={styles.error}>
        {t(statusMessages[status])}
      </UiText> : null}
    </UiSection>
  );
}

const createStyles = (colors: UiColors) => StyleSheet.create({
  row: {
    alignItems: "center", flexDirection: "row", gap: visual.space.row,
    paddingVertical: visual.space.row, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.separator,
  },
  labels: { flex: 1, gap: 2 },
  label: { color: colors.textPrimary, ...visual.type.row },
  detail: { color: colors.textSecondary, ...visual.type.meta },
  error: { color: colors.destructive, ...visual.type.meta },
});
