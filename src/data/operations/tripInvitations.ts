import { getAccountGeneration, subscribeAccountGeneration } from "@/data/auth/accountGeneration";
import { assertAccountRequestContext, captureAccountScope } from "@/data/auth/accountRequestContext";
import { readNativeDirectedInvitePorts, requireAdoptedUserId } from "@/data/auth/authRepository";
import { hasOpenDirectedAccountAcceptance, type IncomingInvitationReference } from "@/data/repositories/incomingInvitationSelection";

type Snapshot = {
  generation: number;
  pending: readonly IncomingInvitationReference[];
  continuation?: IncomingInvitationReference;
  phase: "loading" | "ready" | "unavailable";
};
let snapshot: Snapshot | null = null;
let inFlight: { generation: number; promise: Promise<void> } | null = null;
const listeners = new Set<() => void>();
function publish(value: Snapshot | null) {
  snapshot = value;
  for (const listener of listeners) listener();
}
export function subscribeTripInvitations(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export const readTripInvitations = () => snapshot?.generation === getAccountGeneration() ? snapshot : null;

subscribeAccountGeneration(() => {
  inFlight = null;
  publish(null);
});

export function refreshTripInvitations() {
  const generation = getAccountGeneration();
  if (inFlight?.generation === generation) return inFlight.promise;
  if (!readTripInvitations()) publish({ generation, pending: [], phase: "loading" });
  let continuation: IncomingInvitationReference | undefined;
  const promise = Promise.resolve().then(async () => {
    const scope = await captureAccountScope(requireAdoptedUserId);
    if (scope.generation !== generation) return;
    const { reader, attempts, resolutionReader, selection } = await readNativeDirectedInvitePorts();
    const selected = await selection.read(scope).catch(() => null);
    if (selected) {
      const original = await attempts.readResolution({ ...scope, tripId: selected.tripId }).catch(() => null);
      await assertAccountRequestContext(scope, requireAdoptedUserId);
      if (hasOpenDirectedAccountAcceptance(original, selected.inviteId)) {
        continuation = selected;
        if (inFlight?.promise === promise && readTripInvitations()?.phase === "loading")
          publish({ generation, pending: [], phase: "loading", continuation });
      }
    }
    const result = await reader.incoming(scope);
    // The issuer keeps the invitation open during review. Recheck known original submissions.
    const requestsByTrip = new Map<string, ReadonlyMap<string, string> | undefined>();
    const pending: IncomingInvitationReference[] = [];
    for (const invitation of result.invitations) {
      const context = { ...scope, tripId: invitation.tripId };
      if (!requestsByTrip.has(invitation.tripId)) {
        requestsByTrip.set(invitation.tripId,
          await attempts.readSubmittedInvitationRequests(context).catch(() => undefined));
      }
      const requestId = requestsByTrip.get(invitation.tripId)?.get(invitation.inviteId);
      const view = requestId
        ? await resolutionReader.readView(context, requestId).catch(() => null)
        : null;
      if (view?.snapshot.state !== "PENDING_REVIEW" && view?.snapshot.state !== "AWAITING_CONSENT")
        pending.push(invitation);
    }
    await assertAccountRequestContext(scope, requireAdoptedUserId);
    if (inFlight?.promise === promise)
      publish({ generation, pending, phase: "ready", ...(continuation ? { continuation } : {}) });
  }).catch(() => {
    if (inFlight?.promise === promise)
      publish({ generation, pending: [], phase: "unavailable", ...(continuation ? { continuation } : {}) });
  }).finally(() => {
    if (inFlight?.promise === promise) inFlight = null;
  });
  inFlight = { generation, promise };
  return promise;
}

// An old read can predate the committed Claim. Discard it and fetch again.
export function refreshTripInvitationsAfterClaim(generation: number) {
  if (generation !== getAccountGeneration()) return;
  inFlight = null;
  publish(null);
  void refreshTripInvitations();
}
