import { createOrganizerPgFixture } from "./__fixtures__/tripOrganizerPg";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";
import {
  coreCanManage,
  emptyCoreGraph,
} from "../../src/domain/trip/tripCoreV2Mutation";
import { projectTripRoster } from "./tripPeopleRead";
import {
  coreMemberRevokeCommandSchema,
} from "../../src/domain/trip/tripCoreMemberAccess";

const modulePath = process.env.OTR_R03_PGLITE_MODULE;
const parentPath = process.env.OTR_R03_MEMBER_SQL;
const hash = async (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

it.skipIf(!modulePath || !parentPath)(
  "updates one linked member delegation and the normal owning Reader/receipt atomically",
  async () => {
    const { db, owner, traveler, founder, other, trip, travelerPerson, otherPerson,
      admin, gateway, makeCommand, execute, raw, actorScope, roles } = await createOrganizerPgFixture(modulePath!, parentPath!);
    try {
      const grant = makeCommand(true, 4);
      await expect(execute(owner, grant)).rejects.toThrow("CORE_CAPABILITY_CLOSED");
      await admin();
      await db.exec("UPDATE public.trip_core_activation_gate SET organizer_enabled=true");
      await gateway();
      await expect(execute(traveler, grant)).rejects.toThrow("CORE_CAPABILITY_CLOSED");
      await expect(execute(founder, grant)).rejects.toThrow("NOT_VISIBLE");
      expect(await actorScope(founder)).toMatchObject({
        canManageShared: false,
        delegatedOrganizer: false,
      });
      expect(await actorScope(owner)).toMatchObject({
        canManageShared: true,
        delegatedOrganizer: false,
      });
      await admin();
      await db.exec(
        "ALTER TABLE public.journey_members DISABLE TRIGGER core_v2_person_read_invalidation",
      );
      await gateway();
      await expect(execute(owner, grant)).rejects.toThrow(
        "ORGANIZER_READ_INVALIDATION_MISMATCH",
      );
      expect(await raw(owner, "RECEIPT", { operationId: grant.operationId })).toBeNull();
      expect(await actorScope(traveler)).toMatchObject({ delegatedOrganizer: false });
      await admin();
      await db.exec(
        "ALTER TABLE public.journey_members ENABLE TRIGGER core_v2_person_read_invalidation",
      );
      await gateway();
      const result = await execute(owner, grant);
      expect(result).toMatchObject({
        outcome: "APPLIED",
        accessTransition: { after: { accessRevision: 5 } },
      });
      expect(await execute(owner, grant)).toEqual(result);
      expect(
        (await raw(owner, "RECEIPT", { operationId: grant.operationId }))?.receipt,
      ).toEqual(result);
      expect(
        await raw(traveler, "RECEIPT", { operationId: grant.operationId }),
      ).toBeNull();
      const delegated = await actorScope(traveler);
      expect(delegated).toMatchObject({
        active: true,
        canManageShared: false,
        delegatedOrganizer: true,
      });
      const everyone = {
        trip_id: trip,
        owner_account_id: owner,
        visibility: "GROUP",
        participation_mode: "WHOLE_GROUP",
      };
      const graph = emptyCoreGraph();
      expect(coreCanManage(graph, delegated, "ITEM", everyone)).toBe(true);
      expect(
        coreCanManage(graph, delegated, "ITEM", {
          ...everyone,
          participation_mode: "SELF",
        }),
      ).toBe(false);
      expect(coreCanManage(graph, delegated, "BOOKING", everyone)).toBe(false);
      const shared = await projectTripRoster(await roles(), owner, trip, hash);
      expect(shared.people).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ personId: travelerPerson, role: "ORGANIZER" }),
        ]),
      );
      expect((await execute(owner, makeCommand(true, 5))).outcome).toBe("NO_CHANGE");
      expect((await execute(owner, makeCommand(false, 4))).outcome).toBe("CONFLICT");
      const foreign = makeCommand(true, 5);
      foreign.payload.personId = otherPerson;
      foreign.payload.targetAccountId = other;
      expect((await execute(owner, foreign)).outcome).toBe("REJECTED");
      expect((await execute(owner, makeCommand(false, 5))).outcome).toBe("APPLIED");
      expect(await actorScope(traveler)).toMatchObject({
        active: true,
        delegatedOrganizer: false,
      });
      const unshared = await projectTripRoster(await roles(), owner, trip, hash);
      expect(unshared.people).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ personId: travelerPerson, role: "MEMBER" }),
        ]),
      );
      expect(unshared.rosterHash).not.toEqual(shared.rosterHash);

      await admin();
      await db.exec("SET SESSION AUTHORIZATION native_account");
      await expect(
        db.exec(
          `UPDATE public.journey_members SET organizer_account_id=user_id WHERE id='${travelerPerson}'`,
        ),
      ).rejects.toThrow("ORGANIZER_BINDING_FORBIDDEN");
      await admin();
      await gateway();
      expect((await execute(owner, makeCommand(true, 6))).outcome).toBe("APPLIED");
      await admin();
      await db.exec(
        `UPDATE public.journey_members SET linked_at=linked_at+interval '1 hour' WHERE id='${travelerPerson}'`,
      );
      await gateway();
      expect(await actorScope(traveler)).toMatchObject({
        active: true,
        delegatedOrganizer: false,
      });
      await admin();
      await db.exec(
        "UPDATE public.trip_core_activation_gate SET member_revoke_enabled=true",
      );
      await gateway();
      const { enabled: _enabled, ...revokePayload } = makeCommand(false, 8).payload;
      const revoke = coreMemberRevokeCommandSchema.parse({
        ...makeCommand(false, 8),
        command: "REVOKE_LINKED_MEMBER_ACCESS",
        payload: revokePayload,
      });
      expect((await execute(owner, revoke)).outcome).toBe("APPLIED");
      expect(await actorScope(traveler)).toMatchObject({
        active: false,
        canManageShared: false,
      });
      expect((await execute(owner, makeCommand(true, 9))).outcome).toBe("REJECTED");
      await admin();
      await db.exec(
        "UPDATE public.trip_core_activation_gate SET organizer_enabled=false",
      );
      await gateway();
      expect(
        (await raw(owner, "RECEIPT", { operationId: grant.operationId }))?.receipt,
      ).toEqual(result);
      await expect(execute(owner, makeCommand(false, 9))).rejects.toThrow(
        "CORE_CAPABILITY_CLOSED",
      );
    } finally {
      await db.close();
    }
  },
  30000,
);

