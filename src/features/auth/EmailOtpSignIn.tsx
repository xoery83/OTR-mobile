import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { useFocusEffect } from "expo-router";
import { Keyboard, Modal, Platform, Pressable, StyleSheet, View } from "react-native";
import type { AccountSignInMethod, LocalSession } from "@/domain/auth/localSession";
import { emailLoginOtpLength, emailLoginOtpResendMs, isCompleteEmailOtp } from "@/domain/auth/emailOtp";
import type { SignInHistoryContext } from "@/data/auth/authSessionRepository";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { createDevProvisionalSignIn } from "@/data/auth/devProvisionalSignIn";
import type { SignInProvider } from "@/data/auth/provisionalSignIn";
import {
  requestSupabaseDevEmailOtp,
  SupabaseDevAuthError,
} from "@/data/auth/devSupabaseAuth";
import { UiButton, UiSection, UiText } from "@/ui/controls";
import { UiTextInput } from "@/ui/forms";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";
import { GoogleSignInButton, GoogleSignInPill } from "./GoogleSignInButton";
import { AppleSignInButton } from "./AppleSignInButton";

import { AppIcon } from "@/components/AppIcon";
import { EmailVerification } from "./EmailVerification";
import { SheetRoutePanel } from "@/components/SheetRoutePanel";

import type { ReturningTripAction } from "./hostedSignIn";

const { rowHeight: loginRowHeight, actionSize: sendTargetSize, providerTitleSize, providerTitleScale } = visual.authSignIn;
const emailHitSlop = { top: visual.space.heading, bottom: visual.space.heading };

