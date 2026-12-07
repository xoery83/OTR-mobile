import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet } from "react-native";
import { ApiClientError } from "@/data/api/client";
import type { AccountScope } from "@/data/auth/accountRequestContext";
import { createAccountContactEmailRepository } from "@/data/auth/accountContactEmailRepository";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { accountContactEmailCommandSchema, type AccountContactEmailCommand, type AccountContactEmailReceipt, type AccountContactEmailSnapshot } from "@/domain/auth/accountContactEmail";
import { createUuid } from "@/domain/localId";
import { UiButton, UiSection, UiText } from "@/ui/controls";
import { UiTextInput } from "@/ui/forms";
import { t } from "@/ui/locale";
import type { UiColors } from "@/ui/palette";
import { useThemedStyles } from "@/ui/theme";
import { visual } from "@/ui/visual";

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
  const [status, setStatus] = useState<Status>();
  const [busy, setBusy] = useState(true);
  const [editing, setEditing] = useState(false);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");

  async function run(input?: AccountContactEmailCommand) {
    const owner = lane.current;
    if (!owner || owner.busy) return;
    const current = () => lane.current === owner && !owner.controller.signal.aborted &&
      getAccountGeneration() === scope.generation;
    if (!current()) return;
    owner.busy = true;
    setBusy(true);
    setStatus(undefined);
    const repo = createAccountContactEmailRepository(scope, owner.controller.signal);
    try {
      const original = await repo.rememberedOperation();
      const receipt = original ? await repo.recover(original) : input ? await repo.execute(input) : null;
      const snapshot = await repo.read();
      const pending = await repo.rememberedOperation();
      if (!current()) return;
      setContact({ snapshot, original: pending });
      if (original && !receipt) setStatus("uncertain");
      if (receipt) setStatus(receipt.status);
      if (snapshot.pending || receipt?.status === "VERIFIED") {
        setEditing(false);
        setEmail("");
      }
    } catch (error) {
      if (!current()) return;
      const pending = await repo.rememberedOperation().catch(() => null);
      if (!current()) return;
      setContact((prior) => prior ? { ...prior, original: pending } : null);
      setStatus(pending ? "uncertain" : "unavailable");
      if (error instanceof ApiClientError && [404, 503].includes(error.status ?? 0))
        setContact(null);
    } finally {
      owner.busy = false;
      if (current()) {
        setBusy(false);
        setCode("");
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

  const verified = contact?.snapshot.verified;
  const pending = contact?.snapshot.pending;
  const verifiedLabel = verified ? contactLabel(verified.email) : null;
  const emailInput = accountContactEmailCommandSchema.options[0].shape.email.safeParse(email);
  const canVerify = /^\d{8}$/.test(code);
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
        <UiTextInput accessibilityLabel={t("contactEmail.code")} placeholder={t("contactEmail.code")}
          value={code} onChangeText={setCode} inputMode="numeric" autoComplete="off"
          textContentType="oneTimeCode" maxLength={8} editable={!busy} />
        <UiButton label={t("contactEmail.verify")} disabled={busy || !canVerify || Boolean(contact?.original)}
          onPress={() => void run({ kind: "VERIFY", operationId: createUuid(), challengeId: pending.challengeId, code })} />
      </> : null}
      {contact && !busy && !editing && !contact.original ? (
        <UiButton variant={verified || pending ? "text" : "primary"}
          label={t(verifiedLabel?.relay ? "contactEmail.another" : verified || pending ? "contactEmail.change" : "contactEmail.add")}
          onPress={() => setEditing(true)} />
      ) : null}
      {editing ? <>
        <UiTextInput accessibilityLabel={t("contactEmail.address")} placeholder={t("contactEmail.address")}
          value={email} onChangeText={setEmail} inputMode="email" autoCapitalize="none"
          autoComplete="email" autoCorrect={false} editable={!busy} />
        <UiButton label={t("contactEmail.send")} disabled={busy || !emailInput.success || Boolean(contact?.original)}
          onPress={() => {
            if (emailInput.success) void run({ kind: "REQUEST_VERIFICATION", operationId: createUuid(), email: emailInput.data });
          }} />
        <UiButton variant="text" label={t("account.cancel")} disabled={busy}
          onPress={() => { setEditing(false); setEmail(""); }} />
      </> : null}
      {busy ? <ActivityIndicator accessibilityLabel={t("common.loading")} /> : null}
      {feedback ? <UiText accessibilityLiveRegion="polite" style={styles.detail}>{t(`contactEmail.status.${status}`)}</UiText> : null}
      {!busy && (contact?.original || status === "unavailable" || status === "uncertain") ?
        <UiButton variant="text" label={t(status === "unavailable" ? "common.tryAgain" : "contactEmail.check")} onPress={() => void run()} /> : null}
      {contact ? <UiText style={styles.detail}>{t("contactEmail.privacy")}</UiText> : null}
    </UiSection>
  );
}

const createStyles = (colors: UiColors) =>
  StyleSheet.create({ detail: { ...visual.type.meta, color: colors.textSecondary } });