it.skipIf(!modulePath || !parentPath)("resolves a removable Person only for the current Owner at the locked access revision", async () => {
  const { db, owner, traveler, founder, trip, travelerPerson, otherPerson, admin, gateway,
    makeCommand, execute, raw } = await createOrganizerPgFixture(modulePath!, parentPath!);
  try {
    await admin();
    const { readFile } = await import("node:fs/promises");
    await db.exec("SET otr.core.member_command_input_fixture='DISPOSABLE'");
    await db.exec(await readFile(new URL("../../docs/ops/r08-member-management-command-input/member-command-input.local.sql", import.meta.url), "utf8"));
    await gateway();
    const lookup = (actor: string, personId = travelerPerson) => raw(actor, "COMMAND_INPUT", { personId });
    expect(await lookup(owner)).toBeNull();
    await admin();
    await db.exec("UPDATE public.trip_core_activation_gate SET organizer_enabled=true, member_revoke_enabled=true");
    await gateway();
    const grant = makeCommand(true, 4);
    const input = { actorAccountId: owner, tripId: trip, personId: travelerPerson,
      targetAccountId: traveler, canRemove: true, canSetOrganizer: true,
      coreReference: { epoch: grant.payload.coreEpoch, revision: 10, accessRevision: 4 } };
    expect(await lookup(owner)).toEqual(input);
    expect(await lookup(traveler)).toBeNull();
    expect(await lookup(owner, otherPerson)).toBeNull();
    await expect(lookup(founder)).rejects.toThrow("NOT_VISIBLE");
    expect((await execute(owner, grant)).outcome).toBe("APPLIED");
    expect(await lookup(owner)).toMatchObject({ coreReference: { accessRevision: 5 } });
    expect(await lookup(traveler)).toBeNull();
    const demotion = makeCommand(false, 5);
    expect((await execute(owner, demotion)).outcome).toBe("APPLIED");
    expect(await lookup(owner)).toMatchObject({ coreReference: { accessRevision: 6 } });
    const { enabled: _, ...payload } = grant.payload;
    const removal = coreMemberRevokeCommandSchema.parse({
      ...makeCommand(false, 6), command: "REVOKE_LINKED_MEMBER_ACCESS", payload,
    });
    const receipt = await execute(owner, removal);
    expect(receipt.outcome).toBe("APPLIED");
    expect(await lookup(owner)).toBeNull();
    expect((await raw(owner, "RECEIPT", { operationId: removal.operationId }))?.receipt).toEqual(receipt);
  } finally {
    await db.close();
  }
});