export function EmailOtpSignIn({
  onAuthenticated,
  onBusyChange,
  onCancel,
  hosted = false,
  returningTripAction,
  historyContext = "ordinary",
  isExitPending,
  exitPending = false,
  isCurrent,
}: {
  onAuthenticated(session: LocalSession, generation: number): Promise<void>;
  onBusyChange(busy: boolean): void;
  onCancel(): void;
  hosted?: boolean;
  returningTripAction?: ReturningTripAction;
  historyContext?: SignInHistoryContext;
  isExitPending?(): boolean;
  exitPending?: boolean;
  isCurrent?(): boolean;
}) {
  useUiLocale();
  const styles = useThemedStyles(createStyles);
  const colors = useUiTheme();
  const flow = useMemo(() => createDevProvisionalSignIn(), []);
  const generation = useRef(getAccountGeneration()).current;
  const alive = useRef(true);
  const pending = useRef(false);
  const request = useRef<AbortController | null>(null);
  const [email, setEmail] = useState("");
  const [passwordMode, setPasswordMode] = useState(false);
  const [password, setPassword] = useState("");
  const allowPassword = hosted && process.env.EXPO_PUBLIC_OTR_TESTFLIGHT_SHARED_DEV === "1";
  const emailEdited = useRef(false);
  const appliedPrefill = useRef(false);
  const [lastUsed, setLastUsed] = useState<AccountSignInMethod | null>(null);
  const [emailFocused, setEmailFocused] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [closingOtp, setClosingOtp] = useState(false);
  const [otpDismissed, setOtpDismissed] = useState(false);
  const closeAttempts = useRef(0);
  const [challenge, setChallenge] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [sentAgain, setSentAgain] = useState(false);
  const [retryAt, setRetryAt] = useState<number>();

  const [installing, setInstalling] = useState(false);
  const [errorKey, setErrorKey] = useState<
    | "auth.requestFailed"
    | "auth.invalidCode"
    | "auth.verifyNetwork"
    | "auth.rateLimited"
    | "auth.adoptionPending"
    | "auth.adoptionResume"
    | "auth.nativeUpdateRequired"
    | "account.loginFailed"
    | null
  >(null);

  useFocusEffect(
    useCallback(() => {
      alive.current = true;
      let focused = true;
      void import("@/data/auth/authRepository").then(({ readSignInHistory }) =>
        readSignInHistory(historyContext),
      ).then((history) => {
        if (!focused || getAccountGeneration() !== generation) return;
        setLastUsed(history?.method ?? null);
        if (!appliedPrefill.current && !emailEdited.current && history?.email) {
          appliedPrefill.current = true;
          setEmail(history.email);
        }
      }).catch(() => {});
      return () => {
        focused = false;
        alive.current = false;
        request.current?.abort();
        flow.cancel();
        setPassword("");
        onBusyChange(false);
      };
    }, [flow, generation, historyContext, onBusyChange]),
  );

  async function submit(
    verify: boolean,
    provider: SignInProvider = "email_otp",
  ) {
    if (completed || pending.current || isExitPending?.() || isCurrent?.() === false) return;
    if (provider === "email_password" && (!allowPassword || !passwordMode || !email.trim() || !password)) return;
    if (provider === "email_otp" && !verify && retryAt && retryAt > Date.now()) return;
    if (provider === "email_otp") {
      if (verify && (!challenge || !isCompleteEmailOtp(code.trim(), emailLoginOtpLength))) return;
      if (!verify && !(challenge ?? email).trim()) return;
    }
    pending.current = true;
    setBusy(true);
    setVerifying(provider === "email_otp" && verify && Boolean(challenge));
    setSentAgain(false);
    onBusyChange(true);
    setErrorKey(null);
    try {
      if (process.env.EXPO_PUBLIC_OTR_SYNC_TRANSPORT !== "dev")
        throw new Error("AUTH_PROVIDER_UNAVAILABLE");
      if (provider === "google" || provider === "apple") {
        const result = await flow.verify({ provider });
        if (!alive.current || isExitPending?.() || isCurrent?.() === false || result.status === "CANCELLED") return;
        if (result.status === "UNAVAILABLE") {
          setErrorKey("auth.nativeUpdateRequired");
          return;
        }
        setInstalling(true);
        await onAuthenticated(result.session, generation);
        if (hosted && alive.current) setCompleted(true);
      } else if (provider === "email_password" || (verify && challenge)) {
        const result = await flow.verify(provider === "email_password"
          ? { provider, email: email.trim(), password }
          : { provider: "email_otp", email: challenge!, code });
        if (!alive.current || isExitPending?.() || isCurrent?.() === false || result.status === "CANCELLED") return;
        if (result.status !== "VERIFIED") throw new Error("AUTH_PROVIDER_UNAVAILABLE");
        setInstalling(true);
        await onAuthenticated(result.session, generation);
        if (hosted && alive.current) setCompleted(true);
      } else {
        const controller = new AbortController();
        request.current = controller;
        const address = (challenge ?? email).trim();
        const requestedAt = Date.now();
        await requestSupabaseDevEmailOtp(address, { signal: controller.signal });
        if (!alive.current || controller.signal.aborted || isExitPending?.() || isCurrent?.() === false) return;
        if (hosted && !challenge) Keyboard.dismiss();
        setChallenge(address);
        setCode("");
        setRetryAt(requestedAt + emailLoginOtpResendMs);
        if (challenge) setSentAgain(true);
      }
    } catch (caught) {
      if (
        caught instanceof Error &&
        ["GOOGLE_SIGN_IN_CANCELLED", "APPLE_SIGN_IN_CANCELLED"].includes(caught.message)
      )
        return;
      if (alive.current) {
        if (!(caught instanceof SupabaseDevAuthError && caught.kind === "invalid_code")) Keyboard.dismiss();
        if (caught instanceof SupabaseDevAuthError && caught.retryAt) setRetryAt(caught.retryAt);
        if (caught instanceof Error && (
          caught.message === "GUEST_ADOPTION_LOCAL_RECOVERY_REQUIRED" ||
          caught.message === "GUEST_ADOPTION_LOCAL_TARGET_MISMATCH"
        )) {
          setErrorKey("auth.adoptionResume");
          return;
        }
        setErrorKey(
          caught instanceof SupabaseDevAuthError && caught.kind === "rate_limited"
            ? "auth.rateLimited"
            : caught instanceof SupabaseDevAuthError && caught.kind === "invalid_code"
              ? "auth.invalidCode"
              : caught instanceof SupabaseDevAuthError && caught.kind === "network" && challenge
                ? "auth.verifyNetwork"
              : caught instanceof Error &&
                  caught.message === "GUEST_ADOPTION_PREFLIGHT_REQUIRED"
                ? "auth.adoptionPending"
                : verify
                  ? "account.loginFailed"
                  : "auth.requestFailed",
        );
      }
    } finally {
      pending.current = false;
      if (alive.current) {
        if (provider === "email_password") setPassword("");
        setBusy(false);
        setVerifying(false);
        setInstalling(false);
        onBusyChange(false);
      }
    }
  }

  function cancel() {
    if (installing) return;
    request.current?.abort();
    flow.cancel();
    if (hosted) {
      Keyboard.dismiss();
      if (challenge && Platform.OS === "ios") {
        setClosingOtp(true);
        return;
      }
    }
    onCancel();
  }

  function otpDidDismiss() {
    if (completed) setOtpDismissed(true);
    else if (closingOtp) {
      setClosingOtp(false);
      setChallenge(null);
      setCode("");
      onCancel();
    }
  }

  const closeInstalled = useEffectEvent(onCancel);
  const readyToClose = completed && (!challenge || Platform.OS !== "ios" || otpDismissed);
  useEffect(() => {
    if (!readyToClose || exitPending || closeAttempts.current >= 2) return;
    closeAttempts.current += 1;
    closeInstalled();
  }, [readyToClose, exitPending]);

  const errorMessage = errorKey ? (
    <UiText accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>
      {t(errorKey)}
    </UiText>
  ) : null;
  const clearChallenge = () => {
    Keyboard.dismiss();
    flow.cancel();
    setChallenge(null);
    setCode("");
    setSentAgain(false);
    setRetryAt(undefined);
    setErrorKey(null);
  };
  const updateEmail = (value: string) => {
    emailEdited.current = true;
    setEmail(value);
  };
  const badge = (method: AccountSignInMethod) => !challenge && lastUsed === method ? (
    <View pointerEvents="none" style={styles.badge} testID={`login-last-used-${method}`}>
      <UiText style={styles.badgeLabel}>{t("auth.lastUsed")}</UiText>
    </View>
  ) : null;
  const clearEmail = (disabled: boolean) => email ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("auth.clearEmail")}
      disabled={disabled}
      hitSlop={4}
      style={styles.clear}
      onPress={() => updateEmail("")}
    >
      <AppIcon name="xmark.circle.fill" color={colors.textSecondary} size={18} />
    </Pressable>
  ) : null;
  const codeFields = challenge ? (
    <EmailVerification
      email={challenge} length={emailLoginOtpLength} code={code}
      onCodeChange={(value) => {
        setCode(value);
        if (errorKey === "auth.invalidCode") setErrorKey(null);
      }}
      onVerify={() => void submit(true)}
      onResend={() => void submit(false)}
      onChangeEmail={clearChallenge}
      busy={busy || installing}
      verifying={verifying}
      sentAgain={sentAgain}
      retryAt={retryAt}
      error={errorKey === "auth.invalidCode"
        ? { tone: "code", title: t("auth.verifyInvalidOrExpired"), detail: t("auth.verifyCheckCode") }
        : errorKey === "auth.verifyNetwork"
          ? { tone: "warning", title: t(errorKey), detail: t("auth.verifyConnection") }
          : errorKey
            ? { tone: "warning", title: t(errorKey === "account.loginFailed" ? "auth.verifyUnavailable" : errorKey) }
            : undefined}
    />
  ) : null;

  const returningHint = returningTripAction ? (
    <UiText style={styles.returningHint}>{t(returningTripAction === "IMPORT" ? "tripCreate.returningImport" : "tripCreate.returningCreate")}</UiText>
  ) : null;

  if (hosted) {
    const showSubmit = !passwordMode && !completed && (emailFocused || !!email.length);
    const unavailable = busy || completed || closingOtp;
    const canSend = !unavailable && !!email.trim();
    return (
      <SheetRoutePanel
        title={t("auth.emailTitle")}
        leadingDisabled={installing}
        overlay={challenge ? (
          <Modal
            animationType="slide"
            presentationStyle="fullScreen"
            visible={!closingOtp && !completed}
            onDismiss={otpDidDismiss}
            onRequestClose={busy ? undefined : clearChallenge}
          >
            {codeFields}
          </Modal>
        ) : undefined}
      >
        <View style={styles.content}>
          <View style={styles.form}>
            {returningHint}
            {!challenge ? errorMessage : null}
            <View>
              <GoogleSignInPill minHeight={loginRowHeight} disabled={unavailable} onPress={() => void submit(true, "google")} />
              {badge("google")}
            </View>
            <AppleSignInButton pill height={loginRowHeight} disabled={unavailable} overlay={badge("apple")} onPress={() => void submit(true, "apple")} />
            <View style={styles.emailField}>
              <View style={styles.emailInputSlot}>
                <UiTextInput
                  accessibilityLabel={t("account.email")}
                  placeholder={t("account.email")}
                  autoCapitalize="none"
                  autoComplete="email"
                  autoCorrect={false}
                  keyboardType="email-address"
                  returnKeyType={passwordMode ? "done" : "send"}
                  submitBehavior="submit"
                  multiline
                  scrollEnabled={false}
                  lineBreakModeIOS="char"
                  variant="bare"
                  hitSlop={emailHitSlop}
                  maxFontSizeMultiplier={providerTitleScale}
                  editable={!unavailable}
                  value={email}
                  style={styles.emailInput}
                  onChangeText={updateEmail}
                  onFocus={() => setEmailFocused(true)}
                  onBlur={() => setEmailFocused(false)}
                  onSubmitEditing={passwordMode ? undefined : () => void submit(false)}
                />
                {badge("email")}
              </View>
              {clearEmail(unavailable)}
              {showSubmit ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("auth.sendCode")}
                  accessibilityState={{ disabled: !canSend, busy }}
                  disabled={!canSend}
                  style={[styles.send, !canSend && styles.disabledSend]}
                  onPress={() => void submit(false)}
                >
                  <AppIcon name="arrow.right" color={canSend ? colors.surface : colors.textSecondary} />
                </Pressable>
              ) : null}
            </View>
            {allowPassword && passwordMode ? (
              <>
                <UiTextInput
                  accessibilityLabel={t("account.password")}
                  placeholder={t("account.password")}
                  autoCapitalize="none"
                  autoComplete="current-password"
                  autoCorrect={false}
                  secureTextEntry
                  returnKeyType="go"
                  editable={!unavailable}
                  value={password}
                  onChangeText={setPassword}
                  onSubmitEditing={() => void submit(true, "email_password")}
                />
                <UiButton
                  label={busy ? t("account.signingIn") : t("account.login")}
                  disabled={unavailable || !email.trim() || !password}
                  onPress={() => void submit(true, "email_password")}
                />
              </>
            ) : null}
            {allowPassword ? (
              <UiButton
                label={t(passwordMode ? "auth.useEmailCode" : "auth.reviewerPassword")}
                variant="text"
                disabled={unavailable}
                onPress={() => {
                  setErrorKey(null);
                  setPassword("");
                  setPasswordMode(!passwordMode);
                }}
              />
            ) : null}
          </View>
        </View>
      </SheetRoutePanel>
    );
  }

  if (codeFields) return codeFields;

  return (
    <UiSection title={t("auth.emailTitle")}>
      {returningHint}
      {errorMessage}
      <AppleSignInButton disabled={busy} overlay={badge("apple")} onPress={() => void submit(true, "apple")} />
      <View>
        <GoogleSignInButton disabled={busy} onPress={() => void submit(true, "google")} />
        {badge("google")}
      </View>
      <View style={styles.inlineEmailField}>
        <UiTextInput
          accessibilityLabel={t("account.email")}
          placeholder={t("account.email")}
          autoCapitalize="none"
          autoComplete="email"
          keyboardType="email-address"
          editable={!busy}
          value={email}
          onChangeText={updateEmail}
          style={styles.inlineEmailInput}
        />
        {clearEmail(busy)}
        {badge("email")}
      </View>
      <UiButton
        label={busy ? t("account.signingIn") : t("auth.sendCode")}
        disabled={busy || !email.trim()}
        onPress={() => void submit(false)}
      />
      <View>
        <UiButton
          label={t("account.cancel")}
          variant="text"
          disabled={installing}
          onPress={cancel}
        />
      </View>
    </UiSection>
  );
}

