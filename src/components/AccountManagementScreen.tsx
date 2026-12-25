import { personInitials } from "@/ui/personInitials";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { systemMessage } from "@/ui/domainLabels";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { router, useFocusEffect, useLocalSearchParams, useNavigation, useNavigationContainerRef } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";

import {
  listLocalAccounts,
  readAdoptedLocalSession,
  removeLocalAccount,
  type AccountIdentity,
} from "@/data/auth/authRepository";
import { createDefaultAccountSwitchCoordinator } from "@/data/auth/defaultAccountSwitchCoordinator";
import { getAccountGeneration, subscribeAccountGeneration } from "@/data/auth/accountGeneration";
import { authenticateDevAccount } from "@/data/auth/devAccountAuthentication";
import { hostedSignInEnabled, readSignIn, releaseSignIn, stageSignIn, type ReturningTripAction } from "@/features/auth/hostedSignIn";
import { AccountLoginMethods, type AccountLoginMethodsView } from "@/features/auth/AccountLoginMethods";
import { EmailOtpSignIn } from "@/features/auth/EmailOtpSignIn";
import { GuestAdoptionPanel } from "@/features/auth/GuestAdoptionPanel";
import { readPendingGuestAdoption } from "@/data/auth/pendingGuestAdoption";
import type { LocalSession } from "@/domain/auth/localSession";
import { readLocalAccountDisplayName } from "@/data/repositories/defaultAccountProfileRepository";
import { generalInvitationAccountReturn, isDirectedInvitationAccountReturn } from "@/data/repositories/incomingInvitationSelection";
import { getDefaultLedgerReportingRepository } from "@/data/repositories/defaultLedgerReportingRepository";

import { UiButton, UiSection, UiText } from "@/ui/controls";
import { UiTextInput as TextInput } from "@/ui/forms";

import { AppIcon } from "./AppIcon";
import { resetAccountTripStack } from "./tripShellNavigation";
import { accountPresentationName, accountSignInLabels, distinguishRememberedEmail, isApprovedDevIdentity, maskEmail } from "./globalMenuModel";

type LocalAccount = AccountIdentity & { active: boolean };

