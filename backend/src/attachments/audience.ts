import { z } from "zod";
import { coreAclSchema, coreUuid } from "../../../src/domain/trip/tripCoreV2";
import {
  applyCoreCommand,
  coreCanRead,
  type CoreActor,
  type CoreGraph,
} from "../../../src/domain/trip/tripCoreV2Mutation";
import { corePersonBindingSchema } from "../../../src/domain/trip/tripCoreV2Read";

// Membership generation belongs to the server. A person slot by itself is not a grant.
// The reader must advance the generation on departure, rejoin or rebinding.
export const fileMember = corePersonBindingSchema.extend({
  membershipGeneration: z.number().int().positive().safe(),
});
export type FileMember = z.infer<typeof fileMember>;
export type BoundPerson = Pick<FileMember, "person_id" | "membershipGeneration"> & {
  account_id: string;
  document_id: string;
  receipt_id: string;
};
export type AudienceSnapshot = {
  graph: CoreGraph;
  accessRevision: number;
  members: readonly FileMember[];
  selected: readonly BoundPerson[];
};
const visibilityRequest = z.strictObject({
  operationId: coreUuid,
  documentId: coreUuid,
  tripId: coreUuid,
  revision: z.number().int().positive().safe(),
  accessRevision: z.number().int().positive().safe(),
  acl: coreAclSchema,
});
function binding(members: readonly FileMember[], person: string) {
  const matches = members.filter((m) => m.person_id === person);
  if (matches.length !== 1) return null;
  const { person_id, account_id, active, membershipGeneration } = fileMember.parse(
    matches[0],
  );
  return active && account_id ? { person_id, account_id, membershipGeneration } : null;
}
function copy(snapshot: AudienceSnapshot, id: string) {
  const doc = snapshot.graph.trip_operational_documents.find((d) => d.id === id);
  return doc?.hidden_at === null &&
    doc.custody === "AUTHORIZED_COPY" &&
    doc.source_representation_id === null &&
    typeof doc.custody_receipt_id === "string" &&
    doc.storage_object_key === "attachment:" + doc.custody_receipt_id
    ? doc
    : null;
}
export function mayReadCopy(snapshot: AudienceSnapshot, actor: CoreActor, id: string) {
  const doc = copy(snapshot, id);
  if (!doc || !coreCanRead(snapshot.graph, actor, "DOCUMENT", doc)) return false;
  if (doc.owner_account_id === actor.accountId || doc.visibility === "GROUP") return true;
  if (doc.visibility !== "SELECTED_PERSONS" || !actor.personId) return false;
  const now = binding(snapshot.members, actor.personId);
  return (
    !!now &&
    now.account_id === actor.accountId &&
    snapshot.selected.some(
      (p) =>
        p.document_id === id &&
        p.receipt_id === doc.custody_receipt_id &&
        p.person_id === now.person_id &&
        p.account_id === now.account_id &&
        p.membershipGeneration === now.membershipGeneration,
    )
  );
}
// Run against one locked Core snapshot. Persist the returned delta, pinned members,
// receipt and invalidation together. No file bytes, owner or item authority change.
export function replaceCopyAudience(
  snapshot: AudienceSnapshot,
  actor: CoreActor,
  raw: unknown,
  now: string,
) {
  const req = visibilityRequest.parse(raw);
  const doc = copy(snapshot, req.documentId);
  if (
    !doc ||
    doc.owner_account_id !== actor.accountId ||
    !mayReadCopy(snapshot, actor, req.documentId)
  )
    throw Error("DOCUMENT_UNAVAILABLE");
  if (
    snapshot.accessRevision !== req.accessRevision ||
    !Number.isSafeInteger(snapshot.accessRevision + 1)
  )
    throw Error("ACCESS_CONFLICT");
  const selected = req.acl.people.map((id) => {
    const member = binding(snapshot.members, id);
    if (!member || member.account_id === actor.accountId)
      throw Error("MEMBER_UNAVAILABLE");
    return {
      ...member,
      document_id: req.documentId,
      receipt_id: coreUuid.parse(doc.custody_receipt_id),
    };
  });
  const target = { kind: "DOCUMENT", id: req.documentId };
  const result = applyCoreCommand(
    snapshot.graph,
    {
      contractVersion: 2,
      intentVersion: 2,
      operationId: req.operationId,
      tripId: req.tripId,
      command: "SET_OBJECT_VISIBILITY",
      target,
      baseVector: [{ ...target, revision: req.revision }],
      admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
      payload: { acl: req.acl },
    },
    actor,
    now,
  );
  return {
    ...snapshot,
    ...result,
    selected: [
      ...snapshot.selected.filter((p) => p.document_id !== req.documentId),
      ...selected,
    ],
    accessRevision: snapshot.accessRevision + 1,
  };
}
