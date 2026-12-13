import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { it } from "vitest";

const baseline = readFileSync(
  "supabase/migrations/20260910000100_canonical_production_baseline.sql",
  "utf8",
);
const ledger = readFileSync(
  "supabase/migrations/20260911000100_ledger_2_domain.sql",
  "utf8",
);
const typedLedger = readFileSync(
  "supabase/migrations/20260929000100_expense_consistency_v2.sql",
  "utf8",
);
const legacyConflicts = readFileSync(
  "supabase/migrations/20260912000300_ledger_2_stage_4c_conflicts.sql",
  "utf8",
);
const core = readFileSync(
  "supabase/migrations/20261011000100_trip_core_v2_foundation.sql",
  "utf8",
);
const create = readFileSync(
  "supabase/migrations/20261013000500_trip_create_owning_port.sql",
  "utf8",
);
const person = readFileSync("backend/sql/person-management/candidate.sql", "utf8");

function extract(source: string, regex: RegExp) {
  const match = source.match(regex);
  assert.ok(match, regex.toString());
  return match[1] ?? match[0];
}
function table(source: string, name: string) {
  return extract(
    source,
    new RegExp('create table public\\."' + "?" + name + '"? \\([\\s\\S]*?\\n\\);', "i"),
  );
}

const engine = process.env.OTR_ACCOUNT_DELETION_PGLITE;

