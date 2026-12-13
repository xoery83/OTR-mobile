import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, Alert, ScrollView, StyleSheet } from "react-native";
import { useFocusEffect } from "expo-router";
import { ApiClientError } from "@/data/api/client";
import type { AccountDeletionReceipt } from "@/data/api/accountDeletionContracts";
import { createAccountDeletionRepository } from "@/data/auth/accountDeletionRepository";
import { getAccountGeneration, subscribeAccountGeneration } from "@/data/auth/accountGeneration";
import { captureAccountScope, type AccountScope } from "@/data/auth/accountRequestContext";
import { requireAdoptedUserId } from "@/data/auth/authRepository";
import { revokeSupabaseDevSession, SupabaseDevAuthError } from "@/data/auth/devSupabaseAuth";
import { emailLoginOtpLength, emailLoginOtpResendMs } from "@/domain/auth/emailOtp";
import { maskEmail } from "@/components/globalMenuModel";
import type { LocalSession } from "@/domain/auth/localSession";
import { UiButton, UiSection, UiText } from "@/ui/controls";
import { formatUiDate, t } from "@/ui/locale";
import { useThemedStyles } from "@/ui/theme";
import { useUiLocale } from "@/ui/useUiLocale";
import { visual } from "@/ui/visual";
import type { UiColors } from "@/ui/palette";
import { OtpDigits } from "./EmailVerification";

type Repository = ReturnType<typeof createAccountDeletionRepository>;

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
  const repository = useRef<Repository | null>(null);
  const [destination, setDestination] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [canResend, setCanResend] = useState(true);
  const resendTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [verified, setVerified] = useState(false);
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const [notice, setNotice] = useState<
    "account.deletionWrongAccount" | "account.deletionRetry" | "account.deletionSignInAgain" |
    "account.deletionEmailRequired" | "auth.invalidCode" | "auth.requestFailed" | "auth.rateLimited" | null
  >(null);

  const clearVerification = useCallback(() => {
    const token = fresh.current?.accessToken;
    fresh.current = null;
    if (token) void revokeSupabaseDevSession(token).catch(() => undefined);
    setVerified(false);
    setDestination(null);
    setCode("");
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
        const candidate = createAccountDeletionRepository(scope, controller.signal);
        const receipt = await candidate.read();
        if (!controller.signal.aborted) repository.current = candidate;
        if (!controller.signal.aborted) setView({ kind: "ready", scope, receipt });
      }).catch(() => {
        if (!controller.signal.aborted) setView({ kind: "unavailable" });
      });
    }
    return () => {
      controller.abort();
      repository.current = null;
      clearTimeout(resendTimer.current);
      setCanResend(true);
      clearVerification();
    };
  }, [clearVerification, initialGeneration, retry]));

  async function verificationAction(action: "send" | "verify") {
    const current = active.current;
    const intake = repository.current;
    if (!current || current.signal.aborted || !intake || pending.current ||
        getAccountGeneration() !== initialGeneration || (action === "send" && !canResend))
      return;
    pending.current = true;
    setBusy(true);
    setNotice(null);
    try {
      if (action === "send") {
        const email = await intake.sendVerification();
        if (current.signal.aborted) return;
        setDestination(maskEmail(email));
        setCode("");
        setCanResend(false);
        clearTimeout(resendTimer.current);
        resendTimer.current = setTimeout(() => setCanResend(true), emailLoginOtpResendMs);
      } else {
        const session = await intake.verifyCode(code);
        if (current.signal.aborted || getAccountGeneration() !== initialGeneration) {
          if (session.accessToken) void revokeSupabaseDevSession(session.accessToken).catch(() => undefined);
          return;
        }
        fresh.current = session;
        setVerified(true);
        setDestination(null);
        setCode("");
      }
    } catch (error) {
      if (current.signal.aborted) return;
      const code = error instanceof Error ? error.message : "";
      setNotice(code === "ACCOUNT_DELETION_EMAIL_REQUIRED" ? "account.deletionEmailRequired"
        : code === "ACCOUNT_DELETION_IDENTITY_MISMATCH" ? "account.deletionWrongAccount"
        : error instanceof SupabaseDevAuthError && error.kind === "invalid_code" ? "auth.invalidCode"
        : error instanceof SupabaseDevAuthError && error.kind === "rate_limited" ? "auth.rateLimited"
        : "auth.requestFailed");
    } finally {
      pending.current = false;
      if (!current.signal.aborted) setBusy(false);
    }
  }

  async function submit() {
    const controller = active.current;
    const session = fresh.current;
    const intake = repository.current;
    if (!intake || !controller || controller.signal.aborted || view.kind !== "ready" ||
        getAccountGeneration() !== initialGeneration || !session || pending.current)
      return;
    pending.current = true;
    setBusy(true);
    setNotice(null);
    try {
      const receipt = await intake.submit(session);
      if (!controller.signal.aborted) setView({ kind: "ready", scope: view.scope, receipt });
    } catch (error) {
      if (controller.signal.aborted) return;
      // This read only recovers the same account's active receipt. It never repeats the write.
      const receipt = await intake.read().catch(() => null);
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
        ) : view.kind === "loading" ? (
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
              <UiButton label={t("account.deletionRequest")} variant="destructive" disabled={busy} onPress={confirmation} />
            ) : destination ? (
              <>
                <UiText style={styles.copy}>{t("account.deletionOtpSent", { email: destination })}</UiText>
                <OtpDigits length={emailLoginOtpLength} code={code} onChange={setCode} editable={!busy}
                  invalid={notice === "auth.invalidCode"} />
                <UiButton label={t("auth.verify")} disabled={busy || code.length !== emailLoginOtpLength}
                  onPress={() => void verificationAction("verify")} />
                <UiButton label={t("auth.verifyResend")} variant="text" disabled={busy || !canResend}
                  onPress={() => void verificationAction("send")} />
              </>
            ) : (
              <UiButton label={t("account.deletionVerify")} disabled={busy || !canResend}
                onPress={() => void verificationAction("send")} />
            )}
          </>
        )}
      </UiSection>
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
