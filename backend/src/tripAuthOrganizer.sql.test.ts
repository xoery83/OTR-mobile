import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { createClaimMembershipPgFixture } from "./__fixtures__/tripClaimMembershipPg";
import { executeMemberClaim, type MemberClaimCommand } from "./tripMemberClaimAuthority";
import { recoverMemberClaimReceipt } from "./tripMemberClaimRecovery";

const modulePath = process.env.OTR_R03_PGLITE_MODULE, parentPath = process.env.OTR_R03_MEMBER_SQL;
it.skipIf(!modulePath || !parentPath)("uses current Organizer authority for issuance and approval, preserves signed Claim and original receipts after demotion", async () => {
  const f = await createClaimMembershipPgFixture(modulePath!, parentPath!);
  const { db, owner, traveler, founder, other, trip, elsewhere, admin, gateway, execute, makeCommand } = f;
  const [target, second, deniedTarget, person, secondPerson, deniedPerson] = Array.from({ length: 6 }, randomUUID);
  const { port, resolver, delta } = f;
  try {
    await admin();
    await db.exec(`INSERT INTO auth.users(id) VALUES ('${target}'),('${second}'),('${deniedTarget}');
      INSERT INTO public.journey_members(id,trip_id,display_name,role,status,linked_at)
        VALUES ('${person}','${trip}','First','group_member','unlinked',NULL),
          ('${secondPerson}','${trip}','Second','group_member','unlinked',NULL),
          ('${deniedPerson}','${trip}','Denied','group_member','unlinked',NULL);
      UPDATE public.trip_core_activation_gate SET organizer_enabled=true;`);
    const issue = (personId: string, accountId: string): MemberClaimCommand => ({ kind: "ISSUE_TARGETED_INVITE",
      operationId: randomUUID(), tripId: trip, personId, target: { kind: "REGISTERED_ACCOUNT", accountId } });
    const baseRevision = (await db.query<{ access_revision: number }>(
      "SELECT access_revision FROM public.trip_core_read_state WHERE trip_id=$1", [trip])).rows[0].access_revision;
    const ownerIssue = issue(person, target), delegatedIssue = issue(secondPerson, second);
    await gateway();
    expect((await execute(owner, makeCommand(true, baseRevision))).outcome).toBe("APPLIED");
    // RED without Auth delta: both current Organizer predicates still report creator-only rights.
    await expect(resolver(traveler)).resolves.toBe(false);
    await admin();
    await expect(db.exec(delta)).rejects.toThrow("AUTH_ORGANIZER_DISPOSABLE_FIXTURE_REQUIRED");
    await db.exec("ROLLBACK; SET otr.auth.organizer_fixture='DISPOSABLE'");
    await db.exec(delta);
    expect((await executeMemberClaim(ownerIssue, owner, port())).status).toBe("ISSUED");
    await expect(resolver(owner)).resolves.toBe(true);
    await expect(resolver(traveler)).resolves.toBe(true);
    await expect(resolver(founder)).resolves.toBe(false);
    await expect(resolver(other)).resolves.toBe(false);
    await expect(resolver(traveler, elsewhere)).resolves.toBe(false);
    // A previous lease/session binding must not qualify the next Account/Trip.
    await db.exec(`SELECT set_config('otr.core.actor','${other}',false),set_config('otr.core.trip','${elsewhere}',false)`);
    await expect(resolver(traveler)).resolves.toBe(true);
    const issued = await executeMemberClaim(delegatedIssue, traveler, port());
    expect(issued.status).toBe("ISSUED");
    if (issued.status !== "ISSUED") throw Error("ISSUED_REQUIRED");
    const pendingInvite = issued.inviteId;
    // A delegated manager cannot acquire Owner-only member-removal authority.
    await expect(execute(traveler, { ...makeCommand(false, baseRevision + 1), command: "REVOKE_LINKED_MEMBER_ACCESS",
      payload: { personId: f.ownerPerson, targetAccountId: owner, coreEpoch: f.epoch } })).rejects.toThrow();
    const currentScope = { actorAccountId: traveler, tripId: trip };
    const before = await recoverMemberClaimReceipt(delegatedIssue, traveler, port());
    expect(before.status).toBe("ISSUED");
    await admin();
    expect((await db.query<{ approved_by: string; created_by: string }>(`SELECT d.approved_by,i.created_by
      FROM public.trip_directed_invite_targets d JOIN public.journey_invites i ON i.id=d.invite_id
      WHERE d.invite_id=$1`, [pendingInvite])).rows[0]).toEqual({ approved_by: traveler, created_by: traveler });
    await gateway();
    expect((await execute(owner, makeCommand(false, baseRevision + 1))).outcome).toBe("APPLIED");
    await expect(resolver(traveler)).resolves.toBe(false);
    const denied = issue(deniedPerson, deniedTarget);
    expect((await executeMemberClaim(denied, traveler, port())).status).toBe("DENIED");
    expect((await executeMemberClaim(denied, founder, port())).status).toBe("DENIED");
    expect(await recoverMemberClaimReceipt(delegatedIssue, traveler, port())).toEqual(before);
    expect((await executeMemberClaim(delegatedIssue, traveler, port())).status).toBe("ISSUED");
    await admin();
    expect((await db.query<{ n: number }>("SELECT count(*)::integer n FROM public.journey_invites")).rows[0].n).toBe(2);
    await gateway();
    await expect(port().atomic(currentScope, tx => tx.currentEffectiveAccess(traveler))).resolves.toBe("READ");
    // Keep Member Removal Owner-only; neither Organizer nor Traveler may invoke it.
    await expect(execute(traveler, { ...makeCommand(false, baseRevision + 2), command: "REVOKE_LINKED_MEMBER_ACCESS",
      payload: { personId: f.ownerPerson, targetAccountId: owner, coreEpoch: f.epoch } })).rejects.toThrow();
    await admin();
    // Real canonical identity invalidation and the exact Claim proof protect this transition.
    await db.exec(`CREATE OR REPLACE FUNCTION fixture_core_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
        IF TG_TABLE_NAME='trip_core_read_state' AND session_user='postgres' THEN RETURN NEW; END IF;
        IF TG_TABLE_NAME='trip_core_read_state' AND TG_OP='UPDATE' AND NEW.trip_id IS NOT DISTINCT FROM OLD.trip_id
          AND NEW.epoch IS NOT DISTINCT FROM OLD.epoch AND NEW.revision=OLD.revision+1
          AND NEW.access_revision=OLD.access_revision+1
          AND public.trip_member_claim_read_state_allowed(NEW.trip_id) IS TRUE THEN RETURN NEW; END IF;
        IF public.trip_core_member_write_allowed(TG_TABLE_NAME,TG_OP,to_jsonb(NEW),to_jsonb(OLD)) IS NOT TRUE
        THEN RAISE EXCEPTION 'FIXTURE_GUARD_REJECTED'; END IF; RETURN NEW; END $$;`);
    const malformedIssue = issue(deniedPerson, deniedTarget);
    const recorded = await executeMemberClaim(malformedIssue, owner, port());
    if (recorded.status !== "ISSUED") throw Error("ISSUED_REQUIRED");
    await admin();
    await db.query("UPDATE public.trip_directed_invite_targets SET approved_by=$1 WHERE invite_id=$2", [other, recorded.inviteId]);
    const wrongIssuer: MemberClaimCommand = { kind: "CLAIM_PERSON", operationId: randomUUID(), tripId: trip,
      personId: deniedPerson, inviteId: recorded.inviteId, explicitConsent: true };
    expect((await executeMemberClaim(wrongIssuer, deniedTarget, port())).status).toBe("DENIED");
    await admin();
    expect((await db.query<{ user_id: string | null }>("SELECT user_id FROM public.journey_members WHERE id=$1", [deniedPerson])).rows[0].user_id).toBeNull();
    const claim: MemberClaimCommand = { kind: "CLAIM_PERSON", operationId: randomUUID(), tripId: trip,
      personId: secondPerson, inviteId: pendingInvite, explicitConsent: true };
    expect((await executeMemberClaim(claim, target, port())).status).toBe("DENIED");
    expect((await executeMemberClaim({ ...claim, tripId: elsewhere }, second, port())).status).toBe("DENIED");
    expect((await executeMemberClaim(claim, second, port())).status).toBe("LINKED");
    expect((await executeMemberClaim(claim, second, port())).status).toBe("LINKED");
    const recovered = await recoverMemberClaimReceipt(claim, second, port());
    expect(recovered.status).toBe("LINKED");
    // Owner-issued legacy pending invites remain valid under the same recorded-issuer proof.
    const old = await recoverMemberClaimReceipt(ownerIssue, owner, port());
    if (old.status !== "ISSUED") throw Error("ORIGINAL_OWNER_RECEIPT_REQUIRED");
    expect((await executeMemberClaim({ ...claim, operationId: randomUUID(), personId: person,
      inviteId: old.inviteId }, target, port())).status).toBe("LINKED");
    await admin();
    const links = (await db.query<{ n: number }>("SELECT count(*)::integer n FROM public.trip_member_claim_receipts WHERE outcome='LINKED'")).rows[0].n;
    expect(links).toBe(2);
    expect((await db.query<{ status: string; user_id: string }>("SELECT status,user_id FROM public.journey_members WHERE id=$1", [secondPerson])).rows[0])
      .toEqual({ status: "linked", user_id: second });
    expect((await db.query<{ n: number }>("SELECT count(*)::integer n FROM public.journey_removed_users WHERE user_id=$1", [traveler])).rows[0].n).toBe(0);
  } finally { await db.close(); }
}, 30000);
