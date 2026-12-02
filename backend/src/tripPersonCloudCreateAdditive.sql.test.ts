import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { expect, it } from "vitest";
import { createTripPersonCloudCreatePgPort } from "./tripPersonCloudCreatePg";

const modulePath = process.env.OTR_PERSON_V3_PGLITE;
const owningEvidence = process.env.OTR_PERSON_V3_OWNING_EVIDENCE;
const file = (path: string) => readFile(new URL(`../../${path}`, import.meta.url), "utf8");

it.skipIf(!modulePath || !owningEvidence)(
  "adds two People at the same epoch without changing v1/v2 or allowing a revoked manager",
  async () => {
    const { PGlite } = await import(pathToFileURL(modulePath!).href);
    const db = new PGlite();
    const [owner, organizer, member, trip, elsewhere, epoch, otherEpoch, parentOp] =
      Array.from({ length: 8 }, randomUUID);
    const manager = await file("docs/ops/r03-trip-authority-20261129/organizer.local.sql");
    const management = manager.match(/CREATE FUNCTION public\.trip_core_membership_management_role[\s\S]*?\$\$;/)?.[0];
    if (!management) throw Error("Missing current manager contract");
    const { installedDefinitions } = JSON.parse(await readFile(owningEvidence!, "utf8")) as
      { installedDefinitions: Record<string, string> };
    const authorizer = "public.trip_sustained_dev_scope_allowed(uuid,uuid,uuid,text)";
    const legacyCommand = "public.trip_person_cloud_create_command(uuid,uuid,uuid,jsonb)";
    const legacyResult = "public.trip_person_cloud_create_result(uuid,uuid,uuid)";
    const guard = "public.trip_person_create_receipt_guard()";
    const post = (actor: string, request: {
      tripId: string; operationId: string; [key: string]: string | number;
    }, legacy = false) => db.query(
      `SELECT ${legacy ? legacyCommand.split("(")[0] : "public.trip_person_cloud_create_additive"}($1::uuid,$2::uuid,$3::uuid,$4::jsonb) AS result`,
      [actor, request.tripId, request.operationId, JSON.stringify(request)],
    ).then((result: { rows: { result: unknown }[] }) => result.rows[0].result);
    const read = (actor: string, targetTrip: string, operation: string, legacy = false) => db.query(
      `SELECT ${legacy ? legacyResult.split("(")[0] : "public.trip_person_cloud_create_additive_result"}($1::uuid,$2::uuid,$3::uuid) AS result`,
      [actor, targetTrip, operation],
    ).then((result: { rows: { result: unknown }[] }) => result.rows[0].result);
    const request = (overrides = {}) => ({
      version: 3, tripId: trip, operationId: randomUUID(), personId: randomUUID(),
      dataOwnership: "CLOUD_SHARED_AUTHORED" as const, displayName: "Synthetic traveler", expectedEpoch: epoch,
      ...overrides,
    });
    try {
      await db.exec(`
        CREATE ROLE anon;
        CREATE ROLE authenticated;
        CREATE ROLE service_role;
        CREATE ROLE supabase_admin;
        CREATE ROLE otr_trip_core_v2_writer;
        CREATE ROLE otr_trip_core_v2_gateway;
        CREATE ROLE otr_trip_person_command_gateway LOGIN NOINHERIT CONNECTION LIMIT 1;
        CREATE SCHEMA auth;
        CREATE TABLE auth.users(id uuid PRIMARY KEY,is_anonymous boolean DEFAULT false,deleted_at timestamptz,banned_until timestamptz);
        CREATE SCHEMA otr_auth_guest_composite;
        CREATE FUNCTION otr_auth_guest_composite.has_scope() RETURNS boolean LANGUAGE sql AS 'SELECT false';
        CREATE FUNCTION otr_auth_guest_composite.scope_allowed(uuid,uuid,uuid,text) RETURNS boolean LANGUAGE sql AS 'SELECT false';
        CREATE FUNCTION public.trip_claim_resolution_person_allowed(uuid,uuid,uuid,jsonb)
          RETURNS boolean LANGUAGE sql AS 'SELECT false';
        CREATE TABLE public.trips(id uuid PRIMARY KEY,created_by uuid);
        CREATE TABLE public.trip_members(trip_id uuid,user_id uuid);
        CREATE TABLE public.journey_removed_users(trip_id uuid,user_id uuid);
        CREATE TABLE public.journey_members(
          id uuid PRIMARY KEY,trip_id uuid NOT NULL,user_id uuid,role text,organizer_account_id uuid,
          display_name text,status text,participation_active boolean DEFAULT true,participation_revision bigint DEFAULT 0,
          created_at timestamptz,updated_at timestamptz
        );
        CREATE TABLE public.trip_core_read_state(
          trip_id uuid PRIMARY KEY,epoch uuid NOT NULL,revision bigint NOT NULL,access_revision bigint NOT NULL
        );
        CREATE TABLE public.trip_sustained_dev_policy(actor_account_id uuid,enabled boolean,revoked_at timestamptz);
        CREATE TABLE public.trip_create_receipts(operation_id uuid,actor_account_id uuid,trip_id uuid,request_payload jsonb);
        CREATE TABLE public.trip_metadata_update_receipts(operation_id uuid);
        CREATE TABLE public.trip_core_command_receipts(operation_id uuid,actor_account_id uuid,
          trip_id uuid,outcome text,command_version integer,intent_version integer,receipt_version integer,
          canonical_intent_text text,intent_sha256 text,receipt_sha256 text,body jsonb);
        CREATE TABLE public.itinerary_events(id uuid,trip_id uuid,owner_account_id uuid,experience_family text);
        CREATE TABLE public.trip_flight_intents(event_id uuid,trip_id uuid,qualification text);
        CREATE TABLE public.trip_booking_item_links(item_id uuid,trip_id uuid,active boolean);
        CREATE TABLE public.itinerary_transport_services(event_id uuid,trip_id uuid);
        CREATE TABLE public.trip_person_create_receipts(
          operation_id uuid PRIMARY KEY,actor_account_id uuid NOT NULL,trip_id uuid NOT NULL,person_id uuid NOT NULL UNIQUE,
          request_payload jsonb NOT NULL,result_payload jsonb NOT NULL,accepted_at timestamptz NOT NULL
        );
        INSERT INTO auth.users(id) VALUES ('${owner}'),('${organizer}'),('${member}');
        INSERT INTO public.trips VALUES ('${trip}','${owner}'),('${elsewhere}','${member}');
        INSERT INTO public.trip_core_read_state VALUES ('${trip}','${epoch}',1,1),('${elsewhere}','${otherEpoch}',1,1);
        INSERT INTO public.journey_members(id,trip_id,user_id,role,organizer_account_id,display_name,status) VALUES
          (gen_random_uuid(),'${trip}','${owner}','owner',NULL,'Owner','linked'),
          (gen_random_uuid(),'${trip}','${organizer}','group_member','${organizer}','Organizer','linked'),
          (gen_random_uuid(),'${trip}','${member}','group_member',NULL,'Member','linked'),
          (gen_random_uuid(),'${elsewhere}','${member}','owner',NULL,'Other owner','linked');
        INSERT INTO public.trip_create_receipts VALUES ('${parentOp}','${owner}','${trip}','{"formatVersion":2}');
      `);
      await db.exec(management);
      await db.exec(await file("supabase/migrations/20261011000400_trip_core_v2_read_scope.sql"));
      for (const signature of [authorizer, guard, legacyCommand, legacyResult])
        await db.exec(installedDefinitions[signature]);
      await db.exec(`
        CREATE TRIGGER person_receipt_guard BEFORE INSERT OR UPDATE OR DELETE ON public.trip_person_create_receipts
          FOR EACH ROW EXECUTE FUNCTION public.trip_person_create_receipt_guard();
        GRANT EXECUTE ON FUNCTION ${legacyCommand},${legacyResult} TO otr_trip_person_command_gateway;
      `);
      const act = () => db.exec("SET SESSION AUTHORIZATION otr_trip_person_command_gateway");
      const admin = () => db.exec("SET SESSION AUTHORIZATION postgres");
      let onRollback: (() => Promise<void>) | undefined;
      const port = createTripPersonCloudCreatePgPort({
        withLease: async (work) => work({
          async query(sql, parameters) {
            const result = await db.query(sql, parameters ? [...parameters] : []);
            if (sql === "ROLLBACK" && onRollback) {
              const changeGrant = onRollback;
              onRollback = undefined;
              await changeGrant();
            }
            return result;
          },
          retire() {},
        }),
      }, { existingOwnerV2: true });
      const definitions = async () => (await db.query(
        "SELECT pg_get_functiondef($1::regprocedure) a,pg_get_functiondef($2::regprocedure) b",
        [legacyCommand, legacyResult],
      )).rows;
      // Include the already approved v2 first-receipt read, before evaluating v3.
      await db.exec(await file("backend/sql/r03-person-first-receipt/candidate.sql"));
      const before = await definitions();
      await act();
      await expect(port.additive!.available()).resolves.toBe(false);
      await admin();
      await db.exec(await file("backend/sql/person-additive/candidate.sql"));
      expect(await definitions()).toEqual(before);
      const versions = async () => (await db.query(
        "SELECT revision,access_revision FROM public.trip_core_read_state WHERE trip_id=$1", [trip],
      )).rows[0];
      const a = request(), b = request(), invalidEpoch = request({ expectedEpoch: otherEpoch });
      await act();
      await expect(port.additive!.available()).resolves.toBe(true);
      await expect(read(owner, trip, a.operationId)).resolves.toBeNull();
      await expect(post(member, request())).rejects.toMatchObject({ code: "42501" });
      await expect(post(owner, request({ tripId: elsewhere, expectedEpoch: otherEpoch }))).rejects.toMatchObject({ code: "42501" });
      await expect(post(owner, invalidEpoch)).rejects.toMatchObject({ code: "PCA01" });
      const first = await post(owner, a);
      const second = await post(organizer, b);
      expect(first).toMatchObject({ receiptVersion: 3, request: a });
      expect(second).toMatchObject({ receiptVersion: 3, request: b });
      await expect(post(owner, a)).resolves.toEqual(first);
      await expect(read(owner, trip, a.operationId)).resolves.toEqual(first);
      await expect(read(organizer, trip, b.operationId)).resolves.toEqual(second);
      await expect(post(owner, { ...a, displayName: "Different request" })).rejects.toMatchObject({ code: "PCA02" });
      await expect(post(owner, request({ personId: a.personId }))).rejects.toMatchObject({ code: "PCA03" });
      await expect(read(owner, trip, b.operationId)).resolves.toBeNull();
      await expect(post(member, request({ tripId: elsewhere, expectedEpoch: otherEpoch, personId: a.personId })))
        .rejects.toMatchObject({ code: "PCA03" });
      await admin();
      expect(await versions()).toEqual({ revision: 3, access_revision: 3 });
      await act();
      const v2 = request({ version: 2, expectedAccessRevision: 1 });
      await expect(post(owner, v2, true)).rejects.toMatchObject({ code: "40001" });
      const liveV2 = { ...v2, expectedAccessRevision: 3 };
      const v2Receipt = await post(owner, liveV2, true);
      await expect(read(owner, trip, liveV2.operationId, true)).resolves.toEqual(v2Receipt);
      await admin();
      expect(await versions()).toEqual({ revision: 4, access_revision: 4 });
      await act();
      const { expectedEpoch: _, ...unversioned } = request();
      const v1 = { ...unversioned, version: 1, tripCreateOperationId: parentOp };
      const v1Receipt = await post(owner, v1, true);
      await expect(read(owner, trip, v1.operationId, true)).resolves.toEqual(v1Receipt);
      await expect(read(owner, trip, v1.operationId)).rejects.toMatchObject({ code: "PCA02" });
      await admin();
      // The archived v1 branch also increments state explicitly.
      expect(await versions()).toEqual({ revision: 6, access_revision: 6 });
      await act();
      // Same epoch, now strictly past the old immutable CAS. The stale
      // result by itself would not be enough to infer a missing receipt.
      const old = { ...request(), version: 2, expectedAccessRevision: 2 };
      await expect(post(organizer, old, true)).rejects.toMatchObject({ code: "40001" });
      await expect(read(organizer, trip, old.operationId, true)).resolves.toBeNull();
      const { expectedAccessRevision: _obsoleteCas, ...shared } = old;
      const successor = { ...shared, version: 3, operationId: randomUUID() };
      const acceptedReplacement = await post(organizer, successor);
      await expect(read(organizer, trip, successor.operationId)).resolves.toEqual(acceptedReplacement);
      await expect(post(organizer, old, true)).rejects.toMatchObject({ code: "40001" });
      await expect(read(organizer, trip, old.operationId, true)).resolves.toBeNull();
      await expect(post(organizer, successor)).resolves.toEqual(acceptedReplacement);
      await expect(post(owner, request({ personId: liveV2.personId }))).rejects.toMatchObject({ code: "PCA03" });
      await expect(read(owner, trip, liveV2.operationId, true)).resolves.toEqual(v2Receipt);
      await admin();
      expect(await versions()).toEqual({ revision: 7, access_revision: 7 });
      await db.query("INSERT INTO public.journey_removed_users VALUES($1,$2)", [trip, organizer]);
      await act();
      await expect(read(organizer, trip, b.operationId)).rejects.toMatchObject({ code: "42501" });
      await expect(post(organizer, b)).rejects.toMatchObject({ code: "42501" });
      await expect(post(organizer, request())).rejects.toMatchObject({ code: "42501" });
      await admin();
      expect((await db.query("SELECT count(*) n FROM public.trip_person_create_receipts")).rows[0].n).toBe(5);
      expect(await definitions()).toEqual(before);

      // A second client can advance the Person after a lost create response.
      await db.query(
        "UPDATE public.journey_members SET display_name='Later name',status='linked',user_id=$1,participation_active=false,participation_revision=1 WHERE id=$2",
        [member, a.personId],
      );
      const advanced = async () => (await db.query(
        "SELECT * FROM public.journey_members WHERE id=$1", [a.personId],
      )).rows[0];
      const newer = await advanced();
      await act();
      await expect(read(owner, trip, a.operationId)).resolves.toEqual(first);
      await admin();
      expect(await advanced()).toEqual(newer);
      // The immutable receipt also remains readable after a valid Person removal.
      await db.query("DELETE FROM public.journey_members WHERE id=$1", [a.personId]);
      await act();
      await expect(read(owner, trip, a.operationId)).resolves.toEqual(first);

      // Pause writes using the existing create-function grant. Original
      // receipts must stay readable, and a queued create must stay retryable.
      await admin();
      const signature = "public.trip_person_cloud_create_additive(uuid,uuid,uuid,jsonb)";
      await db.exec(`REVOKE EXECUTE ON FUNCTION ${signature} FROM otr_trip_person_command_gateway`);
      const pending = { ...request(), version: 3 as const };
      await act();
      await expect(port.additive!.available()).resolves.toBe(false);
      await expect(port.additive!.receipt(owner, trip, a.operationId)).resolves.toEqual(first);
      await expect(port.additive!.receipt(owner, trip, pending.operationId)).resolves.toBeNull();
      await expect(port.additive!.create(owner, pending))
        .rejects.toMatchObject({ status: 503, code: "PERSON_CREATE_V3_CLOSED" });
      await admin();
      expect((await db.query("SELECT count(*) n FROM public.trip_person_create_receipts")).rows[0].n).toBe(5);
      await act();
      const toggleGrant = (enabled: boolean) => async () => {
        await admin();
        await db.exec(enabled
          ? `GRANT EXECUTE ON FUNCTION ${signature} TO otr_trip_person_command_gateway`
          : `REVOKE EXECUTE ON FUNCTION ${signature} FROM otr_trip_person_command_gateway`);
        await act();
      };
      onRollback = toggleGrant(true);
      await expect(port.additive!.create(owner, pending))
        .rejects.toMatchObject({ status: 503, code: "PERSON_CREATE_V3_CLOSED" });
      await expect(port.additive!.available()).resolves.toBe(true);
      const resumed = await port.additive!.create(owner, pending);
      await expect(port.additive!.receipt(owner, trip, pending.operationId)).resolves.toEqual(resumed);
      onRollback = toggleGrant(false);
      await expect(port.additive!.create(member, { ...request(), version: 3 as const }))
        .rejects.toMatchObject({ status: 403, code: "PERSON_CREATE_FORBIDDEN" });
      await expect(port.additive!.available()).resolves.toBe(false);
      await expect(port.additive!.receipt(owner, trip, pending.operationId)).resolves.toEqual(resumed);
    } finally {
      await db.close();
    }
  },
);
