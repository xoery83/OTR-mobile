import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { draftEntries, fixture, seal } from "../../../backend/src/guestAdoptionCompositePlan.fixture";
import { prepareGuestAdoptionCompositePlan } from "../../../backend/src/guestAdoptionCompositePlan";
import { validateGuestAdoptionReceiptV2 } from "../../../src/domain/auth/guestAdoptionReceiptV2";
import { mapGuestAdoptionCommandIdentity } from "../../../src/domain/auth/guestAdoptionIdentityMapping";
import { validateCoreCommand } from "../../../src/domain/trip/tripCoreV2Commands";
import { coreHashValue } from "../../../src/domain/trip/tripCoreV2Read";
import { tripCoreSha256Hex as hash } from "../../../src/data/repositories/tripCoreSha256";

const modulePath = process.env.OTR_R05_EMBEDDED_POSTGRES_MODULE;
if (!modulePath) throw Error("OWNED_IN_PROCESS_POSTGRES_MODULE_REQUIRED");
const { PGlite } = await import(modulePath);
// Always in-process memory, never a network connection or an existing database.
const db = new PGlite();
const draftOnly = process.argv.includes("--draft-only");
const parent = "docs/ops/auth-phase1-20261028/composite-publication-candidate";
const delta = "docs/ops/r05-first-publication-20261129/guest-adoption-v2.local.sql";
const source = (name: string) => readFileSync(name, "utf8");
const fixtureDatabase = (value: string) => {
  const anchor = "current_database() !~ '^otr_auth_composite_[a-f0-9]{12}$'";
  assert.equal(value.split(anchor).length, 2);
  return value.replace(anchor, "current_database() <> 'postgres'");
};
try {
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role;
    CREATE ROLE otr_trip_core_v2_gateway LOGIN NOINHERIT CONNECTION LIMIT 1;
    CREATE ROLE otr_trip_core_v2_writer NOLOGIN NOINHERIT;
    GRANT otr_trip_core_v2_writer TO otr_trip_core_v2_gateway WITH INHERIT FALSE, SET TRUE;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users (id uuid PRIMARY KEY, is_anonymous boolean);
    CREATE TABLE public.trip_sustained_dev_policy (actor_account_id uuid, enabled boolean, revoked_at timestamptz);
    CREATE TABLE public.trips(id uuid PRIMARY KEY,created_by uuid,name text,destination text,start_date date,end_date date,destinations jsonb);
    CREATE TABLE public.journey_members(id uuid,trip_id uuid,user_id uuid,status text,display_name text,participation_active boolean,participation_revision int);
    CREATE TABLE public.trip_create_receipts(operation_id uuid PRIMARY KEY,trip_id uuid,actor_account_id uuid,request_payload jsonb);
    CREATE TABLE public.trip_person_create_receipts(operation_id uuid,trip_id uuid,actor_account_id uuid,request_payload jsonb,result_payload jsonb);
    CREATE TABLE public.trip_metadata_update_receipts(operation_id uuid,trip_id uuid,actor_account_id uuid,request_payload jsonb,result_payload jsonb);
    CREATE TABLE public.ledger_settings(journey_id uuid,settlement_currency text,settlement_scale int,valuation_policy text,updated_at timestamptz);
    CREATE TABLE public.trip_core_command_receipts(id uuid,operation_id uuid PRIMARY KEY,trip_id uuid,actor_account_id uuid,outcome text,canonical_intent_text text,intent_sha256 text,receipt_sha256 text,body jsonb);
    SET otr.auth.composite_fixture='LOCAL_DISPOSABLE';
  `);
  const foundation = source(
    "supabase/migrations/20261004000400_trip_event_command_foundation.sql",
  );
  const codec =
    /create function public\.trip_event_canonical_json\([\s\S]*?end \$\$;/.exec(
      foundation,
    );
  assert(codec);
  await db.exec(codec[0]);
  for (const file of [
    "staging",
    "terminal",
    "authority",
    "receipt-journal",
    "publication",
  ])
    await db.exec(fixtureDatabase(source(`${parent}/${file}.local.sql`)));
  await assert.rejects(
    db.exec(source(delta)),
    /AUTH_COMPOSITE_DISPOSABLE_FIXTURE_REQUIRED/,
  );
  await db.exec("ROLLBACK");
  await db.exec(fixtureDatabase(source(delta)));

  const f = fixture();
  await f.source();
  const { adoptionId, targetAccountId, sourceGuestLocalId, inventorySha256 } = f.grant;
  const binding = { adoptionId, targetAccountId, sourceGuestLocalId, inventorySha256 };
  const expected = { ...binding, contractVersion: 2 };
  const actor = binding.targetAccountId,
    other = randomUUID(),
    ownerPersonId = randomUUID();
  const original = f.body.trips[0],
    tripId = original.create.tripId;
  const tripIds = draftOnly ? [] : [tripId];
  const emptyTotals = { trips: 0, people: 0, p1Items: 0, queueOperations: 0 };
  const resources = draftOnly
    ? { trips: 0, people: 0, items: 0, files: 0, fileBytes: 0, liveDrafts: 1 }
    : f.grant.resources;
  const { sourceTablesSha256: _tables, ...records } = f.body;
  const registrySha256 = "a".repeat(64),
    sqliteVersion = 83;
  const projection = seal({
    ...records,
    ...(draftOnly ? { trips: [], totals: emptyTotals } : {}),
    ...binding,
    schemaId: "otr.auth.guest-trip-p1-source/2",
    capabilityVersion: "otr.auth.guest-trip-p1-partition/1",
    coverage: "SERVER_TRIP_PERSON_P1_ONLY",
    sqliteVersion,
    registrySha256,
  });
  const manifest = seal({
    ...binding,
    schemaId: "otr.auth.guest-capture-handoff/1",
    sourceGeneration: 0,
    sourceSqliteVersion: sqliteVersion,
    registryQualificationSha256: registrySha256,
    serverProjectionSha256: projection.sha256,
    trips: tripIds.map((id) => ({ sourceTripId: id, destinationTripId: id })),
    payloads: [],
    captures: [],
    batches: [],
    inputs: [],
    prospectiveDocuments: [],
    retainedRecovery: [],
  });
  const partition = seal({
    ...binding,
    schemaId: "otr.auth.guest-adoption-partition/1",
    serverProjection: projection,
    captureManifest: manifest,
  });
  const checkpoint = seal({
    ...binding,
    schemaId: "otr.auth.guest-adoption-recovery/4",
    sourceKind: "GUEST",
    checkpoint: "PREPARED",
    partition,
    source: projection,
    tripIds,
    drafts: draftOnly ? [draftEntries(f)[1]] : [],
  });
  await db.query("INSERT INTO auth.users VALUES($1,false),($2,false)", [actor, other]);
  await db.exec("UPDATE otr_auth_guest_composite.policy SET enabled=true");
  const gateway = async <T,>(action: () => Promise<T>) => {
    await db.exec("SET SESSION AUTHORIZATION otr_trip_core_v2_gateway");
    try {
      return await action();
    } finally {
      await db.exec("RESET ROLE; RESET SESSION AUTHORIZATION");
    }
  };
  const asAdmin = async <T,>(action: () => Promise<T>) => {
    await db.exec("SET SESSION AUTHORIZATION postgres");
    try {
      return await action();
    } finally {
      await db.exec("SET SESSION AUTHORIZATION otr_trip_core_v2_gateway");
    }
  };
  const call = async (sql: string, params: unknown[]) =>
    (await db.query(sql, params)).rows[0].value;
  if (draftOnly) {
    for (const contractVersion of [1, 2]) {
      await assert.rejects(
        gateway(() => call(
          "SELECT otr_auth_guest_composite.confirm_and_issue($1::uuid,$2::jsonb,true) AS value",
          [actor, JSON.stringify({ ...expected, contractVersion, resources: { ...resources, liveDrafts: 0 } })],
        )),
        /AUTH_ADOPTION_DATASET_UNSUPPORTED/,
      );
    }
  }
  const grant = await gateway(() =>
    call(
      "SELECT otr_auth_guest_composite.confirm_and_issue($1::uuid,$2::jsonb,true) AS value",
      [actor, JSON.stringify({ ...expected, resources })],
    ),
  );
  const plan = await prepareGuestAdoptionCompositePlan(
    f.user,
    { grant, preparationSha256: checkpoint.sha256 },
    checkpoint,
    {
      async qualifyPartition() {
        return {
          ...binding,
          serverProjectionSha256: projection.sha256,
          manifestSha256: manifest.sha256,
          tripIds,
        };
      },
      async qualifyRegistry() {
        return {
          ...binding,
          sqliteVersion,
          registrySha256,
          projectionSha256: projection.sha256,
        };
      },
    },
  );
  const sqlCancel = "SELECT otr_auth_guest_composite.cancel($1::uuid,$2::jsonb) AS value";
  await gateway(async () => {
    await db.exec("BEGIN");
    try {
      const value = await call(sqlCancel, [actor, JSON.stringify(expected)]);
      const receipt = await validateGuestAdoptionReceiptV2(value, expected, hash);
      assert.equal(receipt.outcome, "CANCELLED");
      assert.equal(receipt.preparationSha256, null);
      assert.equal(receipt.planSha256, null);
    } finally {
      await db.exec("ROLLBACK");
    }
  });
  await gateway(async () => {
    assert.equal(
      await call("SELECT otr_auth_guest_composite.seal_stage($1::uuid,$2,$3) AS value", [
        actor,
        plan.canonicalText,
        plan.sha256,
      ]),
      plan.sha256,
    );
    const inProgress = await call(
      "SELECT otr_auth_guest_composite.status($1::uuid,$2::jsonb) AS value",
      [actor, JSON.stringify(expected)],
    );
    assert.equal(inProgress.status, "IN_PROGRESS");
    await assert.rejects(
      call("SELECT otr_auth_guest_composite.status($1::uuid,$2::jsonb) AS value", [
        other,
        JSON.stringify(expected),
      ]),
      /AUTH_ADOPTION_RECOVERY_INVALID/,
    );
    await assert.rejects(
      call("SELECT otr_auth_guest_composite.status($1::uuid,$2::jsonb) AS value", [
        actor,
        JSON.stringify({ ...expected, contractVersion: 1 }),
      ]),
      /AUTH_ADOPTION_RECOVERY_FORBIDDEN/,
    );
  });
  const command = mapGuestAdoptionCommandIdentity(
    validateCoreCommand(original.coreIntents[0].command),
    new Map([[original.creator.personId, ownerPersonId]]),
  );
  const { operationId: tripOperationId, ...tripFields } = original.create;
  const originalOperation = command.operationId,
    domainReceiptId = randomUUID();
  const intentSha256 = await coreHashValue("otr-trip-core-intent-v2", command, hash);
  const planRequest = [actor, JSON.stringify(expected), plan.sha256];
  const sqlPublish =
    "SELECT otr_auth_guest_composite.publish($1::uuid,$2::jsonb,$3) AS value";
  // Test close and original status/receipt on the same staged adoption, then
  // roll the isolated transaction back to verify the existing publication case.
  await gateway(async () => {
    const request = JSON.stringify(expected);
    await db.exec("BEGIN");
    try {
      const receipt = await validateGuestAdoptionReceiptV2(await call(sqlCancel, [actor, request]), expected, hash);
      assert.equal(receipt.outcome, "CANCELLED");
      assert.equal(receipt.preparationSha256, checkpoint.sha256);
      assert.equal(receipt.planSha256, plan.sha256);
      assert.deepEqual(await call(sqlCancel, [actor, request]), receipt);
      const status = await call("SELECT otr_auth_guest_composite.status($1::uuid,$2::jsonb) AS value", [actor, request]);
      assert.equal(status.status, "CANCELLED");
      assert.deepEqual(await call("SELECT otr_auth_guest_composite.receipt($1::uuid,$2::jsonb,$3,$4) AS value",
        [actor, request, status.receipt.receiptId, status.receipt.receiptSha256]), receipt);
      await db.exec("SAVEPOINT verify_closed");
      await assert.rejects(call(sqlPublish, planRequest), /AUTH_ADOPTION/);
      await db.exec("ROLLBACK TO SAVEPOINT verify_closed");
      await assert.rejects(call(sqlCancel, [other, request]), /AUTH_ADOPTION_RECOVERY_INVALID/);
    } finally {
      await db.exec("ROLLBACK");
    }
  });
  console.log("V2_CANCEL_ORIGINAL_STAGED_RECEIPT_AND_PUBLISH_FENCE PASS");
  const first = await gateway(async () => {
    await db.exec("BEGIN");
    try {
      assert.equal(
        await call(
          "SELECT otr_auth_guest_composite.publication_lock($1::uuid,$2::jsonb,$3) AS value",
          planRequest,
        ),
        null,
      );
      await db.query(
        "SELECT otr_auth_guest_composite.begin_scope($1::uuid,$2::uuid,$3)",
        [actor, binding.adoptionId, plan.sha256],
      );
      // These rows stand in for the owning Trip/Item writes. The separate
      // application test runs the real Core executor against the frozen plan.
      if (!draftOnly) await asAdmin(async () => {
        await db.query("INSERT INTO public.trips VALUES($1,$2,$3,$4,$5,$6,NULL)", [
          tripId,
          actor,
          original.metadata.name,
          original.metadata.destination,
          original.metadata.startDate,
          original.metadata.endDate,
        ]);
        await db.query(
          "INSERT INTO public.journey_members VALUES($1,$2,$3,'linked',NULL,true,0)",
          [ownerPersonId, tripId, actor],
        );
        await db.query("INSERT INTO public.trip_create_receipts VALUES($1,$2,$3,$4)", [
          tripOperationId,
          tripId,
          actor,
          tripFields,
        ]);
        await db.query("INSERT INTO public.ledger_settings VALUES($1,$2,$3,$4,now())", [
          tripId,
          original.ledgerInitialization.settlementCurrency,
          original.ledgerInitialization.settlementScale,
          original.ledgerInitialization.valuationPolicy,
        ]);
        const canonicalIntent = (
          await db.query("SELECT public.trip_event_canonical_json($1::json,0) AS value", [
            JSON.stringify(command),
          ])
        ).rows[0].value;
        await db.query(
          "INSERT INTO public.trip_core_command_receipts VALUES($1,$2,$3,$4,'APPLIED',$5,$6,$7,$8)",
          [
            domainReceiptId,
            originalOperation,
            tripId,
            actor,
            canonicalIntent,
            intentSha256,
            "d".repeat(64),
            {
              actorAccountId: actor,
              tripId,
              operationId: originalOperation,
              intentSha256,
            },
          ],
        );
      });
      const receipt = await call(sqlPublish, planRequest);
      await db.exec("COMMIT");
      return receipt;
    } catch (error) {
      await db.exec("ROLLBACK");
      throw error;
    }
  });
  const verified = await validateGuestAdoptionReceiptV2(first, expected, hash);
  assert.equal(verified.outcome, "PUBLISHED");
  assert.equal(verified.planSha256, plan.sha256);
  if (draftOnly) {
    assert.deepEqual(verified.trips, []);
  } else {
    assert.equal(verified.trips[0].ownerPersonId, ownerPersonId);
    assert(
      verified.trips[0].operations.some(
        (op) =>
          op.operationId === originalOperation && op.domainReceiptId === domainReceiptId,
      ),
    );
  }
  await gateway(async () => {
    const status = await call(
      "SELECT otr_auth_guest_composite.status($1::uuid,$2::jsonb) AS value",
      [actor, JSON.stringify(expected)],
    );
    assert.equal(status.status, "PUBLISHED");
    const reread = await call(
      "SELECT otr_auth_guest_composite.receipt($1::uuid,$2::jsonb,$3::uuid,$4) AS value",
      [
        actor,
        JSON.stringify(expected),
        status.receipt.receiptId,
        status.receipt.receiptSha256,
      ],
    );
    assert.deepEqual(reread, first);
    assert.deepEqual(await call(sqlCancel,
      [actor, JSON.stringify(expected)]), first);

  });
  await db.exec("SET SESSION AUTHORIZATION postgres");
  const rows = await db.query(
    "SELECT count(*)::int AS count FROM otr_auth_guest_composite.terminal_receipts",
  );
  assert.equal(rows.rows[0].count, 1);
  if (draftOnly) {
    const trips = await db.query("SELECT count(*)::int AS count FROM public.trips");
    assert.equal(trips.rows[0].count, 0);
  }
  if (!draftOnly) {
    const legacy = { ...expected, adoptionId: randomUUID(), contractVersion: 1 };
    const legacyResources = { trips: 1, people: 1, items: 0, files: 0, fileBytes: 0, liveDrafts: 0 };
    const issue = "SELECT otr_auth_guest_composite.confirm_and_issue($1::uuid,$2::jsonb,true) AS value";
    const statusQuery = "SELECT otr_auth_guest_composite.status($1::uuid,$2::jsonb) AS value";
    const receiptQuery = "SELECT otr_auth_guest_composite.receipt($1::uuid,$2::jsonb,$3::uuid,$4) AS value";
    const legacyReceipt = await gateway(async () => {
      await call(issue, [actor, JSON.stringify({ ...legacy, resources: legacyResources })]);
      return call(sqlCancel, [actor, JSON.stringify(legacy)]);
    });
    assert.equal(legacyReceipt.outcome, "CANCELLED");
    await db.exec("SET SESSION AUTHORIZATION postgres");
    await db.exec("UPDATE otr_auth_guest_composite.policy SET enabled=false");
    await gateway(async () => {
      await assert.rejects(
        call(issue, [actor, JSON.stringify({ ...expected, adoptionId: randomUUID(), resources })]),
        /AUTH_ADOPTION_POLICY_CLOSED/,
      );
      await assert.rejects(call(
        "SELECT otr_auth_guest_composite.seal_stage($1::uuid,$2,$3) AS value",
        [actor, plan.canonicalText, plan.sha256],
      ), /AUTH_ADOPTION_POLICY_CLOSED/);
      await assert.rejects(call(
        "SELECT otr_auth_guest_composite.begin_scope($1::uuid,$2::uuid,$3) AS value",
        [actor, binding.adoptionId, plan.sha256],
      ), /AUTH_ADOPTION_POLICY_CLOSED/);
      for (const [original, terminal] of [[legacy, legacyReceipt], [expected, first]] as const) {
        const status = await call(statusQuery, [actor, JSON.stringify(original)]);
        assert.equal(status.status, terminal.outcome);
        assert.deepEqual(await call(receiptQuery, [
          actor, JSON.stringify(original), status.receipt.receiptId, status.receipt.receiptSha256,
        ]), terminal);
        await assert.rejects(
          call(statusQuery, [other, JSON.stringify({ ...original, targetAccountId: other })]),
          /AUTH_ADOPTION_RECOVERY_FORBIDDEN/,
        );
      }
    });
    console.log("POLICY_CLOSED_ORIGINAL_V1_V2_READBACK_AND_CROSS_ACCOUNT_FENCES PASS");
  }
  console.log(
    "PASS exact SQL delta on embedded PostgreSQL: stage/first publish/status/original receipt, IDs and version/account fences (synthetic owning rows)",
  );
} finally {
  await db.close();
}
