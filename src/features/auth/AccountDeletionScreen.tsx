import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, Alert, ScrollView, StyleSheet } from "react-native";
import { useFocusEffect } from "expo-router";
import { ApiClientError } from "@/data/api/client";
import type { AccountDeletionReceipt } from "@/data/api/accountDeletionContracts";
import { createAccountDeletionRepository } from "@/data/auth/accountDeletionRepository";
import { getAccountGeneration, subscribeAccountGeneration } from "@/data/auth/accountGeneration";
import { captureAccountScope, type AccountScope } from "@/data/auth/accountRequestContext";
import { requireAdoptedUserId } from "@/data/auth/authRepository";
import { revokeSupabaseDevSession } from "@/data/auth/devSupabaseAuth";
import type { LocalSession } from "@/domain/auth/localSession";
import { UiButton, UiSection, UiText } from "@/ui/controls";
import { formatUiDate, t } from "@/ui/locale";
import { useThemedStyles } from "@/ui/theme";
import { useUiLocale } from "@/ui/useUiLocale";
import { visual } from "@/ui/visual";
import type { UiColors } from "@/ui/palette";
import { EmailOtpSignIn } from "./EmailOtpSignIn";

type View =
  | { kind: "loading" }
  | { kind: "ready"; scope: AccountScope; receipt: AccountDeletionReceipt | null }
  | { kind: "unavailable" };

