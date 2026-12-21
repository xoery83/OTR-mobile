import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";

const modulePath = process.env.OTR_SETTLEMENT_PGLITE_MODULE;

it.skipIf(!modulePath)("resolves only authorized names and binds the same evidence for all three confirmation paths", async () => {
  const { PGlite } = await import(modulePath!);
  const db = new PGlite();
  const [trip, otherTrip, owner, traveller, outsider, revoked, unnamed, ownerMember, travellerMember, outsiderMember, revokedMember, unnamedMember, expenseId, successorId] =
    Array.from({ length: 14 }, randomUUID);
  try {
    await db.exec(`
      CREATE ROLE anon;
      CREATE ROLE authenticated;
      CREATE ROLE service_role;
      CREATE SCHEMA auth;
      CREATE TABLE auth.users(id uuid PRIMARY KEY, is_anonymous boolean, deleted_at timestamptz, banned_until timestamptz);
      CREATE TABLE public.trips(id uuid PRIMARY KEY);
      CREATE TABLE public.journey_members(id uuid PRIMARY KEY, trip_id uuid, user_id uuid, role text, status text, display_name text, created_at timestamptz DEFAULT now());
      CREATE TABLE public.journey_removed_users(trip_id uuid, user_id uuid);
      CREATE TABLE public.trip_sustained_dev_policy(actor_account_id uuid PRIMARY KEY, enabled boolean, revoked_at timestamptz);
      CREATE TABLE public.account_private_profiles(account_id uuid PRIMARY KEY, fields_json jsonb);
      CREATE TABLE public.settlements(
        id uuid PRIMARY KEY, journey_id uuid, settlement_currency text, settlement_scale smallint, settings_revision bigint,
        status text, through_timestamp timestamptz, input_digest text, algorithm_version text, created_by uuid, finalized_by uuid,
        finalized_at timestamptz, settlement_kind text DEFAULT 'ROOT', root_settlement_id uuid, parent_adjustment_id uuid,
        lineage_sequence integer DEFAULT 0, prior_input_digest text, adjustment_reason text, eligibility_version text DEFAULT 'v1'
      );
      CREATE TABLE public.ledger_settings(journey_id uuid);
      CREATE TABLE public.expenses(id uuid, journey_id uuid, occurred_at timestamptz);
      CREATE TABLE public.settlement_inputs(settlement_id uuid, journey_id uuid, expense_id uuid, expense_revision bigint, valuation_snapshot_id uuid, normalized_snapshot jsonb);
      CREATE TABLE public.settlement_member_balances(
        settlement_id uuid, journey_id uuid, member_id uuid, display_name_snapshot text CHECK (char_length(display_name_snapshot) BETWEEN 1 AND 200),
        paid_minor bigint, owed_minor bigint, transferred_minor bigint, net_minor bigint
      );
      CREATE TABLE public.settlement_adjustment_deltas(
        settlement_id uuid, journey_id uuid, member_id uuid, display_name_snapshot text CHECK (char_length(display_name_snapshot) BETWEEN 1 AND 200),
        delta_minor bigint, settlement_currency text, settlement_scale smallint
      );
      CREATE TABLE public.settlement_transfers(id uuid, settlement_id uuid, journey_id uuid, from_member_id uuid, to_member_id uuid, obligation_amount_minor bigint, settlement_currency text, settlement_scale smallint, status text);
      CREATE TABLE public.settlement_audit_events(id uuid DEFAULT gen_random_uuid(), settlement_id uuid, journey_id uuid,
        settlement_revision bigint, event_type text, actor_user_id uuid, actor_member_id uuid, reason text, authority text, metadata jsonb);
      CREATE TABLE public.ledger_idempotency_keys(actor_user_id uuid, journey_id uuid, command_type text,
        idempotency_key text, payload_hash text, response_body jsonb, response_status integer, completed_at timestamptz);
      CREATE TABLE public.expense_correction_successors(id uuid, journey_id uuid, root_settlement_id uuid, source_expense_id uuid,
        successor_expense_id uuid, actor_user_id uuid, reason text, correction_settlement_id uuid);
      CREATE TABLE public.ledger_review_findings(journey_id uuid, origin text, lifecycle text, status text,
        resolved_at timestamptz, resolution_reason text, target_type text, expense_id uuid, settlement_id uuid);
      CREATE FUNCTION public.ledger_reject_immutable_change() RETURNS trigger
        LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'IMMUTABLE'; END $$;
      CREATE FUNCTION public.ledger_settlement_source_7_1(uuid,timestamptz) RETURNS jsonb LANGUAGE sql
        AS $$ SELECT jsonb_build_object('settlementCurrency','NZD','settlementScale',2,'settingsRevision',1,'throughTimestamp',$2) $$;
      CREATE FUNCTION public.ledger_adjustment_source_7_2b(uuid) RETURNS jsonb LANGUAGE sql
        AS $$ SELECT public.ledger_settlement_source_7_1(journey_id,through_timestamp) FROM public.settlements WHERE id = $1 $$;
      CREATE FUNCTION public.ledger_adjustment_source_current_7_2c(uuid,timestamptz) RETURNS jsonb LANGUAGE sql
        AS $$ SELECT public.ledger_settlement_source_7_1(journey_id,$2) FROM public.settlements WHERE id = $1 $$;
      CREATE FUNCTION public.ledger_create_expense_4a(uuid,uuid,text,text,jsonb) RETURNS jsonb LANGUAGE sql
        AS $$ SELECT $5 $$;
      GRANT SELECT ON public.settlement_member_balances, public.settlement_adjustment_deltas TO service_role;
    `);
    for (const [path, method] of [
      ["20260912000700_ledger_2_stage_7_1_settlements.sql", "ledger_finalize_settlement_7_1"],
      ["20260925000300_settlement_adjustment_current_source.sql", "ledger_finalize_adjustment_7_2b"],
      ["20260923000500_settlement_2_phase_4a_preserve_review_observation.sql", "ledger_finalize_correction_4a"],
    ]) {
      const migration = await readFile(new URL(`../../supabase/migrations/${path}`, import.meta.url), "utf8");
      const start = migration.indexOf(`create or replace function public.${method}(`);
      expect(start).toBeGreaterThanOrEqual(0);
      await db.exec(migration.slice(start, migration.indexOf("$$;", start) + 3));
    }
    await db.exec(await readFile(new URL("../sql/ledgerSettlementMemberNames.sql", import.meta.url), "utf8"));
    for (const id of [owner, traveller, outsider, revoked, unnamed]) {
      await db.query("INSERT INTO auth.users VALUES ($1, false, null, null)", [id]);
      await db.query("INSERT INTO public.account_private_profiles VALUES ($1,$2::jsonb)", [
        id, JSON.stringify({ displayName: id === owner ? " Profile Owner " : id === unnamed ? "" : "Private candidate", travelDocumentName: "Hidden" }),
      ]);
    }
    await db.query("INSERT INTO public.trips VALUES ($1),($2)", [trip, otherTrip]);
    for (const row of [
      [ownerMember, trip, owner, "owner", "linked", "  "],
      [travellerMember, trip, traveller, "member", "linked", "Trip Traveler"],
      [outsiderMember, otherTrip, outsider, "owner", "linked", ""],
      [revokedMember, trip, revoked, "member", "linked", ""],
      [unnamedMember, trip, unnamed, "member", "linked", ""],
    ]) await db.query("INSERT INTO public.journey_members VALUES ($1,$2,$3,$4,$5,$6)", row);
    await db.query("INSERT INTO public.journey_removed_users VALUES ($1,$2)", [trip, revoked]);

    await db.exec("SET ROLE service_role");
    const read = async (actor: string, ids: string[]) =>
      (await db.query("SELECT public.ledger_settlement_member_names($1,$2,$3) AS result", [actor, trip, ids])).rows[0].result;
    expect(await read(owner, [ownerMember, travellerMember, revokedMember, outsiderMember, unnamedMember])).toEqual([
      { memberId: ownerMember, displayName: "Profile Owner", source: "ACCOUNT_PROFILE" },
      { memberId: travellerMember, displayName: "Trip Traveler", source: "TRIP_MEMBER" },
    ].sort((a, b) => a.memberId.localeCompare(b.memberId)));
    await expect(read(outsider, [ownerMember])).rejects.toMatchObject({ code: "42501" });
    await expect(read(revoked, [ownerMember])).rejects.toMatchObject({ code: "42501" });
    await expect(db.query("SELECT fields_json FROM public.account_private_profiles")).rejects.toMatchObject({ code: "42501" });

    const names = await read(owner, [ownerMember]);
    const commands = ["FINALIZE_SETTLEMENT", "FINALIZE_ADJUSTMENT", "FINALIZE_CORRECTION"];
    const cutoff = "2026-12-21T00:00:00+00:00";
    const payload = {
      through_timestamp_value: cutoff,
      payload_hash_value: "approved",
      input_digest_value: "root",
      expected_source_value: {
        settlementCurrency: "NZD", settlementScale: 2, settingsRevision: 1, throughTimestamp: cutoff,
      },
      balances_value: [{ memberId: ownerMember, displayNameSnapshot: "Profile Owner", paidMinor: 400, owedMinor: 400, netMinor: 0, deltaMinor: 0 }],
      inputs_value: [{
        expenseId, expenseRevision: 1, valuation: { id: expenseId },
        payer: { memberId: ownerMember, displayNameSnapshot: "Profile Owner" }, splits: [],
      }],
      transfers_value: [],
    };
    const confirm = async (command: string, key: string, nameEvidence = names, input = payload) =>
      (await db.query(
        "SELECT public.ledger_confirm_settlement_with_names($1,$2,$3,$4::jsonb,$5::jsonb) AS result",
        [command, owner, trip, JSON.stringify({ ...input, idempotency_key_value: key }), JSON.stringify(nameEvidence)],
      )).rows[0].result;

    const root = await confirm(commands[0], "original");
    const adjustmentInput = {
      ...payload, target_root: root.settlementId, input_digest_value: "adjustment",
      computed_input_digest_value: "adjustment", prior_input_digest_value: "root",
      reason_value: "Approved title update", allow_zero_transfer: true, blocked_value: false,
    };
    const adjustment = await confirm(commands[1], "original", names, adjustmentInput);
    const correctionInput = {
      ...adjustmentInput, input_digest_value: "correction", computed_input_digest_value: "correction",
      prior_input_digest_value: "adjustment", expected_head: adjustment.settlementId,
      source_expense: expenseId, successor_response: { entity: { id: successorId } },
    };
    const correction = await confirm(commands[2], "original", names, correctionInput);
    expect(correction.successorExpenseId).toBe(successorId);
    const originals = [root, adjustment, correction];
    const approved = [payload, adjustmentInput, correctionInput];
    for (const original of originals) {
      expect(original).toMatchObject({ idempotentReplay: false });
      expect((await db.query("SELECT evidence FROM public.settlement_member_name_evidence WHERE settlement_id=$1", [original.settlementId])).rows)
        .toEqual([{ evidence: [{ memberId: ownerMember, source: "ACCOUNT_PROFILE" }] }]);
    }
    expect((await db.query("SELECT display_name_snapshot, paid_minor FROM public.settlement_member_balances WHERE settlement_id=$1", [root.settlementId])).rows)
      .toEqual([{ display_name_snapshot: "Profile Owner", paid_minor: 400 }]);
    await db.exec("RESET ROLE");
    await db.query("UPDATE public.account_private_profiles SET fields_json=\'{\"displayName\":\"After preview\"}\' WHERE account_id=$1", [owner]);
    await db.exec("SET ROLE service_role");
    for (const [index, command] of commands.entries()) {
      await expect(confirm(command, "new", names, approved[index])).rejects.toThrow("SETTLEMENT_INPUT_STALE");
      expect(await confirm(command, "original", names, approved[index])).toEqual({ ...originals[index], idempotentReplay: true });
    }
    await db.exec("RESET ROLE");
    await db.query("INSERT INTO public.trip_sustained_dev_policy VALUES ($1,false,null)", [owner]);
    await db.exec("SET ROLE service_role");
    await expect(read(owner, [ownerMember])).rejects.toMatchObject({ code: "42501" });
    await expect(confirm(commands[0], "original")).rejects.toMatchObject({ code: "42501" });
    await db.exec("RESET ROLE; DELETE FROM public.trip_sustained_dev_policy; SET ROLE service_role");
    await expect(confirm(commands[0], "unnamed", [], {
      ...payload, inputs_value: [], balances_value: [{ ...payload.balances_value[0], memberId: unnamedMember, displayNameSnapshot: "" }],
    })).rejects.toThrow("MISSING_MEMBER_NAME");
  } finally {
    await db.close();
  }
});
