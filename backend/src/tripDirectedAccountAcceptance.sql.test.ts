import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";
import { createClaimMembershipPgFixture } from "./__fixtures__/tripClaimMembershipPg";
import { definition } from "./__fixtures__/tripOrganizerPg";
import { executeMemberClaim } from "./tripMemberClaimAuthority";

const modulePath = process.env.OTR_R03_PGLITE_MODULE;
const parentPath = process.env.OTR_R03_MEMBER_SQL;
const sql = (file: string) => readFile(new URL(`../sql/${file}`, import.meta.url), "utf8");
const file = (path: string) => readFile(new URL(`../../${path}`, import.meta.url), "utf8");

it.skipIf(!modulePath || !parentPath)("links only a newly stamped directed account with one rev1 receipt and rolls back missing receipts", async () => {
  const f = await createClaimMembershipPgFixture(modulePath!, parentPath!);
  const { db, admin, gateway, owner, traveler, trip, elsewhere, port } = f;
  const account = Array.from({ length: 4 }, randomUUID);
  const person = Array.from({ length: 4 }, randomUUID);
  const assembly = "tripDirectedAccountAcceptance.sql";
  try {
    await admin();
    await db.exec(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE otr_trip_core_v2_writer;
      ALTER TABLE public.journey_invites ADD COLUMN role text DEFAULT 'member', ADD COLUMN invited_email text;
      ALTER TABLE public.trip_members ADD COLUMN role text;
      ALTER TABLE public.trips ADD COLUMN destination text,ADD COLUMN start_date date,ADD COLUMN end_date date;
      UPDATE public.trips SET destination='Sydney',start_date='2027-01-02',end_date='2027-01-09' WHERE id='${trip}';
      CREATE TABLE public.profiles(id uuid PRIMARY KEY, display_name text);
      INSERT INTO public.profiles VALUES ('${owner}','Organizer name');
      ALTER TABLE public.journey_invites ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.trip_directed_invite_targets ENABLE ROW LEVEL SECURITY;
      CREATE TABLE public.trip_create_receipts(trip_id uuid,request_payload jsonb);
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$;
      CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{}'::jsonb $$;
      INSERT INTO auth.users(id) VALUES ${account.map(id => "('" + id + "')").join(",")};
      INSERT INTO public.journey_members(id,trip_id,display_name,role,status)
        VALUES ${person.map((id, i) => `('${id}','${trip}','Traveler ${i}','group_member','unlinked')`).join(",")};
      SET otr.auth.claim_resolution_candidate='SOURCE_ONLY_20261115';`);
    await db.exec(await sql("tripClaimResolutionState.sql"));
    await db.exec(await sql("tripClaimResolutionFinalize.sql"));
    await f.applyAuthRoles();
    const legacy = await file("supabase/migrations/20260910000100_canonical_production_baseline.sql");
    await db.exec(definition(legacy, "accept_journey_invite"));
    await db.exec(definition(legacy, "is_trip_owner_or_admin"));
    const directed = await file("docs/ops/auth-c04-20261103/pg-candidate/MEMBER_CLAIM_CANDIDATE.sql");
    await db.exec(definition(directed, "trip_directed_invite_legacy_guard"));
    await db.exec(`
      CREATE TRIGGER directed_invite_legacy_guard BEFORE UPDATE OR DELETE ON public.journey_invites
        FOR EACH ROW EXECUTE FUNCTION public.trip_directed_invite_legacy_guard();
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
    const sources = await Promise.all(["tripClaimGeneralOrigin.sql", "tripClaimGeneralOriginPreflight.sql",
      "tripClaimGeneralStanding.sql", "tripClaimGeneralLifecycle.sql"].map(sql));
    await db.exec(`BEGIN;\n${sources.join("\n")}\nCOMMIT;`);
    const issue = async (index: number) => {
      const outcome = await executeMemberClaim({ kind: "ISSUE_TARGETED_INVITE",
        operationId: randomUUID(), tripId: trip, personId: person[index],
        target: { kind: "REGISTERED_ACCOUNT", accountId: account[index] } }, owner, port());
      if (outcome.status !== "ISSUED") throw Error("FIXTURE_INVITE_REQUIRED");
      return outcome.inviteId;
    };
    const legacyInvite = await issue(0);
    await admin();
    const definitions = async () => (await db.query<{ ddl: string }>(`
      SELECT pg_get_functiondef(oid) ddl FROM pg_proc WHERE oid IN (
        'public.trip_member_claim_transaction(text,jsonb)'::regprocedure,
        'public.trip_claim_resolution_state(text,uuid,uuid,jsonb)'::regprocedure,
        'public.trip_claim_resolution_finalize(uuid,uuid,text)'::regprocedure
      ) ORDER BY proname`)).rows.map(row => row.ddl);
    const originalDefinitions = await definitions();
    await db.exec(await sql(assembly));
    const markedInvite = await issue(1);
    const pendingInvite = await issue(2);
    const revokedInvite = await issue(3);
    const state = async (method: string, actor: string, payload: Record<string, unknown>, tripId = trip) =>
      (await db.query<{ result: Record<string, unknown> | null }>(
        "SELECT public.trip_claim_resolution_state($1,$2,$3,$4::jsonb) result",
        [method, actor, tripId, JSON.stringify(payload)],
      )).rows[0].result;
    const input = (inviteId: string, index: number) =>
      ({ requestId: randomUUID(), inviteId, requestedPersonId: person[index] });
    const legacySelection = input(legacyInvite, 0);
    const selection = input(markedInvite, 1);
    const pendingSelection = input(pendingInvite, 2);
    const revokedSelection = input(revokedInvite, 3);
    const optIn = { acceptDirectedAccount: true };
    await gateway();
    expect(await state("origin", account[0], { ...legacySelection, ...optIn })).not.toHaveProperty("acceptDirectedAccount");
    expect(await state("origin", account[1], selection)).not.toHaveProperty("acceptDirectedAccount");
    const source = await state("origin", account[1], { ...selection, ...optIn });
    expect(source).toMatchObject({ access: "READ", acceptDirectedAccount: true,
      directedAccountSummary: { inviterName: "Organizer name", destination: "Sydney", startDate: "2027-01-02", endDate: "2027-01-09" } });
    expect((await state("origin", account[1], selection))?.fingerprint).toBe(source?.fingerprint);
    expect(await state("origin", account[2], { ...selection, ...optIn })).toBeNull();
    expect(await state("origin", account[1], { ...selection, ...optIn, requestedPersonId: person[2] })).toBeNull();
    expect(await state("origin", account[1], { ...selection, ...optIn }, elsewhere)).toBeNull();
    await admin();
    await db.query("UPDATE auth.users SET banned_until=clock_timestamp()+interval '1 hour' WHERE id=$1", [owner]);
    await db.query("UPDATE public.trip_directed_invite_targets SET status='REVOKED' WHERE invite_id=$1", [revokedInvite]);
    await gateway();
    expect(await state("origin", account[1], { ...selection, ...optIn })).toBeNull();
    expect(await state("origin", account[1], selection)).not.toHaveProperty("acceptDirectedAccount");
    expect(await state("origin", account[3], { ...revokedSelection, ...optIn })).toBeNull();
    await admin();
    await db.query("UPDATE auth.users SET banned_until=NULL WHERE id=$1", [owner]);

    async function prepare(selected: typeof selection, index: number, directedAccount: boolean) {
      const claimant = account[index], operationId = randomUUID();
      const command = { ...selected, kind: "SUBMIT_PENDING_CLAIM", operationId,
        expectedRevision: null, expectedPreviewDigest: "b".repeat(64), explicitConsent: true,
        ...(directedAccount ? optIn : {}) };
      const origin = await state("origin", claimant, { ...selected, ...(directedAccount ? optIn : {}) });
      if (!origin) throw Error("FIXTURE_ORIGIN_REQUIRED");
      const proposalDigest = "a".repeat(64);
      const row = { inviteId: selected.inviteId, sourceFingerprint: origin.fingerprint,
        snapshot: { requestId: selected.requestId, tripId: trip, claimantAccountId: claimant,
          originalPersonId: selected.requestedPersonId, revision: 1, state: "PENDING_REVIEW",
          proposal: { kind: "EXISTING_PERSON", personId: selected.requestedPersonId },
          proposalRevision: 1, proposalOperationId: operationId, proposedByAccountId: claimant,
          proposalDigest, proposedAccess: "READ", consent: { state: "RECORDED", proposalDigest, operationId },
          provisionalGrant: null, expiresAt: origin.expiresAt } };
      const canonicalIntent = JSON.stringify({ scope: { actorAccountId: claimant, tripId: trip }, command });
      const receipt = { receiptVersion: 2, operationId, actorAccountId: claimant, tripId: trip,
        requestId: selected.requestId, intentDigest: createHash("sha256").update(`otr-claim-resolution-v1\n${canonicalIntent}`).digest("hex"),
        commandKind: command.kind, beforeRevision: null, afterRevision: 1, outcome: directedAccount ? "LINKED" : "PENDING_REVIEW",
        acceptedAt: new Date().toISOString(), effects: { linkedPersonId: directedAccount ? selected.requestedPersonId : null,
          personCreateReceipt: null, provisionalRevocation: null } };
      return { claimant, row, canonicalIntent, receipt };
    }
    const staged = async (f: Awaited<ReturnType<typeof prepare>>) => {
      expect(await state("saveRequest", f.claimant, { row: f.row, expectedRevision: null,
        operationId: f.receipt.operationId })).toBe(true);
    };
    const finalize = async (s: Awaited<ReturnType<typeof prepare>>) =>
      (await db.query<{ result: Record<string, unknown> }>(
        "SELECT public.trip_claim_resolution_finalize($1,$2,$3) result", [s.claimant, trip, s.canonicalIntent],
      )).rows[0].result;
    const receipt = async (s: Awaited<ReturnType<typeof prepare>>) =>
      state("saveReceipt", s.claimant, { receipt: s.receipt, canonicalIntent: s.canonicalIntent });
    await gateway();
    const pending = await prepare(pendingSelection, 2, false);
    await db.exec("BEGIN");
    await staged(pending);
    expect(await receipt(pending)).toBe(true);
    await db.exec("COMMIT");
    expect(await state("origin", account[2], { ...pendingSelection, ...optIn })).not.toHaveProperty("acceptDirectedAccount");
    expect(await state("origin", account[2], { ...input(pendingInvite, 2), ...optIn })).not.toHaveProperty("acceptDirectedAccount");

    const old = await prepare(legacySelection, 0, true);
    await db.exec("BEGIN");
    await staged(old);
    await expect(finalize(old)).rejects.toThrow("CLAIM_DIRECTED_ACCOUNT_ORIGIN_REQUIRED");
    await db.exec("ROLLBACK");

    const accepted = await prepare(selection, 1, true);
    await db.exec("BEGIN");
    await staged(accepted);
    expect(await finalize(accepted)).toEqual({ linkedPersonId: person[1], personCreateReceipt: null });
    await expect(db.exec("COMMIT")).rejects.toThrow("CLAIM_REQUEST_RECEIPT_REQUIRED");
    await db.exec("ROLLBACK");
    await admin();
    expect((await db.query("SELECT status,claimed_by FROM public.trip_directed_invite_targets WHERE invite_id=$1", [markedInvite])).rows)
      .toEqual([{ status: "PENDING", claimed_by: null }]);

    await gateway();
    await db.exec("BEGIN");
    await staged(accepted);
    expect(await finalize(accepted)).toEqual({ linkedPersonId: person[1], personCreateReceipt: null });
    expect(await receipt(accepted)).toBe(true);
    await db.exec("COMMIT");
    expect(await state("joinedIndex", traveler, {})).toBeNull();
    expect(await state("joinedIndex", owner, {})).toEqual({ nextRequestId: null,
      requests: [{ requestId: selection.requestId, personId: person[1], travelerName: "Traveler 1", joinedAt: accepted.receipt.acceptedAt }] });
    expect(await state("receipt", account[1], { operationId: accepted.receipt.operationId })).toMatchObject({ body: accepted.receipt });
    expect(await state("receipt", account[2], { operationId: accepted.receipt.operationId })).toMatchObject({ body: null });
    expect(await state("origin", account[1], { ...selection, ...optIn })).toBeNull();

    await admin();
    expect((await db.query("SELECT revision,body->'snapshot'->>'state' AS state FROM public.trip_claim_requests WHERE request_id=$1",
      [selection.requestId])).rows).toEqual([{ revision: 1, state: "LINKED" }]);
    expect((await db.query("SELECT user_id,status,role FROM public.journey_members WHERE id=$1", [person[1]])).rows)
      .toEqual([{ user_id: account[1], status: "linked", role: "group_member" }]);
    expect((await db.query("SELECT used_count FROM public.journey_invites WHERE id=$1", [markedInvite])).rows)
      .toEqual([{ used_count: 1 }]);
    expect((await db.query("SELECT COUNT(*)::int n FROM public.trip_claim_provisional_grants")).rows).toEqual([{ n: 0 }]);
    expect((await db.query("SELECT COUNT(*)::int n FROM public.trip_member_claim_receipts WHERE request_id=$1", [selection.requestId])).rows)
      .toEqual([{ n: 1 }]);

    // Restore the owning functions, leaving the provenance stamp and accepted rows in place.
    await db.exec(`BEGIN;\n${originalDefinitions.map(ddl => ddl.trimEnd() + ";").join("\n")}\nCOMMIT;`);
    expect(await definitions()).toEqual(originalDefinitions);
    await gateway();
    expect(await state("request", account[1], { requestId: selection.requestId }))
      .toMatchObject({ snapshot: { revision: 1, state: "LINKED" } });
    expect(await state("receipt", account[1], { operationId: accepted.receipt.operationId }))
      .toMatchObject({ body: accepted.receipt });
    await admin();
    expect((await db.query("SELECT accept_directed_account,status FROM public.trip_directed_invite_targets WHERE invite_id=$1",
      [markedInvite])).rows).toEqual([{ accept_directed_account: true, status: "CLAIMED" }]);
  } finally {
    await db.close();
  }
});
