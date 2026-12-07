import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";
import { createClaimMembershipPgFixture } from "./__fixtures__/tripClaimMembershipPg";
import { composeDirectedInviteReader } from "./tripDirectedInviteReadPg";
import { executeMemberClaim } from "./tripMemberClaimAuthority";
import { createTripMemberClaimPgPort } from "./tripMemberClaimPg";
import { recoverMemberClaimReceipt } from "./tripMemberClaimRecovery";

const modulePath = process.env.OTR_R03_PGLITE_MODULE;
const parentPath = process.env.OTR_R03_MEMBER_SQL;
const file = (path: string) => readFile(new URL(`../../${path}`, import.meta.url), "utf8");

it.skipIf(!modulePath || !parentPath)("filters eligible recipients and preserves the exact Owner-only cancellation", async () => {
  const f = await createClaimMembershipPgFixture(modulePath!, parentPath!);
  const { db, admin, owner, founder, traveler, trip, elsewhere, connection } = f;
  const [person, firstRecipient, secondRecipient, sameName, unrelatedTrip] = Array.from({ length: 5 }, randomUUID);
  const outgoing = composeDirectedInviteReader(connection, { enabled: true })!;
  const memberClaim = createTripMemberClaimPgPort(connection, { mode: "DIRECTED_MANAGEMENT" });
  const currentAccess = async () => {
    await admin();
    return (await db.query<{ access_revision: number }>(
      "SELECT access_revision FROM public.trip_core_read_state WHERE trip_id=$1", [trip],
    )).rows[0].access_revision;
  };
  const appoint = async (enabled: boolean) => {
    const command = f.makeCommand(enabled, await currentAccess());
    await f.gateway();
    await f.execute(owner, command);
  };
  const catalog = async () => {
    await admin();
    return (await db.query<{ oid: number; owner: number; hash: string; acl: string; definer: boolean }>(`SELECT
      oid, proowner AS owner, proacl::text AS acl, prosecdef AS definer,
      encode(sha256(convert_to(pg_get_functiondef(oid),'UTF8')),'hex') AS hash
      FROM pg_proc WHERE oid='public.trip_directed_invite_read(text,uuid,uuid)'::regprocedure`)).rows[0];
  };

  try {
    await f.applyAuthRoles();
    await admin();
    await db.exec("SET otr.auth.directed_issue_fixture='DISPOSABLE'");
    await db.exec(await file("docs/ops/r03-trip-authority-20261129/directed-issue.local.sql"));
    await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
      INSERT INTO auth.users(id) VALUES ('${firstRecipient}'),('${secondRecipient}'),('${sameName}');
      INSERT INTO public.trips(id,created_by) VALUES ('${unrelatedTrip}','${sameName}');
      INSERT INTO public.journey_members(id,trip_id,user_id,display_name,role,status)
        VALUES (gen_random_uuid(),'${unrelatedTrip}','${sameName}','Selected traveler','owner','linked');
      INSERT INTO public.journey_members(id,trip_id,display_name,role,status)
          VALUES ('${person}','${trip}','Selected traveler','group_member','unlinked');
      INSERT INTO public.journey_members(id,trip_id,user_id,role,status)
          VALUES (gen_random_uuid(),'${elsewhere}','${owner}','group_member','linked'),
                 (gen_random_uuid(),'${elsewhere}','${traveler}','group_member','linked'),
                 (gen_random_uuid(),'${elsewhere}','${firstRecipient}','group_member','linked'),
                 (gen_random_uuid(),'${elsewhere}','${secondRecipient}','group_member','linked');
      UPDATE public.trip_core_activation_gate SET organizer_enabled=true;
      SET otr.auth.directed_reader_install='REVIEWED_DIRECTED_READER_CANDIDATE_20261114';`);
    await db.exec(await file("backend/sql/tripDirectedInviteRead.sql"));
    await db.exec("GRANT EXECUTE ON FUNCTION public.trip_directed_invite_read(text,uuid,uuid) TO otr_trip_core_v2_gateway");
    const before = await catalog();
    const patch = await file("backend/sql/tripDirectedInviteOutgoing.sql");
    await expect(db.exec(patch)).rejects.toThrow("DIRECTED_OUTGOING_PREIMAGE_MISMATCH");
    await db.exec("ROLLBACK");
    await db.query("SELECT set_config('otr.auth.directed_outgoing_preimage_sha256',$1,false)", [before.hash]);
    await db.exec(patch);
    expect(await catalog()).toEqual({ ...before, hash: expect.not.stringMatching(before.hash) });

    await appoint(true);
    const chooser = await outgoing.recipients({ accountId: owner, tripId: trip });
    expect(chooser?.recipients.map(({ accountId }) => accountId)).toEqual(
      [f.other, firstRecipient, secondRecipient].sort(),
    );
    expect(chooser?.recipients.some(({ accountId }) => accountId === sameName)).toBe(false);
    expect(chooser?.recipients.some(({ accountId }) => accountId === traveler)).toBe(false);

    const issue = (accountId: string) => ({
      kind: "ISSUE_TARGETED_INVITE" as const, operationId: randomUUID(), tripId: trip, personId: person,
      target: { kind: "REGISTERED_ACCOUNT" as const, accountId },
    });
    const originals = [issue(firstRecipient), issue(secondRecipient), issue(secondRecipient)];
    const issued = [];
    for (const [i, actor] of [owner, traveler, owner].entries()) {
      const result = await executeMemberClaim(originals[i], actor, memberClaim);
      if (result.status !== "ISSUED") throw Error(`Fixture issue was ${result.status}`);
      issued.push(result.inviteId);
    }
    const [owned, delegated, expired] = issued;
    await admin();
    await db.query("UPDATE public.journey_invites SET expires_at=clock_timestamp()-interval '1 minute' WHERE id=$1", [expired]);

    const ownerView = await outgoing.outgoing!({ accountId: owner, tripId: trip });
    expect(ownerView?.invitations).toHaveLength(3);
    expect(ownerView?.invitations).toEqual(expect.arrayContaining([
      { inviteId: owned, personId: person, status: "PENDING", canCancel: true, expiresAt: expect.any(String) },
      { inviteId: delegated, personId: person, status: "PENDING", canCancel: true, expiresAt: expect.any(String) },
      { inviteId: expired, personId: person, status: "EXPIRED", canCancel: false, expiresAt: expect.any(String) },
    ]));
    expect(await outgoing.outgoing!({ accountId: traveler, tripId: trip })).toMatchObject({ invitations: [
      { inviteId: delegated, personId: person, status: "PENDING", canCancel: false },
    ] });
    expect(await outgoing.outgoing!({ accountId: founder, tripId: trip })).toBeNull();
    expect(await outgoing.outgoing!({ accountId: owner, tripId: elsewhere })).toBeNull();
    expect(await outgoing.outgoing!({ accountId: secondRecipient, tripId: trip })).toBeNull();
    expect(await outgoing.invitation({ accountId: secondRecipient, inviteId: delegated })).toMatchObject({ invitation: { status: "PENDING" } });
    expect(await outgoing.invitation({ accountId: owner, inviteId: delegated })).toBeNull();

    const cancel = { kind: "REVOKE_UNCLAIMED_INVITE" as const, operationId: randomUUID(), tripId: trip, personId: person, inviteId: delegated };
    const denied = { ...cancel, operationId: randomUUID() };
    // The Organizer passes the outer management predicate. The owning revoke rejects with 42501.
    expect(await executeMemberClaim(denied, traveler, memberClaim)).toEqual({ status: "UNAVAILABLE" });
    expect(await recoverMemberClaimReceipt(denied, traveler, memberClaim)).toEqual({ status: "ABSENT_UNCONFIRMED" });
    expect(await executeMemberClaim(cancel, owner, memberClaim)).toMatchObject({ status: "INVITE_REVOKED", inviteId: delegated });
    expect(await recoverMemberClaimReceipt(cancel, owner, memberClaim)).toMatchObject({ status: "INVITE_REVOKED", inviteId: delegated });
    expect(await recoverMemberClaimReceipt(originals[1], traveler, memberClaim)).toMatchObject({ status: "ISSUED", inviteId: delegated });
    expect(await outgoing.outgoing!({ accountId: owner, tripId: trip })).toMatchObject({ invitations: expect.arrayContaining([
      { inviteId: delegated, personId: person, status: "REVOKED", canCancel: false, expiresAt: expect.any(String) },
      { inviteId: owned, personId: person, status: "PENDING", canCancel: true, expiresAt: expect.any(String) },
    ]) });
    await appoint(false);
    expect(await outgoing.outgoing!({ accountId: traveler, tripId: trip })).toBeNull();
    await admin();
    expect((await db.query<{ count: number }>("SELECT count(*)::int AS count FROM public.trip_member_claim_receipts")).rows[0].count).toBe(4);
    await db.query("INSERT INTO public.journey_removed_users(trip_id,user_id) VALUES ($1,$2)", [elsewhere, firstRecipient]);
    const afterRelationshipRemoval = await outgoing.recipients({ accountId: owner, tripId: trip });
    expect(afterRelationshipRemoval?.recipients.map(({ accountId }) => accountId)).toEqual(
      [f.other, secondRecipient].sort(),
    );
  } finally {
    await db.close();
  }
}, 20_000);
