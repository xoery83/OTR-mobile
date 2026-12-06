import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";
import { definition } from "./__fixtures__/tripOrganizerPg";
import { createClaimMembershipPgFixture } from "./__fixtures__/tripClaimMembershipPg";
import { unlistedClaimSupportHeader } from "../../src/domain/auth/claimResolutionContracts";
import { claimResolutionIntentDigest } from "./tripClaimResolutionAdapter";
import { createClaimResolutionSqlEffects } from "./tripClaimResolutionCore";
import { tripGeneralInviteBoundary } from "./tripGeneralInviteHttp";
import { tripClaimResolutionBoundary } from "./tripClaimResolutionHttp";
import { composeClaimOriginPg, composeClaimResolutionPg, composeGeneralInvitePg } from "./tripClaimResolutionPg";

const modulePath = process.env.OTR_R03_PGLITE_MODULE;
const parentPath = process.env.OTR_R03_MEMBER_SQL;
const sql = (file: string) => readFile(new URL(`../sql/${file}`, import.meta.url), "utf8");

it.skipIf(!modulePath || !parentPath).each(["fresh", "prior-origin"] as const)(
  "uses current organizers and a verified General link from the %s schema without prior co-travel or a Trip Create receipt",
  async (preimage) => {
    const f = await createClaimMembershipPgFixture(modulePath!, parentPath!);
    const { db, admin, owner, founder, traveler, trip, connection } = f;
    const [claimant, unrelated, person, requestId] = Array.from({ length: 4 }, randomUUID);
    const ownerScope = { actorAccountId: owner, tripId: trip };
    const claimantScope = { actorAccountId: claimant, tripId: trip };
    const unrelatedScope = { actorAccountId: unrelated, tripId: trip };
    const input = { operationId: randomUUID(), expiresAt: new Date(Date.now() + 600_000).toISOString(), maxUses: 1 };
    try {
      await admin();
      await db.exec(`
        CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE otr_trip_core_v2_writer;
        ALTER TABLE public.journey_invites ADD COLUMN role text DEFAULT 'member', ADD COLUMN invited_email text;
        ALTER TABLE public.trip_members ADD COLUMN role text;
        INSERT INTO public.trip_members(trip_id,user_id,role) VALUES ('${trip}','${owner}','owner');
        ALTER TABLE public.journey_invites ENABLE ROW LEVEL SECURITY;
        CREATE TABLE public.trip_create_receipts(trip_id uuid,request_payload jsonb);
        CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
          SELECT current_setting('fixture.account',true)::uuid $$;
        CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{}'::jsonb $$;
        INSERT INTO auth.users(id) VALUES ('${claimant}'),('${unrelated}');
        INSERT INTO public.journey_members(id,trip_id,display_name,role,status) VALUES ('${person}','${trip}','First traveler','group_member','unlinked');
        SET otr.auth.claim_resolution_candidate='SOURCE_ONLY_20261115';`);
      await db.exec(await sql("tripClaimResolutionState.sql"));
      if (preimage === "prior-origin") await db.exec(await sql("tripClaimGeneralOrigin.sql"));
      await db.exec(await sql("tripClaimResolutionFinalize.sql"));
      await f.applyAuthRoles();
      const legacy = await readFile(new URL("../../supabase/migrations/20260910000100_canonical_production_baseline.sql", import.meta.url), "utf8");
      await db.exec(definition(legacy, "accept_journey_invite"));
      await db.exec(definition(legacy, "is_trip_owner_or_admin"));
      const directed = await readFile(new URL("../../docs/ops/auth-c04-20261103/pg-candidate/MEMBER_CLAIM_CANDIDATE.sql", import.meta.url), "utf8");
      await db.exec(definition(directed, "trip_directed_invite_legacy_guard"));
      await db.exec(`
        CREATE TRIGGER directed_invite_legacy_guard BEFORE UPDATE OR DELETE ON public.journey_invites
          FOR EACH ROW EXECUTE FUNCTION public.trip_directed_invite_legacy_guard();
        GRANT SELECT,UPDATE ON public.journey_invites TO authenticated;
        CREATE POLICY legacy_read ON public.journey_invites FOR SELECT TO authenticated USING (public.is_trip_owner_or_admin(trip_id));
        CREATE POLICY legacy_update ON public.journey_invites FOR UPDATE TO authenticated
          USING (public.is_trip_owner_or_admin(trip_id)) WITH CHECK (public.is_trip_owner_or_admin(trip_id));
        UPDATE public.trip_claim_resolution_policy SET enabled=true;
        GRANT EXECUTE ON FUNCTION public.trip_claim_resolution_state(text,uuid,uuid,jsonb),
          public.trip_claim_resolution_finalize(uuid,uuid,text) TO otr_trip_core_v2_gateway;
        CREATE OR REPLACE FUNCTION fixture_core_guard() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF TG_TABLE_NAME='trip_core_read_state' AND (session_user='postgres'
            OR public.trip_claim_resolution_read_state_allowed(NEW.trip_id)) THEN RETURN NEW; END IF;
          IF public.trip_core_member_write_allowed(TG_TABLE_NAME,TG_OP,to_jsonb(NEW),to_jsonb(OLD)) IS NOT TRUE
          THEN RAISE EXCEPTION 'FIXTURE_GUARD_REJECTED'; END IF;
          RETURN NEW;
        END $$;`);
      const issuer = composeGeneralInvitePg(connection, true)!;
      const origin = composeClaimOriginPg(connection, true)!;
      const claims = composeClaimResolutionPg(connection, createClaimResolutionSqlEffects(true), true)!;
      const install = await sql("tripClaimGeneralInstall.psql");
      const parts = [...install.matchAll(/^\\ir (.+)$/gm)].map((match) => match[1]);
      expect(parts).toEqual(["tripClaimGeneralOrigin.sql", "tripClaimGeneralOriginPreflight.sql",
        "tripClaimGeneralStanding.sql", "tripClaimGeneralLifecycle.sql"]);
      const sources = await Promise.all(parts.slice(preimage === "fresh" ? 0 : 1).map(sql));
      const proof = await db.query<{ origin: string | null }>(
        "SELECT to_regclass('public.trip_claim_origin_bindings')::text AS origin",
      );

      if (preimage === "prior-origin") {
        for (const drift of [
          { sql: "ALTER TABLE public.trip_claim_origin_bindings DISABLE ROW LEVEL SECURITY", error: "CLAIM_GENERAL_ORIGIN_TABLE_PREIMAGE" },
          { sql: "ALTER TABLE public.trip_claim_origin_bindings ALTER COLUMN source_fingerprint DROP NOT NULL", error: "CLAIM_GENERAL_ORIGIN_TABLE_PREIMAGE" },
          { sql: "ALTER TABLE public.trip_claim_origin_bindings ADD CONSTRAINT fixture_drift CHECK (length(source_fingerprint)>0) NOT VALID", error: "CLAIM_GENERAL_ORIGIN_TABLE_PREIMAGE" },
          { sql: "ALTER FUNCTION public.trip_claim_origin_verify(uuid,uuid,uuid,uuid,text) SECURITY INVOKER", error: "CLAIM_GENERAL_ORIGIN_ROUTINE_PREIMAGE" },
          { sql: "GRANT EXECUTE ON FUNCTION public.trip_claim_general_origin_fact(uuid,uuid,uuid) TO otr_trip_core_v2_gateway", error: "CLAIM_GENERAL_ORIGIN_ROUTINE_PREIMAGE" },
        ]) {
          await db.exec("BEGIN");
          await db.exec(drift.sql);
          await expect(db.exec(sources.join("\n"))).rejects.toThrow(drift.error);
          await db.exec("ROLLBACK");
        }
      }

      // A drift at the final lifecycle check must roll back the entire batch and leave existing Claim intact.
      await db.exec("BEGIN");
      await db.exec(sources.slice(0, -1).join("\n"));
      await db.exec("ALTER TABLE public.trip_member_claim_receipts RENAME CONSTRAINT trip_member_claim_receipts_outcome_check TO fixture_drift");
      await expect(db.exec(sources.at(-1)!)).rejects.toThrow("GENERAL_INVITE_LIFECYCLE_RECEIPT_PREIMAGE");
      await db.exec("ROLLBACK");
      expect(await db.query("SELECT to_regclass('public.trip_claim_origin_bindings')::text AS origin")).toMatchObject(proof);
      expect((await db.query("SELECT to_regprocedure('public.trip_legacy_invite_visible(uuid)') AS guard")).rows).toEqual([{ guard: null }]);

      await db.exec(`BEGIN;\n${sources.join("\n")}\nCOMMIT;`);
      await db.exec(`UPDATE public.trip_claim_resolution_policy SET trip_id='${trip}',actors=ARRAY['${owner}'::uuid],
        opens_at=clock_timestamp()-interval '1 minute',closes_at=clock_timestamp()+interval '1 minute',
        general_origin_enabled=true;`);
      await expect(issuer.issue(ownerScope, input)).resolves.toEqual({ status: "DENIED" });
      await admin();
      await db.exec(`UPDATE public.trip_claim_resolution_policy SET trip_id=NULL,actors='{}',opens_at=NULL,
        closes_at=NULL,general_origin_enabled=false;`);
      await expect(issuer.issue({ actorAccountId: founder, tripId: trip }, input))
        .resolves.toEqual({ status: "DENIED" });
      const issued = await issuer.issue(ownerScope, input);
      expect(issued.status).toBe("RECORDED");
      if (issued.status !== "RECORDED") throw Error("INVITE_NOT_ISSUED");
      const issuedReceipt = issued.receipt;
      expect(await issuer.issue(ownerScope, input)).toEqual(issued);
      expect(await issuer.recover(ownerScope, input.operationId)).toEqual({ status: "FOUND", receipt: issuedReceipt });
      expect(await issuer.recover(unrelatedScope, input.operationId)).toEqual({ status: "CONFLICT" });
      const delivery = await issuer.delivery(ownerScope, input.operationId);
      if (!delivery) throw Error("INVITE_NOT_DELIVERABLE");
      expect(delivery.inviteId).toBe(issuedReceipt.inviteId);
      await admin();
      await db.exec(`INSERT INTO public.journey_invites(trip_id,token,created_by,is_active)
        VALUES ('${trip}','legacy','${founder}',true);
        SET fixture.account='${founder}'; SET SESSION AUTHORIZATION authenticated;`);
      // The legacy original creator can still see ordinary invites, but not the purpose-bound token.
      expect((await db.query("SELECT token FROM public.journey_invites WHERE trip_id=$1", [trip])).rows)
        .toEqual([{ token: "legacy" }]);
      expect((await db.query("UPDATE public.journey_invites SET is_active=false WHERE id=$1 RETURNING id", [delivery.inviteId])).rows)
        .toEqual([]);
      await admin();
      await db.exec(`SET fixture.account='${claimant}'; SET SESSION AUTHORIZATION authenticated;`);
      expect((await db.query("SELECT * FROM public.accept_journey_invite($1)", [delivery.token])).rows)
        .toEqual([{ accepted_trip_id: null, invite_status: "invalid" }]);
      await admin();
      // Defense in depth if an older privileged writer reaches the row independently of RLS.
      await expect(db.query("UPDATE public.journey_invites SET is_active=false WHERE id=$1", [delivery.inviteId]))
        .rejects.toThrow("GENERAL_INVITE_LEGACY_MUTATION_DENIED");
      const selection = { requestId, inviteId: delivery.inviteId, requestedPersonId: person };
      expect(await issuer.delivery(unrelatedScope, input.operationId)).toBeNull();
      expect(await claims.previewPendingClaim(claimantScope, selection)).toBeNull();
      expect(await origin.verify(claimantScope, { requestId, inviteId: delivery.inviteId, purpose: "PERSON_CLAIM", token: "wrong" })).toBeNull();
      expect(await origin.verify(claimantScope, { requestId, inviteId: delivery.inviteId, purpose: "PERSON_CLAIM", token: delivery.token }))
        .toMatchObject({ accountId: claimant, requestId, verified: true });
      expect(await origin.initialPersons!(unrelatedScope, { requestId, inviteId: delivery.inviteId, afterPersonId: null })).toBeNull();
      expect(await origin.initialPersons!(claimantScope, { requestId, inviteId: delivery.inviteId, afterPersonId: null }))
        .toMatchObject({ persons: [{ personId: person, displayName: "First traveler" }] });
      const preview = await claims.previewPendingClaim(claimantScope, selection);
      expect(preview?.proposedAccess).toBe("READ");
      if (!preview) throw Error("CLAIM_PREVIEW_REQUIRED");
      const submit = { ...selection, kind: "SUBMIT_PENDING_CLAIM" as const, operationId: randomUUID(),
        expectedRevision: null, expectedPreviewDigest: preview.previewDigest, explicitConsent: true as const };
      await admin();
      await db.exec(`CREATE TABLE public.profiles(id uuid PRIMARY KEY);
        INSERT INTO public.profiles SELECT user_id FROM public.journey_members WHERE user_id IS NOT NULL;
        ALTER TABLE public.journey_members ADD CONSTRAINT journey_members_user_id_fkey
          FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE SET NULL;`);
      const claimResponse = await tripClaimResolutionBoundary(
        new Request(`https://api.example.test/v2/trips/${trip}/claim-request-operations`, {
          method: "POST", headers: { "Idempotency-Key": submit.operationId }, body: JSON.stringify(submit),
        }),
        { id: claimant, accountClass: "NORMAL_ACCOUNT" },
        claims,
        async () => {
          await admin();
          await db.query("INSERT INTO public.profiles(id) VALUES ($1) ON CONFLICT DO NOTHING", [claimant]);
        },
      );
      expect(claimResponse.status).toBe(200);
      expect(await claimResponse.json()).toMatchObject({ status: "RECORDED", receipt: { outcome: "PENDING_REVIEW" } });
      await admin();
      expect((await db.query("SELECT revision FROM public.trip_claim_requests WHERE request_id=$1", [requestId])).rows)
        .toEqual([{ revision: 1 }]);
      expect(await f.resolver(owner)).toBe(true);
      expect((await db.query("SELECT public.trip_claim_resolution_state('request',$1,$2,$3) result",
        [owner, trip, JSON.stringify({ requestId })])).rows[0]).toMatchObject({
        result: { snapshot: { requestId } },
      });
      expect(await claims.readRequestView(ownerScope, requestId)).toMatchObject({
        eligibleActions: ["CONFIRM", "CHOOSE_ANOTHER", "CREATE_NEW", "REJECT"],
      });
      expect(await claims.readRequestView(unrelatedScope, requestId)).toBeNull();
      const confirm = { kind: "RESOLVE_CLAIM_REQUEST" as const, requestId, expectedRevision: 1,
        operationId: randomUUID(), decision: { kind: "CONFIRM" as const } };
      expect(await claims.resolveClaimRequest(unrelatedScope, confirm)).toEqual({ status: "DENIED" });
      await admin();
      const statement = "SELECT revision,access_revision FROM public.trip_core_read_state WHERE trip_id=$1";
      const [beforeLink] = (await db.query<{ revision: number; access_revision: number }>(statement, [trip])).rows;
      const linked = await claims.resolveClaimRequest(ownerScope, confirm);
      expect(linked).toMatchObject({ status: "RECORDED", receipt: { outcome: "LINKED", effects: { linkedPersonId: person } } });
      expect(await claims.resolveClaimRequest(ownerScope, confirm)).toEqual(linked);
      if (linked.status !== "RECORDED") throw Error("CLAIM_LINK_REQUIRED");
      expect(await claims.recoverOperation(ownerScope, { requestId, operationId: confirm.operationId, intentDigest: linked.receipt.intentDigest }))
        .toEqual({ status: "FOUND", receipt: linked.receipt });
      expect(await issuer.delivery(ownerScope, input.operationId)).toBeNull();
      expect(await origin.verify(unrelatedScope, { requestId: randomUUID(), inviteId: delivery.inviteId,
        purpose: "PERSON_CLAIM", token: delivery.token })).toBeNull();
      await admin();
      expect((await db.query("SELECT user_id,status FROM public.journey_members WHERE id=$1", [person])).rows)
        .toEqual([{ user_id: claimant, status: "linked" }]);
      expect((await db.query("SELECT used_count,is_active FROM public.journey_invites WHERE id=$1", [delivery.inviteId])).rows)
        .toEqual([{ used_count: 1, is_active: false }]);
      expect((await db.query("SELECT count(*)::int AS n FROM public.trip_claim_provisional_grants")).rows).toEqual([{ n: 0 }]);
      expect((await db.query(statement, [trip])).rows)
        .toEqual([{ revision: beforeLink.revision + 1, access_revision: beforeLink.access_revision + 1 }]);

      const otherPerson = randomUUID();
      await db.query("INSERT INTO public.journey_members(id,trip_id,display_name,role,status) VALUES ($1,$2,'Other traveler','group_member','unlinked')",
        [otherPerson, trip]);
      const [beforeLifecycle] = (await db.query(statement, [trip])).rows;
      const activeOperationId = randomUUID();
      const active = await issuer.issue(ownerScope, { ...input, operationId: activeOperationId });
      if (active.status !== "RECORDED") throw Error("INVITE_NOT_ISSUED");
      const oldLink = await issuer.delivery(ownerScope, activeOperationId);
      if (!oldLink) throw Error("INVITE_NOT_DELIVERABLE");
      const linkRequest = { requestId: randomUUID(), inviteId: oldLink.inviteId, purpose: "PERSON_CLAIM" as const, token: oldLink.token };
      expect(await origin.verify(unrelatedScope, linkRequest)).not.toBeNull();
      const nextSelection = { requestId: linkRequest.requestId, inviteId: oldLink.inviteId, requestedPersonId: otherPerson };
      const nextPreview = await claims.previewPendingClaim(unrelatedScope, nextSelection);
      if (!nextPreview) throw Error("CLAIM_PREVIEW_REQUIRED");
      expect(await claims.submitPendingClaim(unrelatedScope, { ...submit, ...nextSelection, operationId: randomUUID(),
        expectedPreviewDigest: nextPreview.previewDigest })).toMatchObject({ status: "RECORDED", receipt: { outcome: "PENDING_REVIEW" } });
      const rotate = { kind: "ROTATE" as const, operationId: randomUUID(), inviteId: oldLink.inviteId,
        expiresAt: input.expiresAt, maxUses: 2 };
      await expect(issuer.lifecycle!(unrelatedScope, rotate)).resolves.toEqual({ status: "DENIED" });

      // An issuance failure cannot close the old link or consume the rotation operation.
      await admin();
      await db.exec("UPDATE public.trip_claim_resolution_policy SET enabled=false");
      expect(await issuer.lifecycle!(ownerScope, rotate)).toEqual({ status: "DENIED" });
      expect(await issuer.recover(ownerScope, rotate.operationId)).toEqual({ status: "ABSENT_UNCONFIRMED" });
      await admin();
      await db.exec("UPDATE public.trip_claim_resolution_policy SET enabled=true");
      expect(await issuer.delivery(ownerScope, activeOperationId)).toEqual(oldLink);
      await admin();
      const inviteCountSql = "SELECT count(*)::int AS n FROM public.trip_claim_general_invite_purposes";
      const { rows: inviteCount } = await db.query(inviteCountSql);
      // Fail at the old-link write after inserting the replacement and both receipts.
      await db.exec(`CREATE FUNCTION fixture_deny_rotation() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'FIXTURE_OLD_LINK_UPDATE_DENIED' USING ERRCODE='42501'; END $$;
        CREATE TRIGGER fixture_deny_rotation BEFORE UPDATE ON public.journey_invites
        FOR EACH ROW WHEN (OLD.id='${oldLink.inviteId}'::uuid) EXECUTE FUNCTION fixture_deny_rotation();`);
      expect(await issuer.lifecycle!(ownerScope, rotate)).toEqual({ status: "DENIED" });
      expect(await issuer.recover(ownerScope, rotate.operationId)).toEqual({ status: "ABSENT_UNCONFIRMED" });
      expect(await issuer.delivery(ownerScope, activeOperationId)).toEqual(oldLink);
      await admin();
      expect((await db.query(inviteCountSql)).rows).toEqual(inviteCount);
      await db.exec("DROP TRIGGER fixture_deny_rotation ON public.journey_invites; DROP FUNCTION fixture_deny_rotation()");

      const wire = await tripGeneralInviteBoundary(new Request(`https://api.example.test/v2/trips/${trip}/general-invite-operations`, {
        method: "POST", headers: { "Idempotency-Key": rotate.operationId }, body: JSON.stringify(rotate),
      }), { id: owner, accountClass: "NORMAL_ACCOUNT" }, issuer);
      expect(wire.status).toBe(200);
      const rotated = await issuer.lifecycle!(ownerScope, rotate);
      expect(await wire.json()).toEqual(rotated);
      if (rotated.status !== "RECORDED" || rotated.receipt.outcome !== "GENERAL_INVITE_ROTATED") throw Error("INVITE_NOT_ROTATED");
      expect(await issuer.recover(ownerScope, rotate.operationId)).toEqual({ status: "FOUND", receipt: rotated.receipt });
      expect(await issuer.delivery(ownerScope, activeOperationId)).toBeNull();
      expect(await origin.verify(unrelatedScope, linkRequest)).toBeNull();
      expect(await origin.initialPersons!(unrelatedScope, { requestId: linkRequest.requestId, inviteId: oldLink.inviteId, afterPersonId: null })).toBeNull();
      expect(await claims.readRequestView(ownerScope, linkRequest.requestId)).toMatchObject({ eligibleActions: ["REJECT"] });
      expect(await claims.resolveClaimRequest(ownerScope, { ...confirm, requestId: linkRequest.requestId, operationId: randomUUID() }))
        .toEqual({ status: "DENIED" });

      const replacement = await issuer.delivery(ownerScope, rotated.receipt.replacement.operationId);
      if (!replacement) throw Error("REPLACEMENT_NOT_DELIVERABLE");
      expect(replacement.inviteId).not.toBe(oldLink.inviteId);
      expect(replacement.token).not.toBe(oldLink.token);
      const close = { kind: "CLOSE" as const, operationId: randomUUID(), inviteId: replacement.inviteId };
      // Current managers can still revoke while issuing is suspended.
      await admin();
      await db.exec("UPDATE public.trip_claim_resolution_policy SET enabled=false");
      const closed = await issuer.lifecycle!(ownerScope, close);
      expect(closed).toMatchObject({ status: "RECORDED", receipt: { outcome: "GENERAL_INVITE_CLOSED", inviteId: replacement.inviteId } });
      expect(await issuer.lifecycle!(ownerScope, close)).toEqual(closed);
      expect(await issuer.lifecycle!(ownerScope, { ...close, inviteId: oldLink.inviteId })).toEqual({ status: "CONFLICT" });
      await admin();
      await db.exec("UPDATE public.trip_claim_resolution_policy SET enabled=true");
      expect(await issuer.delivery(ownerScope, replacement.operationId)).toBeNull();
      expect(await origin.verify(unrelatedScope, { ...linkRequest, requestId: randomUUID(), inviteId: replacement.inviteId, token: replacement.token })).toBeNull();
      await admin();
      expect((await db.query("SELECT revision,access_revision FROM public.trip_core_read_state WHERE trip_id=$1", [trip])).rows)
        .toEqual([beforeLifecycle]);

      // Install the additive stable lifecycle after legacy receipt and claim verification.
      await db.exec("ALTER TABLE public.trips ADD COLUMN end_date date");
      const stableInstall = await sql("tripClaimStableInvite.sql");
      const stableRollback = await sql("tripClaimStableInviteRollback.sql");
      await db.exec(stableInstall);
      await db.exec(stableRollback);
      expect((await db.query("SELECT to_regclass('public.trip_claim_stable_invites') AS stable")).rows)
        .toEqual([{ stable: null }]);
      await db.exec(stableInstall);
      const snapshot = async (actor = owner) => connection.withLease(async lease =>
        (await lease.query("SELECT public.trip_claim_stable_invite_snapshot($1,$2) AS result", [actor, trip])).rows[0].result);
      const mutate = async (operationId: string, action: string, inviteId: string | null = null, maxUses: number | null = null, actor = owner) =>
        connection.withLease(async lease => (await lease.query(
          "SELECT public.trip_claim_stable_invite_mutate($1,$2,$3,$4,$5,$6) AS result",
          [actor, trip, operationId, action, inviteId, maxUses],
        )).rows[0].result);
      expect(await snapshot()).toBeNull();
      await expect(snapshot(unrelated)).rejects.toMatchObject({ code: "42501" });

      const openId = randomUUID();
      const opened = await mutate(openId, "OPEN");
      expect(opened).toMatchObject({ operationId: openId, receiptVersion: 3,
        outcome: "GENERAL_INVITE_ISSUED", expiresAt: "9999-12-31T23:59:59+00:00" });
      const initial = await snapshot() as { inviteId: string; token: string; revision: number };
      expect(initial).toMatchObject({ accountId: owner, tripId: trip, status: "OPEN",
        expiresAt: null, maxUses: null, issueOperationId: openId });
      expect(await mutate(openId, "OPEN")).toEqual(opened);
      await expect(mutate(randomUUID(), "OPEN", initial.inviteId)).rejects.toMatchObject({ code: "23505" });
      const stableRequest = { requestId: randomUUID(), inviteId: initial.inviteId,
        purpose: "PERSON_CLAIM" as const, token: initial.token };
      const originalBinding = await origin.verify(unrelatedScope, stableRequest);
      expect(originalBinding).not.toBeNull();
      const stableSelection = { requestId: stableRequest.requestId, inviteId: stableRequest.inviteId, requestedPersonId: otherPerson };
      const stablePreview = await claims.previewPendingClaim(unrelatedScope, stableSelection);
      if (!stablePreview) throw Error("STABLE_CLAIM_PREVIEW_REQUIRED");
      const submitted = await claims.submitPendingClaim(unrelatedScope, { ...submit, ...stableSelection,
        operationId: randomUUID(), expectedPreviewDigest: stablePreview.previewDigest });
      expect(submitted).toMatchObject({ status: "RECORDED", receipt: { outcome: "PENDING_REVIEW" } });

      await admin();
      await db.exec("UPDATE public.trips SET end_date=(clock_timestamp() AT TIME ZONE 'UTC')::date+4");
      const scheduled = await snapshot() as { inviteId: string; token: string; revision: number; expiresAt: string };
      expect(scheduled).toMatchObject({ inviteId: initial.inviteId, token: initial.token, revision: initial.revision + 2 });
      await admin();
      const cutoff = (await db.query("SELECT (((end_date+8)::timestamp AT TIME ZONE 'UTC')::text) AS value FROM public.trips WHERE id=$1", [trip])).rows[0];
      expect(Date.parse(scheduled.expiresAt)).toBe(Date.parse(String((cutoff as {value:string}).value)));
      expect(await origin.verify(unrelatedScope, stableRequest)).toEqual(originalBinding);
      expect(await claims.readRequestView(ownerScope, stableRequest.requestId)).toMatchObject({ eligibleActions: expect.arrayContaining(["CONFIRM"]) });
      expect(await issuer.recover(ownerScope, openId)).toEqual({ status: "FOUND", receipt: opened });
      expect(await mutate(openId, "OPEN")).toEqual(opened);
      const nextApplicant = randomUUID(), nextPerson = randomUUID(), nextRequestId = randomUUID();
      await admin();
      await db.query("INSERT INTO auth.users(id) VALUES ($1)", [nextApplicant]);
      await db.query("INSERT INTO public.profiles(id) VALUES ($1),($2) ON CONFLICT DO NOTHING", [unrelated, nextApplicant]);
      await db.query("INSERT INTO public.journey_members(id,trip_id,display_name,role,status) VALUES ($1,$2,'Another traveler','group_member','unlinked')", [nextPerson, trip]);
      const nextScope = { actorAccountId: nextApplicant, tripId: trip };
      expect(await origin.verify(nextScope, { ...stableRequest, requestId: nextRequestId })).not.toBeNull();
      const secondStableSelection = { requestId: nextRequestId, inviteId: initial.inviteId, requestedPersonId: nextPerson };
      const secondStablePreview = await claims.previewPendingClaim(nextScope, secondStableSelection);
      if (!secondStablePreview) throw Error("STABLE_SECOND_CLAIM_PREVIEW_REQUIRED");
      expect(await claims.submitPendingClaim(nextScope, { ...submit, ...secondStableSelection,
        operationId: randomUUID(), expectedPreviewDigest: secondStablePreview.previewDigest }))
        .toMatchObject({ status: "RECORDED", receipt: { outcome: "PENDING_REVIEW" } });
      for (const id of [stableRequest.requestId, nextRequestId]) {
        expect(await claims.resolveClaimRequest(ownerScope, { ...confirm, requestId: id, operationId: randomUUID() }))
          .toMatchObject({ status: "RECORDED", receipt: { outcome: "LINKED" } });
      }
      await admin();
      expect((await db.query("SELECT used_count,is_active FROM public.journey_invites WHERE id=$1", [initial.inviteId])).rows)
        .toEqual([{ used_count: 2, is_active: true }]);

      // Place the previous cutoff in the past to test a boundary without a timer.
      await admin();
      await db.query("UPDATE public.trip_claim_stable_invites SET effective_deadline=clock_timestamp()-interval '1 second' WHERE invite_id=$1", [initial.inviteId]);
      const projectedExpired = await snapshot();
      expect(projectedExpired).toMatchObject({ status: "EXPIRED", revision: scheduled.revision + 1 });
      expect(projectedExpired).not.toHaveProperty("token");
      expect(await issuer.delivery(ownerScope, openId)).toBeNull();
      expect(await origin.verify(unrelatedScope, stableRequest)).toBeNull();
      await admin();
      await db.exec("UPDATE public.trips SET end_date=NULL");
      expect(await snapshot()).toEqual(projectedExpired);

      const reopenedId = randomUUID();
      const reopen = await mutate(reopenedId, "OPEN", initial.inviteId, 2);
      expect(reopen).toMatchObject({ operationId: reopenedId, outcome: "GENERAL_INVITE_ISSUED" });
      await expect(mutate(reopenedId, "OPEN", null, 2)).rejects.toMatchObject({ code: "23505" });
      const reopened = await snapshot() as { inviteId: string; token: string; revision: number };
      expect(reopened).toMatchObject({ status: "OPEN", expiresAt: null, maxUses: 2, issueOperationId: reopenedId });
      expect(reopened.inviteId).not.toBe(initial.inviteId);
      expect(await issuer.delivery(ownerScope, openId)).toBeNull();
      await expect(snapshot(traveler)).rejects.toMatchObject({ code: "42501" });
      await admin();
      await db.exec("UPDATE public.trip_core_activation_gate SET organizer_enabled=true");
      const [currentAccess] = (await db.query<{ access_revision: number }>(
        "SELECT access_revision FROM public.trip_core_read_state WHERE trip_id=$1", [trip],
      )).rows;
      await f.gateway();
      expect(await f.execute(owner, f.makeCommand(true, Number(currentAccess.access_revision))))
        .toMatchObject({ outcome: "APPLIED" });
      await expect(snapshot(traveler)).rejects.toMatchObject({ code: "42501" });
      await admin();
      await db.exec(await sql("tripClaimStableInviteManager.sql"));
      expect(await snapshot(traveler)).toEqual({
        accountId: traveler, tripId: trip, inviteId: reopened.inviteId, issueOperationId: reopenedId,
        status: "OPEN", revision: reopened.revision, expiresAt: null, maxUses: 2, managementOnly: true,
      });
      await expect(snapshot(unrelated)).rejects.toMatchObject({ code: "42501" });
      const resetId = randomUUID();
      await expect(mutate(resetId, "RESET", reopened.inviteId)).rejects.toMatchObject({ code: "23505" });
      const reset = await mutate(resetId, "RESET", reopened.inviteId, 2, traveler);
      expect(reset).toMatchObject({ operationId: resetId, inviteId: reopened.inviteId, outcome: "GENERAL_INVITE_ROTATED" });
      expect(await mutate(resetId, "RESET", reopened.inviteId, 2, traveler)).toEqual(reset);
      expect(await issuer.delivery(ownerScope, reopenedId)).toBeNull();

      const resetLink = await snapshot(traveler) as { inviteId: string; token: string; revision: number };
      expect(resetLink.token).toEqual(expect.any(String));
      expect(await snapshot()).toMatchObject({ inviteId: resetLink.inviteId, status: "OPEN", managementOnly: true });
      expect(await snapshot()).not.toHaveProperty("token");
      expect(resetLink).toMatchObject({ maxUses: 2 });
      const closeId = randomUUID();
      const stableClosed = await mutate(closeId, "CLOSE", resetLink.inviteId);
      expect(stableClosed).toMatchObject({ operationId: closeId, outcome: "GENERAL_INVITE_CLOSED" });
      expect(await mutate(closeId, "CLOSE", resetLink.inviteId)).toEqual(stableClosed);
      expect(await snapshot()).not.toHaveProperty("token");
      expect(await snapshot()).toMatchObject({ status: "CLOSED", revision: resetLink.revision + 2 });

      await admin();
      await expect(db.exec(stableRollback)).rejects.toThrow("GENERAL_STABLE_INVITE_FORWARD_REPAIR_REQUIRED");
      await db.exec("ROLLBACK");

      // An unlisted traveler goes through the same standing Claim and Person transaction.
      await admin();
      const personSource = await readFile(new URL("../../supabase/dev-forward/trip-sustained-sync/20261024000300_trip_person_cloud_create.sql", import.meta.url), "utf8");
      const personTable = personSource.match(/CREATE TABLE public.trip_person_create_receipts \([\s\S]*?\n\);/)?.[0];
      if (!personTable) throw Error("PERSON_RECEIPT_TABLE_REQUIRED");
      // Substitute only the Person owner port, retaining its real same-transaction authorization check.
      await db.exec(`${personTable}
        CREATE FUNCTION public.trip_person_cloud_create_command(actor uuid, trip uuid, operation uuid, request jsonb)
        RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
        DECLARE person uuid:=(request->>'personId')::uuid; result jsonb;
        BEGIN
          IF public.trip_claim_resolution_person_allowed(actor,trip,operation,request) IS NOT TRUE
          THEN RAISE EXCEPTION 'FIXTURE_PERSON_NOT_AUTHORIZED'; END IF;
          INSERT INTO public.journey_members(id,trip_id,display_name,role,status)
            VALUES(person,trip,request->>'displayName','group_member','unlinked');
          result:=jsonb_build_object('receiptVersion',2,'actorAccountId',actor,'request',request,
            'person',jsonb_build_object('personId',person,'tripId',trip,'displayName',request->>'displayName',
              'status','unlinked','userId',NULL,'participationActive',true,'participationRevision',0),
            'acceptedAt',clock_timestamp());
          INSERT INTO public.trip_person_create_receipts(operation_id,actor_account_id,trip_id,person_id,request_payload,result_payload,accepted_at)
            VALUES(operation,actor,trip,person,request,result,clock_timestamp());
          RETURN result;
        END $$;
        REVOKE EXECUTE ON FUNCTION public.trip_person_cloud_create_command(uuid,uuid,uuid,jsonb) FROM PUBLIC;`);
      if (preimage === "prior-origin") {
        // The installed older Claim context requires a v2 Trip-create receipt.
        await db.exec(`DO $legacy$
          DECLARE routine text:=pg_get_functiondef('public.trip_claim_resolution_state(text,uuid,uuid,jsonb)'::regprocedure);
          BEGIN
            EXECUTE replace(routine, $original$RETURN (SELECT jsonb_build_object('version',1,'actorAccountId',actor,'tripId',trip,'requestId',r.request_id,'requestRevision',r.revision,
   'expectedEpoch',c.epoch,'expectedAccessRevision',c.access_revision) FROM public.trip_core_read_state c WHERE c.trip_id=trip);$original$,
              $legacy_context$RETURN 'null'::jsonb;$legacy_context$);
          END $legacy$;`);
      }
      await db.exec(await sql("tripClaimUnlistedTraveler.sql"));
      const newAccount = randomUUID();
      const newScope = { actorAccountId: newAccount, tripId: trip };
      await db.query("INSERT INTO auth.users(id) VALUES ($1)", [newAccount]);
      await db.query("INSERT INTO public.profiles(id) VALUES ($1)", [newAccount]);
      const newOperation = randomUUID();
      expect(await issuer.issue(ownerScope, { ...input, operationId: newOperation })).toMatchObject({ status: "RECORDED" });
      const newLink = await issuer.delivery(ownerScope, newOperation);
      if (!newLink) throw Error("INVITE_NOT_DELIVERABLE");
      const unlisted = { requestId: randomUUID(), inviteId: newLink.inviteId, requestedPersonId: null, requestedDisplayName: "New traveler 李" };
      expect(await claims.previewPendingClaim(newScope, unlisted)).toBeNull();
      expect(await origin.verify(newScope, { requestId: unlisted.requestId, inviteId: newLink.inviteId,
        purpose: "PERSON_CLAIM", token: newLink.token })).not.toBeNull();
      const unlistedPreview = await claims.previewPendingClaim(newScope, unlisted);
      if (!unlistedPreview) throw Error("UNLISTED_PREVIEW_REQUIRED");
      const newSubmit = { ...submit, ...unlisted, operationId: randomUUID(), expectedPreviewDigest: unlistedPreview.previewDigest };
      expect(await claims.submitPendingClaim(newScope, { ...newSubmit, requestedDisplayName: "Changed name" }))
        .toEqual({ status: "CONFLICT", currentRevision: null });
      const reviewed = await claims.submitPendingClaim(newScope, newSubmit);
      expect(reviewed).toMatchObject({ status: "RECORDED", receipt: { outcome: "PENDING_REVIEW" },
        snapshot: { originalPersonId: null, proposal: { kind: "UNLISTED", displayName: unlisted.requestedDisplayName }, provisionalGrant: null } });
      expect(await claims.submitPendingClaim(newScope, newSubmit)).toEqual(reviewed);
      expect(await claims.recoverOperation(newScope, { requestId: unlisted.requestId, operationId: newSubmit.operationId,
        intentDigest: claimResolutionIntentDigest(newScope, newSubmit) })).toMatchObject({ status: "FOUND" });
      expect(await claims.readRequestView(ownerScope, unlisted.requestId)).toMatchObject({
        eligibleActions: ["CHOOSE_ANOTHER", "CREATE_NEW", "REJECT"],
      });
      expect(await claims.readRequestView(unrelatedScope, unlisted.requestId)).toBeNull();
      const getClaim = (path: string, supported: boolean) => tripClaimResolutionBoundary(
        new Request(`https://api.example.test/v2/trips/${trip}/claim-requests${path}`,
          { headers: supported ? { [unlistedClaimSupportHeader]: "1" } : {} }),
        { id: owner, accountClass: "NORMAL_ACCOUNT" }, claims,
      );
      expect(await (await getClaim("", true)).json()).toMatchObject({
        entries: expect.arrayContaining([expect.objectContaining({ requestId: unlisted.requestId, originalPersonId: null })]),
      });
      expect(await (await getClaim("", false)).json()).toMatchObject({
        entries: expect.not.arrayContaining([expect.objectContaining({ requestId: unlisted.requestId })]),
      });
      expect((await getClaim(`/${unlisted.requestId}/decision-view`, false)).status).toBe(404);
      expect((await getClaim(`/${unlisted.requestId}/decision-view`, true)).status).toBe(200);
      await admin();
      expect((await db.query("SELECT used_count FROM public.journey_invites WHERE id=$1", [newLink.inviteId])).rows).toEqual([{ used_count: 0 }]);
      expect((await db.query("SELECT id FROM public.journey_members WHERE user_id=$1 OR display_name=$2", [newAccount, unlisted.requestedDisplayName])).rows).toEqual([]);
      const personContext = await claims.readCreatePersonContext!(ownerScope, unlisted.requestId);
      if (!personContext?.expectedEpoch || personContext.expectedAccessRevision === undefined) throw Error("PERSON_CONTEXT_REQUIRED");
      const create = { version: 2 as const, operationId: randomUUID(), personId: randomUUID(), tripId: trip,
        displayName: unlisted.requestedDisplayName, dataOwnership: "CLOUD_SHARED_AUTHORED" as const,
        expectedEpoch: personContext.expectedEpoch, expectedAccessRevision: personContext.expectedAccessRevision };
      const approve = { ...confirm, requestId: unlisted.requestId, operationId: randomUUID(),
        decision: { kind: "CREATE_NEW" as const, create } };
      expect(await claims.resolveClaimRequest(newScope, approve)).toEqual({ status: "DENIED" });
      const approvalResponse = await tripClaimResolutionBoundary(
        new Request(`https://api.example.test/v2/trips/${trip}/claim-request-operations`, {
          method: "POST", headers: { "Idempotency-Key": approve.operationId }, body: JSON.stringify(approve),
        }), { id: owner, accountClass: "NORMAL_ACCOUNT" }, claims,
      );
      expect(approvalResponse.status, String(f.sqlError())).toBe(200);
      const approved = await approvalResponse.json();
      expect(await claims.resolveClaimRequest(ownerScope, approve)).toEqual(approved);
      expect(approved).toMatchObject({ status: "RECORDED", receipt: { outcome: "LINKED",
        effects: { linkedPersonId: create.personId, personCreateReceipt: { request: create } } } });
      expect(await claims.recoverOperation(ownerScope, { requestId: unlisted.requestId, operationId: approve.operationId,
        intentDigest: claimResolutionIntentDigest(ownerScope, approve) })).toMatchObject({ status: "FOUND", receipt: { outcome: "LINKED" } });
      await admin();
      expect((await db.query("SELECT id,status,display_name FROM public.journey_members WHERE user_id=$1", [newAccount])).rows)
        .toEqual([{ id: create.personId, status: "linked", display_name: create.displayName }]);
      expect((await db.query("SELECT used_count FROM public.journey_invites WHERE id=$1", [newLink.inviteId])).rows).toEqual([{ used_count: 1 }]);
      expect((await db.query("SELECT count(*)::int AS n FROM public.trip_person_create_receipts WHERE operation_id=$1", [create.operationId])).rows).toEqual([{ n: 1 }]);

      // The original legacy signed result is still intact and inaccessible after its own exhaustion.
      expect(await issuer.recover(ownerScope, input.operationId)).toEqual({ status: "FOUND", receipt: issuedReceipt });
      expect(await issuer.delivery(ownerScope, input.operationId)).toBeNull();

    } finally {
      await f.db.close();
    }
  },
);
