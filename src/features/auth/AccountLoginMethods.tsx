import { useCallback, useRef, useState } from "react";
import { useFocusEffect } from "expo-router";
import { Alert, Modal, StyleSheet, View } from "react-native";
import { AppIcon } from "@/components/AppIcon";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { SupabaseDevAuthError } from "@/data/auth/devSupabaseAuth";
import { createAppleSignInAdapter } from "@/data/auth/appleSignIn";
import { createGoogleSignInAdapter } from "@/data/auth/googleSignIn";
import { disconnectProviderFromCurrentAccount, linkProviderToCurrentAccount, readCurrentLoginMethods } from "@/data/auth/linkAppleAccount";
import type { AccountSignInMethod } from "@/domain/auth/localSession";
import { UiButton, UiSection, UiText } from "@/ui/controls";
import { t } from "@/ui/locale";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";
import { AccountEmailConnectionSheet } from "./AccountEmailConnectionSheet";

type Snapshot = Awaited<ReturnType<typeof readCurrentLoginMethods>>;
type Provider = Exclude<AccountSignInMethod, "email">;
const statusMessages = {
  failed: "account.methodLinkFailed",
  conflict: "account.methodConflict",
  disconnectUnconfirmed: "account.methodDisconnectUnconfirmed",
  disconnectDisabled: "account.methodDisconnectDisabled",
  disconnectLast: "account.methodDisconnectLast",
} as const;
type Status = keyof typeof statusMessages;

export function AccountLoginMethods({ generation }: { generation: number }) {
  const colors = useUiTheme();
  const methods = [
    { id: "apple", icon: "apple.logo", label: t("account.methodApple") },
    { id: "google", icon: "g.circle", label: t("account.methodGoogle") },
    { id: "email", icon: "envelope", label: t("account.methodEmail") },
  ] as const;
  const styles = useThemedStyles(createStyles);
  const scope = useRef<AbortController | null>(null);
  const mutating = useRef(false);
  const [view, setView] = useState<{ generation: number; snapshot: Snapshot | null }>();
  const [available, setAvailable] = useState<ReadonlySet<Provider>>(new Set());
  const [busy, setBusy] = useState<Provider | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [emailConnectionGeneration, setEmailConnectionGeneration] = useState<number>();

  const current = useCallback((owner: AbortController) =>
    !owner.signal.aborted && scope.current === owner && getAccountGeneration() === generation,
  [generation]);

  const refresh = useCallback(async (owner: AbortController) => {
    const snapshot = await readCurrentLoginMethods(owner.signal).catch(() => null);
    if (current(owner)) setView({ generation, snapshot });
    return snapshot;
  }, [current, generation]);

  useFocusEffect(useCallback(() => {
    const owner = new AbortController();
    scope.current = owner;
    setView(undefined);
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
  }, [current, refresh]));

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

  async function disconnect(provider: Provider, owner: AbortController) {
    if (!current(owner) || mutating.current) return;
    mutating.current = true;
    setBusy(provider);
    setStatus(null);
    let refusal: Status = "disconnectUnconfirmed";
    try {
      await disconnectProviderFromCurrentAccount(provider, owner.signal);
    } catch (error) {
      // Read back the same Account after a refusal or lost response.
      if (error instanceof SupabaseDevAuthError) {
        if (error.kind === "manual_linking_disabled") refusal = "disconnectDisabled";
        if (error.kind === "last_identity_required") refusal = "disconnectLast";
      }
    } finally {
      const verified = await refresh(owner);
      if (current(owner)) {
        if (!verified) setStatus("disconnectUnconfirmed");
        else if (verified.methods.includes(provider)) setStatus(refusal);
        setBusy(null);
      }
      mutating.current = false;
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
        const disconnectable = id !== "email" && snapshot?.disconnectable.includes(id);
        const currentMethod = snapshot?.currentMethod;
        const canDisconnect = disconnectable && !!currentMethod && currentMethod !== id;
        const description = connected ? (snapshot?.currentMethod === id ? "account.methodCurrent" : "account.methodConnected")
          : snapshot ? "account.methodNotConnected" : visible ? "account.methodUnavailable" : "common.loading";
        return (
          <View key={id} style={styles.row}>
            <AppIcon name={icon} color={colors.textSecondary} size={20} />
            <View style={styles.labels}>
              <UiText style={styles.label}>{label}</UiText>
              <UiText style={styles.detail}>{t(description)}</UiText>
              {disconnectable && !canDisconnect ? (
                <UiText style={styles.detail}>{t("account.methodDisconnectUseAnother")}</UiText>
              ) : null}
            </View>
            {connected && !canDisconnect ? <AppIcon name="checkmark.circle" color={colors.accent} size={20} /> : null}
            {id !== "email" && canDisconnect ? (
              <UiButton
                size="tag"
                variant="destructive"
                label={t(busy === id ? "common.loading" : "account.methodDisconnect")}
                disabled={busy !== null}
                onPress={() => {
                  const owner = scope.current;
                  if (!owner || !current(owner)) return;
                  Alert.alert(t("account.methodDisconnectTitle", { name: label }), t("account.methodDisconnectHint", { name: label }), [
                    { text: t("account.cancel"), style: "cancel" },
                    { text: t("account.methodDisconnect"), style: "destructive", onPress: () => void disconnect(id, owner) },
                  ]);
                }}
              />
            ) : null}
            {snapshot && !connected && id !== "email" && available.has(id) ? (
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
            {id === "email" && snapshot && !connected && process.env.EXPO_PUBLIC_OTR_DEV_EMAIL_CONNECTION === "1" ? (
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
