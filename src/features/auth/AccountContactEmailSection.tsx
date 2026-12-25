import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Modal, StyleSheet } from "react-native";
import { ApiClientError } from "@/data/api/client";
import type { AccountScope } from "@/data/auth/accountRequestContext";
import { createAccountContactEmailRepository } from "@/data/auth/accountContactEmailRepository";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { accountContactEmailCommandSchema, contactEmailCodeLength, contactEmailSendCooldownMs, type AccountContactEmailCommand, type AccountContactEmailReceipt, type AccountContactEmailSnapshot } from "@/domain/auth/accountContactEmail";
import { isCompleteEmailOtp } from "@/domain/auth/emailOtp";
import { createUuid } from "@/domain/localId";
import { UiButton, UiSection, UiText } from "@/ui/controls";
import { UiTextInput } from "@/ui/forms";
import { t } from "@/ui/locale";
import type { UiColors } from "@/ui/palette";
import { useThemedStyles } from "@/ui/theme";
import { visual } from "@/ui/visual";

import { EmailVerification } from "./EmailVerification";

type View = { snapshot: AccountContactEmailSnapshot; original: string | null };
type Status = AccountContactEmailReceipt["status"] | "unavailable" | "uncertain";

function contactLabel(address: string) {
  const separator = address.lastIndexOf("@");
  const domain = address.slice(separator + 1).toLowerCase();
  const relay = domain === "privaterelay.appleid.com" || domain === "private.icloud.com";
  return { relay, text: relay ? `${address[0]}••••@${domain}` : address };
}

