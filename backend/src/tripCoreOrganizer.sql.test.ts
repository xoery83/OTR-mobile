import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";
import {
  coreCanManage,
  emptyCoreGraph,
  type CoreActor,
} from "../../src/domain/trip/tripCoreV2Mutation";
import { projectTripRoster } from "./tripPeopleRead";
import { canonicalCoreJson } from "../../src/domain/trip/tripCoreV2Json";
import {
  coreOrganizerCommandSchema,
  coreMemberRevokeCommandSchema,
  type CoreMemberAccessCommand,
  validateCoreMemberAccessReceipt,
} from "../../src/domain/trip/tripCoreMemberAccess";

const modulePath = process.env.OTR_R03_PGLITE_MODULE;
const parentPath = process.env.OTR_R03_MEMBER_SQL;
const hash = async (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");

function definition(source: string, name: string) {
  const pattern = new RegExp(
    `create (?:or replace )?function public\\.${name}\\([\\s\\S]*?as (\\$[a-z_]*\\$)[\\s\\S]*?\\1\\s*;`,
    "i",
  );
  const sql = source.match(pattern)?.[0];
  if (!sql) throw Error(`missing archived fixture definition: ${name}`);
  return sql;
}
const file = (path: string) =>
  readFile(new URL(`../../${path}`, import.meta.url), "utf8");

it.skipIf(!modulePath || !parentPath)(
  "updates one linked member delegation and the normal owning Reader/receipt atomically",
  async () => {
    const { PGlite } = await import(/* @vite-ignore */ modulePath!);
    const db: {
      exec(text: string): Promise<unknown>;
      query<T>(text: string, params?: unknown[]): Promise<{ rows: T[] }>;
      close(): Promise<void>;
    } = new PGlite();
    const [
      owner,
      traveler,
      founder,
      other,
      trip,
      elsewhere,
      ownerPerson,
      travelerPerson,
      otherPerson,
      epoch,
    ] = Array.from({ length: 10 }, randomUUID);
    const [parent, roster, event, source, readScope, candidate] = await Promise.all([
      readFile(parentPath!, "utf8"),
      file("supabase/dev-forward/mcp-managed/20261120000100_mcp_managed_standing.sql"),
      file("supabase/migrations/20261004000400_trip_event_command_foundation.sql"),
      file("supabase/migrations/20261004000500_trip_source_command_foundation.sql"),
      file("supabase/migrations/20261011000400_trip_core_v2_read_scope.sql"),
      file("docs/ops/r03-trip-authority-20261129/organizer.local.sql"),
    ]);
    try {
      await db.exec(`
        CREATE ROLE otr_trip_core_v2_gateway;
        CREATE ROLE native_account;
        CREATE SCHEMA auth;
        CREATE SCHEMA extensions;
        CREATE FUNCTION extensions.digest(bytes bytea, algorithm text) RETURNS bytea
        LANGUAGE sql IMMUTABLE AS $$ SELECT CASE WHEN algorithm='sha256' THEN sha256(bytes) END $$;
        CREATE TABLE auth.users(id uuid PRIMARY KEY,is_anonymous boolean DEFAULT false,deleted_at timestamptz,banned_until timestamptz);
        CREATE TABLE public.trips(id uuid PRIMARY KEY,created_by uuid);
        CREATE TABLE public.trip_members(trip_id uuid,user_id uuid);
        CREATE TABLE public.journey_members(id uuid PRIMARY KEY,trip_id uuid,user_id uuid,role text,status text,
          display_name text DEFAULT 'QA',linked_at timestamptz DEFAULT now(),
          participation_active boolean DEFAULT true,participation_revision bigint DEFAULT 0);
        CREATE TABLE public.journey_removed_users(trip_id uuid,user_id uuid,removed_by_user_id uuid,reason text);
        CREATE TABLE public.trip_core_activation_gate(singleton boolean PRIMARY KEY,member_revoke_enabled boolean,
          scope_actor_account_id uuid,scope_trip_id uuid,scope_started_at timestamptz,scope_expires_at timestamptz);
        CREATE TABLE public.trip_core_read_state(trip_id uuid PRIMARY KEY,epoch uuid,revision bigint,access_revision bigint);
        CREATE TABLE public.trip_event_operation_receipts(actor_account_id uuid,operation_key uuid);
        CREATE TABLE public.trip_core_command_receipts(id uuid PRIMARY KEY,actor_account_id uuid,trip_id uuid,operation_id uuid,
          command_version smallint,intent_version smallint,receipt_version smallint,canonical_intent_text text,
          intent_sha256 text,receipt_sha256 text,outcome text,body jsonb,committed_at timestamptz,
          UNIQUE(actor_account_id,operation_id));
        INSERT INTO auth.users(id) VALUES ('${owner}'),('${traveler}'),('${founder}'),('${other}');
        INSERT INTO public.trips VALUES ('${trip}','${founder}'),('${elsewhere}','${other}');
        INSERT INTO public.journey_members(id,trip_id,user_id,role,status)
        VALUES ('${ownerPerson}','${trip}','${owner}','owner','linked'),
          ('${travelerPerson}','${trip}','${traveler}','group_member','linked'),
          ('${otherPerson}','${elsewhere}','${other}','owner','linked');
        INSERT INTO public.trip_core_activation_gate VALUES
          (true,false,'${owner}','${trip}',now()-interval '1 hour',now()+interval '1 hour');
        INSERT INTO public.trip_core_read_state VALUES ('${trip}','${epoch}',10,4);
        CREATE FUNCTION public.trip_sustained_core_read_scope_allowed(actor uuid,trip uuid) RETURNS boolean
        LANGUAGE sql AS $$ SELECT EXISTS (SELECT 1 FROM public.journey_members m WHERE m.trip_id=trip
          AND m.user_id=actor AND m.status='linked')
          AND NOT EXISTS (SELECT 1 FROM public.journey_removed_users d WHERE d.trip_id=trip AND d.user_id=actor) $$;
      `);
      for (const name of [
        "trip_core_member_scope_allowed",
        "trip_core_member_write_allowed",
        "trip_core_member_denial_guard",
        "trip_core_member_access",
        "trip_core_lock_actor_scope",
      ])
        await db.exec(definition(parent, name));
      for (const [script, name] of [
        [event, "trip_event_canonical_json"],
        [event, "trip_event_keys"],
        [source, "trip_source_hash"],
        [roster, "trip_core_read_roster"],
        [readScope, "trip_core_invalidate_actor_read"],
      ])
        await db.exec(definition(script, name));
      await db.exec(`
        CREATE FUNCTION fixture_core_guard() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF TG_TABLE_NAME='trip_core_read_state' AND session_user='postgres' THEN RETURN NEW; END IF;
          IF public.trip_core_member_write_allowed(TG_TABLE_NAME,TG_OP,to_jsonb(NEW),to_jsonb(OLD)) IS NOT TRUE
          THEN RAISE EXCEPTION 'FIXTURE_GUARD_REJECTED'; END IF;
          RETURN NEW;
        END $$;
        CREATE TRIGGER core_member_revoke_serialize BEFORE INSERT OR UPDATE OR DELETE ON public.journey_members
          FOR EACH ROW EXECUTE FUNCTION public.trip_core_member_denial_guard();
        CREATE TRIGGER core_v2_person_read_invalidation AFTER INSERT OR UPDATE OR DELETE ON public.journey_members
          FOR EACH ROW EXECUTE FUNCTION public.trip_core_invalidate_actor_read();
        CREATE TRIGGER state_guard BEFORE UPDATE ON public.trip_core_read_state
          FOR EACH ROW EXECUTE FUNCTION fixture_core_guard();
        CREATE TRIGGER receipt_guard BEFORE INSERT ON public.trip_core_command_receipts
          FOR EACH ROW EXECUTE FUNCTION fixture_core_guard();
        GRANT UPDATE,SELECT ON public.journey_members TO native_account;
      `);
      await expect(db.exec(candidate)).rejects.toThrow("R03_DISPOSABLE_FIXTURE_REQUIRED");
      await db.exec("ROLLBACK; SET otr.r03.local_fixture='DISPOSABLE'");
      await db.exec(candidate);
      const gateway = () => db.exec("SET SESSION AUTHORIZATION otr_trip_core_v2_gateway");
      const admin = () => db.exec("SET SESSION AUTHORIZATION postgres");
      await gateway();
      const makeCommand = (enabled: boolean, accessRevision: number) =>
        coreOrganizerCommandSchema.parse({
          contractVersion: 2,
          intentVersion: 2,
          operationId: randomUUID(),
          tripId: trip,
          command: "SET_TRIP_ORGANIZER",
          target: { kind: "TRIP_ACCESS", id: trip },
          baseVector: [{ kind: "TRIP_ACCESS", id: trip, revision: accessRevision }],
          admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
          payload: {
            personId: travelerPerson,
            targetAccountId: traveler,
            coreEpoch: epoch,
            enabled,
          },
        });
      const raw = async (actor: string, method: string, payload: unknown) =>
        (
          await db.query<{ result: { receipt: unknown } | null }>(
            "SELECT public.trip_core_member_access($1::uuid,$2::uuid,$3,$4::jsonb) AS result",
            [actor, trip, method, JSON.stringify(payload)],
          )
        ).rows[0].result;
      const execute = async (actor: string, command: CoreMemberAccessCommand) => {
        const canonicalIntent = canonicalCoreJson(command);
        const intentSha256 = await hash(
          new TextEncoder().encode(`otr-trip-core-intent-v2\n${canonicalIntent}`),
        );
        const result = await raw(actor, "EXECUTE", {
          command,
          canonicalIntent,
          intentSha256,
        });
        return validateCoreMemberAccessReceipt(
          result?.receipt,
          actor,
          trip,
          command.operationId,
          hash,
          command,
        );
      };
      const actorScope = async (account: string) =>
        (
          await db.query<{ actor: CoreActor }>(
            "SELECT set_config('otr.core.actor',$1,true),set_config('otr.core.trip',$2,true),public.trip_core_lock_actor_scope($1::uuid,$2::uuid) AS actor",
            [account, trip],
          )
        ).rows[0].actor;
      const roles = async () =>
        (
          await db.query<{ roster: { personId: string; role: string }[] }>(
            "SELECT public.trip_core_read_roster($1::uuid,$2::uuid) AS roster",
            [owner, trip],
          )
        ).rows[0].roster;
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
