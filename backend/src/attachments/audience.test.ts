import { createHash, randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import {
  emptyCoreGraph,
  type CoreActor,
} from "../../../src/domain/trip/tripCoreV2Mutation";
import { coreActorReadRecords } from "../tripCoreV2Collection";
import { createTripDocumentOriginalRead } from "../tripDocumentOriginalRead";
import { tripDocumentOriginalBoundary } from "../tripDocumentOriginalHttp";
import { hotelPdf } from "./hotelFixture.testHelper";
import { mayReadCopy, replaceCopyAudience, type AudienceSnapshot } from "./audience";

function fixture() {
  const tripId = randomUUID(),
    id = randomUUID(),
    receipt = randomUUID(),
    now = "2026-12-26T00:00:00Z";
  const graph = emptyCoreGraph();
  const bytes = hotelPdf(),
    sha256 = createHash("sha256").update(bytes).digest("hex");
  const members = Array.from({ length: 5 }, () => ({
    person_id: randomUUID(),
    account_id: randomUUID(),
    active: true,
    participating: true,
    membershipGeneration: 1,
  }));
  const [a, b, c, d, e] = members.map((m, i) => ({
    accountId: m.account_id,
    tripId: i === 4 ? randomUUID() : tripId,
    active: true,
    canManageShared: i === 0,
    personId: m.person_id,
    personIds: members.slice(0, 4).map((p) => p.person_id),
  }));
  graph.trip_operational_documents.push({
    id,
    trip_id: tripId,
    revision: 1,
    owner_account_id: b.accountId,
    visibility: "PRIVATE",
    hidden_at: null,
    created_at: now,
    updated_at: now,
    field_state: {},
    title: "Synthetic Hotel.pdf",
    media_type: "application/pdf",
    byte_size: bytes.length,
    sha256,
    custody: "AUTHORIZED_COPY",
    source_representation_id: null,
    storage_object_key: "attachment:" + receipt,
    content_version: 1,
    custody_receipt_id: receipt,
    ticket_face_index: null,
    qr_region: null,
  });
  let snapshot: AudienceSnapshot = {
    graph,
    accessRevision: 1,
    members: members.slice(0, 4),
    selected: [],
  };
  const set = (
    visibility: string,
    people: string[] = [],
    actor: CoreActor = b,
    revision = snapshot.graph.trip_operational_documents[0].revision,
  ) => {
    snapshot = replaceCopyAudience(
      snapshot,
      actor,
      {
        tripId,
        documentId: id,
        operationId: randomUUID(),
        revision,
        accessRevision: snapshot.accessRevision,
        acl: { visibility, people },
      },
      now,
    );
  };
  const visible = (actor: CoreActor) =>
    coreActorReadRecords(
      snapshot.graph,
      actor,
      mayReadCopy(snapshot, actor, id) ? [id] : [],
    );
  const get = async (actor: CoreActor, interrupt?: () => void) => {
    const retained = () => ({
      actorAccountId: actor.accountId,
      tripId,
      documentId: id,
      custodyReceiptId: receipt,
      contentVersion: 1,
      sha256,
      byteSize: bytes.length,
      custody: "AUTHORIZED_COPY" as const,
      state: "BOUND" as const,
      right: "CURRENT_COPY_GRANT" as const,
      generation: String(snapshot.accessRevision),
    });
    const reader = createTripDocumentOriginalRead({
      currentAccess: async () => ({
        graph: snapshot.graph,
        actor,
        accessRevision: snapshot.accessRevision,
      }),
      currentRetention: async () =>
        mayReadCopy(snapshot, actor, id) ? retained() : null,
      readRetained: async () => {
        const result = { ...retained(), bytes };
        interrupt?.();
        return result;
      },
    });
    return tripDocumentOriginalBoundary(
      new Request(
        "https://synthetic.invalid/v2/trips/" + tripId + "/documents/" + id + "/original",
        { headers: { "If-Match": '"' + sha256 + '"', "X-OTR-Content-Version": "1" } },
      ),
      actor.accountId,
      async () => true,
      reader,
    );
  };
  return { a, b, c, d, e, get, visible, set, members, bytes };
}
it("D28–D30 restricts the directory and original independently and replaces selected members", async () => {
  const { a, b, c, d, e, visible, set, get, bytes } = fixture();
  for (const actor of [a, c, d, e]) {
    expect(visible(actor)).toEqual([]);
    expect((await get(actor)).status).toBe(404);
  }
  expect(Buffer.from(await (await get(b)).arrayBuffer())).toEqual(bytes);
  set("SELECTED_PERSONS", [c.personId]);
  expect((await get(c)).status).toBe(200);
  expect(visible(a)).toEqual([]);
  expect(() => set("GROUP", [], a)).toThrow();
  expect(() => set("GROUP", [], c)).toThrow();
  set("SELECTED_PERSONS", [d.personId]);
  expect((await get(c)).status).toBe(404);
  expect(visible(c)).toEqual([]);
  expect((await get(d)).status).toBe(200);
  expect(() => set("PRIVATE", [], b, 1)).toThrow("REVISION_CONFLICT");
  set("GROUP");
  expect((await get({ ...d, active: false })).status).toBe(404);
  expect((await get(d)).status).toBe(200);
  expect((await get(e)).status).toBe(404);
});
it("D31–D32 denies late delivery, replaced person bindings and rejoin under the same account", async () => {
  const { c, d, visible, set, get, members } = fixture();
  set("SELECTED_PERSONS", [c.personId]);
  expect((await get(c, () => set("PRIVATE"))).status).toBe(404);
  set("SELECTED_PERSONS", [c.personId]);
  members[2].active = false;
  expect(visible(c)).toEqual([]);
  expect(() => set("SELECTED_PERSONS", [c.personId])).toThrow("MEMBER_UNAVAILABLE");
  members[2].active = true;
  members[2].account_id = d.accountId;
  members[2].membershipGeneration++;
  expect((await get({ ...d, personId: c.personId })).status).toBe(404);
  members[2].account_id = c.accountId;
  members[2].membershipGeneration++;
  expect((await get(c)).status).toBe(404);
  set("SELECTED_PERSONS", [c.personId]);
  expect((await get(c)).status).toBe(200);
});
