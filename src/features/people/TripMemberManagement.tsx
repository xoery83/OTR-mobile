import { useEffect, useRef, useState, type ComponentType } from "react";
import { Alert } from "react-native";
import { ActionSheetRow, PersonActionSheet, type PersonActionSheetProps } from "./PersonActionSheet";
import type { PersonPresentation } from "./PersonRow";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { captureAccountRequestContext } from "@/data/auth/accountRequestContext";
import { readNativeDirectedInvitePorts } from "@/data/auth/authRepository";
import { createUuid } from "@/domain/localId";
import { UiText } from "@/ui/controls";
import { UiTextInput } from "@/ui/forms";
import { readPersonManagementContext, savePersonManagement,
  type LocalTripPersonManagementContext } from "@/data/repositories/tripPersonManagementRepository";
import { formatUiDate, t } from "@/ui/locale";
import { executeOutgoingPersonInvitation, type OutgoingPersonInvite } from "./useOutgoingPersonInvitations";
import { useUiLocale } from "@/ui/useUiLocale";
import { useUiTheme } from "@/ui/theme";


type MemberAccess = Awaited<ReturnType<typeof readNativeDirectedInvitePorts>>["memberAccess"];
type Actions = Awaited<ReturnType<MemberAccess["readActions"]>>;
type Action = Parameters<NonNullable<Actions>["execute"]>[1];