it.skipIf(!engine).each(["CREATE_EXPENSE", "EXPENSE_COMMAND_V2"])(
  "retires exactly the revoked Person and preserves shared accounting and %s evidence",
  async (commandType) => {
    const { PGlite } = await import(engine!);
    const { pgcrypto } = await import(
      new URL("./contrib/pgcrypto.js", pathToFileURL(engine!)).href
    );
    const db = new PGlite({ extensions: { pgcrypto } });
    try {
      const account = (n: number) =>
        "10000000-0000-4000-8000-" + String(n).padStart(12, "0");
      const trip = account(10),
        owner = account(1),
        linked = account(2),
        legacy = account(3),
        outsider = account(4);
      const personOwner = account(11),
        personLinked = account(12),
        expense = account(13);
      await db.exec(
        "create schema auth; create table auth.users(id uuid primary key,email text,is_anonymous boolean not null default false,deleted_at timestamptz,banned_until timestamptz); create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$; create role anon; create role authenticated; create role service_role; create role otr_trip_person_command_gateway; create role otr_trip_core_v2_gateway; create role otr_trip_core_v2_writer;",
      );
      for (const name of [
        "profiles",
        "trips",
        "trip_members",
        "journey_members",
        "journey_removed_users",
        "journey_invites",
      ]) {
        await db.exec(table(baseline, name));
        await db.exec(
          baseline
            .split("\n")
            .filter(
              (line) =>
                line.startsWith('alter table public."' + name + '"') &&
                line.includes(" PRIMARY KEY "),
            )
            .join("\n"),
        );
      }
      const selectedFks = [
        "profiles_id_fkey",
        "trips_created_by_fkey",
        "trip_members_trip_id_fkey",
        "trip_members_user_id_fkey",
        "journey_members_trip_id_fkey",
        "journey_members_user_id_fkey",
        "journey_members_invited_by_user_id_fkey",
        "journey_members_status_check",
        "journey_removed_users_user_id_fkey",
      ];
      for (const fk of selectedFks) {
        await db.exec(
          extract(
            baseline,
            new RegExp(
              'alter table public\\."[^"]+" add constraint "' + fk + '" [^\\n]+;',
            ),
          ),
        );
      }
      for (const name of [
        "expenses",
        "expense_participants",
        "expense_splits",
        "expense_audit_events",
        "ledger_changes",
        "ledger_idempotency_keys",
      ])
        await db.exec(table(ledger, name));
      await db.exec(table(create, "trip_create_receipts"));
      await db.exec(table(legacyConflicts, "expense_conflict_resolutions"));
      await db.exec(table(typedLedger, "expense_conflict_outcomes_v2"));
      await db.exec(table(typedLedger, "expense_revision_evidence"));
      await db.exec(
        "CREATE SCHEMA extensions; CREATE EXTENSION pgcrypto WITH SCHEMA extensions",
      );
      await db.exec(
        "CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE);" +
          "CREATE TABLE auth.identities(id uuid PRIMARY KEY,user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE);",
      );

      for (const name of ["is_trip_member_or_creator", "is_trip_owner_or_admin"]) {
        await db.exec(
          extract(
            baseline,
            new RegExp(
              "CREATE OR REPLACE FUNCTION public\\." +
                name +
                "\\([\\s\\S]*?\\$function\\$;",
            ),
          ),
        );
      }
      await db.exec(
        extract(core, /create function public\.trip_core_actor_has_trip\([\s\S]*?\$\$;/),
      );
      await db.exec(
        person.slice(
          person.indexOf("ALTER TABLE"),
          person.indexOf("CREATE FUNCTION public.trip_person_manage("),
        ),
      );

      async function one(sql: string, params: string[] = []) {
        const { rows } = await db.query(sql, params);
        assert.equal(rows.length, 1);
        return rows[0];
      }
      async function access(
        actor: string,
        expectedCore: boolean,
        expectedLegacy: boolean,
        expectedAdmin: boolean,
      ) {
        await db.query("select set_config('request.jwt.claim.sub', $1, false)", [actor]);
        assert.deepEqual(
          await one(
            "select public.trip_core_actor_has_trip($1,$2) as core, public.is_trip_member_or_creator($2) as legacy, public.is_trip_owner_or_admin($2) as admin",
            [actor, trip],
          ),
          { core: expectedCore, legacy: expectedLegacy, admin: expectedAdmin },
        );
      }
      for (const id of [owner, linked, legacy, outsider]) {
        await db.query("insert into auth.users(id) values ($1)", [id]);
        await db.query("insert into public.profiles(id,display_name) values ($1,$2)", [
          id,
          "Synthetic account",
        ]);
      }
      await db.query(
        "insert into public.trips(id,name,created_by) values ($1,'Synthetic shared trip',$2)",
        [trip, owner],
      );
      await db.query("insert into public.trip_members(trip_id,user_id) values ($1,$2)", [
        trip,
        legacy,
      ]);
      await db.query(
        "insert into public.journey_members(id,trip_id,user_id,display_name,status,role) values ($1,$2,$3,'Same name','linked','owner'),($4,$2,$5,'Same name','linked','group_member')",
        [personOwner, trip, owner, personLinked, linked],
      );
      await db.query(
        "insert into public.trip_create_receipts(operation_id,trip_id,actor_account_id,request_payload) values ($1,$2,$3,'{\"formatVersion\":2}')",
        [account(14), trip, owner],
      );
      await db.query(
        "insert into public.expenses(id,journey_id,payer_member_id,created_by_user_id,title,occurred_at,original_amount_minor,original_currency,original_currency_scale) values ($1,$2,$3,$4,'Synthetic charge',now(),1200,'NZD',2)",
        [expense, trip, personOwner, linked],
      );
      for (const id of [personOwner, personLinked]) {
        await db.query(
          "insert into public.expense_participants(expense_id,journey_id,member_id,display_name_snapshot) values ($1,$2,$3,'Same name')",
          [expense, trip, id],
        );
        await db.query(
          "insert into public.expense_splits(expense_id,journey_id,member_id,split_method,original_amount_minor) values ($1,$2,$3,'EQUAL_PERSON',600)",
          [expense, trip, id],
        );
      }

      const sql = (path: string) => readFileSync(path, "utf8");
      const intake = sql("backend/sql/accountDeletionRequestIntake.sql");
      await db.exec(
        "create function auth.jwt() returns jsonb language sql stable as $$ select null::jsonb $$",
      );
      await db.exec(intake);
      const priorLedger = sql(
        "supabase/migrations/20260924000200_personal_payment_fx_projections.sql",
      );
      await db.exec(
        extract(
          priorLedger,
          /alter table public\.ledger_changes drop constraint ledger_changes_entity_type_check;[\s\S]*?\n\);/,
        ),
      );
      await db.exec(sql("backend/sql/accountDeletionLedgerBarrier.sql"));
      await db.exec(
        "create table public.trip_core_read_state (trip_id uuid primary key, revision bigint not null, access_revision bigint not null);",
      );
      await db.query("insert into public.trip_core_read_state values ($1,10,20)", [trip]);
      const invalidation = sql(
        "supabase/migrations/20261011000400_trip_core_v2_read_scope.sql",
      );
      await db.exec(
        invalidation.slice(
          invalidation.indexOf("create function public.trip_core_invalidate_actor_read"),
          invalidation.lastIndexOf("commit;"),
        ),
      );
      await db.query(
        "UPDATE public.journey_members SET avatar_url='owner-visible-avatar',notes='private note',invite_email='old@example.invalid',invite_code='secret',invited_by_user_id=$1,linked_at=now() WHERE id=$2",
        [owner, personLinked],
      );
      await db.query(
        "INSERT INTO public.trip_members(trip_id,user_id,role) VALUES ($1,$2,'member')",
        [trip, linked],
      );
      const request = account(18);
      const otherRequest = account(19);
      await db.query(
        "INSERT INTO public.otr_account_deletion_requests(request_id,account_id,received_at,due_at,processing_at) VALUES ($1,$2,now(),now()+interval '7 days',now()),($3,$4,now(),now()+interval '7 days',now())",
        [request, linked, otherRequest, owner],
      );
      const claim = sql("backend/sql/tripClaimResolutionState.sql");
      const targets = sql(
        "docs/ops/auth-c04-20261103/pg-candidate/MEMBER_CLAIM_CANDIDATE.sql",
      );
      await db.exec(table(claim, "trip_claim_requests"));
      await db.exec(table(claim, "trip_claim_provisional_grants"));
      await db.exec(table(targets, "trip_directed_invite_targets"));
      await db.exec(table(targets, "trip_member_claim_receipts"));
      await db.exec(
        claim.slice(
          claim.indexOf("ALTER TABLE public.trip_member_claim_receipts"),
          claim.indexOf("ALTER TABLE public.trip_member_claim_receipts DROP CONSTRAINT"),
        ),
      );
      const links = sql("backend/sql/tripTargetedMemberLink.sql");
      const origins = sql("backend/sql/tripClaimGeneralOrigin.sql");
      await db.exec(table(links, "trip_targeted_member_links"));
      await db.exec(
        table(
          origins.replace("trip_claim_origin_bindings(", "trip_claim_origin_bindings ("),
          "trip_claim_origin_bindings",
        ),
      );
      await db.exec(
        table(
          origins.replace(
            "trip_claim_general_invite_purposes(",
            "trip_claim_general_invite_purposes (",
          ),
          "trip_claim_general_invite_purposes",
        ),
      );
      await db.exec(
        targets.slice(
          targets.indexOf("CREATE FUNCTION public.trip_member_claim_receipt_immutable()"),
          targets.indexOf("CREATE FUNCTION public.trip_member_claim_transaction("),
        ),
      );
      await db.exec(
        links.slice(
          links.indexOf(
            "CREATE FUNCTION public.trip_targeted_member_link_invite_guard()",
          ),
          links.indexOf("CREATE FUNCTION public.trip_targeted_member_link("),
        ),
      );
      await db.exec(
        "ALTER TABLE public.journey_members ADD COLUMN organizer_account_id uuid",
      );
      const candidate = sql("backend/sql/accountDeletionSharedPersonRetirement.sql");
      await db.exec(
        "ALTER TABLE public.journey_members DISABLE TRIGGER person_management_removed_guard",
      );
      await assert.rejects(db.exec(candidate), {
        code: "55000",
        message: "ACCOUNT_DELETION_RETIREMENT_PERSON_PREIMAGE",
      });
      await db.exec("ROLLBACK");
      await db.exec(
        "ALTER TABLE public.journey_members ENABLE TRIGGER person_management_removed_guard",
      );
      const trigger = await one(
        "SELECT pg_get_triggerdef(oid) AS definition FROM pg_trigger WHERE tgname='person_management_remove_evidence'",
      );
      await db.exec(
        "DROP TRIGGER person_management_remove_evidence ON public.journey_members",
      );
      const altered = String(trigger.definition).replace(
        /WHEN .* EXECUTE FUNCTION/,
        "WHEN (false) EXECUTE FUNCTION",
      );
      assert.notEqual(altered, trigger.definition);
      await db.exec(altered);
      await assert.rejects(db.exec(candidate), {
        code: "55000",
        message: "ACCOUNT_DELETION_RETIREMENT_PERSON_PREIMAGE",
      });
      await db.exec("ROLLBACK");
      await db.exec(
        "DROP TRIGGER person_management_remove_evidence ON public.journey_members",
      );
      await db.exec(String(trigger.definition));
      await db.exec(candidate);
      await db.exec(sql("backend/sql/accountDeletionLedgerReceiptHolds.sql"));
      const perform = (
        r = request,
        t = trip,
        p = personLinked,
        receiptIds: string[] | null = [],
      ) =>
        db.query(
          "SELECT public.otr_account_deletion_retire_shared_person($1,$2,$3,$4::uuid[]) AS applied",
          [r, t, p, receiptIds],
        );
      await assert.rejects(perform(), { code: "42501" });
      await db.query(
        "INSERT INTO public.otr_account_deletion_rehearsal(account_id) VALUES ($1)",
        [linked],
      );
      await assert.rejects(perform(), { code: "42501" });
      await assert.rejects(perform(request, trip, personOwner), { code: "42501" });
      await assert.rejects(perform(otherRequest), { code: "42501" });
      await db.query(
        "INSERT INTO public.journey_removed_users(trip_id,user_id,reason) VALUES ($1,$2,'CORE_MEMBER_REVOKE_V2')",
        [trip, linked],
      );
      await assert.rejects(perform(), {
        code: "42501",
        message: "ACCOUNT_DELETION_RETIREMENT_CLAIM_NOT_TERMINAL",
      });
      const invite = account(27);
      const claimId = account(28);
      await db.query(
        "INSERT INTO public.journey_invites(id,trip_id,token,is_active,max_uses,used_count) VALUES ($1,$2,'synthetic',false,1,1)",
        [invite, trip],
      );
      await db.query(
        "INSERT INTO public.trip_directed_invite_targets VALUES ($1,$2,$3,$4,$5,'CLAIMED',$4)",
        [invite, trip, personLinked, linked, owner],
      );
      await db.query(
        "INSERT INTO public.trip_claim_requests VALUES ($1,$2,$3,$4,$5,2,$1,$6,$7)",
        [
          claimId,
          trip,
          linked,
          personLinked,
          invite,
          JSON.stringify({ snapshot: { state: "LINKED" } }),
          JSON.stringify({
            operationId: claimId,
            intentDigest: "a".repeat(64),
            personId: personLinked,
          }),
        ],
      );
      await assert.rejects(perform(), {
        code: "42501",
        message: "ACCOUNT_DELETION_RETIREMENT_CLAIM_NOT_TERMINAL",
      });
      await db.query(
        "INSERT INTO public.trip_member_claim_receipts(operation_id,actor_account_id,trip_id,person_id,invite_id,intent_digest,outcome,receipt_version,request_id,receipt_body) VALUES ($1,$2,$3,$4,$5,$6,'LINKED',2,$1,$7)",
        [
          claimId,
          linked,
          trip,
          personLinked,
          invite,
          "a".repeat(64),
          JSON.stringify({ effects: { linkedPersonId: personLinked } }),
        ],
      );
      await db.query(
        "INSERT INTO public.trip_claim_provisional_grants VALUES ($1,$2,$3,$4,1,'ACTIVE',NULL,$1,clock_timestamp()+interval '1 hour')",
        [account(29), claimId, trip, linked],
      );
      await assert.rejects(perform(), {
        code: "42501",
        message: "ACCOUNT_DELETION_RETIREMENT_CLAIM_NOT_TERMINAL",
      });
      await db.query(
        "UPDATE public.trip_claim_provisional_grants SET state='REVOKED' WHERE grant_id=$1",
        [account(29)],
      );
      await db.query(
        "UPDATE public.journey_members SET organizer_account_id=$1 WHERE id=$2",
        [linked, personLinked],
      );
      await assert.rejects(perform(), {
        code: "42501",
        message: "ACCOUNT_DELETION_RETIREMENT_FORBIDDEN",
      });
      await db.query(
        "UPDATE public.journey_members SET organizer_account_id=NULL WHERE id=$1",
        [personLinked],
      );
      const excludedInvite = account(31);
      await db.query(
        "INSERT INTO public.journey_invites(id,trip_id,token,is_active) VALUES ($1,$2,'pending-probe',false)",
        [excludedInvite, trip],
      );
      await db.query(
        "INSERT INTO public.trip_claim_requests VALUES ($1,$2,$3,$4,$5,1,$1,$6,NULL)",
        [
          account(32),
          trip,
          linked,
          personLinked,
          excludedInvite,
          JSON.stringify({ snapshot: { state: "PENDING_REVIEW" } }),
        ],
      );
      await assert.rejects(perform(), {
        code: "42501",
        message: "ACCOUNT_DELETION_RETIREMENT_CLAIM_NOT_TERMINAL",
      });
      await db.query("DELETE FROM public.trip_claim_requests WHERE request_id=$1", [
        account(32),
      ]);
      await db.query(
        "INSERT INTO public.trip_directed_invite_targets VALUES ($1,$2,$3,$4,$5,'PENDING',NULL)",
        [excludedInvite, trip, personLinked, linked, owner],
      );
      await assert.rejects(perform(), {
        code: "42501",
        message: "ACCOUNT_DELETION_RETIREMENT_CLAIM_NOT_TERMINAL",
      });
      await db.query(
        "DELETE FROM public.trip_directed_invite_targets WHERE invite_id=$1",
        [excludedInvite],
      );
      const issueOperation = account(42);
      await db.query(
        "INSERT INTO public.trip_member_claim_receipts(operation_id,actor_account_id,trip_id,person_id,invite_id,intent_digest,outcome,receipt_version) VALUES ($1,$2,$3,$4,$5,$6,'ISSUED',1)",
        [issueOperation, owner, trip, personLinked, invite, "b".repeat(64)],
      );
      await db.query(
        "INSERT INTO public.trip_targeted_member_links(invite_id,trip_id,person_id,issuer_account_id,issue_operation_id,token_digest,delivery_token,expires_at,status) VALUES ($1,$2,$3,$4,$5,sha256(convert_to(repeat('a',64),'UTF8')),repeat('a',64),clock_timestamp()+interval '1 hour','OPEN')",
        [invite, trip, personLinked, owner, issueOperation],
      );
      await assert.rejects(perform(), {
        code: "42501",
        message: "ACCOUNT_DELETION_RETIREMENT_CLAIM_NOT_TERMINAL",
      });
      await db.query(
        "UPDATE public.trip_targeted_member_links SET delivery_token=NULL,status='CLAIMED' WHERE invite_id=$1",
        [invite],
      );
      await db.query(
        "INSERT INTO public.journey_members(id,trip_id,display_name,status,invite_email) VALUES ($1,$2,'Old alias','invite_pending','old@example.invalid')",
        [account(33), trip],
      );
      await assert.rejects(perform(), {
        code: "42501",
        message: "ACCOUNT_DELETION_RETIREMENT_CLAIM_NOT_TERMINAL",
      });
      await db.query("DELETE FROM public.journey_members WHERE id=$1", [account(33)]);
      await db.exec("SET ROLE service_role");
      await assert.rejects(perform(), { code: "42501" });
      await db.exec("RESET ROLE");
      await assert.rejects(
        db.query(
          "UPDATE public.journey_members SET status='removed',user_id=NULL,linked_at=NULL WHERE id=$1",
          [personLinked],
        ),
        { code: "42501" },
      );
      const before = await one(
        "SELECT revision,access_revision FROM public.trip_core_read_state WHERE trip_id=$1",
        [trip],
      );
      await db.exec("ALTER SEQUENCE public.ledger_changes_sequence_seq CACHE 2");
      await assert.rejects(perform(), {
        code: "55000",
        message: "ACCOUNT_DELETION_RETIREMENT_LEDGER_SEQUENCE",
      });
      assert.deepEqual(
        await one("SELECT status,user_id FROM public.journey_members WHERE id=$1", [
          personLinked,
        ]),
        {
          status: "linked",
          user_id: linked,
        },
      );
      assert.deepEqual(await one("SELECT count(*) AS n FROM public.ledger_changes"), {
        n: 0,
      });
      await db.exec("ALTER SEQUENCE public.ledger_changes_sequence_seq CACHE 1");

      const heldReceipt = account(51);
      const otherReceipt = account(52);
      const otherTrip = account(53);
      await db.query(
        "INSERT INTO public.trips(id,name,created_by) VALUES ($1,'Other synthetic trip',$2)",
        [otherTrip, owner],
      );
      const originalBody = {
        entity: {
          id: expense,
          revision: 1,
          businessStatus: "ACCEPTED",
          participants: [{ personId: personLinked, name: "Same name" }],
        },
      };
      for (const [receipt, receiptTrip, actor] of [
        [heldReceipt, trip, linked],
        [otherReceipt, otherTrip, owner],
      ]) {
        await db.query(
          "INSERT INTO public.ledger_idempotency_keys(id,actor_user_id,journey_id,command_type,idempotency_key,payload_hash,response_status,response_body,completed_at) VALUES ($1,$2,$3,$4,'synthetic','original-hash',200,$5::jsonb,now())",
          [receipt, actor, receiptTrip, commandType, JSON.stringify(originalBody)],
        );
      }
      await db.query(
        "INSERT INTO public.expense_revision_evidence(receipt_id,expense_id,revision,canonical,canonical_digest) VALUES ($1,$2,1,$3,'original-digest')",
        [heldReceipt, expense, JSON.stringify(originalBody.entity)],
      );
      const readOriginal = () =>
        one(
          "SELECT payload_hash,response_body FROM public.ledger_idempotency_keys WHERE id=$1",
          [heldReceipt],
        );
      const original = await readOriginal();
      const retireWithHold = () => perform(request, trip, personLinked, [heldReceipt]);
      await assert.rejects(perform(request, trip, personLinked, [otherReceipt]), {
        code: "42501",
        message: "ACCOUNT_DELETION_LEDGER_HOLD_SCOPE",
      });
      await assert.rejects(
        perform(request, trip, personLinked, [heldReceipt, heldReceipt]),
        {
          code: "42501",
          message: "ACCOUNT_DELETION_LEDGER_HOLD_SCOPE",
        },
      );

      await db.exec("BEGIN");
      const conflict = account(54),
        resolution = account(55),
        copiedUpdate = account(56);
      await db.query(
        `
        INSERT INTO public.ledger_idempotency_keys
          (id,actor_user_id,journey_id,command_type,idempotency_key,payload_hash,response_status,response_body,completed_at)
        VALUES
          ($1,$4,$5,'DELETE_EXPENSE','rejected','original-hash',409,'{}',now()),
          ($2,$4,$5,'RESOLVE_EXPENSE_CONFLICT','resolution','original-hash',200,$6::jsonb,now()),
          ($3,$4,$5,'UPDATE_EXPENSE','resolve-' || md5('resolution'),'original-hash',200,$6::jsonb,now())
      `,
        [
          conflict,
          resolution,
          copiedUpdate,
          owner,
          trip,
          JSON.stringify({ entity: { id: expense }, revision: 2 }),
        ],
      );
      const legacyScope = {
        code: "42501",
        message: "ACCOUNT_DELETION_LEDGER_LEGACY_RESOLUTION_SCOPE",
      };
      await db.exec("SAVEPOINT missing_resolution_link");
      await assert.rejects(
        perform(request, trip, personLinked, [conflict, resolution, copiedUpdate]),
        legacyScope,
      );
      await db.exec("ROLLBACK TO SAVEPOINT missing_resolution_link");
      await db.query(
        `
        INSERT INTO public.expense_conflict_resolutions(
          journey_id,expense_id,conflict_id,actor_user_id,resolution,selected_sources,reason,resulting_expense_revision
        ) VALUES ($1,$2,$3,$4,'EDITED','{}','Synthetic reason',2)
      `,
        [trip, expense, conflict, owner],
      );
      // An unrelated KEEP_JOURNEY can close at the same revision and actor.
      const otherConflict = account(57),
        otherResolution = account(58),
        audit = account(59);
      await db.query(
        `
        INSERT INTO public.ledger_idempotency_keys
          (id,actor_user_id,journey_id,command_type,idempotency_key,payload_hash,response_status,response_body,completed_at)
        VALUES
          ($1,$3,$4,'DELETE_EXPENSE','other-rejected','other-hash',409,'{}',now()),
          ($2,$3,$4,'RESOLVE_EXPENSE_CONFLICT','other-resolution','other-hash',200,$5::jsonb,now())
      `,
        [
          otherConflict,
          otherResolution,
          owner,
          trip,
          JSON.stringify({
            entity: { id: expense, auditEvents: [{ id: audit }] },
            revision: 2,
          }),
        ],
      );
      await db.query(
        `
        INSERT INTO public.expense_audit_events(
          id,expense_id,journey_id,expense_revision,event_type,actor_user_id,after_hash,metadata
        ) VALUES ($1,$2,$3,2,'CONFLICT_RESOLVED',$4,'other-hash',$5::jsonb)
      `,
        [audit, expense, trip, owner, JSON.stringify({ conflictId: otherConflict })],
      );
      await db.query(
        `
        INSERT INTO public.expense_conflict_resolutions(
          journey_id,expense_id,conflict_id,actor_user_id,resolution,selected_sources,reason,resulting_expense_revision
        ) VALUES ($1,$2,$3,$4,'KEEP_JOURNEY','{}','Unrelated synthetic reason',2)
      `,
        [trip, expense, otherConflict, owner],
      );
      for (const ids of [
        [otherResolution],
        [otherConflict],
        [resolution, copiedUpdate],
        [conflict, copiedUpdate],
        [conflict, resolution],
        [conflict],
      ]) {
        await db.exec("SAVEPOINT incomplete_receipts");
        await assert.rejects(perform(request, trip, personLinked, ids), legacyScope);
        await db.exec("ROLLBACK TO SAVEPOINT incomplete_receipts");
      }
      await db.exec("SAVEPOINT orphaned_original");
      await db.query("DELETE FROM public.ledger_idempotency_keys WHERE id=$1", [
        resolution,
      ]);
      await db.exec("SAVEPOINT orphaned_inventory");
      await assert.rejects(perform(request, trip, personLinked, [conflict]), legacyScope);
      await db.exec("ROLLBACK TO SAVEPOINT orphaned_original");
      await db.exec("SAVEPOINT keep_journey");
      assert.deepEqual(
        (await perform(request, trip, personLinked, [otherConflict, otherResolution]))
          .rows,
        [{ applied: true }],
      );
      await db.exec("ROLLBACK TO SAVEPOINT keep_journey");
      assert.deepEqual(
        (await perform(request, trip, personLinked, [conflict, resolution, copiedUpdate]))
          .rows,
        [{ applied: true }],
      );
      await db.exec("ROLLBACK");

      // The target also enforces the separately deployed self-nickname guard.
      const nickname = sql("backend/sql/tripPersonSelfNickname.sql");
      await db.exec("ALTER TABLE public.journey_members ADD COLUMN nickname_revision bigint NOT NULL DEFAULT 0");
      await db.exec(table(nickname, "trip_person_nickname_receipts"));
      await db.exec(nickname.slice(
        nickname.indexOf("CREATE FUNCTION public.trip_person_nickname_transition_guard()"),
        nickname.indexOf("CREATE FUNCTION public.trip_person_nickname_write_scope("),
      ));
      await assert.rejects(retireWithHold(), {
        code: "42501",
        message: "SELF_NICKNAME_OWNING_RECEIPT_REQUIRED",
      });
      await db.exec(sql("backend/sql/accountDeletionNicknameGuard.sql"));
      await assert.rejects(
        db.query("UPDATE public.journey_members SET display_name='Unapproved nickname' WHERE id=$1", [personLinked]),
        { code: "42501", message: "SELF_NICKNAME_OWNING_RECEIPT_REQUIRED" },
      );
      await assert.rejects(
        db.query("UPDATE public.journey_members SET nickname_revision=1 WHERE id=$1", [personLinked]),
        { message: "SELF_NICKNAME_REVISION_WRITE_FORBIDDEN" },
      );
      await db.exec("BEGIN");
      assert.deepEqual((await retireWithHold()).rows, [{ applied: true }]);
      assert.deepEqual(
        await one(
          "SELECT receipt_id,trip_id,person_id FROM public.otr_account_deletion_ledger_receipt_holds",
        ),
        { receipt_id: heldReceipt, trip_id: trip, person_id: personLinked },
      );
      await db.exec("ROLLBACK");
      assert.deepEqual(
        await one("SELECT status,user_id FROM public.journey_members WHERE id=$1", [
          personLinked,
        ]),
        { status: "linked", user_id: linked },
      );
      assert.deepEqual(await one("SELECT count(*) AS n FROM public.ledger_changes"), {
        n: 0,
      });
      assert.deepEqual(
        await one(
          "SELECT count(*) AS n FROM public.otr_account_deletion_ledger_receipt_holds",
        ),
        { n: 0 },
      );
      assert.deepEqual((await retireWithHold()).rows, [{ applied: true }]);
      assert.deepEqual((await retireWithHold()).rows, [{ applied: false }]);
      assert.deepEqual(
        await one("SELECT nickname_revision::int AS revision FROM public.journey_members WHERE id=$1", [personLinked]),
        { revision: 0 },
      );
      await assert.rejects(perform(), {
        code: "42501",
        message: "ACCOUNT_DELETION_LEDGER_HOLD_SCOPE",
      });
      await assert.rejects(perform(request, trip, personLinked, null), {
        code: "42501",
        message: "ACCOUNT_DELETION_LEDGER_HOLD_SCOPE",
      });
      await assert.rejects(
        db.query("DELETE FROM public.ledger_changes WHERE entity_type='ACCOUNT_ERASURE'"),
        { code: "23503" },
      );
      await assert.rejects(
        db.query("DELETE FROM public.otr_account_deletion_person_retirements"),
        { code: "23503" },
      );
      await assert.rejects(
        db.query("DELETE FROM public.ledger_idempotency_keys WHERE id=$1", [heldReceipt]),
        { code: "23001", constraint: "expense_revision_evidence_receipt_id_fkey" },
      );
      assert.deepEqual(await readOriginal(), original);
      await db.exec("SET ROLE service_role");
      assert.deepEqual(
        await one(
          "SELECT receipt_id,trip_id FROM public.otr_account_deletion_ledger_receipt_holds",
        ),
        { receipt_id: heldReceipt, trip_id: trip },
      );
      await assert.rejects(
        db.query(
          "SELECT person_id FROM public.otr_account_deletion_ledger_receipt_holds",
        ),
        { code: "42501" },
      );
      await db.exec("SET ROLE authenticated");
      await assert.rejects(
        db.query(
          "SELECT receipt_id FROM public.otr_account_deletion_ledger_receipt_holds",
        ),
        { code: "42501" },
      );
      await db.exec("RESET ROLE");
      assert.deepEqual(
        await one(
          "SELECT status,user_id,display_name,avatar_url,notes,invite_email,invite_code,invited_by_user_id,linked_at FROM public.journey_members WHERE id=$1",
          [personLinked],
        ),
        {
          status: "removed",
          user_id: null,
          display_name: "Deleted member",
          avatar_url: null,
          notes: null,
          invite_email: null,
          invite_code: null,
          invited_by_user_id: null,
          linked_at: null,
        },
      );
      assert.deepEqual(
        await one(
          "SELECT count(*) AS n FROM public.journey_removed_users WHERE trip_id=$1 AND user_id=$2",
          [trip, linked],
        ),
        { n: 1 },
      );
      assert.deepEqual(
        await one(
          "SELECT revision,access_revision FROM public.trip_core_read_state WHERE trip_id=$1",
          [trip],
        ),
        { revision: before.revision + 2, access_revision: before.access_revision + 2 },
      );
      assert.deepEqual(
        await one("SELECT journey_id,entity_type,revision FROM public.ledger_changes"),
        { journey_id: trip, entity_type: "ACCOUNT_ERASURE", revision: 1 },
      );
      const rows = (
        await db.query(
          "SELECT p.member_id,p.display_name_snapshot,s.original_amount_minor FROM public.expense_participants p JOIN public.expense_splits s USING(expense_id,journey_id,member_id) WHERE p.expense_id=$1 ORDER BY p.member_id",
          [expense],
        )
      ).rows;
      assert.deepEqual(rows, [
        {
          member_id: personOwner,
          display_name_snapshot: "Same name",
          original_amount_minor: 600,
        },
        {
          member_id: personLinked,
          display_name_snapshot: "Deleted member",
          original_amount_minor: 600,
        },
      ]);
      await access(owner, true, true, true);
      await access(legacy, true, true, false);
      await access(linked, false, false, false);
      await access(outsider, false, false, false);
      await db.exec(table(claim, "trip_claim_resolution_policy"));
      await db.exec(
        "INSERT INTO public.trip_claim_resolution_policy(singleton,enabled) VALUES (true,true)",
      );
      await db.exec(
        claim.slice(
          claim.indexOf("CREATE FUNCTION public.trip_claim_resolution_state("),
          claim.indexOf("REVOKE ALL ON FUNCTION public.trip_claim_resolution_state("),
        ),
      );
      await db.exec(
        links.slice(
          links.indexOf("CREATE FUNCTION public.trip_targeted_member_link("),
          links.lastIndexOf("COMMIT;"),
        ),
      );
      await db.exec("GRANT USAGE ON SCHEMA public TO otr_trip_core_v2_gateway");
      const replayTargetedLink = async (actor: string) => {
        await db.exec("SET SESSION AUTHORIZATION otr_trip_core_v2_gateway");
        try {
          return await one(
            `SELECT public.trip_targeted_member_link('prepare',$1,$2,$3::jsonb) AS result`,
            [
              actor,
              trip,
              JSON.stringify({
                inviteId: invite,
                personId: personLinked,
                operationId: claimId,
                token: "a".repeat(64),
              }),
            ],
          );
        } finally {
          await db.exec("SET SESSION AUTHORIZATION postgres");
        }
      };
      assert.deepEqual(await replayTargetedLink(linked), {
        result: { personId: personLinked, replay: true },
      });
      const firstPartyDelete = sql(
        "supabase/dev-forward/od01-trip-delete/20261207000100_od01_first_party_delete.sql",
      );
      const liveInviteGuard = firstPartyDelete.indexOf(
        "CREATE OR REPLACE FUNCTION public.trip_directed_invite_legacy_guard()",
      );
      await db.exec(
        firstPartyDelete.slice(
          liveInviteGuard,
          firstPartyDelete.indexOf(
            "CREATE OR REPLACE FUNCTION public.is_trip_creator(",
            liveInviteGuard,
          ),
        ),
      );
      const claimCandidate = sql("backend/sql/accountDeletionTerminalClaim.sql");
      await db.exec(
        "ALTER TABLE public.trip_member_claim_receipts DISABLE TRIGGER immutable",
      );
      await assert.rejects(db.exec(claimCandidate), {
        code: "55000",
        message: "ACCOUNT_DELETION_CLAIM_PREIMAGE",
      });
      await db.exec("ROLLBACK");
      await db.exec(
        "ALTER TABLE public.trip_member_claim_receipts ENABLE TRIGGER immutable",
      );
      await db.exec(claimCandidate);
      const forget = (caseId = request, operation = claimId) =>
        db.query(
          "SELECT public.otr_account_deletion_forget_terminal_claim($1,$2,$3,$4,$5) AS applied",
          [caseId, trip, personLinked, claimId, operation],
        );
      await assert.rejects(forget(otherRequest), { code: "42501" });
      await assert.rejects(forget(request, issueOperation), { code: "42501" });
      await assert.rejects(
        db.query("DELETE FROM public.trip_member_claim_receipts WHERE operation_id=$1", [
          claimId,
        ]),
        {
          code: "42501",
          message: "MEMBER_RECEIPT_IMMUTABLE",
        },
      );
      await db.exec("SET ROLE service_role");
      await assert.rejects(forget(), { code: "42501" });
      await db.exec("RESET ROLE");

      await assert.rejects(forget(), {
        code: "42501",
        message: "ACCOUNT_DELETION_CLAIM_NOT_TERMINAL",
      });
      await db.query(
        "DELETE FROM public.trip_claim_provisional_grants WHERE request_id=$1",
        [claimId],
      );
      await db.exec(
        "CREATE TABLE public.unexpected_claim_cascade(id uuid REFERENCES public.trip_claim_requests(request_id) ON DELETE CASCADE)",
      );
      await assert.rejects(forget(), {
        code: "55000",
        message: "ACCOUNT_DELETION_CLAIM_PREIMAGE",
      });
      await db.exec("DROP TABLE public.unexpected_claim_cascade");
      const verifyRetiredClaim = async () => {
        assert.deepEqual(
          await one(
            `SELECT
          (SELECT count(*) FROM public.trip_claim_requests WHERE request_id=$1) AS claims,
          (SELECT count(*) FROM public.trip_member_claim_receipts WHERE operation_id=$1) AS receipts,
          (SELECT count(*) FROM public.trip_directed_invite_targets WHERE invite_id=$2) AS targets,
          (SELECT count(*) FROM public.trip_targeted_member_links WHERE invite_id=$2) AS links,
          (SELECT count(*) FROM public.trip_member_claim_receipts WHERE operation_id=$3 AND actor_account_id=$4) AS owner_issued
        `,
            [claimId, invite, issueOperation, owner],
          ),
          {
            claims: 0,
            receipts: 0,
            targets: 0,
            links: 0,
            owner_issued: 1,
          },
        );
        assert.deepEqual(
          await one(
            "SELECT NOT is_active AND max_uses=1 AND used_count=1 AND token <> 'synthetic' AS safe FROM public.journey_invites WHERE id=$1",
            [invite],
          ),
          { safe: true },
        );
      };
      await db.exec("BEGIN");
      assert.deepEqual((await forget()).rows, [{ applied: true }]);
      await verifyRetiredClaim();
      await db.exec("ROLLBACK");
      assert.deepEqual(
        await one("SELECT is_active,token FROM public.journey_invites WHERE id=$1", [
          invite,
        ]),
        {
          is_active: false,
          token: "synthetic",
        },
      );
      assert.deepEqual(
        await one(
          "SELECT count(*) AS n FROM public.trip_claim_requests WHERE request_id=$1",
          [claimId],
        ),
        { n: 1 },
      );

      assert.deepEqual((await forget()).rows, [{ applied: true }]);
      assert.deepEqual((await forget()).rows, [{ applied: false }]);
      await verifyRetiredClaim();
      await assert.rejects(
        db.query(
          "DELETE FROM public.otr_account_deletion_person_retirements WHERE person_id=$1",
          [personLinked],
        ),
        { code: "42501", message: "ACCOUNT_DELETION_CLAIM_RESERVATION_IMMUTABLE" },
      );
      assert.deepEqual(await replayTargetedLink(linked), { result: null });
      assert.deepEqual(await replayTargetedLink(outsider), { result: null });
      const retiredClaimId = {
        code: "23505",
        message: "ACCOUNT_DELETION_CLAIM_ID_RETIRED",
      };
      await assert.rejects(
        db.query(
          "INSERT INTO public.trip_claim_requests VALUES ($1,$2,$3,$4,$5,1,$1,'{}',NULL)",
          [claimId, trip, outsider, personOwner, excludedInvite],
        ),
        retiredClaimId,
      );
      await assert.rejects(
        db.query(
          "INSERT INTO public.trip_member_claim_receipts(operation_id,actor_account_id,trip_id,person_id,invite_id,intent_digest,outcome,receipt_version) VALUES ($1,$2,$3,$4,$5,$6,'ISSUED',1)",
          [claimId, outsider, trip, personOwner, excludedInvite, "c".repeat(64)],
        ),
        retiredClaimId,
      );
      await assert.rejects(
        db.query(
          "INSERT INTO public.trip_directed_invite_targets VALUES ($1,$2,$3,$4,$5,'PENDING',NULL)",
          [invite, trip, personLinked, outsider, owner],
        ),
        retiredClaimId,
      );

      await assert.rejects(
        db.query("UPDATE public.journey_invites SET is_active=true WHERE id=$1", [
          invite,
        ]),
        {
          code: "42501",
          message: "DIRECTED_INVITE_HISTORY_PROTECTED",
        },
      );
      await access(owner, true, true, true);
      await access(linked, false, false, false);

      assert.deepEqual(
        await one("SELECT count(*) AS n FROM auth.users WHERE id=$1", [linked]),
        { n: 1 },
      );
      await assert.rejects(
        db.query(
          "UPDATE public.journey_members SET user_id=$1,status='linked' WHERE id=$2",
          [outsider, personLinked],
        ),
        { code: "42501" },
      );
      const coreMemberAccess = sql("backend/sql/tripCoreMemberAccess.sql");
      await db.exec(table(core, "trip_core_command_receipts"));
      await db.query(
        `
        INSERT INTO public.trip_core_command_receipts
          (id,actor_account_id,trip_id,operation_id,command_version,intent_version,receipt_version,
           canonical_intent_text,intent_sha256,receipt_sha256,outcome,body,committed_at)
        VALUES ($1,$2,$3,$1,2,2,2,'{}',repeat('a',64),repeat('b',64),'APPLIED',$4::jsonb,now())
      `,
        [
          account(70),
          owner,
          trip,
          JSON.stringify({
            command: "REVOKE_LINKED_MEMBER_ACCESS",
            accessTransition: { targetAccountId: linked },
          }),
        ],
      );

      for (const [source, start, end] of [
        [
          coreMemberAccess,
          "CREATE FUNCTION public.trip_core_member_denial_guard()",
          "CREATE TRIGGER core_member_revoke_serialize",
        ],
        [
          firstPartyDelete,
          "CREATE FUNCTION public.trip_first_party_delete_fence()",
          "CREATE TRIGGER od01_trip_terminal",
        ],
        [
          typedLedger,
          "create function public.ledger_capture_expense_evidence_v2()",
          "-- Existing immutable success responses",
        ],
        [
          typedLedger,
          "create function public.ledger_reject_completed_expense_receipt_v2()",
          "-- Apply the lifecycle rule",
        ],
      ]) {
        const offset = source.indexOf(start);
        const finish = source.indexOf(end, offset);
        assert.ok(offset >= 0 && finish > offset, start);
        await db.exec(source.slice(offset, finish));
      }
      await db.exec(
        extract(coreMemberAccess, /CREATE TRIGGER core_member_revoke_retain[\s\S]*?;/),
      );
      await db.exec(
        extract(firstPartyDelete, /CREATE TRIGGER od01_trip_denial_retained[\s\S]*?;/),
      );
      await db.exec(`
        REVOKE ALL ON FUNCTION public.trip_first_party_delete_fence(),
          public.ledger_capture_expense_evidence_v2() FROM PUBLIC, anon, authenticated, service_role;
        GRANT EXECUTE ON FUNCTION public.ledger_capture_expense_evidence_v2(),
          public.ledger_reject_completed_expense_receipt_v2() TO service_role;
      `);

      const currency = sql(
        "supabase/migrations/20260917000600_ledger_journey_currency.sql",
      );
      const readiness = sql(
        "supabase/migrations/20260913000100_ledger_2_stage_7_2b_adjustments.sql",
      );
      await db.exec(table(ledger, "ledger_settings"));
      await db.query(
        "INSERT INTO public.ledger_settings(journey_id,settlement_currency,settlement_scale,valuation_policy) VALUES ($1,'NZD',2,'SAME_CURRENCY')",
        [trip],
      );

      await db.exec(
        extract(
          currency,
          /create or replace function public\.ledger_currency_serialize_input\([\s\S]*?\$\$;/,
        ),
      );
      await db.exec(
        extract(currency, /create trigger idempotency_currency_serialize[\s\S]*?;/),
      );
      await db.exec(
        extract(
          readiness,
          /create or replace function public\.ledger_touch_adjustment_readiness_7_2b\([\s\S]*?\$\$;/,
        ),
      );
      await db.exec(
        extract(
          readiness,
          /create trigger ledger_conflict_adjustment_readiness_7_2b[\s\S]*?;/,
        ),
      );
      await db.exec(`
        REVOKE ALL ON FUNCTION public.ledger_touch_adjustment_readiness_7_2b()
          FROM PUBLIC, anon, authenticated, service_role;
        GRANT EXECUTE ON FUNCTION public.ledger_touch_adjustment_readiness_7_2b() TO service_role;
      `);
      await db.exec(`
        GRANT USAGE ON SCHEMA public TO authenticated;
        GRANT SELECT, INSERT, UPDATE ON public.journey_removed_users TO anon, authenticated;
        ALTER TABLE public.journey_removed_users ENABLE ROW LEVEL SECURITY;
        CREATE POLICY "Owners can read removed journey users" ON public.journey_removed_users
          FOR SELECT TO authenticated USING (public.is_trip_owner_or_admin(trip_id));
      `);
      const detachCandidate = sql(
        "backend/sql/accountDeletionSharedIdentityDetachment.sql",
      );
      await db.exec(
        "ALTER TABLE public.ledger_idempotency_keys DISABLE TRIGGER ledger_completed_expense_receipt_v2",
      );
      await assert.rejects(db.exec(detachCandidate), {
        code: "55000",
        message: "ACCOUNT_DELETION_IDENTITY_PREIMAGE",
      });
      await db.exec("ROLLBACK");
      await db.exec(
        "ALTER TABLE public.ledger_idempotency_keys ENABLE TRIGGER ledger_completed_expense_receipt_v2",
      );
      await db.exec(`
        CREATE ROLE inherited_denial_reader;
        GRANT SELECT ON public.journey_removed_users TO inherited_denial_reader;
        GRANT inherited_denial_reader TO authenticated;
      `);
      await assert.rejects(db.exec(detachCandidate), {
        code: "55000",
        message: "ACCOUNT_DELETION_IDENTITY_PRIVILEGES",
      });
      await db.exec("ROLLBACK");
      await db.exec("REVOKE inherited_denial_reader FROM authenticated");
      await db.exec(detachCandidate);
      const detach = (caseId = request) =>
        db.query(
          "SELECT public.otr_account_deletion_detach_shared_identity($1,$2,$3) AS applied",
          [caseId, trip, personLinked],
        );
      const rejectUnapproved = {
        code: "42501",
        message: "ACCOUNT_DELETION_IDENTITY_RESTRICTED",
      };
      await assert.rejects(detach(otherRequest), { code: "42501" });
      await assert.rejects(
        db.query(
          "UPDATE public.ledger_idempotency_keys SET actor_user_id=NULL WHERE id=$1",
          [heldReceipt],
        ),
        rejectUnapproved,
      );
      await assert.rejects(
        db.query(
          "UPDATE public.journey_removed_users SET account_erasure_detached=true WHERE user_id=$1",
          [linked],
        ),
        rejectUnapproved,
      );
      await db.query(
        "UPDATE auth.users SET email='returned-synthetic@example.invalid' WHERE id=$1",
        [linked],
      );
      await db.query("INSERT INTO auth.identities VALUES ($1,$2)", [account(71), linked]);
      await db.query("INSERT INTO auth.sessions VALUES ($1,$2)", [account(72), linked]);
      await assert.rejects(detach(), {
        code: "42501",
        message: "ACCOUNT_DELETION_IDENTITY_FORBIDDEN",
      });
      await db.query("DELETE FROM auth.sessions WHERE user_id=$1", [linked]);
      await assert.rejects(db.query("DELETE FROM auth.users WHERE id=$1", [linked]));
      await db.exec("BEGIN");
      await db.query(
        "INSERT INTO public.ledger_idempotency_keys(id,actor_user_id,journey_id,command_type,idempotency_key,payload_hash,response_status,response_body,completed_at) VALUES ($1,$2,$3,'CREATE_EXPENSE','unexpected','original-hash',200,'{}',now())",
        [account(74), linked, otherTrip],
      );
      await assert.rejects(detach(), {
        code: "42501",
        message: "ACCOUNT_DELETION_IDENTITY_SCOPE",
      });
      await db.exec("ROLLBACK");

      const evidence = await one(
        "SELECT revision,canonical,canonical_digest FROM public.expense_revision_evidence WHERE receipt_id=$1",
        [heldReceipt],
      );
      const readPreservedIdentityEvidence = async () => {
        assert.deepEqual(
          await one(
            "SELECT actor_user_id FROM public.ledger_idempotency_keys WHERE id=$1",
            [heldReceipt],
          ),
          { actor_user_id: null },
        );
        assert.deepEqual(await readOriginal(), original);
        assert.deepEqual(
          await one(
            "SELECT revision,canonical,canonical_digest FROM public.expense_revision_evidence WHERE receipt_id=$1",
            [heldReceipt],
          ),
          evidence,
        );
        assert.deepEqual(
          await one(
            "SELECT user_id,live_profile_user_id,account_erasure_detached FROM public.journey_removed_users WHERE trip_id=$1 AND user_id=$2",
            [trip, linked],
          ),
          { user_id: linked, live_profile_user_id: null, account_erasure_detached: true },
        );
      };
      await db.exec("BEGIN");
      assert.deepEqual((await detach()).rows, [{ applied: true }]);
      await readPreservedIdentityEvidence();
      await db.exec("ROLLBACK");
      assert.deepEqual(
        await one(
          "SELECT actor_user_id FROM public.ledger_idempotency_keys WHERE id=$1",
          [heldReceipt],
        ),
        { actor_user_id: linked },
      );
      assert.deepEqual(
        await one(
          "SELECT live_profile_user_id FROM public.journey_removed_users WHERE trip_id=$1 AND user_id=$2",
          [trip, linked],
        ),
        { live_profile_user_id: linked },
      );

      assert.deepEqual((await detach()).rows, [{ applied: true }]);
      assert.deepEqual((await detach()).rows, [{ applied: false }]);
      await db.query("DELETE FROM auth.users WHERE id=$1", [linked]);
      await readPreservedIdentityEvidence();
      await assert.rejects(
        db.query(
          "UPDATE public.ledger_idempotency_keys SET response_body='{}' WHERE id=$1",
          [heldReceipt],
        ),
        rejectUnapproved,
      );
      assert.deepEqual(
        await one(
          `SELECT
        (SELECT count(*) FROM auth.users WHERE id=$1) AS auth,
        (SELECT count(*) FROM public.profiles WHERE id=$1) AS profile,
        (SELECT count(*) FROM auth.identities WHERE user_id=$1) AS identities
      `,
          [linked],
        ),
        { auth: 0, profile: 0, identities: 0 },
      );
      assert.deepEqual(
        await one(
          "SELECT created_by_user_id,original_amount_minor FROM public.expenses WHERE id=$1",
          [expense],
        ),
        {
          created_by_user_id: null,
          original_amount_minor: 1200,
        },
      );
      assert.deepEqual(
        (
          await db.query(
            "SELECT member_id,original_amount_minor FROM public.expense_splits WHERE expense_id=$1 ORDER BY member_id",
            [expense],
          )
        ).rows,
        [
          { member_id: personOwner, original_amount_minor: 600 },
          { member_id: personLinked, original_amount_minor: 600 },
        ],
      );
      await access(owner, true, true, true);
      await access(legacy, true, true, false);
      await access(linked, false, false, false);
      await access(outsider, false, false, false);
      await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [owner]);
      await db.exec("SET ROLE authenticated");
      try {
        assert.deepEqual(
          await one("SELECT user_id FROM public.journey_removed_users WHERE trip_id=$1", [
            trip,
          ]),
          { user_id: linked },
        );
        await assert.rejects(
          db.query(
            "SELECT account_erasure_detached,live_profile_user_id FROM public.journey_removed_users",
          ),
          { code: "42501" },
        );
      } finally {
        await db.exec("RESET ROLE");
      }

      const returningAccount = account(73);
      await db.query(
        "INSERT INTO auth.users(id,email) VALUES ($1,'returned-synthetic@example.invalid')",
        [returningAccount],
      );
      await db.query(
        "INSERT INTO public.profiles(id,display_name) VALUES ($1,'New synthetic identity')",
        [returningAccount],
      );
      await access(returningAccount, false, false, false);
      assert.deepEqual(await replayTargetedLink(returningAccount), { result: null });

      await db.query(
        "INSERT INTO public.journey_removed_users(trip_id,user_id,reason) VALUES ($1,$2,'LEGACY')",
        [otherTrip, outsider],
      );
      await assert.rejects(
        db.query(
          "UPDATE public.journey_removed_users SET account_erasure_detached=true WHERE user_id=$1",
          [outsider],
        ),
        rejectUnapproved,
      );
      await db.query("DELETE FROM auth.users WHERE id=$1", [outsider]);
      assert.deepEqual(
        await one(
          "SELECT count(*) AS n FROM public.journey_removed_users WHERE user_id=$1",
          [outsider],
        ),
        { n: 0 },
      );
    } finally {
      await db.close();
    }
  },
);
