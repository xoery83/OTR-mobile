import { useCallback, useRef, useState } from "react";
import { useFocusEffect } from "expo-router";
import { createURL } from "expo-linking";
import { Platform, Share } from "react-native";
import type { z } from "zod";
import { readNativeDirectedInvitePorts } from "@/data/auth/authRepository";
import { assertAccountRequestContext, captureAccountRequestContext } from "@/data/auth/accountRequestContext";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import type { directedOutgoingInvitationsSchema } from "@/domain/auth/directedInviteReadContracts";
import { createUuid } from "@/domain/localId";
import { publishObservedOutgoingPersonInvitations } from "./outgoingPersonInvitationProjection";

type Snapshot = z.infer<typeof directedOutgoingInvitationsSchema>;
export type OutgoingPersonInvite = Snapshot["invitations"][number];
type InviteIdentity = Pick<OutgoingPersonInvite, "personId" | "inviteId">;

export function useOutgoingPersonInvitations(tripId?: string) {
  const generation = getAccountGeneration();
  const [entry, setEntry] = useState<{ generation: number; tripId: string; snapshot?: Snapshot; cancellation?: InviteIdentity }>();
  const ticket = useRef(0);
  const refresh = useCallback(async () => {
    if (!tripId) return;
    const request = ++ticket.current;
    try {
      const { account, reader, attempts } = await readNativeDirectedInvitePorts();
      const scope = await captureAccountRequestContext(tripId, account);
      if (scope.generation !== generation || ticket.current !== request) return;
      const [snapshot, original] = await Promise.all([
        reader.outgoing(scope).catch(() => undefined),
        attempts.read(scope).catch(() => undefined),
      ]);
      const cancellation = original?.original.kind === "REVOKE_UNCLAIMED_INVITE"
        ? { personId: original.original.personId, inviteId: original.original.inviteId } : undefined;
      if (generation === getAccountGeneration() && ticket.current === request) {
        publishObservedOutgoingPersonInvitations(scope, snapshot?.invitations);
        setEntry({ generation, tripId, snapshot, cancellation });
      }
    } catch {
      if (generation === getAccountGeneration() && ticket.current === request)
        setEntry(undefined);
    }
  }, [generation, tripId]);

  useFocusEffect(useCallback(() => {
    void refresh();
    return () => { ticket.current++; };
  }, [refresh]));

  const active = entry?.generation === generation && entry.tripId === tripId ? entry : undefined;
  return { invites: active?.snapshot?.invitations, cancellation: active?.cancellation, refresh };
}

export function accountBoundPersonInvitationUrl(tripId: string, inviteId: string) {
  return createURL("trip-invitations/request", { queryParams: { tripId, inviteId } });
}

export async function executeOutgoingPersonInvitation(
  tripId: string,
  target: InviteIdentity,
  action: "SHARE" | "CANCEL",
  isCurrent: () => boolean,
  shareMessage?: string,
) {
  const { account, reader, attempts } = await readNativeDirectedInvitePorts();
  const scope = await captureAccountRequestContext(tripId, account);
  async function guard() {
    await assertAccountRequestContext(scope, account);
    if (!isCurrent()) throw Error("PEOPLE_INVITE_PANEL_CHANGED");
  }
  await guard();
  if (action === "CANCEL") {
    const original = await attempts.read(scope);
    await guard();
    if (original) {
      if (original.original.kind !== "REVOKE_UNCLAIMED_INVITE" ||
          original.original.inviteId !== target.inviteId || original.original.personId !== target.personId)
        throw Error("MEMBER_CLAIM_RECOVER_ORIGINAL_REQUIRED");
      const outcome = original.outcome ?? (original.rejection ? null : await attempts.recover(scope));
      await guard();
      if (original.rejection) {
        await attempts.clearResolved(scope, original.original.operationId);
        throw Error("PEOPLE_INVITE_CANCEL_REJECTED");
      }
      if (outcome?.status !== "INVITE_REVOKED" || outcome.inviteId !== target.inviteId ||
          outcome.personId !== target.personId) throw Error("PEOPLE_INVITE_CANCEL_UNCONFIRMED");
      await attempts.clearResolved(scope, original.original.operationId);
      publishObservedOutgoingPersonInvitations(scope, undefined);
      return;
    }
  }
  const snapshot = await reader.outgoing(scope);
  const current = snapshot.invitations.find(invite =>
    invite.inviteId === target.inviteId && invite.personId === target.personId,
  );
  await guard();
  if (!current || current.status !== "PENDING" ||
      (action === "CANCEL" && !current.canCancel))
    throw Error("PEOPLE_INVITE_NO_LONGER_PENDING");
  if (action === "SHARE") {
    publishObservedOutgoingPersonInvitations(scope, snapshot.invitations);
    // The recipient route performs its own signed-in, exact-account invitation lookup.
    // This link carries references only, with no claim token or membership grant.
    const url = accountBoundPersonInvitationUrl(tripId, current.inviteId);
    const message = shareMessage ? `${shareMessage}
${url}` : url;
    await Share.share(Platform.OS === "ios" ? { url, message: shareMessage } : { message });
    return;
  }
  const operationId = createUuid();
  const outcome = await attempts.executeOnce(scope, { kind: "REVOKE_UNCLAIMED_INVITE",
    operationId, tripId, personId: current.personId, inviteId: current.inviteId });
  await guard();
  if (outcome.status !== "INVITE_REVOKED" || outcome.personId !== current.personId ||
      outcome.inviteId !== current.inviteId)
    throw Error("PEOPLE_INVITE_CANCEL_UNCONFIRMED");
  await attempts.clearResolved(scope, operationId);
  publishObservedOutgoingPersonInvitations(scope, undefined);
}