export function AccountDeletionScreen() {
  useUiLocale();
  const styles = useThemedStyles(createStyles);
  const generation = useSyncExternalStore(subscribeAccountGeneration, getAccountGeneration);
  const initialGeneration = useRef(generation).current;
  const active = useRef<AbortController | null>(null);
  const fresh = useRef<LocalSession | null>(null);
  const pending = useRef(false);
  const [view, setView] = useState<View>({ kind: "loading" });
  const [verify, setVerify] = useState(false);
  const [verified, setVerified] = useState(false);
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const [notice, setNotice] = useState<"account.deletionWrongAccount" | "account.deletionRetry" | "account.deletionSignInAgain" | null>(null);

  const accountId = view.kind === "ready" ? view.scope.accountId : undefined;
  const historyContext = useMemo(() => accountId ? { accountId } : "ordinary", [accountId]);
  const ignoreSignInBusy = useCallback(() => {}, []);
  const clearVerification = useCallback(() => {
    const token = fresh.current?.accessToken;
    fresh.current = null;
    if (token) void revokeSupabaseDevSession(token).catch(() => undefined);
    setVerified(false);
    setVerify(false);
  }, []);

  useEffect(() => {
    if (generation !== initialGeneration) clearVerification();
  }, [clearVerification, generation, initialGeneration]);

  useFocusEffect(useCallback(() => {
    const controller = new AbortController();
    active.current = controller;
    setBusy(false);
    setView({ kind: "loading" });
    if (getAccountGeneration() === initialGeneration) {
      void captureAccountScope(requireAdoptedUserId).then(async (scope) => {
        if (scope.generation !== initialGeneration || controller.signal.aborted) return;
        const receipt = await createAccountDeletionRepository(scope, controller.signal).read();
        if (!controller.signal.aborted) setView({ kind: "ready", scope, receipt });
      }).catch(() => {
        if (!controller.signal.aborted) setView({ kind: "unavailable" });
      });
    }
    return () => {
      controller.abort();
      clearVerification();
    };
  }, [clearVerification, initialGeneration, retry]));

  async function acceptVerification(session: LocalSession) {
    if (view.kind !== "ready" || getAccountGeneration() !== initialGeneration ||
        !active.current || active.current.signal.aborted || session.identity?.userId !== view.scope.accountId ||
        !session.accessToken) {
      if (session.accessToken) void revokeSupabaseDevSession(session.accessToken).catch(() => undefined);
      setVerify(false);
      setNotice("account.deletionWrongAccount");
      return;
    }
    fresh.current = session;
    setVerified(true);
    setVerify(false);
  }

  async function submit() {
    const controller = active.current;
    const session = fresh.current;
    if (!controller || controller.signal.aborted || view.kind !== "ready" ||
        getAccountGeneration() !== initialGeneration || !session || pending.current)
      return;
    pending.current = true;
    setBusy(true);
    setNotice(null);
    const repository = createAccountDeletionRepository(view.scope, controller.signal);
    try {
      const receipt = await repository.submit(session);
      if (!controller.signal.aborted) setView({ kind: "ready", scope: view.scope, receipt });
    } catch (error) {
      if (controller.signal.aborted) return;
      // This read only recovers the same account's active receipt. It never repeats the write.
      const receipt = await repository.read().catch(() => null);
      if (controller.signal.aborted || getAccountGeneration() !== initialGeneration) return;
      if (receipt) setView({ kind: "ready", scope: view.scope, receipt });
      else setNotice(error instanceof ApiClientError && error.status === 403
        ? "account.deletionSignInAgain"
        : "account.deletionRetry");
    } finally {
      pending.current = false;
      if (!controller.signal.aborted) {
        clearVerification();
        setBusy(false);
      }
    }
  }

  const receipt = view.kind === "ready" ? view.receipt : null;
  const confirmation = () => Alert.alert(t("account.deletionConfirmTitle"), t("account.deletionConfirmBody"), [
    { text: t("account.cancel"), style: "cancel" },
    { text: t("account.deletionRequest"), style: "destructive", onPress: () => void submit() },
  ]);

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <UiSection>
        <UiText style={styles.copy}>{t("account.deletionExplanation")}</UiText>
        {generation !== initialGeneration ? (
          <UiText accessibilityRole="alert" style={styles.copy}>{t("account.deletionWrongAccount")}</UiText>
        ) : view.kind === "loading" || busy ? (
          <ActivityIndicator accessibilityLabel={t("account.deletionChecking")} />
        ) : view.kind === "unavailable" ? (
          <>
            <UiText accessibilityRole="alert" style={styles.copy}>{t("account.deletionRetry")}</UiText>
            <UiButton label={t("account.deletionCheckStatus")} onPress={() => setRetry((value) => value + 1)} />
          </>
        ) : receipt ? (
          <>
            <UiText accessibilityRole="header" style={styles.copy}>{t(receipt.status === "PROCESSING"
              ? "account.deletionProcessing" : "account.deletionReceived")}</UiText>
            <UiText style={styles.copy} selectable>{t("account.deletionReference", { reference: receipt.requestId })}</UiText>
            <UiText style={styles.copy}>{t("account.deletionDue", { date: formatUiDate(new Date(receipt.dueAt)) })}</UiText>
            <UiButton label={t("account.deletionCheckStatus")} onPress={() => setRetry((value) => value + 1)} />
          </>
        ) : (
          <>
            {notice ? <UiText accessibilityRole="alert" style={styles.copy}>{t(notice)}</UiText> : null}
            {verified ? (
              <UiButton label={t("account.deletionRequest")} variant="destructive" onPress={confirmation} />
            ) : !verify ? (
              <UiButton label={t("account.deletionVerify")} onPress={() => { setNotice(null); setVerify(true); }} />
            ) : null}
          </>
        )}
      </UiSection>
      {generation === initialGeneration && view.kind === "ready" && !receipt && verify && !verified ? (
        <EmailOtpSignIn
          allowEmailRegistration={false}
          historyContext={historyContext}
          onAuthenticated={acceptVerification}
          onBusyChange={ignoreSignInBusy}
          onCancel={clearVerification}
        />
      ) : null}
    </ScrollView>
  );
}

const createStyles = (colors: UiColors) => StyleSheet.create({
  screen: { backgroundColor: colors.background },
  content: {
    padding: visual.space.page, gap: visual.space.card, width: "100%",
    maxWidth: visual.authSignIn.contentMaxWidth, alignSelf: "center",
  },
  copy: { ...visual.type.row, color: colors.textPrimary },
});
