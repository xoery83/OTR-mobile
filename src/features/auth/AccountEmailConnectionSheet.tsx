import { useEffect, useEffectEvent, useRef, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { z } from "zod";
import { SheetHeader } from "@/components/SheetHeader";
import { createCurrentEmailConnection } from "@/data/auth/accountEmailConnection";
import { SupabaseDevAuthError } from "@/data/auth/devSupabaseAuth";
import { emailLoginOtpLength, emailLoginOtpResendMs, isCompleteEmailOtp } from "@/domain/auth/emailOtp";
import { UiButton, UiSection, UiText } from "@/ui/controls";
import { UiTextInput } from "@/ui/forms";
import { t, type MessageKey } from "@/ui/locale";
import type { UiColors } from "@/ui/palette";
import { useThemedStyles } from "@/ui/theme";
import { useUiLocale } from "@/ui/useUiLocale";
import { visual } from "@/ui/visual";
import { EmailVerification } from "./EmailVerification";

type Connection = Awaited<ReturnType<typeof createCurrentEmailConnection>>;
type Snapshot = Awaited<ReturnType<Connection["read"]>>;
type Stage = "loading" | "address" | "choose" | "verify";
type Issue = MessageKey;

export function AccountEmailConnectionSheet({ onClose, onConnected }: {
  onClose(): void;
  onConnected(): void;
}) {
  useUiLocale();
  const styles = useThemedStyles(createStyles);
  const lane = useRef<{ controller: AbortController; connection?: Connection; busy: boolean } | null>(null);
  const [stage, setStage] = useState<Stage>("loading");
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [address, setAddress] = useState("");
  const [recipient, setRecipient] = useState("");
  const [remainingRecipient, setRemainingRecipient] = useState<string>();
  const [code, setCode] = useState("");
  const [activity, setActivity] = useState<"read" | "send" | "verify">();
  const [issue, setIssue] = useState<Issue>();
  const [retryAt, setRetryAt] = useState<number>();
  const [sentAgain, setSentAgain] = useState(false);
  const parsedAddress = z.email().safeParse(address.trim());

  function show(value: Snapshot) {
    setRemainingRecipient(undefined);
    setSnapshot(value);
    if (value.verifiedEmail && !value.pendingEmail) onConnected();
    else setStage(value.pendingEmail ? "choose" : "address");
  }

  async function run(
    kind: "read" | "send" | "verify",
    work: (connection: Connection, current: () => boolean) => Promise<void>,
  ) {
    const owner = lane.current;
    if (!owner || owner.busy) return;
    const current = () => lane.current === owner && !owner.controller.signal.aborted;
    owner.busy = true;
    setActivity(kind);
    setIssue(undefined);
    setSentAgain(false);
    try {
      owner.connection ??= await createCurrentEmailConnection(owner.controller.signal);
      if (current()) await work(owner.connection, current);
    } catch (failure) {
      if (!current()) return;
      if (failure instanceof SupabaseDevAuthError) {
        if (failure.kind === "rate_limited")
          setRetryAt(failure.retryAt ?? Date.now() + emailLoginOtpResendMs);
        setIssue(failure.identityConflict ? "account.methodConflict"
          : failure.kind === "invalid_code" ? "auth.verifyInvalidOrExpired"
            : failure.kind === "rate_limited" ? "auth.rateLimited"
              : failure.kind === "network" ? "auth.verifyNetwork" : "auth.verifyUnavailable");
      } else {
        setIssue("auth.verifyUnavailable");
      }
    } finally {
      owner.busy = false;
      if (current()) setActivity(undefined);
    }
  }

  const reload = () => run("read", async (connection, current) => {
    const value = await connection.read();
    if (current()) show(value);
  });
  const loadOnOpen = useEffectEvent(reload);
  useEffect(() => {
    const controller = new AbortController();
    lane.current = { controller, busy: false };
    queueMicrotask(() => {
      if (!controller.signal.aborted) void loadOnOpen();
    });
    return () => controller.abort();
  }, []);

  function send(email: string, resend: boolean) {
    void run("send", async (connection, current) => {
      if (resend) setRemainingRecipient(undefined);
      const result = await connection.request(email, resend);
      if (!current()) return;
      if (result.status === "UNCHANGED") {
        setIssue("account.emailConnectionSame");
        return;
      }
      if (result.status === "CONNECTED") {
        onConnected();
        return;
      }
      if (result.status === "RESEND_UNAVAILABLE") {
        setIssue("auth.verifyUnavailable");
        return;
      }
      const value = await connection.read();
      if (!current()) return;
      setCode("");
      if (result.status === "CHANGED" || (result.status === "RESENT" && value.pendingEmail !== email)) {
        setRetryAt(undefined);
        show(value);
        if (!value.verifiedEmail || value.pendingEmail) setIssue("account.emailConnectionChanged");
      } else if (result.status === "RESENT" && value.pendingEmail) {
        setRetryAt(Date.now() + emailLoginOtpResendMs);
        setSnapshot(value);
        setSentAgain(true);
      } else {
        setRetryAt(Date.now() + emailLoginOtpResendMs);
        show(value);
      }
    });
  }

  function verify() {
    const pending = snapshot?.pendingEmail;
    if (!pending || !isCompleteEmailOtp(code, emailLoginOtpLength)) return;
    void run("verify", async (connection, current) => {
      const result = await connection.verify(pending, recipient, code);
      if (!current()) return;
      setCode("");
      if (result.status === "CONNECTED") onConnected();
      else if (result.recipient) {
        setRemainingRecipient(result.recipient);
        setRecipient(result.recipient);
      }
      else {
        const value = await connection.read();
        if (current()) show(value);
      }
    });
  }

  const busy = activity !== undefined;
  const close = () => { if (!lane.current?.busy) onClose(); };
  const editAddress = () => {
    setCode("");
    setIssue(undefined);
    setAddress(snapshot?.pendingEmail ?? "");
    setStage("address");
  };
  const chooseRecipient = (value: string) => {
    setIssue(undefined);
    setCode("");
    setRecipient(value);
    setStage("verify");
  };

  if (stage === "verify" && snapshot?.pendingEmail) {
    const pendingEmail = snapshot.pendingEmail;
    return <EmailVerification
      email={recipient} length={emailLoginOtpLength} code={code}
      heading={t(recipient === pendingEmail ? "account.emailConnectionVerifyNew" : "account.emailConnectionVerifyCurrent")}
      progress={remainingRecipient === recipient ? t("account.emailConnectionFirstVerified") : undefined}
      onCodeChange={(value) => { setCode(value); setIssue(undefined); }}
      onVerify={verify} onResend={() => send(pendingEmail, true)}
      onBack={() => { setCode(""); setIssue(undefined); setStage("choose"); }}
      onChangeEmail={editAddress} busy={busy} verifying={activity === "verify"}
      retryAt={retryAt} sentAgain={sentAgain}
      onRecover={issue === "auth.verifyNetwork" || issue === "auth.verifyUnavailable" ? () => void reload() : undefined}
      error={issue ? {
        title: t(issue),
        detail: issue === "auth.verifyInvalidOrExpired" ? t("auth.verifyCheckCode") : undefined,
        tone: issue === "auth.verifyInvalidOrExpired" ? "code" : "warning",
      } : undefined}
    />;
  }

  return (
    <SafeAreaProvider style={styles.page}>
      <SafeAreaView style={styles.page}>
        <SheetHeader title={t("account.emailConnectionTitle")} leadingIcon="close"
          safeTop={false} leftDisabled={busy} onLeft={close} />
        <ScrollView style={styles.page} contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <UiSection>
            {stage === "loading" ? (
              busy || !issue ? <ActivityIndicator accessibilityLabel={t("common.loading")} />
                : <UiButton label={t("common.tryAgain")} onPress={() => void reload()} />
            ) : stage === "choose" && snapshot?.pendingEmail ? (
              <>
                <UiText style={styles.detail}>{t(snapshot.currentEmail && snapshot.currentEmail !== snapshot.pendingEmail
                  ? "account.emailConnectionChooseBoth" : "account.emailConnectionChoose")}</UiText>
                <UiButton disabled={busy} label={t("account.emailConnectionNewRecipient", { email: snapshot.pendingEmail })} onPress={() => {
                  if (snapshot.pendingEmail) chooseRecipient(snapshot.pendingEmail);
                }} />
                {snapshot.currentEmail && snapshot.currentEmail !== snapshot.pendingEmail ? (
                  <UiButton disabled={busy} variant="secondary" label={t("account.emailConnectionCurrentRecipient", { email: snapshot.currentEmail })}
                    onPress={() => { if (snapshot.currentEmail) chooseRecipient(snapshot.currentEmail); }} />
                ) : null}
                <UiButton variant="text" disabled={busy} label={t("auth.verifyChangeEmail")} onPress={editAddress} />
              </>
            ) : (
              <>
                <UiText style={styles.detail}>{t("account.emailConnectionHint")}</UiText>
                <UiTextInput accessibilityLabel={t("account.emailConnectionAddress")}
                  placeholder={t("account.emailConnectionAddress")} value={address}
                  onChangeText={(value) => { setAddress(value); setIssue(undefined); }}
                  editable={!busy} inputMode="email" autoCapitalize="none" autoComplete="email" autoCorrect={false} />
                <UiButton disabled={busy || !parsedAddress.success} label={t("auth.sendCode")}
                  onPress={() => { if (parsedAddress.success) send(parsedAddress.data, false); }} />
                {snapshot?.pendingEmail ? <UiButton variant="text" disabled={busy}
                  label={t("account.emailConnectionResume")} onPress={() => { setIssue(undefined); setStage("choose"); }} /> : null}
              </>
            )}
            {issue ? <UiText accessibilityRole="alert" style={styles.detail}>{t(issue)}</UiText> : null}
            {!busy && stage === "address" && (issue === "auth.verifyNetwork" || issue === "auth.verifyUnavailable")
              ? <UiButton variant="text" label={t("contactEmail.check")} onPress={() => void reload()} /> : null}
          </UiSection>
        </ScrollView>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const createStyles = (colors: UiColors) => StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.background },
  scroll: { padding: visual.space.page, width: "100%", maxWidth: 520, alignSelf: "center" },
  detail: { ...visual.type.meta, color: colors.textSecondary },
});