export function AccountContactEmailSection({ scope }: { scope: AccountScope }) {
  const styles = useThemedStyles(createStyles);
  const lane = useRef<{ controller: AbortController; busy: boolean } | null>(null);
  const [contact, setContact] = useState<View | null>(null);
  const [cachedVerified, setCachedVerified] = useState<AccountContactEmailSnapshot["verified"]>(null);
  const [status, setStatus] = useState<Status>();
  const [busy, setBusy] = useState(true);
  const [editing, setEditing] = useState(false);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [showChallenge, setShowChallenge] = useState(false);
  const [heldChallenge, setHeldChallenge] = useState<AccountContactEmailSnapshot["pending"]>(null);
  const [verifying, setVerifying] = useState(false);
  const [sentAgain, setSentAgain] = useState(false);
  const [retryAt, setRetryAt] = useState<number>();

  async function run(input?: AccountContactEmailCommand) {
    const owner = lane.current;
    if (!owner || owner.busy) return;
    const current = () => lane.current === owner && !owner.controller.signal.aborted &&
      getAccountGeneration() === scope.generation;
    if (!current()) return;
    owner.busy = true;
    setBusy(true);
    setVerifying(input?.kind === "VERIFY");
    setSentAgain(false);
    setStatus(undefined);
    const repo = createAccountContactEmailRepository(scope, owner.controller.signal);
    try {
      if (!input) {
        const cached = await repo.readCachedVerified().catch(() => null);
        if (!current()) return;
        if (cached) setCachedVerified(cached);
      }
      const original = await repo.rememberedOperation();
      const receipt = original ? await repo.recover(original) : input ? await repo.execute(input) : null;
      const snapshot = await repo.read();
      const pending = await repo.rememberedOperation();
      if (!current()) return;
      setContact({ snapshot, original: pending });
      setCachedVerified(snapshot.verified);
      if (snapshot.pending && snapshot.pending.challengeId !== heldChallenge?.challengeId) {
        setHeldChallenge(snapshot.pending);
        setCode("");
      }
      if (original && !receipt) setStatus("uncertain");
      if (receipt) setStatus(receipt.status);
      if (input?.kind === "REQUEST_VERIFICATION" && !original && receipt?.status === "SENT") {
        setCode("");
        setRetryAt(Date.parse(receipt.recordedAt) + contactEmailSendCooldownMs);
        setSentAgain(showChallenge);
      }
      if (receipt?.status === "VERIFIED" || receipt?.status === "ALREADY_VERIFIED")
        setShowChallenge(false);
      else if ((input?.kind === "REQUEST_VERIFICATION" || showChallenge) && snapshot.pending)
        setShowChallenge(true);
      if (snapshot.pending || receipt?.status === "VERIFIED") {
        setEditing(false);
        setEmail("");
      }
    } catch (error) {
      if (!current()) return;
      const pending = await repo.rememberedOperation().catch(() => null);
      if (!current()) return;
      setContact(null);
      setStatus(pending ? "uncertain" : "unavailable");
      if (error instanceof ApiClientError && (error.status === 401 || error.status === 403))
        setCachedVerified(null);
    } finally {
      owner.busy = false;
      if (current()) {
        setBusy(false);
        setVerifying(false);
      }
    }
  }

  useEffect(() => {
    const owner = { controller: new AbortController(), busy: false };
    lane.current = owner;
    void run();
    return () => owner.controller.abort();
    // The Profile screen keys this section by committed Account and generation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope.accountId, scope.generation]);

  const verified = contact ? contact.snapshot.verified : cachedVerified;
  const pending = contact?.snapshot.pending;
  const verifiedLabel = verified ? contactLabel(verified.email) : null;
  const emailInput = accountContactEmailCommandSchema.options[0].shape.email.safeParse(email);
  const canVerify = isCompleteEmailOtp(code, contactEmailCodeLength);
  const challenge = pending ?? (showChallenge ? heldChallenge : null);
  const feedback = status && status !== "SENT" && status !== "VERIFIED" && status !== "ALREADY_VERIFIED";
  return (
    <UiSection title={t("contactEmail.title")}>

      {verifiedLabel ? <>
        <UiText>{verifiedLabel.text}</UiText>
        <UiText style={styles.detail}>{t(verifiedLabel.relay ? "contactEmail.appleRelay" : "contactEmail.verified")}</UiText>
      </> : contact && !pending ? <UiText style={styles.detail}>{t("contactEmail.none")}</UiText> : null}
      {pending && !editing ? <>
        <UiText>{contactLabel(pending.email).text}</UiText>
        <UiText style={styles.detail}>{t("contactEmail.pending")}</UiText>
        <UiButton variant="secondary" label={t("auth.verifyTitle")} onPress={() => setShowChallenge(true)} />
      </> : null}
      <Modal visible={showChallenge && Boolean(challenge)} presentationStyle="fullScreen"
        animationType="slide" onRequestClose={() => { if (!busy) setShowChallenge(false); }}>
        {challenge ? (
          <EmailVerification
            close
            email={challenge.email} length={contactEmailCodeLength} code={code}
            onCodeChange={(value) => {
              setCode(value);
              if (status === "INVALID_CODE") setStatus(undefined);
            }}
            onBack={() => { setCode(""); setShowChallenge(false); }}
            onChangeEmail={() => {
              setCode("");
              setEmail(challenge.email);
              setEditing(true);
              setShowChallenge(false);
              setRetryAt(undefined);
            }}
            onVerify={() => {
              if (pending && canVerify)
                void run({ kind: "VERIFY", operationId: createUuid(), challengeId: pending.challengeId, code });
            }}
            onResend={() => void run({ kind: "REQUEST_VERIFICATION", operationId: createUuid(), email: challenge.email })}
            busy={busy}
            verifying={verifying}
            blocked={!contact || Boolean(contact.original)}
            verificationDisabled={!pending}
            onRecover={!contact || contact.original ? () => void run() : undefined}
            retryAt={retryAt}
            sentAgain={sentAgain}
            error={status === "INVALID_CODE"
              ? { tone: "code", title: t("auth.verifyIncorrect"), detail: t("auth.verifyCheckCode") }
              : status === "EXPIRED"
                ? { tone: "code", title: t("auth.verifyExpired"), detail: t("auth.verifyRequestNew") }
                : feedback
                  ? { tone: "warning", title: t(`contactEmail.status.${status}`) }
                  : undefined}
          />
        ) : null}
      </Modal>
      {contact && !busy && !editing && !contact.original ? (
        <UiButton variant={verified || pending ? "text" : "primary"}
          label={t(verifiedLabel?.relay ? "contactEmail.another" : verified || pending ? "contactEmail.change" : "contactEmail.add")}
          onPress={() => setEditing(true)} />
      ) : null}
      {editing ? <>
        <UiTextInput accessibilityLabel={t("contactEmail.address")} placeholder={t("contactEmail.address")}
          value={email} onChangeText={setEmail} inputMode="email" autoCapitalize="none"
          autoComplete="email" autoCorrect={false} editable={!busy} />
        <UiButton label={t("contactEmail.send")} disabled={busy || !contact || !emailInput.success || Boolean(contact.original)}
          onPress={() => {
            if (emailInput.success) void run({ kind: "REQUEST_VERIFICATION", operationId: createUuid(), email: emailInput.data });
          }} />
        <UiButton variant="text" label={t("account.cancel")} disabled={busy}
          onPress={() => { setEditing(false); setEmail(""); }} />
      </> : null}
      {busy ? <ActivityIndicator accessibilityLabel={t("common.loading")} /> : null}
      {feedback && !showChallenge ? <UiText accessibilityLiveRegion="polite" style={styles.detail}>{t(verified && !contact && status === "unavailable" ? "contactEmail.cached" : `contactEmail.status.${status}`)}</UiText> : null}
      {!busy && (contact?.original || status === "unavailable" || status === "uncertain") ?
        <UiButton variant="text" label={t(status === "unavailable" ? "common.tryAgain" : "contactEmail.check")} onPress={() => void run()} /> : null}
      {contact || verified ? <UiText style={styles.detail}>{t("contactEmail.privacy")}</UiText> : null}
    </UiSection>
  );
}

const createStyles = (colors: UiColors) =>
  StyleSheet.create({ detail: { ...visual.type.meta, color: colors.textSecondary } });
