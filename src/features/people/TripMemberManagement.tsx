import { useEffect, useRef, useState } from "react";
import { Alert } from "react-native";
import { SheetActionOverlay } from "@/components/SheetActionOverlay";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { captureAccountRequestContext } from "@/data/auth/accountRequestContext";
import { readNativeDirectedInvitePorts } from "@/data/auth/authRepository";
import { invalidateTripFromCloud } from "@/data/sync/tripDownstreamCoordinator";
import { createUuid } from "@/domain/localId";
import { UiButton, UiText } from "@/ui/controls";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";

type Member = { personId: string; displayName: string };
type MemberAccess = Awaited<ReturnType<typeof readNativeDirectedInvitePorts>>["memberAccess"];
type Actions = Awaited<ReturnType<MemberAccess["readActions"]>>;
type Action = Parameters<NonNullable<Actions>["execute"]>[1];

export function TripMemberManagement({ tripId, person, isCurrent, onClose }: {
  tripId: string;
  person: Member | null;
  isCurrent(): boolean;
  onClose(): void;
}) {
  useUiLocale();
  const [generation] = useState(getAccountGeneration);
  const active = useRef(false);
  const running = useRef(false);
  const [actions, setActions] = useState<Actions | undefined>(undefined);
  const [pending, setPending] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ awaitingReceipt: boolean } | null>(null);
  const current = () => active.current && generation === getAccountGeneration() && isCurrent();
  async function portsAndContext() {
    const { account, memberAccess } = await readNativeDirectedInvitePorts();
    const context = await captureAccountRequestContext(tripId, account);
    if (!current() || context.generation !== generation) throw Error("MEMBER_MANAGEMENT_SCOPE_CHANGED");
    return { memberAccess, context };
  }
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  useEffect(() => {
    let listening = true;
    void (async () => {
      try {
        const { memberAccess, context } = await portsAndContext();
        const original = await memberAccess.hasPending(context);
        if (!listening || !current()) return;
        setPending(original);
        if (!original && person) {
          const allowed = await memberAccess.readActions(context, person.personId);
          if (listening && current()) setActions(allowed);
        }
      } catch {
        if (listening && current() && person) setActions(null);
      }
    })();
    return () => { listening = false; };
    // Only a new target opens a new qualification read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [person?.personId]);

  function permitted(action: Action) {
    if (action === "REMOVE") return actions?.canRemove;
    if (action === "APPOINT_ORGANIZER") return actions?.canAppointOrganizer;
    return actions?.canDemoteOrganizer;
  }
  async function change(action?: Action) {
    if (running.current || !current() || (action && (!person || pending || !permitted(action)))) return;
    running.current = true;
    setBusy(true);
    setMessage(null);
    try {
      const { memberAccess, context } = await portsAndContext();
      const receipt = action && actions
        ? await actions.execute(createUuid(), action)
        : await memberAccess.recover(context);
      if (!current()) return;
      if (!receipt) {
        setPending(true);
        setMessage({ awaitingReceipt: true });
        return;
      }
      const accepted = receipt.outcome === "APPLIED" || receipt.outcome === "NO_CHANGE";
      if (accepted) await invalidateTripFromCloud(context);
      await memberAccess.archive(context, receipt.operationId);
      if (!current()) return;
      setPending(false);
      if (accepted) onClose();
      else {
        setActions(null);
        setMessage({ awaitingReceipt: false });
      }
    } catch {
      if (!current()) return;
      try {
        const { memberAccess, context } = await portsAndContext();
        const original = await memberAccess.hasPending(context);
        if (current()) setPending(original);
      } catch {
        // A failed checkpoint read does not authorize another write.
        if (current()) setActions(null);
      }
      if (current()) {
        setActions(null);
        setMessage({ awaitingReceipt: false });
      }
    } finally {
      running.current = false;
      if (current()) setBusy(false);
    }
  }
  if (generation !== getAccountGeneration()) return null;
  const notice = message?.awaitingReceipt ? t("people.checkingMemberChange") : t("people.managementFailed");
  const recovery = pending ? (
    <UiButton variant="secondary" label={t("people.checkMemberChange")}
      disabled={busy} onPress={() => void change()} />
  ) : null;
  if (!person) return recovery ? <>
    {message ? <UiText accessibilityRole="alert">{notice}</UiText> : null}
    {recovery}
  </> : null;
  return (
    <SheetActionOverlay title={t("people.manageMember")} busy={busy} onClose={onClose}>
      <UiText>{person.displayName}</UiText>
      {message ? <UiText accessibilityRole="alert">{notice}</UiText> : null}
      {recovery}
      {!pending && actions === undefined ? <UiText>{t("common.loading")}</UiText> : null}
      {!pending && actions === null && !message ? <UiText>{t("people.managementUnavailable")}</UiText> : null}
      {!pending && actions?.canAppointOrganizer ? (
        <UiButton label={t("people.appointOrganizer")} disabled={busy}
          onPress={() => void change("APPOINT_ORGANIZER")} />
      ) : null}
      {!pending && actions?.canDemoteOrganizer ? (
        <UiButton variant="secondary" label={t("people.demoteOrganizer")} disabled={busy}
          onPress={() => void change("DEMOTE_ORGANIZER")} />
      ) : null}
      {!pending && actions?.canRemove ? (
        <UiButton variant="destructive" label={t("people.removeMember")} disabled={busy}
          onPress={() => Alert.alert(t("people.removeMember"), t("people.removeMemberHelp", { name: person.displayName }), [
            { text: t("common.cancel"), style: "cancel" },
            { text: t("people.removeMember"), style: "destructive", onPress: () => void change("REMOVE") },
          ])} />
      ) : null}
    </SheetActionOverlay>
  );
}