function invitationDetail(invite: OutgoingPersonInvite) {
  // ui-foundation-exception: string -- Intl.DateTimeFormat field widths.
  return formatUiDate(new Date(invite.expiresAt), { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" });
}

export function TripMemberManagement({ tripId, person, isCurrent, onClose, canManageLinkedMembers, canEditUnlinked, onPeopleChanged, outgoing, cancellation, refreshInvitations, onInvite, Surface = PersonActionSheet }: {
  tripId: string;
  person: PersonPresentation | null;
  canManageLinkedMembers?: boolean;
  canEditUnlinked?: boolean;
  onPeopleChanged?(): void;
  outgoing?: OutgoingPersonInvite[];
  cancellation?: Pick<OutgoingPersonInvite, "inviteId" | "personId">;
  refreshInvitations?(): Promise<void>;
  onInvite?(): void;
  isCurrent(): boolean;
  onClose(): void;
  Surface?: ComponentType<PersonActionSheetProps>;
}) {
  useUiLocale();
  const { textSecondary } = useUiTheme();
  const noticeStyle = { color: textSecondary };
  const [generation] = useState(getAccountGeneration);
  const active = useRef(false);
  const running = useRef(false);
  const [actions, setActions] = useState<Actions | undefined>(undefined);
  const [pending, setPending] = useState(false);
  const [busy, setBusy] = useState(false);
  const [editor, setEditor] = useState<string | null>(null);
  const [personChangeFailed, setPersonChangeFailed] = useState(false);
  const [personManagement, setPersonManagement] = useState<LocalTripPersonManagementContext | null>(null);
  const [message, setMessage] = useState<{ awaitingReceipt: boolean } | null>(null);
  const linked = Boolean(person?.connection === "CONNECTED" && !person.localState && !person.isCurrentActor && canManageLinkedMembers);
  const unlinked = Boolean(person?.connection === "NOT_CONNECTED" && !person.localState &&
    !person.isCurrentActor && canEditUnlinked);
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
    if (person && !linked) return;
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
  }, [person?.personId, linked]);

  useEffect(() => {
    if (!unlinked || !person) return;
    let listening = true;
    void readPersonManagementContext(tripId, person.personId)
      .then(value => { if (listening && current()) setPersonManagement(value); })
      .catch(() => undefined);
    return () => { listening = false; };
    // This action sheet is keyed by the owning scope and selected person.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unlinked, person?.personId, tripId]);

  async function savePerson(input: { command: "RENAME"; displayName: string } | { command: "REMOVE" }) {
    if (running.current || !current() || !unlinked || !personManagement ||
        (input.command === "REMOVE" && !personManagement.canRemove)) return;
    running.current = true;
    setBusy(true);
    setPersonChangeFailed(false);
    try {
      await savePersonManagement(personManagement, input);
      if (!current()) return;
      onPeopleChanged?.();
      onClose();
    } catch {
      if (current()) setPersonChangeFailed(true);
    } finally {
      running.current = false;
      if (current()) setBusy(false);
    }
  }

  async function changeInvitation(target: Pick<OutgoingPersonInvite, "inviteId" | "personId">,
    action: "SHARE" | "CANCEL") {
    if (running.current || !current() || target.personId !== person?.personId) return;
    running.current = true;
    setBusy(true);
    setPersonChangeFailed(false);
    try {
      await executeOutgoingPersonInvitation(tripId, target, action, current);
      if (!current()) return;
      if (action === "CANCEL") {
        await refreshInvitations?.();
        if (current()) onClose();
      }
    } catch {
      if (current()) {
        setPersonChangeFailed(true);
        if (action === "CANCEL") void refreshInvitations?.();
      }
    } finally {
      running.current = false;
      if (current()) setBusy(false);
    }
  }

  function permitted(action: Action) {
    if (action === "REMOVE") return actions?.canRemove;
    if (action === "APPOINT_ORGANIZER") return actions?.canAppointOrganizer;
    return actions?.canDemoteOrganizer;
  }
  async function change(action?: Action) {
    if (running.current || !current() || (action && (!person || !linked || pending || !permitted(action)))) return;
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
      if (accepted) await memberAccess.invalidateTrip(context);
      await memberAccess.archive(context, receipt.operationId);
      if (!current()) return;
      setPending(false);
      if (accepted) {
        onPeopleChanged?.();
        onClose();
      }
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
    <ActionSheetRow icon="arrow.clockwise" label={t("people.checkMemberChange")}
      disabled={busy} onPress={() => void change()} />
  ) : null;
  if (!person) return recovery ? <>
    {message ? <UiText accessibilityRole="alert" style={noticeStyle}>{notice}</UiText> : null}
    {recovery}
  </> : null;
  const invitations = !person.isCurrentActor && !person.localState && person.connection === "NOT_CONNECTED"
    ? (outgoing ?? []).filter(invite => invite.status === "PENDING") : [];
  const actionsByInvite = invitations.map(invite => ({
    invite, detail: invitations.length > 1 ? invitationDetail(invite) : undefined,
  }));
  const identifiableInvites = actionsByInvite.filter(item =>
    actionsByInvite.every(other => other === item || other.detail !== item.detail));
  return (
    <Surface person={person} busy={busy} isBusy={() => running.current} onClose={onClose}>
      {personChangeFailed ? <UiText accessibilityRole="alert" style={noticeStyle}>{t("people.personChangeFailed")}</UiText> : null}
      {editor !== null ? <>
        <UiTextInput value={editor} onChangeText={setEditor} maxLength={256} editable={!busy}
          accessibilityLabel={t("people.editPerson")} autoFocus />
        <ActionSheetRow icon="checkmark" label={t("ui.save")}
          disabled={busy || !editor.trim() || editor.trim() === personManagement?.displayName}
          onPress={() => void savePerson({ command: "RENAME", displayName: editor.trim() })} />
        <ActionSheetRow icon="xmark" label={t("common.cancel")} disabled={busy}
          onPress={() => { setEditor(null); setPersonChangeFailed(false); }} />
      </> : <>
      {onInvite && !person.isCurrentActor && !person.localState && person.connection === "NOT_CONNECTED" &&
          !invitations.length ? (
        <ActionSheetRow icon="person.badge.plus"
          label={t(person.invitation === "EXPIRED" ? "people.inviteAgain" : "people.inviteToTrip")} disabled={busy}
          onPress={() => { if (!running.current && current()) onInvite(); }} />
      ) : null}
      {identifiableInvites.map(({ invite, detail }) => (
        <ActionSheetRow key={invite.inviteId} icon="square.and.arrow.up"
          label={t("people.shareInvitation")} detail={detail} disabled={busy}
          onPress={() => void changeInvitation(invite, "SHARE")} />
      ))}
      {identifiableInvites.length < invitations.length ? (
        <UiText style={noticeStyle}>{t("people.matchingInvitations")}</UiText>
      ) : null}
      {message ? <UiText accessibilityRole="alert" style={noticeStyle}>{notice}</UiText> : null}
      {recovery}
      {linked && !pending && actions === undefined ? <UiText style={noticeStyle}>{t("common.loading")}</UiText> : null}
      {linked && !pending && actions === null && !message ? <UiText style={noticeStyle}>{t("people.managementUnavailable")}</UiText> : null}
      {linked && !pending && actions?.canAppointOrganizer ? (
        <ActionSheetRow icon="checkmark.shield" label={t("people.appointOrganizer")} disabled={busy}
          onPress={() => void change("APPOINT_ORGANIZER")} />
      ) : null}
      {linked && !pending && actions?.canDemoteOrganizer ? (
        <ActionSheetRow icon="person" label={t("people.demoteOrganizer")} disabled={busy}
          onPress={() => void change("DEMOTE_ORGANIZER")} />
      ) : null}
      {unlinked && personManagement ? (
        <ActionSheetRow icon="pencil" label={t("people.editPerson")} disabled={busy}
          onPress={() => { if (current()) setEditor(personManagement.displayName); }} />
      ) : null}
      {unlinked && personManagement?.canRemove ? (
        <ActionSheetRow icon="trash" destructive label={t("people.deletePerson")} disabled={busy}
          onPress={() => Alert.alert(t("people.deletePerson"), t(invitations.length ? "people.deletePersonWithInviteHelp" : "people.deletePersonHelp", {
            name: person.displayName || t("common.traveller"),
          }), [
            { text: t("common.cancel"), style: "cancel" },
            { text: t("people.deletePerson"), style: "destructive", onPress: () => void savePerson({ command: "REMOVE" }) },
          ])} />
      ) : null}
      {unlinked && personManagement && !personManagement.canRemove ? (
        <UiText style={noticeStyle}>{t("people.personRemovalProtected")}</UiText>
      ) : null}
      {cancellation ? (
        <ActionSheetRow icon="arrow.clockwise" label={t("people.checkInvitationChange")} disabled={busy}
          onPress={() => void changeInvitation(cancellation, "CANCEL")} />
      ) : identifiableInvites.filter(({ invite }) => invite.canCancel).map(({ invite, detail }) => (
        <ActionSheetRow key={invite.inviteId} icon="xmark.circle" destructive
          label={t("people.cancelInvitation")} disabled={busy}
          detail={detail}
          onPress={() => void changeInvitation(invite, "CANCEL")} />
      ))}
      {linked && !pending && actions?.canRemove ? (
        <ActionSheetRow icon="person.badge.minus" destructive label={t("people.removeMember")} disabled={busy}
          onPress={() => Alert.alert(t("people.removeMember"), t("people.removeMemberHelp", {
            name: person.displayName || t("common.traveller"),
          }), [
            { text: t("common.cancel"), style: "cancel" },
            { text: t("people.removeMember"), style: "destructive", onPress: () => void change("REMOVE") },
          ])} />
      ) : null}
      </>}
    </Surface>
  );
}