it.skipIf(!modulePath || !parentPath)(
  "uses standing role authority without a QA Actor, Trip or time and preserves the original receipt when writes close",
  async () => {
    const { db, owner, traveler, founder, other, otherPerson, trip, admin, gateway, makeCommand, execute, raw, actorScope } =
      await createOrganizerPgFixture(modulePath!, parentPath!);
    try {
      const grant = makeCommand(true, 4);
      await admin();
      await db.exec(await readFile(
        new URL("../../docs/ops/r03-trip-authority-20261129/member-standing.local.sql", import.meta.url), "utf8",
      ));
      await db.exec(`
        UPDATE public.trip_core_activation_gate SET
          scope_actor_account_id=NULL, scope_trip_id=NULL, scope_started_at=NULL, scope_expires_at=NULL
      `);
      await gateway();
      await expect(execute(owner, grant)).rejects.toThrow("CORE_CAPABILITY_CLOSED");
      await admin();
      await db.exec("UPDATE public.trip_core_activation_gate SET organizer_enabled=true, member_revoke_enabled=true");
      await gateway();
      await expect(execute(traveler, grant)).rejects.toThrow("NOT_VISIBLE");
      await expect(execute(founder, grant)).rejects.toThrow("NOT_VISIBLE");
      const accepted = await execute(owner, grant);
      expect(accepted.outcome).toBe("APPLIED");
      expect((await execute(owner, makeCommand(false, 4))).outcome).toBe("CONFLICT");
      const foreign = makeCommand(true, 5);
      foreign.payload.personId = otherPerson;
      foreign.payload.targetAccountId = other;
      expect((await execute(owner, foreign)).outcome).toBe("REJECTED");
      const { enabled: _enabled, ...payload } = makeCommand(false, 5).payload;
      const revoke = coreMemberRevokeCommandSchema.parse({
        ...makeCommand(false, 5), command: "REVOKE_LINKED_MEMBER_ACCESS", payload,
      });
      await expect(execute(traveler, revoke)).rejects.toThrow("NOT_VISIBLE");
      expect((await execute(owner, revoke)).outcome).toBe("APPLIED");
      expect(await actorScope(traveler)).toMatchObject({ active: false });
      expect(await raw(traveler, "ACCESS_LOSS", {})).toMatchObject({
        tripId: trip, accountId: traveler, state: "ACCESS_REVOKED",
      });
      expect(await raw(traveler, "RECEIPT", { operationId: revoke.operationId })).toBeNull();
      await admin();
      await db.exec("UPDATE public.trip_core_activation_gate SET organizer_enabled=false, member_revoke_enabled=false");
      await gateway();
      expect((await raw(owner, "RECEIPT", { operationId: grant.operationId }))?.receipt).toEqual(accepted);
      expect(await execute(owner, grant)).toEqual(accepted);
      await expect(execute(owner, makeCommand(false, 6))).rejects.toThrow("CORE_CAPABILITY_CLOSED");
    } finally { await db.close(); }
  },
);