const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    content: { alignSelf: "center", width: "100%", maxWidth: visual.authSignIn.contentMaxWidth, padding: visual.space.page },
    form: { gap: visual.space.card },
    emailField: {
      alignItems: "center", flexDirection: "row", borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.disabled, borderRadius: visual.radius.pill, minHeight: loginRowHeight,
      paddingEnd: visual.space.row,
    },
    emailInputSlot: {
      flex: 1,
      minWidth: 0,
      alignSelf: "stretch",
      justifyContent: "center",
      paddingVertical: visual.space.heading,
    },
    emailInput: {
      // Center the native text block in the pill and let a long address grow the row.
      fontSize: providerTitleSize,
      minHeight: 0,
      paddingHorizontal: visual.space.page,
      paddingVertical: 0,
      textAlignVertical: "center",
      backgroundColor: colors.transparent,
    },
    inlineEmailField: { flexDirection: "row", alignItems: "center" },
    inlineEmailInput: { flex: 1, minWidth: 0 },
    clear: { minWidth: 36, minHeight: sendTargetSize, alignItems: "center", justifyContent: "center" },
    badge: {
      position: "absolute", top: -8, right: visual.space.row, zIndex: 1,
      borderWidth: 2, borderColor: colors.surface, borderRadius: 8,
      paddingHorizontal: visual.space.heading, paddingVertical: 2, backgroundColor: colors.accentSurface,
    },
    badgeLabel: { ...visual.type.feedTag, fontWeight: "500", color: colors.accent },
    send: {
      minWidth: sendTargetSize, minHeight: sendTargetSize, alignItems: "center", justifyContent: "center",
      borderRadius: visual.radius.pill, backgroundColor: colors.textPrimary,
    },
    disabledSend: { backgroundColor: colors.groupedBackground },
    returningHint: { ...visual.type.meta, color: colors.textSecondary },
    error: { ...visual.type.meta, color: colors.destructive },
  });
