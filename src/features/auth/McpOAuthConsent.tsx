import { type ReactNode, useEffect, useRef, useState } from "react";
import type {
  McpBrowserProvider,
  McpProviderInteraction,
} from "@/data/auth/mcpBrowserProvider";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { UiButton, UiSection } from "@/ui/controls";
import { UiTextInput } from "@/ui/textInput";
import { useThemedStyles } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { ProviderSignInPill } from "./ProviderSignInPill";
import {
  McpConsentError,
  mcpConsentPlatform,
  type McpConsentView,
  type createMcpOAuthConsentRepository,
} from "@/data/auth/mcpOAuthConsentRepository";

export function McpOAuthConsent({
  repository,
  initialView,
  issuerRecovery = false,
  navigate,
  openProvider,
  brandMark,
  showBeta = false,
  showUnavailableProviders = false,
}: {
  repository?: Pick<ReturnType<typeof createMcpOAuthConsentRepository>,
    "browserProviders" | "platform" | "supportsDecisionRecovery" | "close" | "requestCode" |
    "verifyCode" | "signInProvider" | "decide" | "switchAccount" | "load" | "linkProvider"> & {
      signInWithPassword?(email: string, password: string): Promise<McpConsentView>;
    };
  initialView?: McpConsentView;
  issuerRecovery?: boolean;
  navigate(url: string): void;
  openProvider?(): McpProviderInteraction;
  brandMark?: ReactNode;
  showBeta?: boolean;
  showUnavailableProviders?: boolean;
}) {
  useUiLocale();
  const styles = useThemedStyles(createStyles);
  const [email, setEmail] = useState(""),
    [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [passwordMode, setPasswordMode] = useState(false);
  const [sent, setSent] = useState(false),
    [busy, setBusy] = useState(false);
  const [loadedView, setView] = useState<McpConsentView | undefined>(initialView);
  const [linkState, setLinkState] = useState<
    Partial<Record<McpBrowserProvider, "attempted" | "linked">>
  >({});
  const [error, setError] = useState<McpConsentError["code"] | undefined>(
    repository ? undefined : "CLOSED",
  );
  const [closedReturnFailed, setClosedReturnFailed] = useState(false);
  const [retryAt, setRetryAt] = useState(0),
    [now, setNow] = useState(Date.now);
  const active = useRef(true);
  const inFlight = useRef(false);
  const callbackReady = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      void repository?.close().catch(() => undefined);
    };
  }, [repository]);
  useEffect(() => {
    if (retryAt === 0) return;
    const timer = setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= retryAt) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [retryAt]);
  function reportFailure(failure: unknown) {
    const code: McpConsentError["code"] =
      failure instanceof McpConsentError ? failure.code : "UNAVAILABLE";
    if (active.current) setError(code);
  }
  async function run(work: () => Promise<void>, keepError = false) {
    if (inFlight.current || !repository) return;
    inFlight.current = true;
    setBusy(true);
    if (!keepError) setError(undefined);
    try {
      await work();
    } catch (failure) {
      reportFailure(failure);
    } finally {
      inFlight.current = false;
      if (active.current) setBusy(false);
    }
  }
  async function finish(result: McpConsentView) {
    if (!active.current) return;
    setView(result);
    if (result.kind === "DECIDED") {
      await repository!.close();
    }
    if (result.kind === "REDIRECT") {
      try {
        if (!callbackReady.current) await repository!.close();
        callbackReady.current = true;
        if (active.current) navigate(result.url);
      } catch {
        throw new McpConsentError("CALLBACK_FAILED");
      }
    }
  }
  function startLink(provider: McpBrowserProvider, accountId: string) {
    if (!repository || !openProvider || busy || linkState[provider]) return;
    let interaction: McpProviderInteraction;
    try {
      interaction = openProvider();
    } catch (failure) {
      reportFailure(failure);
      return;
    }
    setLinkState((state) => ({ ...state, [provider]: "attempted" }));
    void run(async () => {
      await repository.linkProvider(provider, accountId, interaction);
      if (active.current) setLinkState((state) => ({ ...state, [provider]: "linked" }));
    });
  }
  const closedManagedRequest = error === "CLOSED" && repository?.supportsDecisionRecovery === true;
  const issuerRestart = issuerRecovery && (error === "CLOSED" ||
    error === "DECISION_UNKNOWN" || error === "REQUEST_CHANGED" || error === "CALLBACK_FAILED");
  const view = closedManagedRequest || issuerRestart ? undefined : loadedView;
  const recoveringDecision = error === "DECISION_UNKNOWN" && repository?.supportsDecisionRecovery;
  const decisionBlocked = busy || error === "DECISION_UNKNOWN" ||
    error === "REQUEST_CHANGED" || error === "CLOSED" || error === "ACCOUNT_MISMATCH";
  const platform = (loadedView?.kind === "CONSENT" ? loadedView.platform : undefined) ??
    (loadedView?.kind === "REDIRECT" ? mcpConsentPlatform(loadedView.url) : undefined) ??
    repository?.platform;
  const client = platform ?? (view?.kind === "CONSENT" && view.clientName &&
    !/^(?:OTR|DEV|QA)(?:\s|$)|^[0-9a-f-]{36}$/i.test(view.clientName)
    ? view.clientName
    : t("oauthConsent.requestingApp"));
  const title = view?.kind === "CONSENT"
    ? t("oauthConsent.reviewTitle")
    : view?.kind === "DECIDED"
      ? t(view.decision === "APPROVED" ? "oauthConsent.approvedTitle" : "oauthConsent.deniedTitle")
      : view?.kind === "REDIRECT"
        ? t("oauthConsent.returnTitle")
        : platform
          ? t("oauthConsent.connectPlatform", { platform })
          : t("oauthConsent.title");

  function returnToPlatform(target: "ChatGPT" | "Claude") {
    void run(async () => {
      try {
        await repository!.close();
        if (active.current) navigate(target === "ChatGPT" ? "https://chatgpt.com/" : "https://claude.ai/");
      } catch {
        if (closedManagedRequest) {
          if (active.current) setClosedReturnFailed(true);
          return;
        }
        throw new McpConsentError(recoveringDecision ? "DECISION_UNKNOWN" : "CALLBACK_FAILED");
      }
    }, recoveringDecision || closedManagedRequest || issuerRestart);
  }

  function switchAccount() {
    void run(async () => {
      await repository!.switchAccount();
      if (!active.current) return;
      setView(undefined);
      setEmail("");
      setCode("");
      setPassword("");
      setPasswordMode(false);
      setSent(false);
      setRetryAt(0);
      setLinkState({});
    });
  }

  function signIn(provider: McpBrowserProvider) {
    if (!openProvider || inFlight.current || showUnavailableProviders) return;
    let interaction: McpProviderInteraction;
    try {
      interaction = openProvider();
    } catch (failure) {
      reportFailure(failure);
      return;
    }
    void run(async () => finish(await repository!.signInProvider(provider, interaction)));
  }
  const seconds = Math.max(0, Math.ceil((retryAt - now) / 1000));
  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  const passwordSignIn = repository?.signInWithPassword;
  const usePassword = Boolean(passwordMode && passwordSignIn);
  const canSend = !busy && !usePassword && emailValid && seconds === 0;
  const canSignIn = !busy && usePassword && emailValid && password.length > 0;
  function submitPassword() {
    if (!canSignIn || !passwordSignIn) return;
    void run(async () => {
      setPassword("");
      await finish(await passwordSignIn(email.trim(), password));
    });
  }
  function requestCode() {
    if (!canSend) return;
    void run(async () => {
      await repository!.requestCode(email.trim());
      if (active.current) {
        setSent(true);
        setCode("");
        setRetryAt(Date.now() + 60000);
        setNow(Date.now());
      }
    });
  }
  const providers = (["google", "apple"] as const).filter(
    (provider) => showUnavailableProviders || repository?.browserProviders.includes(provider),
  );
  return (
    <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
      <View style={styles.content}>
        <View style={styles.header}>
          {brandMark}
          <Text style={styles.brand}>{t("oauthConsent.brand")}</Text>
          <Text style={styles.meta}>{t("oauthConsent.tagline")}</Text>
          {showBeta ? <Text style={styles.beta}>{t("oauthConsent.dev")}</Text> : null}
          <Text accessibilityRole="header" style={styles.title}>{title}</Text>
        </View>
        <UiSection>
          {!view && repository && !closedManagedRequest && !issuerRestart ? (
            <View style={styles.loginControls}>
              <Text style={styles.body}>{t("oauthConsent.explanation")}</Text>
              {providers.map((provider) => (
                <ProviderSignInPill
                  key={provider}
                  provider={provider}
                  height={visual.authSignIn.rowHeight}
                  disabled={busy || !openProvider || showUnavailableProviders}
                  onPress={() => signIn(provider)}
                />
              ))}
              {showUnavailableProviders ? (
                <Text style={styles.meta}>{t("oauthConsent.qaEmailOnly")}</Text>
              ) : null}
              <View style={[styles.loginRow, styles.emailRow]}>
                <UiTextInput
                  accessibilityLabel={t("oauthConsent.email")}
                  placeholder={t("oauthConsent.email")}
                  value={email}
                  onChangeText={(value) => {
                    setEmail(value);
                    setCode("");
                    setPassword("");
                    setSent(false);
                  }}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="email-address"
                  autoComplete="email"
                  editable={!busy}
                  variant="bare"
                  style={styles.emailInput}
                  returnKeyType={usePassword ? "next" : "send"}
                  onSubmitEditing={() => { if (!sent && !usePassword) requestCode(); }}
                />
                {!sent && !usePassword ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t("oauthConsent.send")}
                    accessibilityHint={seconds > 0 ? t("oauthConsent.wait", { seconds }) : undefined}
                    accessibilityState={{ disabled: !canSend, busy }}
                    disabled={!canSend}
                    style={[styles.emailAction, !canSend && styles.disabledEmailAction]}
                    onPress={requestCode}
                  >
                    <Text accessible={false}
                      style={[styles.emailArrow, !canSend && styles.disabledArrow]}>{"→"}</Text>
                  </Pressable>
                ) : null}
              </View>
              {!usePassword && !sent && seconds > 0 ? (
                <Text style={styles.meta}>{t("oauthConsent.wait", { seconds })}</Text>
              ) : null}
              {!usePassword && sent ? (
                <UiTextInput
                  autoFocus
                  accessibilityLabel={t("oauthConsent.code")}
                  placeholder={t("oauthConsent.code")}
                  value={code}
                  onChangeText={setCode}
                  keyboardType="number-pad"
                  autoComplete="one-time-code"
                  maxLength={8}
                  editable={!busy}
                />
              ) : null}
              {!usePassword && sent ? (
                <UiButton
                  label={t("oauthConsent.verify")}
                  disabled={busy || !/^\d{8}$/.test(code)}
                  onPress={() =>
                    void run(async () => {
                      const result = await repository.verifyCode(email.trim(), code);
                      if (active.current) await finish(result);
                    })
                  }
                />
              ) : null}
              {!usePassword && sent ? (
                <UiButton
                  variant="secondary"
                  disabled={!canSend}
                  label={seconds > 0 ? t("oauthConsent.wait", { seconds }) : t("oauthConsent.resend")}
                  onPress={requestCode}
                />
              ) : null}
              {usePassword ? (
                <>
                  <UiTextInput
                    accessibilityLabel={t("account.password")}
                    placeholder={t("account.password")}
                    value={password}
                    onChangeText={setPassword}
                    autoCapitalize="none"
                    autoComplete="current-password"
                    autoCorrect={false}
                    secureTextEntry
                    editable={!busy}
                    returnKeyType="go"
                    onSubmitEditing={submitPassword}
                  />
                  <UiButton
                    label={t(busy ? "account.signingIn" : "account.login")}
                    disabled={!canSignIn}
                    onPress={submitPassword}
                  />
                </>
              ) : null}
              {passwordSignIn ? (
                <UiButton
                  label={t(usePassword ? "auth.useEmailCode" : "auth.reviewerPassword")}
                  variant="text"
                  disabled={busy}
                  onPress={() => {
                    setPassword("");
                    setCode("");
                    setSent(false);
                    setError(undefined);
                    setPasswordMode(!usePassword);
                  }}
                />
              ) : null}
            </View>
          ) : null}
          {recoveringDecision ? (
            <>
              <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={styles.error}>
                {t("oauthConsent.DECISION_UNKNOWN")}
              </Text>
              <UiButton
                label={t("oauthConsent.checkDecision")}
                disabled={busy}
                onPress={() => void run(async () => {
                  const result = await repository!.load();
                  if (active.current) setError(undefined);
                  await finish(result);
                }, true)}
              />
              {platform ? (
                <UiButton
                  label={t("oauthConsent.returnPlatform", { platform })}
                  variant="secondary"
                  disabled={busy}
                  onPress={() => returnToPlatform(platform)}
                />
              ) : null}
            </>
          ) : view?.kind === "CONSENT" ? (
            <>
              <Text style={styles.body}>{t("oauthConsent.applicant", { client })}</Text>
              <Text style={styles.body}>
                {view.accountLabel
                  ? t("oauthConsent.account", { account: view.accountLabel })
                  : t("oauthConsent.activeAccount")}
              </Text>
              <UiButton label={t("oauthConsent.switchAccount")} variant="text"
                disabled={decisionBlocked} onPress={switchAccount} />
              <Text style={styles.body}>
                {view.managedRename
                  ? t("oauthConsent.managedRenameScope", view.managedRename)
                  : t(
                      view.businessAccess === "BETA_READ_WRITE"
                        ? "oauthConsent.betaScope"
                        : view.businessAccess === "MANAGED_READ"
                          ? "oauthConsent.managedScope"
                          : view.businessAccess === "READ_WRITE"
                            ? "oauthConsent.writeScope"
                            : view.businessAccess === "IDENTITY_ONLY"
                              ? "oauthConsent.identityOnly"
                              : "oauthConsent.scope",
                    )}
              </Text>
              {view.identityScopes?.includes("openid") ? (
                <Text style={styles.meta}>{t("oauthConsent.openidScope")}</Text>
              ) : null}
              {view.identityScopes?.includes("email") ? (
                <Text style={styles.meta}>{t("oauthConsent.emailScope")}</Text>
              ) : null}
              {view.identityScopes?.includes("offline_access") ? (
                <Text style={styles.meta}>{t("oauthConsent.offlineScope")}</Text>
              ) : null}
              <Text style={styles.meta}>{t("oauthConsent.privacy")}</Text>
              {view.linkableProviders?.length ? (
                <>
                  <Text style={styles.body}>
                    {t("oauthConsent.linkAccount")}
                  </Text>
                  {view.linkableProviders.map((provider) => (
                    <UiButton
                      key={provider}
                      variant="secondary"
                      label={t(
                        linkState[provider] === "linked"
                          ? provider === "google"
                            ? "oauthConsent.googleLinked"
                            : "oauthConsent.appleLinked"
                          : provider === "google"
                            ? "oauthConsent.linkGoogle"
                            : "oauthConsent.linkApple",
                      )}
                      disabled={busy || !openProvider || !!linkState[provider]}
                      onPress={() => startLink(provider, view.accountId)}
                    />
                  ))}
                </>
              ) : null}
              <UiButton
                label={t("oauthConsent.allow")}
                disabled={decisionBlocked}
                onPress={() =>
                  void run(async () => finish(await repository!.decide(true)))
                }
              />
              <UiButton
                label={t("oauthConsent.decline")}
                variant="secondary"
                disabled={decisionBlocked}
                onPress={() =>
                  void run(async () => finish(await repository!.decide(false)))
                }
              />
            </>
          ) : null}
          {view?.kind === "REDIRECT" ? (
            <>
              <Text accessibilityLiveRegion="polite" style={styles.body}>
                {t("oauthConsent.returnPending")}
              </Text>
              {callbackReady.current ? (
                <UiButton
                  label={platform ? t("oauthConsent.returnPlatform", { platform }) : t("oauthConsent.continue")}
                  disabled={busy}
                  onPress={() => void run(async () => finish(view))}
                />
              ) : null}
            </>
          ) : null}
          {view?.kind === "DECIDED" ? (
            <Text accessibilityLiveRegion="polite" style={styles.body}>
              {view.decision === "APPROVED"
                ? platform
                  ? t("oauthConsent.platformApproved", { platform })
                  : t("oauthConsent.managedApproved")
                : t("oauthConsent.managedDenied")}
            </Text>
          ) : null}
          {view?.kind === "DECIDED" && view.decision === "APPROVED" && platform ? (
            <UiButton label={t("oauthConsent.returnPlatform", { platform })}
              disabled={busy}
              onPress={() => returnToPlatform(platform)} />
          ) : null}
          {error === "ACCOUNT_MISMATCH" && !view ? (
            <UiButton label={t("oauthConsent.switchAccount")} variant="text"
              disabled={busy} onPress={switchAccount} />
          ) : null}
          {busy ? (
            <Text accessibilityLiveRegion="polite" style={styles.meta}>
              {t("oauthConsent.busy")}
            </Text>
          ) : null}
          {error && !recoveringDecision ? (
            <Text
              accessibilityRole="alert"
              accessibilityLiveRegion="assertive"
              style={styles.error}
            >
              {error === "DECISION_UNKNOWN" && !repository?.supportsDecisionRecovery
                ? t("oauthConsent.issuerDecisionUnknown")
                : t(`oauthConsent.${closedReturnFailed ? "CALLBACK_FAILED" : error}`)}
            </Text>
          ) : null}
          {(closedManagedRequest || issuerRestart) && platform && !closedReturnFailed ? (
            <UiButton
              label={t("oauthConsent.returnPlatform", { platform })}
              disabled={busy}
              onPress={() => returnToPlatform(platform)}
            />
          ) : null}
        </UiSection>
      </View>
    </ScrollView>
  );
}
const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    page: {
      flexGrow: 1,
      justifyContent: "center",
      padding: visual.space.section,
    },
    content: {
      width: "100%",
      maxWidth: 440,
      alignSelf: "center",
      gap: visual.space.section,
    },
    header: { alignItems: "center", gap: visual.space.heading },
    brand: { ...visual.type.immersiveTitle, color: colors.textPrimary },
    title: { ...visual.type.metric, color: colors.textPrimary, textAlign: "center" },
    beta: { ...visual.type.meta, color: colors.accent },
    loginControls: { gap: visual.space.card },
    loginRow: {
      width: "100%",
      minHeight: visual.authSignIn.rowHeight,
      borderRadius: visual.radius.pill,
    },
    emailRow: {
      flexDirection: "row",
      alignItems: "center",
      borderWidth: 1,
      borderColor: colors.disabled,
      paddingEnd: 3,
    },
    emailInput: {
      flex: 1,
      minWidth: 0,
      minHeight: visual.authSignIn.rowHeight - 2,
      backgroundColor: colors.transparent,
      paddingHorizontal: visual.space.page,
    },
    emailAction: {
      width: visual.authSignIn.actionSize,
      height: visual.authSignIn.actionSize,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: visual.radius.pill,
      backgroundColor: colors.textPrimary,
    },
    disabledEmailAction: { backgroundColor: colors.groupedBackground },
    emailArrow: { ...visual.type.metric, color: colors.surface },
    disabledArrow: { color: colors.textSecondary },
    body: { ...visual.type.row, color: colors.textPrimary },
    meta: { ...visual.type.meta, color: colors.textSecondary },
    error: { ...visual.type.row, color: colors.destructive },
  });
