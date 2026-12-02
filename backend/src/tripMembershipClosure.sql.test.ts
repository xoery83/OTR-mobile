import { createTripPersonCloudCreatePgPort } from "./tripPersonCloudCreatePg";
import { tripPersonCloudCreateBoundary } from "./tripPersonCloudCreateHttp";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { createClaimMembershipPgFixture } from "./__fixtures__/tripClaimMembershipPg";
import { definition } from "./__fixtures__/tripOrganizerPg";
import { composeClaimResolutionPg } from "./tripClaimResolutionPg";
import { createDirectedClaimResolutionSqlEffects } from "./tripClaimResolutionCore";
import { executeMemberClaim } from "./tripMemberClaimAuthority";
import { createTripMemberClaimPgPort } from "./tripMemberClaimPg";
import { composeDirectedInviteReader } from "./tripDirectedInviteReadPg";
import { createCoreMemberAccessPort } from "./tripCoreMemberAccess";
import { readRosterRows, projectTripRoster } from "./tripPeopleRead";
import { claimResolutionIntentDigest } from "./tripClaimResolutionAdapter";
import { coreMemberRevokeCommandSchema } from "../../src/domain/trip/tripCoreMemberAccess";
import type { ClaimResolutionCommand } from "../../src/data/api/claimResolutionContracts";
const modulePath = process.env.OTR_R03_PGLITE_MODULE, parentPath = process.env.OTR_R03_MEMBER_SQL;
const ownerDir = process.env.OTR_R03_PERSON_OWNER_SQL_DIR;
const installedPersonEvidence = process.env.OTR_R03_INSTALLED_PERSON_EVIDENCE;
const file = (path: string) => readFile(new URL(`../../${path}`, import.meta.url), "utf8");
const hash = async (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
it.skipIf(!modulePath || !parentPath || !ownerDir).each((["CONFIRM", "STANDING_DIRECTED", "STANDING_ALTERNATE", "STANDING_CREATE_NEW", "STANDING_REJECT", "CHOOSE_ANOTHER", "CREATE_NEW", "REJECT", "CREATE_NEW_ROLLBACK", "CREATE_NEW_LOST_ROLE", "DELEGATED_PERSON_HTTP", "DELEGATED_PERSON_FIRST_RECEIPT"] as const).filter(scenario => scenario !== "DELEGATED_PERSON_FIRST_RECEIPT" || !!installedPersonEvidence))(
  "closes normal invitation→%s→membership/read→role/demotion→Owner removal on the existing owning pipeline", async scenario => {
  const firstReceipt = scenario === "DELEGATED_PERSON_FIRST_RECEIPT";
  const f = await createClaimMembershipPgFixture(modulePath!, parentPath!);
  const { db, trip, owner, traveler: organizer, elsewhere, admin, connection } = f;
  const [b, outsider, initialPerson, anotherPerson] = Array.from({ length: 4 }, randomUUID);
  let stage = "setup";
  try {
    await f.applyAuthRoles();
    await admin();
    await db.exec(`CREATE ROLE supabase_admin; CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE otr_trip_core_v2_writer;
      CREATE ROLE otr_trip_person_command_gateway LOGIN NOINHERIT CONNECTION LIMIT 1;
      CREATE SCHEMA otr_auth_guest_composite;
      CREATE FUNCTION otr_auth_guest_composite.has_scope() RETURNS boolean LANGUAGE sql AS 'SELECT false';
      CREATE FUNCTION otr_auth_guest_composite.scope_allowed(uuid,uuid,uuid,text) RETURNS boolean LANGUAGE sql AS 'SELECT false';
      CREATE TABLE public.trip_sustained_dev_policy(actor_account_id uuid,enabled boolean,revoked_at timestamptz);
      CREATE TABLE public.trip_create_receipts(operation_id uuid);
      CREATE TABLE public.trip_metadata_update_receipts(operation_id uuid);
      INSERT INTO auth.users(id) VALUES ('${b}'),('${outsider}');
      INSERT INTO public.journey_members(id,trip_id,display_name,role,status,linked_at)
       VALUES ('${initialPerson}','${trip}','Traveler 李','group_member','unlinked',NULL),
        ('${anotherPerson}','${trip}','Traveler 李','group_member','unlinked',NULL);
      INSERT INTO public.journey_members(id,trip_id,user_id,display_name,role,status)
       VALUES (gen_random_uuid(),'${elsewhere}','${owner}','Prior co-traveler A','group_member','linked'),
        (gen_random_uuid(),'${elsewhere}','${b}','Prior co-traveler B','group_member','linked');
      UPDATE public.trip_core_activation_gate SET organizer_enabled=true;`);
    const personBase = await file("supabase/dev-forward/trip-sustained-sync/20261024000300_trip_person_cloud_create.sql");
    const personTable = personBase.match(/CREATE TABLE public.trip_person_create_receipts \([\s\S]*?\n\);/)?.[0];
    if (!personTable) throw Error("PERSON_TABLE_REQUIRED");
    await db.exec(personTable);
    await db.exec(definition(personBase, "trip_person_create_receipt_guard"));
    await db.exec(`CREATE TRIGGER person_receipt_guard BEFORE INSERT OR UPDATE OR DELETE ON public.trip_person_create_receipts
      FOR EACH ROW EXECUTE FUNCTION public.trip_person_create_receipt_guard();
      SET otr.auth.claim_resolution_candidate='SOURCE_ONLY_20261115';`);
    await db.exec(await file("backend/sql/tripClaimResolutionState.sql"));
    await db.exec(await file("backend/sql/tripClaimResolutionFinalize.sql"));
    for (const name of ["trip_sustained_dev_scope_allowed", "trip_person_cloud_create_command", "trip_person_cloud_create_result"])
      await db.exec(await readFile(join(ownerDir!, `${name}.private.sql`), "utf8"));
    await db.exec("SET otr.r03.local_fixture='DISPOSABLE'");
    await db.exec(await file("docs/ops/r03-trip-authority-20261129/person-v2.local.sql"));
    await db.exec(`CREATE OR REPLACE FUNCTION fixture_core_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF TG_TABLE_NAME='trip_core_read_state' AND session_user='postgres' THEN RETURN NEW; END IF;
      IF TG_TABLE_NAME='trip_core_read_state' THEN
       IF TG_OP='UPDATE' AND NEW.trip_id IS NOT DISTINCT FROM OLD.trip_id
       AND NEW.epoch IS NOT DISTINCT FROM OLD.epoch AND NEW.revision=OLD.revision+1 AND NEW.access_revision=OLD.access_revision+1
       AND public.trip_claim_resolution_read_state_allowed(NEW.trip_id) IS TRUE THEN RETURN NEW; END IF;
      END IF;
      IF public.trip_core_member_write_allowed(TG_TABLE_NAME,TG_OP,to_jsonb(NEW),to_jsonb(OLD)) IS NOT TRUE
       THEN RAISE EXCEPTION 'FIXTURE_GUARD_REJECTED'; END IF; RETURN NEW; END $$;
      GRANT EXECUTE ON FUNCTION public.trip_claim_resolution_state(text,uuid,uuid,jsonb),
       public.trip_claim_resolution_finalize(uuid,uuid,text) TO otr_trip_core_v2_gateway;
      UPDATE public.trip_claim_resolution_policy SET enabled=true,trip_id='${trip}',
       actors=ARRAY['${owner}'::uuid,'${organizer}'::uuid,'${b}'::uuid],
       opens_at=now()-interval '1 minute',closes_at=now()+interval '1 hour';
      SET otr.auth.directed_reader_install='REVIEWED_DIRECTED_READER_CANDIDATE_20261114';`);
    await db.exec(await file("backend/sql/tripDirectedInviteRead.sql"));
    await db.exec("GRANT EXECUTE ON FUNCTION public.trip_directed_invite_read(text,uuid,uuid) TO otr_trip_core_v2_gateway");
    const currentAccess = async () => {
      await admin();
      return (await db.query<{ access_revision: number }>("SELECT access_revision FROM public.trip_core_read_state WHERE trip_id=$1", [trip])).rows[0].access_revision;
    };
    const member = createCoreMemberAccessPort(connection, hash);
    await member.execute(owner, trip, f.makeCommand(true, await currentAccess()));
    if (scenario === "DELEGATED_PERSON_HTTP" || firstReceipt) {
      if (firstReceipt) {
        await admin();
        const { installedDefinitions } = JSON.parse(await readFile(installedPersonEvidence!, "utf8")) as
          { installedDefinitions: Record<string, string> };
        for (const definition of Object.values(installedDefinitions)) await db.exec(definition);
        await db.exec(`ALTER TABLE public.trip_create_receipts ADD COLUMN actor_account_id uuid,
          ADD COLUMN trip_id uuid, ADD COLUMN request_payload jsonb;
          CREATE TABLE public.itinerary_events(id uuid,trip_id uuid,owner_account_id uuid,experience_family text);
          CREATE TABLE public.trip_flight_intents(event_id uuid,trip_id uuid,qualification text);
          CREATE TABLE public.trip_booking_item_links(item_id uuid,trip_id uuid,active boolean);
          CREATE TABLE public.itinerary_transport_services(event_id uuid,trip_id uuid);`);
        const candidate = await file("backend/sql/r03-person-first-receipt/candidate.sql");
        await db.exec(candidate);
        const { rows } = await db.query<{ digest: string }>(`SELECT
          encode(sha256(convert_to(pg_get_functiondef(
            'public.trip_person_cloud_create_result(uuid,uuid,uuid)'::regprocedure),'UTF8')),'hex') AS digest`);
        expect(rows[0].digest).toBe("9db01ff786e4d9731c2712d3e9ffbdb12e3f93ca2a96cd6c7f133f93fd8d708e");
        await expect(db.exec(candidate)).rejects.toThrow("R03_PERSON_RECEIPT_PREIMAGE_DRIFT");
      }
      stage = "delegated-person-http";
      const accessRevision = await currentAccess();
      if (!firstReceipt) await db.query("INSERT INTO public.trip_sustained_dev_policy VALUES($1,true,NULL),($2,true,NULL)", [owner, organizer]);
      await db.exec(`GRANT EXECUTE ON FUNCTION
        public.trip_person_cloud_create_command(uuid,uuid,uuid,jsonb),
        public.trip_person_cloud_create_result(uuid,uuid,uuid)
        TO otr_trip_person_command_gateway;`);
      await db.exec(`CREATE OR REPLACE FUNCTION fixture_core_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
        IF TG_TABLE_NAME='trip_core_read_state' AND session_user='otr_trip_person_command_gateway' THEN
          IF TG_OP='UPDATE' AND NEW.trip_id=OLD.trip_id AND NEW.epoch=OLD.epoch
            AND NEW.revision=OLD.revision+1 AND NEW.access_revision=OLD.access_revision+1 THEN RETURN NEW; END IF;
        END IF;
        IF public.trip_core_member_write_allowed(TG_TABLE_NAME,TG_OP,to_jsonb(NEW),to_jsonb(OLD)) IS NOT TRUE
          THEN RAISE EXCEPTION 'FIXTURE_GUARD_REJECTED'; END IF;
        RETURN NEW; END $$;`);
      let personError = "";
      const personConnection = { withLease: async <T>(work: Parameters<typeof connection.withLease<T>>[0]) => {
        await db.exec("SET SESSION AUTHORIZATION otr_trip_person_command_gateway");
        return work({ retire() {}, query: async (sql, parameters) => {
          try { return await db.query<Record<string, unknown>>(sql, parameters ? [...parameters] : []); }
          catch (error) { personError = (error as Error).message; throw error; }
        } });
      } };
      const defaultPort = createTripPersonCloudCreatePgPort(personConnection);
      const port = createTripPersonCloudCreatePgPort(personConnection, { existingOwnerV2: true });
      const canReadTrip = async (actor: string, scopeTrip: string) => connection.withLease(async lease => {
        await lease.query("BEGIN");
        try {
          await lease.query("SELECT set_config('otr.core.actor',$1,true),set_config('otr.core.trip',$2,true)", [actor, scopeTrip]);
          await readRosterRows(lease, actor, scopeTrip);
          await lease.query("COMMIT");
          return true;
        } catch {
          await lease.query("ROLLBACK");
          return false;
        }
      });
      const command = {
        version: 2, tripId: trip, personId: randomUUID(), operationId: randomUUID(),
        expectedEpoch: f.epoch, expectedAccessRevision: accessRevision,
        dataOwnership: "CLOUD_SHARED_AUTHORED", displayName: "Added by Organizer",
      };
      const endpoint = `https://fixture.invalid/v2/trips/${trip}`;
      const post = (actor: string, p = port, body = command) => tripPersonCloudCreateBoundary(new Request(`${endpoint}/people`, {
        method: "POST", headers: { "Idempotency-Key": body.operationId }, body: JSON.stringify(body),
      }), actor, canReadTrip, p);
      const recover = (actor: string, operation = command.operationId, base = endpoint) => tripPersonCloudCreateBoundary(new Request(
        `${base}/person-create-operations/${operation}`,
      ), actor, canReadTrip, port);
      if (firstReceipt) {
        const missing = await recover(organizer);
        expect(missing.status, personError).toBe(404);
        expect(await missing.json()).toMatchObject({ error: { code: "PERSON_CREATE_NOT_FOUND" } });
        await admin();
        expect((await db.query("SELECT operation_id FROM public.trip_person_create_receipts")).rows).toEqual([]);
        expect((await db.query("SELECT id FROM public.journey_members WHERE id=$1", [command.personId])).rows).toEqual([]);
      }
      expect((await post(organizer, defaultPort)).status).toBe(503);
      const saved = await post(organizer);
      expect(saved.status, personError || await saved.clone().text()).toBe(201);
      const receipt = await saved.json();
      expect(receipt).toMatchObject({ receiptVersion: 2, actorAccountId: organizer, request: command });
      const recovered = await recover(organizer);
      expect(recovered.status).toBe(200);
      expect(await recovered.json()).toEqual(receipt);
      expect((await recover(b)).status).toBe(403);
      if (firstReceipt) {
        // Another legitimate manager cannot discover or recover the organizer's receipt.
        expect((await recover(owner)).status).toBe(404);
        expect((await recover(organizer, command.operationId, `https://fixture.invalid/v2/trips/${elsewhere}`)).status).toBe(403);
      }
      await member.execute(owner, trip, f.makeCommand(false, await currentAccess()));
      expect((await post(organizer, port, { ...command, expectedAccessRevision: await currentAccess(),
        personId: randomUUID(), operationId: randomUUID() })).status).toBe(403);
      if (firstReceipt) {
        expect((await recover(organizer, randomUUID())).status).toBe(403);
        expect((await recover(organizer)).status).toBe(403);
        const removal = coreMemberRevokeCommandSchema.parse({
          ...f.makeCommand(false, await currentAccess()), command: "REVOKE_LINKED_MEMBER_ACCESS",
          payload: { personId: f.travelerPerson, targetAccountId: organizer, coreEpoch: f.epoch },
        });
        await admin();
        await db.exec("UPDATE public.trip_core_activation_gate SET member_revoke_enabled=true");
        await member.execute(owner, trip, removal);
        expect((await recover(organizer, randomUUID())).status).toBe(403);
        expect((await recover(organizer)).status).toBe(403);

        // A retained legacy receipt still needs the legacy parent proof and exact Person readback.
        await admin();
        const legacy = {version:1,tripId:elsewhere,personId:randomUUID(),operationId:randomUUID(),
          tripCreateOperationId:randomUUID(),dataOwnership:"CLOUD_SHARED_AUTHORED",displayName:"Legacy traveler"};
        const oldReceipt = {receiptVersion:1,actorAccountId:f.other,request:legacy,
          person:{personId:legacy.personId,tripId:elsewhere,displayName:legacy.displayName,
            status:"unlinked",userId:null,participationActive:true,participationRevision:0},
          acceptedAt:new Date().toISOString()};
        await db.query("INSERT INTO public.trip_create_receipts VALUES($1,$2,$3,$4)",
          [legacy.tripCreateOperationId,f.other,elsewhere,{formatVersion:2}]);
        await db.query(`INSERT INTO public.journey_members(id,trip_id,display_name,role,status)
          VALUES($1,$2,$3,'group_member','unlinked')`,[legacy.personId,elsewhere,legacy.displayName]);
        await db.exec("ALTER TABLE public.trip_person_create_receipts DISABLE TRIGGER person_receipt_guard");
        await db.query(`INSERT INTO public.trip_person_create_receipts
          (operation_id,actor_account_id,trip_id,person_id,request_payload,result_payload)
          VALUES($1,$2,$3,$4,$5,$6)`,[legacy.operationId,f.other,elsewhere,legacy.personId,legacy,oldReceipt]);
        await db.exec("ALTER TABLE public.trip_person_create_receipts ENABLE TRIGGER person_receipt_guard");
        const retained = await recover(f.other, legacy.operationId, `https://fixture.invalid/v2/trips/${elsewhere}`);
        expect(retained.status).toBe(200);
        expect(await retained.json()).toEqual(oldReceipt);
        await admin();
        await db.query("DELETE FROM public.trip_create_receipts WHERE operation_id=$1", [legacy.tripCreateOperationId]);
        expect((await recover(f.other, legacy.operationId, `https://fixture.invalid/v2/trips/${elsewhere}`)).status).toBe(403);
      }
      await admin();
      expect((await db.query<{ n: number }>("SELECT count(*)::integer n FROM public.trip_person_create_receipts WHERE trip_id=$1", [trip])).rows[0].n).toBe(1);
      return;
    }
    const standing = scenario.startsWith("STANDING_");
    const choice = scenario === "STANDING_DIRECTED" ? "CONFIRM"
      : scenario === "STANDING_ALTERNATE" ? "CHOOSE_ANOTHER"
      : scenario === "STANDING_REJECT" ? "REJECT"
      : scenario === "STANDING_CREATE_NEW" ? "CREATE_NEW" : scenario === "CREATE_NEW_ROLLBACK" || scenario === "CREATE_NEW_LOST_ROLE" ? "CREATE_NEW" : scenario;
    const incoming = composeDirectedInviteReader(connection, { enabled: true })!;
    const issuer = scenario === "STANDING_ALTERNATE" ? organizer : owner;
    const issuingPort = standing ? createTripMemberClaimPgPort(connection, { mode: "DIRECTED_MANAGEMENT" }) : f.port();
    if (standing) {
      await admin();
      await db.exec("SET otr.auth.directed_issue_fixture='DISPOSABLE'");
      await db.exec(await file("docs/ops/r03-trip-authority-20261129/directed-issue.local.sql"));
      if (issuer === organizer) {
        await db.query(`INSERT INTO public.journey_members(id,trip_id,user_id,display_name,role,status)
          VALUES (gen_random_uuid(),$1,$2,'Prior co-traveler C','group_member','linked')`, [elsewhere, organizer]);
      }
    }
    const recipients = await incoming.recipients({ accountId: issuer, tripId: trip });
    const recipient = recipients?.recipients.find(row => row.accountId === b);
    if (!recipient) throw Error("NORMAL_RECIPIENT_REQUIRED");
    const issue = { kind: "ISSUE_TARGETED_INVITE" as const, operationId: randomUUID(), tripId: trip,
      personId: initialPerson, target: { kind: "REGISTERED_ACCOUNT" as const, accountId: recipient.accountId } };
    if (scenario === "STANDING_DIRECTED") {
      expect(recipients?.recipients).toHaveLength(2);
      expect(recipients?.recipients).toEqual(expect.arrayContaining([
        { accountId: b, displayName: "Prior co-traveler B" },
        { accountId: f.other, displayName: "QA" },
      ]));
      const foreign = { ...issue, operationId: randomUUID(), target: { ...issue.target, accountId: outsider } };
      expect(await executeMemberClaim(foreign, issuer, issuingPort)).toEqual({ status: "UNAVAILABLE" });
      expect(f.sqlError()).toMatchObject({ message: "MEMBER_INVITE_TARGET_DENIED" });
      expect(await executeMemberClaim({ ...issue, operationId: randomUUID() }, outsider, issuingPort)).toEqual({ status: "DENIED" });
      await admin();
      const foreignPerson = (await db.query<{ id: string }>("SELECT id FROM public.journey_members WHERE trip_id=$1 AND user_id=$2",
        [elsewhere, b])).rows[0].id;
      expect(await executeMemberClaim({ ...issue, personId: foreignPerson, operationId: randomUUID() }, issuer, issuingPort)).toEqual({ status: "DENIED" });
      await admin();
      await db.query("INSERT INTO public.journey_removed_users(trip_id,user_id,removed_by_user_id,reason) VALUES ($1,$2,$3,'MEMBER_REVOKED')",
        [elsewhere, b, owner]);
      expect(await incoming.recipients({ accountId: issuer, tripId: trip })).toEqual({
        version: 1, accountId: issuer, tripId: trip, recipients: [{ accountId: f.other, displayName: "QA" }],
      });
      expect(await executeMemberClaim({ ...issue, operationId: randomUUID() }, issuer, issuingPort)).toEqual({ status: "UNAVAILABLE" });
      expect(f.sqlError()).toMatchObject({ message: "MEMBER_INVITE_TARGET_DENIED" });
      await admin();
      await db.query("DELETE FROM public.journey_removed_users WHERE trip_id=$1 AND user_id=$2", [elsewhere, b]);
      expect(await incoming.recipients({ accountId: issuer, tripId: trip })).toEqual(recipients);
      await admin();
      expect((await db.query("SELECT id FROM public.journey_invites")).rows).toEqual([]);
    }
    const issued = await executeMemberClaim(issue, issuer, issuingPort);
    if (issued.status !== "ISSUED") throw Error(`INVITE_FAILED:${issued.status}`);
    const inbound = await incoming.invitation({ accountId: b, inviteId: issued.inviteId });
    expect(inbound?.invitation.personId).toBe(initialPerson);
    expect(await incoming.invitation({ accountId: outsider, inviteId: issued.inviteId })).toBeNull();
    expect((await incoming.incoming!({ accountId: b }))?.invitations).toContainEqual({ tripId: trip, inviteId: issued.inviteId });
    if (standing) {
      await admin();
      const rows = (await db.query("SELECT created_by,expires_at > now() + interval '23 hours' AS fresh, expires_at <= now() + interval '24 hours' AS capped FROM public.journey_invites WHERE id=$1", [issued.inviteId])).rows;
      expect(rows).toEqual([{ created_by: issuer, fresh: true, capped: true }]);
      expect(await executeMemberClaim(issue, issuer, issuingPort)).toEqual(issued);
      const legacyClaim = { kind: "CLAIM_PERSON" as const, operationId: randomUUID(), personId: initialPerson,
        tripId: trip, inviteId: issued.inviteId, explicitConsent: true as const };
      expect(await executeMemberClaim(legacyClaim, b, issuingPort)).toEqual({ status: "UNAVAILABLE" });
      expect((await incoming.invitation({ accountId: b, inviteId: issued.inviteId }))?.invitation.status).toBe("PENDING");
    }
    const open = () => composeClaimResolutionPg(connection, createDirectedClaimResolutionSqlEffects(true), true)!;
    let authority = open();
    const bs = { actorAccountId: b, tripId: trip }, os = { actorAccountId: standing ? owner : organizer, tripId: trip };
    const requestId = randomUUID();
    const previewInput = { requestId, inviteId: issued.inviteId, requestedPersonId: initialPerson };
    const preview = await authority.previewPendingClaim(bs, previewInput);
    if (!preview) throw Error("PREVIEW_REQUIRED");
    const submit = { kind: "SUBMIT_PENDING_CLAIM" as const, operationId: randomUUID(), requestId,
      expectedRevision: null, inviteId: issued.inviteId, requestedPersonId: initialPerson,
      expectedPreviewDigest: preview.previewDigest, explicitConsent: true as const };
    if (standing) {
      await admin();
      await db.exec(`UPDATE public.trip_claim_resolution_policy SET trip_id=NULL,actors='{}',opens_at=NULL,closes_at=NULL;`);
    }
    if (scenario === "STANDING_DIRECTED") {
      stage = "standing admission";
      const stateSql = "SELECT public.trip_claim_resolution_state($1,$2,$3,$4::jsonb) AS result";
      const call = async (method: string, actor: string, tripId: string, payload: unknown) =>
        connection.withLease(async lease => (await lease.query(
          stateSql, [method, actor, tripId, JSON.stringify(payload)])).rows[0].result);
      const origin = await call("directedOrigin", b, trip, previewInput) as {
        fingerprint: string; expiresAt: string; access: string;
      };
      expect(origin.fingerprint).toMatch(/^[a-f0-9]{64}$/);
      const attemptInsert = (actor: string, tripId: string, personId: string, fingerprint: string, expiresAt: string) =>
        call("saveRequest", actor, tripId, {
          expectedRevision: null, operationId: submit.operationId, row: {
            inviteId: issued.inviteId, sourceFingerprint: fingerprint,
            snapshot: { requestId, tripId, claimantAccountId: actor, originalPersonId: personId,
              revision: 1, state: "PENDING_REVIEW", expiresAt, proposedAccess: origin.access },
          },
        });
      await expect(attemptInsert(b, trip, initialPerson, "0".repeat(64), origin.expiresAt)).rejects.toThrow("CLAIM_REQUEST_ORIGIN_CHANGED");
      await expect(attemptInsert(b, trip, initialPerson, origin.fingerprint, "2000-01-01T00:00:00Z")).rejects.toThrow("CLAIM_REQUEST_ORIGIN_CHANGED");
      await expect(attemptInsert(outsider, trip, initialPerson, origin.fingerprint, origin.expiresAt)).rejects.toThrow("CLAIM_REQUEST_ORIGIN_CHANGED");
      await expect(attemptInsert(b, trip, anotherPerson, origin.fingerprint, origin.expiresAt)).rejects.toThrow("CLAIM_REQUEST_ORIGIN_CHANGED");
      await expect(attemptInsert(b, elsewhere, initialPerson, origin.fingerprint, origin.expiresAt)).rejects.toThrow();
      await expect(call("saveRequest", b, trip, { expectedRevision: 1 })).rejects.toThrow("CLAIM_RESOLUTION_WRITE_CLOSED");
      await admin();
      await db.query("UPDATE public.journey_invites SET expires_at=now()-interval '1 minute' WHERE id=$1", [issued.inviteId]);
      await expect(attemptInsert(b, trip, initialPerson, origin.fingerprint, origin.expiresAt)).rejects.toThrow("CLAIM_REQUEST_ORIGIN_CHANGED");
      await admin();
      await db.query("UPDATE public.journey_invites SET expires_at=$1 WHERE id=$2", [origin.expiresAt, issued.inviteId]);
      expect((await db.query("SELECT request_id FROM public.trip_claim_requests")).rows).toEqual([]);
    }
    stage = "submit";
    const pending = await authority.submitPendingClaim(bs, submit);
    expect(pending.status).toBe("RECORDED");
    if (scenario === "STANDING_DIRECTED") {
      if (pending.status !== "RECORDED") throw Error("INITIAL_RECEIPT_REQUIRED");
      const wrongInitialCommand = { kind: "RESOLVE_CLAIM_REQUEST" as const, operationId: submit.operationId,
        requestId, expectedRevision: 0, decision: { kind: "CONFIRM" as const } };
      const canonicalIntent = JSON.stringify({ scope: bs, command: wrongInitialCommand });
      const forgedReceipt = { ...pending.receipt, beforeRevision: 0, commandKind: wrongInitialCommand.kind,
        intentDigest: createHash("sha256").update("otr-claim-resolution-v1\n" + canonicalIntent).digest("hex") };
      await expect(connection.withLease(lease => lease.query(
        "SELECT public.trip_claim_resolution_state('saveReceipt',$1,$2,$3::jsonb)",
        [b, trip, JSON.stringify({ receipt: forgedReceipt, canonicalIntent })],
      ))).rejects.toThrow("CLAIM_INITIAL_RECEIPT_BINDING");
      const duplicateInput = { ...previewInput, requestId: randomUUID() };
      const duplicatePreview = await authority.previewPendingClaim(bs, duplicateInput);
      if (!duplicatePreview) throw Error("DUPLICATE_PREVIEW_REQUIRED");
      const duplicate = { ...submit, ...duplicateInput, operationId: randomUUID(),
        expectedPreviewDigest: duplicatePreview.previewDigest };
      expect(await authority.submitPendingClaim(bs, duplicate)).toEqual({ status: "CONFLICT", currentRevision: null });
      expect(f.sqlError()).toMatchObject({ message: "CLAIM_REQUEST_ALREADY_PENDING" });
      const closedResolution = { kind: "RESOLVE_CLAIM_REQUEST" as const, operationId: randomUUID(), requestId,
        expectedRevision: 1, decision: { kind: "CONFIRM" as const } };
      await admin();
      await db.exec("UPDATE public.trip_claim_resolution_policy SET enabled=false");
      expect(await authority.resolveClaimRequest(os, closedResolution)).toEqual({ status: "DENIED" });
      expect(f.sqlError()).toMatchObject({ message: "CLAIM_RESOLUTION_WRITE_CLOSED" });
      expect((await authority.readRequest(bs, requestId))?.state).toBe("PENDING_REVIEW");
      const recovery = { operationId: submit.operationId, requestId, intentDigest: claimResolutionIntentDigest(bs, submit) };
      await admin();
      expect((await db.query("SELECT grant_id FROM public.trip_claim_provisional_grants")).rows).toEqual([]);
      expect(await open().recoverOperation(bs, recovery)).toMatchObject({ status: "FOUND", receipt: { operationId: submit.operationId } });
      expect(await open().recoverOperation({ actorAccountId: outsider, tripId: trip }, recovery)).toEqual({ status: "CONFLICT" });
      await admin();
      await db.exec("UPDATE public.trip_claim_resolution_policy SET enabled=true");
    }
    const view = await authority.readRequestView!(os, requestId);
    expect(view?.eligibleActions).toEqual(["CONFIRM", "CHOOSE_ANOTHER", "CREATE_NEW", "REJECT"]);
    const state = await authority.readRequest(bs, requestId);
    if (!state) throw Error("REQUEST_REQUIRED");
    let decision: Extract<ClaimResolutionCommand, { kind: "RESOLVE_CLAIM_REQUEST" }>["decision"];
    if (choice === "CREATE_NEW") {
      const context = await authority.readCreatePersonContext!(os, requestId);
      if (!context?.expectedEpoch || context.expectedAccessRevision === undefined) throw Error("PERSON_CONTEXT_REQUIRED");
      expect(context).not.toHaveProperty("tripCreateOperationId");
      decision = { kind: choice, create: { version: 2, operationId: randomUUID(), personId: randomUUID(), tripId: trip,
        displayName: "Traveler 李", dataOwnership: "CLOUD_SHARED_AUTHORED", expectedEpoch: context.expectedEpoch,
        expectedAccessRevision: context.expectedAccessRevision } };
    } else decision = choice === "CHOOSE_ANOTHER" ? { kind: choice, personId: anotherPerson } : { kind: choice };
    const resolve = { kind: "RESOLVE_CLAIM_REQUEST" as const, operationId: randomUUID(), requestId,
      expectedRevision: state.revision, decision };
    if (scenario === "STANDING_DIRECTED") {
      expect(await authority.resolveClaimRequest(bs, resolve)).toEqual({ status: "DENIED" });
      expect(await authority.resolveClaimRequest({ ...os, tripId: elsewhere }, resolve)).toEqual({ status: "DENIED" });
      expect(await authority.resolveClaimRequest(os, { ...resolve, expectedRevision: state.revision + 1 }))
        .toEqual({ status: "CONFLICT", currentRevision: state.revision });
      await admin();
      await db.query("UPDATE public.journey_invites SET expires_at=now()-interval '1 minute' WHERE id=$1", [issued.inviteId]);
      expect(await authority.resolveClaimRequest(os, { ...resolve, operationId: randomUUID() }))
        .toEqual({ status: "DENIED" });
      expect(f.sqlError()).toMatchObject({ message: "CLAIM_FINALIZE_ORIGIN_CHANGED" });
      await admin();
      await db.query("UPDATE public.journey_invites SET expires_at=$1 WHERE id=$2", [state.expiresAt, issued.inviteId]);
      await db.query("INSERT INTO public.journey_removed_users(trip_id,user_id,removed_by_user_id,reason) VALUES ($1,$2,$3,'MEMBER_REVOKED')",
        [trip, b, owner]);
      expect(await authority.resolveClaimRequest(os, { ...resolve, operationId: randomUUID() }))
        .toEqual({ status: "DENIED" });
      expect(f.sqlError()).toMatchObject({ message: "CLAIM_FINALIZE_ORIGIN_CHANGED" });
      await admin();
      await db.query("DELETE FROM public.journey_removed_users WHERE trip_id=$1 AND user_id=$2", [trip, b]);
      expect((await authority.readRequest(bs, requestId))?.revision).toBe(state.revision);
    }
    if (scenario === "STANDING_ALTERNATE") {
      const invalidDecision = { ...resolve, operationId: randomUUID(),
        decision: { kind: "CHOOSE_ANOTHER" as const, personId: randomUUID() } };
      expect(await authority.resolveClaimRequest(os, invalidDecision)).toEqual({ status: "DENIED" });
      expect(f.sqlError()).toMatchObject({ message: "CLAIM_REQUEST_PROPOSAL_BINDING" });
      expect((await authority.readRequest(bs, requestId))?.revision).toBe(state.revision);
    }
    const refused = await authority.resolveClaimRequest({ actorAccountId: outsider, tripId: trip }, resolve);
    expect(refused.status).toBe("DENIED");
    stage = "resolve";
    let result = await authority.resolveClaimRequest(os, resolve);
    expect(result.status, JSON.stringify(f.sqlError(), ["message", "code", "where"])).toBe("RECORDED");
    let finalCommand: ClaimResolutionCommand = resolve, finalScope = os;
    if (choice === "CHOOSE_ANOTHER" || choice === "CREATE_NEW") {
      const awaited = await authority.readRequest(bs, requestId);
      if (!awaited) throw Error("AWAITING_REQUEST_REQUIRED");
      expect(awaited.state).toBe("AWAITING_CONSENT");
      finalCommand = { kind: "CONSENT_TO_RESOLUTION", operationId: randomUUID(), requestId,
        expectedRevision: awaited.revision, proposalDigest: awaited.proposalDigest, explicitConsent: true };
      finalScope = bs;
      if (standing) {
        expect(await authority.consentToResolution(os, finalCommand)).toEqual({ status: "DENIED" });
        expect(await authority.consentToResolution(bs, { ...finalCommand, proposalDigest: "0".repeat(64) }))
          .toEqual({ status: "DENIED" });
      }
    stage = "consent";
      if (scenario === "CREATE_NEW_LOST_ROLE") {
        await member.execute(owner, trip, f.makeCommand(false, await currentAccess()));
        expect(await authority.consentToResolution(bs, finalCommand)).toEqual({ status: "DENIED" });
        await admin();
        expect((await db.query<{ n: number }>("SELECT count(*)::integer n FROM public.trip_person_create_receipts")).rows[0].n).toBe(0);
        expect((await db.query<{ n: number }>("SELECT count(*)::integer n FROM public.journey_members WHERE user_id=$1 AND trip_id=$2", [b,trip])).rows[0].n).toBe(0);
        expect((await authority.readRequest(bs, requestId))?.revision).toBe(awaited.revision);
        expect(await authority.recoverOperation(bs, { operationId: finalCommand.operationId, requestId,
          intentDigest: claimResolutionIntentDigest(bs, finalCommand) })).toEqual({ status: "ABSENT_UNCONFIRMED" });
        return;
      }
      if (scenario === "CREATE_NEW_ROLLBACK") {
        await admin();
        await db.exec(`CREATE FUNCTION fixture_parent_receipt_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
          IF NEW.receipt_version=2 AND NEW.outcome='LINKED' THEN RAISE EXCEPTION 'INJECTED_PARENT_RECEIPT_FAILURE'; END IF;
          RETURN NEW; END $$;
          CREATE TRIGGER fail_parent BEFORE INSERT ON public.trip_member_claim_receipts
           FOR EACH ROW EXECUTE FUNCTION fixture_parent_receipt_failure();`);
        await expect(authority.consentToResolution(bs, finalCommand)).rejects.toThrow("INJECTED_PARENT_RECEIPT_FAILURE");
        await admin();
        expect((await db.query<{ n: number }>("SELECT count(*)::integer n FROM public.trip_person_create_receipts")).rows[0].n).toBe(0);
        if (decision.kind !== "CREATE_NEW") throw Error("CREATE_REQUIRED");
        expect((await db.query<{ n: number }>("SELECT count(*)::integer n FROM public.journey_members WHERE id=$1", [decision.create.personId])).rows[0].n).toBe(0);
        expect((await authority.readRequest(bs, requestId))?.revision).toBe(awaited.revision);
        expect(await authority.recoverOperation(bs, { operationId: finalCommand.operationId, requestId,
          intentDigest: claimResolutionIntentDigest(bs, finalCommand) })).toEqual({ status: "ABSENT_UNCONFIRMED" });
        // Keep this original UNKNOWN; absence is not permission for another dispatch.
        return;
      }
      result = await authority.consentToResolution(bs, finalCommand);
      expect(result.status, JSON.stringify(f.sqlError(), ["message", "code", "where"])).toBe("RECORDED");
    }
    if (result.status !== "RECORDED") throw Error("FINAL_RECEIPT_REQUIRED");
    expect(result.receipt.outcome).toBe(choice === "REJECT" ? "REJECTED" : "LINKED");
    // New server composition: original recovery is read-only, never another mutation.
    authority = open();
    expect(await authority.recoverOperation(finalScope, { operationId: finalCommand.operationId, requestId,
      intentDigest: claimResolutionIntentDigest(finalScope, finalCommand) })).toEqual({ status: "FOUND", receipt: result.receipt });
    const replay = finalCommand.kind === "CONSENT_TO_RESOLUTION"
      ? await authority.consentToResolution(finalScope, finalCommand)
      : await authority.resolveClaimRequest(finalScope, finalCommand);
    expect(replay.status).toBe("RECORDED");
    if (replay.status === "RECORDED") expect(replay.receipt).toEqual(result.receipt);
    await admin();
    expect((await db.query<{ n: number }>("SELECT count(*)::integer n FROM public.trip_person_create_receipts")).rows[0].n)
      .toBe(choice === "CREATE_NEW" ? 1 : 0);
    const readPeople = (account: string, scopeTrip = trip) => connection.withLease(async lease => {
      await lease.query("BEGIN");
      try {
        await lease.query("SELECT set_config('otr.core.actor',$1,true),set_config('otr.core.trip',$2,true)", [account, scopeTrip]);
        const roster = await projectTripRoster(await readRosterRows(lease, account, scopeTrip), account, scopeTrip, hash);
        await lease.query("COMMIT"); return roster;
      } catch (error) { await lease.query("ROLLBACK"); throw error; }
    });
    if (choice === "REJECT") {
      await expect(readPeople(b)).rejects.toThrow();
      return;
    }
    const linkedPerson = result.receipt.effects.linkedPersonId!;
    expect(linkedPerson).toBe(choice === "CONFIRM" ? initialPerson : choice === "CHOOSE_ANOTHER" ? anotherPerson
      : decision.kind === "CREATE_NEW" ? decision.create.personId : null);
    stage = "member-read";
    expect((await readPeople(b)).people.map(p => p.personId)).toContain(linkedPerson);
    const role = (enabled: boolean, revision: number) => ({ ...f.makeCommand(enabled, revision),
      payload: { personId: linkedPerson, targetAccountId: b, coreEpoch: f.epoch, enabled } });
    stage = "role-grant";
    await member.execute(owner, trip, role(true, await currentAccess()));
    expect((await readPeople(b)).people.find(p => p.personId === linkedPerson)?.role).toBe("ORGANIZER");
    stage = "role-demote";
    await member.execute(owner, trip, role(false, await currentAccess()));
    expect((await readPeople(b)).people.find(p => p.personId === linkedPerson)?.role).toBe("MEMBER");
    const removal = coreMemberRevokeCommandSchema.parse({ ...f.makeCommand(false, await currentAccess()), command: "REVOKE_LINKED_MEMBER_ACCESS",
      payload: { personId: linkedPerson, targetAccountId: b, coreEpoch: f.epoch } });
    await admin(); await db.exec("UPDATE public.trip_core_activation_gate SET member_revoke_enabled=true");
    stage = "member-revoke";
    await member.execute(owner, trip, removal);
    await expect(readPeople(b)).rejects.toThrow();
    await admin();
    expect((await db.query<{ n: number }>("SELECT count(*)::integer n FROM public.journey_members WHERE id=$1 AND user_id=$2", [linkedPerson,b])).rows[0].n).toBe(1);
    expect(await member.observeAccessLoss(b, trip)).toMatchObject({ state: "ACCESS_REVOKED", accountId: b, personId: linkedPerson });
    // Historical Claim recovery never removes the retained denial or regrants membership.
    expect((await authority.recoverOperation(finalScope, { operationId: finalCommand.operationId, requestId,
      intentDigest: claimResolutionIntentDigest(finalScope, finalCommand) })).status).toBe("FOUND");
    await expect(readPeople(b)).rejects.toThrow();
    await expect(readPeople(outsider)).rejects.toThrow();
    expect(await member.observeAccessLoss(b, elsewhere)).toBeNull();
    expect((await readPeople(b, elsewhere)).tripId).toBe(elsewhere);
  } catch (error) { throw Error(`${scenario}/${stage}: ${(error as Error).message}`, { cause: error }); }
  finally { await db.close(); }
}, 30000);