export function AccountManagementScreen({ authBoundary = false, finishEmbeddedSignIn, returningTripAction }: {
  authBoundary?: boolean;
  finishEmbeddedSignIn?: (signedIn?: true) => void;
  returningTripAction?: ReturningTripAction;
}) {
  useUiLocale();
  const styles = useThemedStyles(createStyles);
  const scrollRef = useRef<ScrollView>(null);
  const screenScope = useRef(new AbortController());
  const hostedInvocation = useRef<string>(undefined);
  const navigation = useNavigation();
  const rootNavigation = useNavigationContainerRef();
  useEffect(() => () => releaseSignIn(hostedInvocation.current), []);
  const getScreenScope = useCallback(() => {
    if (screenScope.current.signal.aborted) screenScope.current = new AbortController();
    return screenScope.current;
  }, []);
  useFocusEffect(
    useCallback(() => {
      const scope = getScreenScope();
      return () => scope.abort();
    }, [getScreenScope]),
  );
  const queryClient = useQueryClient();
  const params = useLocalSearchParams<{ mode?: string; returnTo?: string }>();
  const devSelector = __DEV__ && params.mode === "dev";
  const returnTo = safeReturnPath(params.returnTo);
  const returnsToInvitation = returnTo === generalInvitationAccountReturn || isDirectedInvitationAccountReturn(returnTo);
  const manageMethods = !authBoundary && !devSelector && !returnsToInvitation;
  const autoSignIn = authBoundary || Boolean(finishEmbeddedSignIn) || (returnsToInvitation && params.mode === "invite-sign-in");
  const [accountView, setAccountView] = useState<
    Awaited<ReturnType<typeof readAccountView>> & { generation: number } | null
  >(null);
  const [loginMethods, setLoginMethods] = useState<AccountLoginMethodsView>();
  const [loading, setLoading] = useState(true);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const nextLoadAttempt = useRef(0);
  const accountGeneration = useSyncExternalStore(subscribeAccountGeneration, getAccountGeneration);
  const [loadedGeneration, setLoadedGeneration] = useState<number | null>(null);
  const [adoptionCheckFailed, setAdoptionCheckFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showLogin, setShowLogin] = useState(autoSignIn);
  const openedAtBoundary = useRef(false);
  const [adoption, setAdoption] = useState<{
    session: LocalSession;
    generation: number;
    signal: AbortSignal;
    attempt?: NonNullable<Awaited<ReturnType<typeof readPendingGuestAdoption>>>["attempt"];
    resumePublishedCapture?: boolean;
    restartSignIn?: boolean;
  } | null>(null);
  // Keep the exact panel mounted while its own Session transition finishes.
  const [activatingAdoption, setActivatingAdoption] = useState<typeof adoption>(null);
  const loadGeneration = adoption && activatingAdoption === adoption
    ? adoption.generation
    : accountGeneration;
  const loadingAccount = loading || loadedGeneration !== loadGeneration;
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const accountSwitch = useMemo(
    () =>
      createDefaultAccountSwitchCoordinator({
        clearInMemoryState: () => queryClient.clear(),
      }),
    [queryClient],
  );

  const load = async (signal?: AbortSignal) => {
    const generation = getAccountGeneration();
    const next = await readAccountView(manageMethods);
    if (signal?.aborted || generation !== getAccountGeneration()) return;
    setAccountView({ ...next, generation });
    if (authBoundary) setShowLogin(!next.accounts.some((account) => account.active));
  };

  useFocusEffect(useCallback(() => {
    const { signal } = getScreenScope();
    let active = true;
    const current = () => active && !signal.aborted &&
      loadAttempt === nextLoadAttempt.current && loadGeneration === getAccountGeneration();
    setLoading(true);
    setAdoptionCheckFailed(false);
    setBusy(false);
    setError(null);
    setAdoption((pending) => pending && (pending.signal.aborted || pending.generation !== loadGeneration)
      ? null
      : pending);
    void readAccountView(manageMethods)
      .then(async (next) => {
        if (!current()) return;
        setAccountView({ ...next, generation: loadGeneration });
        if (authBoundary) setShowLogin(!next.accounts.some((account) => account.active));
        if (process.env.EXPO_PUBLIC_OTR_SYNC_TRANSPORT === "dev") {
          try {
            const pending = await readPendingGuestAdoption(signal);
            if (current() && pending) setAdoption(pending);
          } catch {
            if (current()) setAdoptionCheckFailed(true);
          }
        }
      })
      .catch(() => {
        if (current()) setError(t("account.loadFailed"));
      })
      .finally(() => {
        if (current()) {
          setLoadedGeneration(loadGeneration);
          setLoading(false);
        }
      });
    return () => { active = false; };
  }, [authBoundary, getScreenScope, loadGeneration, loadAttempt, manageMethods, setAdoption,
    setAdoptionCheckFailed, setBusy, setError, setLoadedGeneration, setLoading, setShowLogin]));

  useEffect(() => {
    if (!showLogin || (hostedSignInEnabled && !devSelector)) return;
    const listener = Keyboard.addListener("keyboardDidShow", () =>
      scrollRef.current?.scrollToEnd({ animated: true }),
    );
    return () => listener.remove();
  }, [showLogin, devSelector]);

  const finishAccountSwitch = () => {
    if (returnsToInvitation)
      router.dismissTo(returnTo);
    else router.replace(returnTo);
  };

  const switchAccount = async (account: LocalAccount) => {
    setBusy(true);
    setError(null);
    try {
      await accountSwitch.switchAccount(account.userId);
      finishAccountSwitch();
    } catch {
      setError(t("account.switchFailed"));
    } finally {
      setBusy(false);
    }
  };

  const removeAccount = (account: LocalAccount, label: string) =>
    Alert.alert(
      t("account.removeQuestion"),
      t("account.removeBody", { name: label }),
      [
        { style: "cancel", text: t("account.cancel") },
        {
          style: "destructive",
          text: t("account.remove"),
          onPress: () => {
            setBusy(true);
            void removeLocalAccount(account.userId)
              .then(() => load())
              .catch(() => setError(t("account.removeFailed")))
              .finally(() => setBusy(false));
          },
        },
      ],
    );

  const authenticate = async () => {
    if (process.env.EXPO_PUBLIC_OTR_SYNC_TRANSPORT !== "dev") {
      Alert.alert(t("account.unavailable"), t("account.providerMissing"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const session = await authenticateDevAccount(email.trim(), password);
      if (devSelector && (!session.identity || !isApprovedDevIdentity(session.identity)))
        // ui-foundation-exception: string -- internal authentication sentinel matched below; localized only when rendered
        throw new Error("This is not an approved test account.");
      await accountSwitch.activateSession(session);
      setPassword("");
      finishAccountSwitch();
    } catch (caught) {
      setPassword("");
      setError(
        caught instanceof Error && caught.message.includes("approved test account")
          ? caught.message
          : t("account.loginFailed"),
      );
    } finally {
      setBusy(false);
    }
  };

  const logout = () =>
    Alert.alert(t("account.signoutQuestion"), t("auth.logoutWarning"), [
      { style: "cancel", text: t("account.cancel") },
      {
        style: "destructive",
        text: t("account.signout"),
        onPress: () => {
          if (accountGeneration !== getAccountGeneration()) return;
          setBusy(true);
          void accountSwitch
            .logout()
            .then(() => {
              if (getAccountGeneration() === accountGeneration + 1)
                resetAccountTripStack(rootNavigation, true);
            })
            .catch((caught: unknown) =>
              setError(
                t(
                  caught instanceof Error && caught.message === "LOGOUT_REQUIRES_ONLINE"
                    ? "auth.logoutOffline"
                    : "account.signoutFailed",
                ),
              ),
            )
            .finally(() => setBusy(false));
        },
      },
    ]);

  async function authenticateOtp(
    session: LocalSession,
    generation: number,
    signal: AbortSignal,
  ) {
    const previousAccountId = accountView?.generation === generation
      ? accountView.accounts.find((account) => account.active)?.userId
      : undefined;
    const switchedAccount = previousAccountId && previousAccountId !== session.identity?.userId;
    try {
      await accountSwitch.activateSession(session, generation, signal);
    } catch (error) {
      if (
        !signal.aborted &&
        process.env.EXPO_PUBLIC_OTR_SYNC_TRANSPORT === "dev" &&
        error instanceof Error &&
        error.message === "GUEST_ADOPTION_PREFLIGHT_REQUIRED"
      ) {
        return {
          generation,
          finish: (ownerSignal: AbortSignal) => setAdoption({ session, generation, signal: ownerSignal }),
        };
      }
      throw error;
    }
    return {
      // activateSession holds one account transition lease.
      generation: generation + 1,
      finish: () => {
        if (finishEmbeddedSignIn) finishEmbeddedSignIn(true);
        else if (returnsToInvitation) router.dismissTo(returnTo);
        else if (switchedAccount) resetAccountTripStack(rootNavigation);
        else if (router.canGoBack()) router.back();
        else router.replace(returnTo);
      },
    };
  }

  const historyContext = autoSignIn || returnsToInvitation ? "ordinary" : "add-account";

  function openHostedSignIn() {
    if (!navigation.isFocused() || readSignIn(hostedInvocation.current)) return;
    const invocation = stageSignIn({
      historyContext,
      returningTripAction,
      onBusyChange: setBusy,
      onCancel: finishEmbeddedSignIn,
      async authenticate(session, generation, signal) {
        const result = await authenticateOtp(session, generation, signal);
        return {
          generation: result.generation,
          apply: () => {
            queueMicrotask(() => {
              if (hostedInvocation.current === invocation && navigation.isFocused() &&
                  result.generation === getAccountGeneration()) result.finish(getScreenScope().signal);
            });
          },
        };
      },
    });
    hostedInvocation.current = invocation;
    router.push({ pathname: "/account-sign-in", params: { invocation } });
  }
  const openSignInAtBoundary = useEffectEvent(openHostedSignIn);

  useEffect(() => {
    if (!hostedSignInEnabled || !autoSignIn || devSelector || loadingAccount || error ||
        (!finishEmbeddedSignIn && loadAttempt > 0) || adoptionCheckFailed || adoption || !showLogin || openedAtBoundary.current) return;
    openedAtBoundary.current = true;
    openSignInAtBoundary();
  }, [autoSignIn, devSelector, loadingAccount, error, loadAttempt, adoptionCheckFailed, adoption, showLogin, finishEmbeddedSignIn]);

  const current = accountView?.generation === accountGeneration ? accountView : null;
  const loginSnapshot = loginMethods?.generation === accountGeneration ? loginMethods.snapshot : null;
  const signInMethod = loginSnapshot?.currentMethod ?? current?.signInMethod;
  const accounts = current?.accounts ?? [];
  const active = accounts.find((account) => account.active);
  const remembered = accounts.filter(
    (account) => !account.active && (!devSelector || isApprovedDevIdentity(account)),
  );

  const visibleAccountEmails = [...remembered.map((account) => account.email), active?.email ?? null];
  const signInPanels = (
    <>
      {adoption ? (
        <GuestAdoptionPanel
          key={adoption.generation}
          recoveredAttempt={adoption.attempt}
          resumePublishedCapture={adoption.resumePublishedCapture}
          onRestartSignIn={adoption.restartSignIn ? () => {
            setAdoption(null);
            setShowLogin(true);
            if (hostedSignInEnabled) openHostedSignIn();
          } : undefined}
          onBusyChange={setBusy}
          session={adoption.session}
          generation={adoption.generation}
          signal={adoption.signal}
          onCancel={() => {
            setAdoption(null);
            setShowLogin(false);
            finishEmbeddedSignIn?.();
          }}
          onComplete={async (session, generation) => {
            setActivatingAdoption(adoption);
            try {
              await accountSwitch.activateSession(session, generation, adoption.signal);
            } catch (error) {
              // Releasing this panel lets the focused load recover the current scope once.
              setActivatingAdoption((active) => active === adoption ? null : active);
              throw error;
            }
          }}
          onFinished={() => {
            setActivatingAdoption(null);
            if (finishEmbeddedSignIn) finishEmbeddedSignIn(true);
            else if (returnsToInvitation) router.dismissTo(returnTo);
            else if (router.canGoBack()) router.back();
            else router.replace(returnTo);
          }}
        />
      ) : null}

      {showLogin && !devSelector && !adoption && !hostedSignInEnabled ? (
        <EmailOtpSignIn
          historyContext={historyContext}
          returningTripAction={returningTripAction}
          onBusyChange={setBusy}
          onCancel={() => { setShowLogin(false); finishEmbeddedSignIn?.(); }}
          onAuthenticated={async (session, generation) => {
            const signal = screenScope.current.signal;
            const result = await authenticateOtp(session, generation, signal);
            if (!signal.aborted) result.finish(signal);
          }}
        />
      ) : null}
    </>
  );
  const signInErrors = (
    <>
      {adoptionCheckFailed ? (
        <UiSection title={t("auth.adoptionTitle")}>
          <UiText accessibilityRole="alert">{t("auth.adoptionPending")}</UiText>
          <UiButton
            label={t("auth.adoptionRetry")}
            disabled={busy}
            onPress={() => {
              if (busy || nextLoadAttempt.current !== loadAttempt ||
                  accountGeneration !== getAccountGeneration() || !navigation.isFocused() ||
                  screenScope.current.signal.aborted) return;
              nextLoadAttempt.current = loadAttempt + 1;
              setLoading(true);
              setLoadAttempt(nextLoadAttempt.current);
            }}
          />
        </UiSection>
      ) : null}

      {error ? (
        <Text accessibilityLiveRegion="polite" style={styles.error}>
          {systemMessage(error)}
        </Text>
      ) : null}
    </>
  );
  if (finishEmbeddedSignIn) {
    if (loadingAccount || (!adoption && !adoptionCheckFailed && !error && hostedSignInEnabled)) return null;
    return (
      <>
        {signInPanels}
        {signInErrors}
        {error || adoptionCheckFailed ? (
          <UiButton variant="text" label={t("common.cancel")} onPress={() => finishEmbeddedSignIn()} />
        ) : null}
      </>
    );
  }

  if (loadingAccount)
    return (
      <View style={styles.center}>
        <ActivityIndicator accessibilityLabel={t("account.loading")} />
      </View>
    );

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      style={styles.flex}
    >
      <ScrollView
        contentContainerStyle={[styles.content, manageMethods && styles.manageContent]}
        keyboardShouldPersistTaps="handled"
        ref={scrollRef}
      >
        {!manageMethods ? <Text accessibilityRole="header" style={styles.title}>
          {devSelector ? t("account.testAccounts") : t("account.accounts")}
        </Text> : null}

        {active ? (
          <AccountSection title={t(manageMethods ? "account.yourTripAccount" : "account.activeAccount")}>
            <AccountRow
              account={active}
              active
              disabled={busy}
              onPress={manageMethods ? () => {
                if (!busy && navigation.isFocused() && current?.generation === getAccountGeneration())
                  router.push("/profile");
              } : undefined}
              displayName={current?.displayName}
              emailLabel={manageMethods ? maskEmail(loginSnapshot?.currentMethodEmail ?? null) : undefined}
              signInLabel={manageMethods && signInMethod ? t(accountSignInLabels[signInMethod]) : undefined}
              role={manageMethods ? undefined : current?.role}
            />
            {!manageMethods ? <ActionRow
              icon="person.crop.circle"
              label={t("privateProfile.title")}
              onPress={() => {
                if (!busy && navigation.isFocused() && current?.generation === getAccountGeneration())
                  router.push("/profile");
              }}
            /> : null}
          </AccountSection>
        ) : null}

        {active && manageMethods ? (
          <AccountLoginMethods key={accountGeneration} generation={accountGeneration} onSnapshot={setLoginMethods} />
        ) : null}

        {__DEV__ ? (
          <AccountSection
            title={devSelector ? t("account.approved") : t("account.remembered")}
          >
            {remembered.length ? (
              remembered.map((account) => {
                const emailLabel = distinguishRememberedEmail(account.email, visibleAccountEmails);
                const label = rememberedAccountLabel(account, emailLabel);
                return (
                  <AccountRow
                    account={account}
                    disabled={busy || Boolean(adoption)}
                    emailLabel={emailLabel}
                    key={account.userId}
                    onPress={() => void switchAccount(account)}
                    onRemove={() => removeAccount(account, label)}
                  />
                );
              })
            ) : (
              <Text style={styles.empty}>{t("account.empty")}</Text>
            )}
          </AccountSection>
        ) : null}

        <View style={styles.actions}>
          <ActionRow
            icon="person.badge.plus"
            label={t("account.addLogin")}
            onPress={() => {
              if (busy || adoption) return;
              if (hostedSignInEnabled && !devSelector) openHostedSignIn();
              else setShowLogin((visible) => !visible);
            }}
          />
        </View>

        {active ? (
          <AccountSection title={t("account.security")}>
            {manageMethods && !adoption && process.env.EXPO_PUBLIC_OTR_SYNC_TRANSPORT === "dev" ? (
              <ActionRow
                destructive
                icon="trash"
                label={t("account.deletionTitle")}
                onPress={() => {
                  if (!busy && accountGeneration === getAccountGeneration())
                    router.push("/account-deletion");
                }}
              />
            ) : null}
            <ActionRow
              destructive
              icon="arrow.right"
              label={t("account.signout")}
              onPress={() => {
                if (!busy) logout();
              }}
            />
          </AccountSection>
        ) : null}

        {signInPanels}

        {showLogin && devSelector ? (
          <View style={styles.login}>
            <Text accessibilityRole="header" style={styles.sectionTitle}>
              {t("account.loginAnother")}
            </Text>
            <TextInput
              accessibilityLabel={t("account.email")}
              autoCapitalize="none"
              autoComplete="email"
              keyboardType="email-address"
              onChangeText={setEmail}
              placeholder={t("account.email")}
              style={styles.input}
              value={email}
            />
            <TextInput
              accessibilityLabel={t("account.password")}
              autoCapitalize="none"
              onChangeText={setPassword}
              onFocus={() => scrollRef.current?.scrollToEnd({ animated: true })}
              onSubmitEditing={Keyboard.dismiss}
              placeholder={t("account.password")}
              returnKeyType="done"
              secureTextEntry
              style={styles.input}
              value={password}
            />
            <Pressable
              accessibilityRole="button"
              disabled={!email.trim() || !password || busy}
              onPress={() => void authenticate()}
              style={({ pressed }) => [
                styles.primaryButton,
                (!email.trim() || !password || busy) && styles.disabled,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.primaryButtonLabel}>
                {busy ? t("account.signingIn") : t("account.login")}
              </Text>
            </Pressable>
          </View>
        ) : null}

        {signInErrors}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function AccountSection({
  children,
  title,
}: {
  children: React.ReactNode;
  title: string;
}) {
  useUiLocale();
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.sectionWrap}>
      <Text accessibilityRole="header" style={styles.sectionTitle}>
        {title}
      </Text>
      <View style={styles.group}>{children}</View>
    </View>
  );
}

function rememberedAccountLabel(account: LocalAccount, emailLabel: string | null) {
  return [accountPresentationName(account), emailLabel].filter(Boolean).join(" · ") || t("account.remembered");
}

function AccountRow({
  account,
  active = false,
  disabled = false,
  displayName,
  emailLabel = maskEmail(account.email),
  onPress,
  onRemove,
  role,
  signInLabel,
}: {
  account: LocalAccount;
  active?: boolean;
  disabled?: boolean;
  displayName?: string | null;
  emailLabel?: string | null;
  onPress?: () => void;
  onRemove?: () => void;
  role?: string | null;
  signInLabel?: string;
}) {
  useUiLocale();
  const colors = useUiTheme();
  const styles = useThemedStyles(createStyles);
  const presentationName = displayName || accountPresentationName(account);
  const name = presentationName ?? (active ? t("common.currentAccount") : emailLabel ?? t("account.remembered"));
  const detail = [
    role ? t(role === "owner" ? "role.organizer" : "role.member") : null,
    signInLabel,
    emailLabel !== name ? emailLabel : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const initials = personInitials(presentationName);
  const action = active
    ? onPress ? "privateProfile.title" : "account.activeAccount"
    : onPress ? "account.switchTo" : "account.remembered";
  return (
    <View style={styles.accountRow}>
      <Pressable
        accessibilityLabel={t("account.rowAccessibility", {
          action: t(action),
          name,
          detail: detail ? `, ${detail}` : "",
        })}
        accessibilityRole={onPress ? "button" : "text"}
        accessibilityState={{ disabled, selected: active }}
        disabled={!onPress || disabled}
        onPress={onPress}
        style={styles.accountMain}
      >
        {active && initials ? (
          <Text style={styles.accountInitial} accessible={false} numberOfLines={1} maxFontSizeMultiplier={1.2}>
            {initials}
          </Text>
        ) : <AppIcon color={colors.textSecondary} name="person.crop.circle" size={24} />}
        <View style={styles.accountCopy}>
          <Text style={styles.accountName} numberOfLines={2}>{name}</Text>
          {detail ? <Text style={styles.accountDetail} numberOfLines={1}>{detail}</Text> : null}
        </View>
        {active || onPress ? (
          <Text style={active ? styles.activeLabel : styles.switchLabel}>
            {t(active ? "account.active" : "account.switch")}
          </Text>
        ) : null}
        {active && onPress ? (
          <AppIcon color={colors.textTertiary} name="chevron.right" size={14} />
        ) : null}
      </Pressable>
      {onRemove ? (
        <Pressable
          accessibilityLabel={t("account.removeAccessibility", {
            name: rememberedAccountLabel(account, emailLabel),
          })}
          accessibilityRole="button"
          disabled={disabled}
          onPress={onRemove}
          style={styles.removeButton}
        >
          <Text style={styles.removeLabel}>{t("account.remove")}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function ActionRow({
  destructive = false,
  icon,
  label,
  onPress,
}: {
  destructive?: boolean;
  icon: Parameters<typeof AppIcon>[0]["name"];
  label: string;
  onPress: () => void;
}) {
  useUiLocale();
  const colors = useUiTheme();
  const styles = useThemedStyles(createStyles);
  const color = destructive ? colors.destructive : colors.accent;
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={styles.actionRow}>
      <AppIcon color={color} name={icon} size={20} />
      <Text style={[styles.actionLabel, destructive && styles.destructive]}>{label}</Text>
      <AppIcon color={colors.textTertiary} name="chevron.right" size={14} />
    </Pressable>
  );
}

function safeReturnPath(value?: string) {
  return value === "/expenses" ||
    value === "/trip" ||
    value === "/capture" ||
    value === "/settings" ||
    value === generalInvitationAccountReturn ||
    (value && isDirectedInvitationAccountReturn(value))
    ? value
    : "/";
}

async function readAccountView(manageMethods: boolean) {
  const accounts = await listLocalAccounts();
  const active = accounts.find((account) => account.active);
  if (!active) return { accounts, displayName: null, role: null, signInMethod: undefined };
  const [displayName, session] = await Promise.all([
    readLocalAccountDisplayName(active.userId),
    manageMethods ? readAdoptedLocalSession().catch(() => null) : null,
  ]);
  const signInMethod = session?.identity?.userId === active.userId ? session.signInMethod : undefined;
  try {
    const repository = await getDefaultLedgerReportingRepository();
    const journeyId = await repository.getSelectedJourneyId();
    const actor = journeyId ? await repository.getActorContext(journeyId) : null;
    return {
      accounts,
      displayName,
      role: actor?.role ?? null,
      signInMethod,
    };
  } catch {
    return { accounts, displayName, role: null, signInMethod };
  }
}

const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    flex: { flex: 1, backgroundColor: colors.background },
    center: {
      backgroundColor: colors.background,
      alignItems: "center",
      flex: 1,
      justifyContent: "center",
    },
    content: { gap: 22, padding: 20, paddingBottom: 40 },
    manageContent: { width: "100%", maxWidth: 640, alignSelf: "center" },
    title: { color: colors.textPrimary, fontSize: 28, fontWeight: "800" },
    sectionWrap: { gap: 8 },
    sectionTitle: { color: colors.textSecondary, fontSize: 14, fontWeight: "700" },
    group: {
      backgroundColor: colors.surface,
      borderColor: colors.separator,
      borderRadius: 12,
      borderWidth: StyleSheet.hairlineWidth,
      overflow: "hidden",
    },
    accountRow: {
      borderBottomColor: colors.separator,
      borderBottomWidth: StyleSheet.hairlineWidth,
    },
    accountMain: {
      alignItems: "center",
      flexDirection: "row",
      gap: 12,
      minHeight: 64,
      paddingHorizontal: 14,
      paddingVertical: 9,
    },
    accountInitial: {
      minWidth: 24,
      textAlign: "center",
      color: colors.accent,
      fontWeight: "600",
    },
    accountCopy: { flex: 1 },
    accountName: { color: colors.textPrimary, fontSize: 16, fontWeight: "700" },
    accountDetail: { color: colors.textTertiary, fontSize: 13, marginTop: 2 },
    activeLabel: { color: colors.accent, fontSize: 13, fontWeight: "700" },
    switchLabel: { color: colors.accent, fontSize: 14, fontWeight: "700" },
    removeButton: {
      alignItems: "center",
      borderTopColor: colors.separator,
      borderTopWidth: StyleSheet.hairlineWidth,
      justifyContent: "center",
      minHeight: 44,
    },
    removeLabel: { color: colors.destructive, fontSize: 14, fontWeight: "600" },
    empty: { color: colors.textTertiary, fontSize: 15, padding: 14 },
    actions: {
      backgroundColor: colors.surface,
      borderColor: colors.separator,
      borderRadius: 12,
      borderWidth: StyleSheet.hairlineWidth,
      overflow: "hidden",
    },
    actionRow: {
      alignItems: "center",
      borderBottomColor: colors.separator,
      borderBottomWidth: StyleSheet.hairlineWidth,
      flexDirection: "row",
      gap: 12,
      minHeight: 52,
      paddingHorizontal: 14,
    },
    actionLabel: { color: colors.accent, flex: 1, fontSize: 16, fontWeight: "600" },
    destructive: { color: colors.destructive },
    login: { gap: 12 },
    input: {
      backgroundColor: colors.surface,
      borderColor: colors.separator,
      borderRadius: 8,
      borderWidth: 1,
      color: colors.textPrimary,
      fontSize: 16,
      minHeight: 48,
      paddingHorizontal: 12,
    },
    primaryButton: {
      alignItems: "center",
      backgroundColor: colors.accent,
      borderRadius: 8,
      justifyContent: "center",
      minHeight: 48,
      paddingHorizontal: 16,
    },
    primaryButtonLabel: { color: colors.onAccent, fontSize: 16, fontWeight: "700" },
    disabled: { opacity: 0.45 },
    pressed: { opacity: 0.75 },
    error: { color: colors.destructive, fontSize: 14 },
  });
