import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { expect, it } from "vitest";
import { commandDigest } from "./externalIntegrationPersistence";

const fixture = process.env.OTR_R22_PGLITE_ENTRY;

it.skipIf(!fixture)("accepts revision zero only for the bound ordinary Universal reserve command", async () => {
  const { PGlite } = await import(pathToFileURL(fixture!).href);
  const db = new PGlite();
  const [source, patch] = await Promise.all([
    readFile(new URL("../../supabase/migrations/20261006000100_external_integration_persistence.sql", import.meta.url), "utf8"),
    readFile(new URL("../sql/dev-v3-account-budget/ordinary-grant-revision.sql", import.meta.url), "utf8"),
  ]);
  const declaration = (name: string) => {
    const sql = source.match(new RegExp(`^create function public\\.${name}\\([\\s\\S]*?\\$\\$;`, "im"))?.[0];
    if (!sql) throw Error("FIXTURE_FUNCTION_MISSING " + name);
    return sql;
  };
  const gateway = "otr_external_integration_call_gateway";
  const [actor, trip, otherTrip] = Array.from({ length: 3 }, randomUUID);
  const call = (options: {
    revision?: number | string;
    principal?: string;
    kind?: string;
    taskClass?: string;
    boundTrip?: string;
    costGuard?: string;
    publicationFence?: number;
  } = {}) => db.transaction(async (tx: typeof db) => {
    const principal = options.principal ?? gateway;
    const kind = options.kind ?? "flight_activation_reserve_call";
    const body = {
      version: 1,
      environment: "DEV",
      account_id: actor,
      request_id: randomUUID(),
      grant_revision: options.revision ?? 0,
      publication_fence: options.publicationFence ?? 1,
      row: { trip_id: trip, task_class: options.taskClass ?? "UNIVERSAL_IMPORT_V1" },
    };
    const requestSha = commandDigest(body);
    const context = {
      version: 1,
      principal_kind: "TRUSTED_WORKLOAD",
      verified_actor_id: actor,
      verified_account_id: actor,
      verified_client_identity: null,
      verified_external_subject: null,
      verified_environment: "DEV",
      auth_source: "SUPABASE_DEV_USER",
      auth_config_version: 1,
      auth_session_reference: "vault:isolated-fixture",
      verified_at: new Date(Date.now() - 1000).toISOString(),
      expires_at: new Date(Date.now() + 60000).toISOString(),
      revoked: false,
      request_id: body.request_id,
      request_sha256: requestSha,
      gateway_identity: principal,
      command_kind: kind,
    };
    await tx.exec(`SET LOCAL SESSION AUTHORIZATION ${principal}`);
    await tx.query("SELECT set_config('otr.universal_v3_account_scope',$1,true),set_config('otr.ai_cost_guard',$2,true)",
      [`${actor}/${options.boundTrip ?? trip}`, options.costGuard ?? "on"]);
    return tx.query("SELECT public.cp14_context($1::jsonb,$2::jsonb,$3,array[$4::text],null)", [
      JSON.stringify(context), JSON.stringify({ ...body, request_sha256: requestSha }), kind, principal,
    ]);
  }).finally(() => db.exec("SET SESSION AUTHORIZATION postgres"));
  const snapshot = async () => (await db.query(`SELECT oid::int,proowner::int,proacl::text,proconfig::text,
    pg_get_functiondef(oid) AS definition FROM pg_proc
    WHERE oid='public.cp14_context(jsonb,jsonb,text,text[],text)'::regprocedure`)).rows[0];
  const install = (hash: string) => db.transaction(async (tx: typeof db) => {
    await tx.query("SELECT set_config('otr.maintenance.v3_grant_context_preimage',$1,true)", [hash]);
    await tx.exec(patch);
  });
  try {
    await db.exec(`
      CREATE ROLE ${gateway};
      GRANT USAGE ON SCHEMA public TO ${gateway};
      CREATE TABLE public.external_integration_admin_grants(actor_id uuid,environment text,permission text,revoked_at timestamptz,expires_at timestamptz);
      GRANT SELECT ON public.external_integration_admin_grants TO ${gateway};
      CREATE FUNCTION public.cp14_bind_request(jsonb,jsonb) RETURNS void LANGUAGE sql AS $$ SELECT NULL::void $$;
      ${declaration("cp14_keys")}
      ${declaration("cp14_canonical")}
      CREATE FUNCTION public.cp14_hash(jsonb) RETURNS text LANGUAGE sql AS $$
        SELECT encode(sha256(convert_to(public.cp14_canonical($1),'UTF8')),'hex')
      $$;
      ${declaration("cp14_context")}
      REVOKE ALL ON FUNCTION public.cp14_context(jsonb,jsonb,text,text[],text) FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION public.cp14_context(jsonb,jsonb,text,text[],text) TO ${gateway};
    `);
    const before = await snapshot();
    await expect(call()).rejects.toThrow("CP14_INVALID_COMMAND");
    await call({ revision: 1 });
    await expect(install("stale")).rejects.toThrow("V3_GRANT_CONTEXT_PREIMAGE_DRIFT");
    expect(await snapshot()).toEqual(before);
    await install(createHash("sha256").update(before.definition).digest("hex"));
    const { definition, ...after } = await snapshot();
    expect({ ...after, definition: before.definition }).toEqual(before);
    await call();
    await call({ revision: 1 });
    for (const options of [
      { kind: "external_integration_mark_dispatch" },
      { taskClass: "FLIGHT_IMPORT_V1" },
      { costGuard: "off" },
      { principal: "postgres" },
      { boundTrip: otherTrip },
      { publicationFence: 0 },
      { revision: "0" },
      { revision: -1 },
    ]) {
      await expect(call(options)).rejects.toThrow();
    }
  } finally {
    await db.close();
  }
}, 20000);

it.skipIf(!fixture)("runs the patched CP15 account selection and hold contract on isolated PostgreSQL", async () => {
  const { PGlite } = await import(pathToFileURL(fixture!).href);
  const db = new PGlite();
  const load = (name: string) => readFile(new URL(`../sql/${name}`, import.meta.url), "utf8");
  const [authority, provider, task, patch, standingExpiry] = await Promise.all([
    load("universal_sustained_source_candidate.sql"),
    load("universal_sustained_provider_candidate.sql"),
    load("universal_model_task_dependency_candidate.sql"),
    load("dev-v3-account-budget/candidate.sql"),
    load("flight-enrichment-standing/standing-expiry.sql"),
  ]);
  const anchor = (sql: string, prefix: string) => {
    const line = sql.split("\n").find((candidate) => candidate.startsWith(prefix));
    if (!line) throw Error("FIXTURE_ANCHOR_MISSING " + prefix);
    return line;
  };
  const selectGrant = anchor(provider, " SELECT * INTO g FROM public.flight_activation_account_grants WHERE scope_id=s.scope_id AND account_id=actor;");
  const scopeGrant = anchor(provider, " SELECT * INTO g FROM public.flight_activation_account_grants WHERE scope_id=s.scope_id AND account_id=r.account_id;");
  const reserveGrant = anchor(task, "select * into g from public.flight_activation_account_grants where scope_id=sc.scope_id");
  const markGrant = anchor(task, "select * into g from public.flight_activation_account_grants where scope_id=h.scope_id");
  const replay = anchor(task, " if not exists(select 1 from public.flight_call_resource_holds h join public.flight_activation_account_grants replay_grant");
  const budget = anchor(task, "if worst>sc.call_cost_nanos or worst+coalesce");
  const memberCode = authority.slice(authority.indexOf("CREATE FUNCTION public.trip_sustained_universal_allowed"),
    authority.indexOf("CREATE TEMP TABLE universal_source_owner_edge"));
  const ids = Array.from({ length: 8 }, randomUUID);
  const [actor, other, guest, revoked, first, second, foreign, scope] = ids;
  const gateway = "otr_external_integration_call_gateway";
  const signatures = [
    "trip_sustained_universal_allowed(uuid,uuid)", "universal_import_select_continuous(uuid,uuid,text)",
    "universal_import_continuous_scope(public.external_integration_calls,jsonb,text,boolean)",
    "flight_activation_reserve_call(jsonb,jsonb)", "universal_import_mark_continuous_dispatch(jsonb,jsonb)",
  ];
  const withMeter = <T>(who: string, trip: string, work: (tx: typeof db) => Promise<T>, marked = true) =>
    db.transaction(async (tx: typeof db) => {
      await tx.exec(`SET LOCAL SESSION AUTHORIZATION ${gateway}`);
      await tx.query("SELECT set_config('otr.universal_v3_account_scope',$1,true),set_config('otr.ai_cost_guard','on',true)",
        [marked ? `${who}/${trip}` : ""]);
      return work(tx);
    });
  const select = (who: string, trip: string, marked = true) => withMeter(who, trip, async (tx) =>
    (await tx.query("SELECT public.universal_import_select_continuous($1,$2,'fixture') result", [who, trip]))
      .rows[0].result, marked);
  const reserve = (who: string, trip: string, call: string) => withMeter(who, trip, async (tx) =>
    (await tx.query("SELECT public.flight_activation_reserve_call('{}',$1) result",
      [JSON.stringify({ account_id: who, trip_id: trip, call_id: call })])).rows[0].result);
  const mark = (who: string, trip: string, call: string, marked = true) =>
    withMeter(who, trip, async (tx) => (await tx.query(
      "SELECT public.universal_import_mark_continuous_dispatch('{}',$1) result",
      [JSON.stringify({ call_id: call })])).rows[0].result, marked);
  try {
    // The fixture uses the production authorization body and exact CP15 splice
    // anchors/budget predicate. Provider I/O and unrelated CP14 validation are out of scope.
    await db.exec(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE authenticator; CREATE ROLE supabase_admin;
      CREATE ROLE ${gateway} LOGIN NOINHERIT CONNECTION LIMIT 1;
      CREATE ROLE otr_trip_source_command_gateway LOGIN NOINHERIT CONNECTION LIMIT 1;
      CREATE ROLE otr_external_integration_meter_writer NOLOGIN NOINHERIT;
      CREATE ROLE otr_trip_source_writer NOLOGIN NOINHERIT;
      GRANT USAGE ON SCHEMA public TO ${gateway}, otr_external_integration_meter_writer;
      GRANT CREATE ON SCHEMA public TO otr_external_integration_meter_writer;
      CREATE SCHEMA auth;
      CREATE TABLE auth.users(id uuid primary key,is_anonymous boolean,deleted_at timestamptz,banned_until timestamptz);
      INSERT INTO auth.users VALUES ('${actor}',false,null,null),('${other}',false,null,null),
        ('${guest}',true,null,null),('${revoked}',false,null,null);
      CREATE TABLE public.trips(id uuid primary key,created_by uuid);
      INSERT INTO public.trips VALUES ('${first}','${actor}'),('${second}','${other}'),('${foreign}','${other}');
      CREATE TABLE public.journey_members(trip_id uuid,user_id uuid,status text,role text);
      INSERT INTO public.journey_members VALUES
        ('${first}','${actor}','linked','owner'),('${second}','${actor}','linked','group_member'),
        ('${second}','${other}','linked','owner'),('${first}','${guest}','linked','owner'),
        ('${first}','${revoked}','linked','group_member');
      CREATE TABLE public.journey_removed_users(trip_id uuid,user_id uuid);
      INSERT INTO public.journey_removed_users VALUES ('${first}','${revoked}');
      CREATE TABLE public.trip_sustained_dev_policy(actor_account_id uuid,enabled boolean,revoked_at timestamptz,universal_import_enabled boolean,adoption_cutoff timestamptz);
      CREATE TABLE public.trip_create_receipts(actor_account_id uuid,trip_id uuid,request_payload jsonb,created_at timestamptz);
      ${memberCode}
      CREATE TABLE public.external_integration_calls(call_id uuid primary key,account_id uuid,trip_id uuid);
      CREATE TABLE public.flight_activation_scopes(scope_id uuid primary key, expires_at timestamptz,
        call_cost_nanos numeric,account_day_cost_nanos numeric,dev_day_cost_nanos numeric,
        environment text NOT NULL, workload text NOT NULL,
        CONSTRAINT flight_activation_scopes_expires_at_check CHECK (isfinite(expires_at)));
      INSERT INTO public.flight_activation_scopes VALUES ('${scope}',now()+interval '1 day',10,15,100,'DEV','UNIVERSAL_IMPORT_V1');
      CREATE TABLE public.flight_activation_account_grants(scope_id uuid,account_id uuid,revision bigint,
        expires_at timestamptz,revoked boolean,primary key(scope_id,account_id));
      CREATE TABLE public.flight_call_resource_holds(call_id uuid primary key,scope_id uuid,account_id uuid,
        grant_revision bigint,admission_day date,worst_cost_nanos numeric,
        FOREIGN KEY(scope_id,account_id) REFERENCES public.flight_activation_account_grants(scope_id,account_id));
      GRANT SELECT ON public.flight_activation_scopes,public.flight_activation_account_grants TO otr_external_integration_meter_writer;
      GRANT SELECT, INSERT ON public.flight_call_resource_holds,public.external_integration_calls TO otr_external_integration_meter_writer;
      CREATE FUNCTION public.universal_import_v3_profile() RETURNS jsonb LANGUAGE sql AS $$SELECT '{"fixture":3}'::jsonb$$;
      CREATE FUNCTION public.universal_import_select_continuous(actor uuid,trip uuid,integration text)
      RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$DECLARE
        s public.flight_activation_scopes; g public.flight_activation_account_grants;
      BEGIN
        IF NOT public.trip_sustained_universal_allowed(actor,trip) THEN RAISE EXCEPTION 'TRIP'; END IF;
        SELECT * INTO s FROM public.flight_activation_scopes LIMIT 1;
      ${selectGrant}
        IF g.scope_id IS NULL OR g.revoked OR g.expires_at<=now() THEN RAISE EXCEPTION 'ACCOUNT'; END IF;
        RETURN jsonb_build_object('revision',g.revision); END$$;
      CREATE FUNCTION public.universal_import_continuous_scope(r public.external_integration_calls,b jsonb,provider_request_sha text,live boolean)
      RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$DECLARE
        s public.flight_activation_scopes; g public.flight_activation_account_grants; local_first boolean:=true;
      BEGIN
        SELECT * INTO s FROM public.flight_activation_scopes LIMIT 1;
      ${scopeGrant}
        RETURN jsonb_build_object('revision',g.revision); END$$;
      CREATE FUNCTION public.flight_activation_reserve_call(context jsonb,command jsonb)
      RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$DECLARE
        r public.external_integration_calls; mt public.external_integration_calls; sc public.flight_activation_scopes;
        g public.flight_activation_account_grants; b jsonb:='{"profile":{"fixture":3}}';
        worst numeric:=10; day date:=current_date;
      BEGIN
        r:=jsonb_populate_record(null::public.external_integration_calls,command);
        PERFORM public.universal_import_select_continuous(r.account_id,r.trip_id,'fixture');
        SELECT * INTO mt FROM public.external_integration_calls WHERE call_id=r.call_id;
        IF FOUND THEN
      ${replay}
          RETURN jsonb_build_object('call',mt.call_id);
        END IF;
        SELECT * INTO sc FROM public.flight_activation_scopes LIMIT 1;
      ${reserveGrant}
      ${budget}
        INSERT INTO public.external_integration_calls SELECT r.*;
        INSERT INTO public.flight_call_resource_holds VALUES (r.call_id,sc.scope_id,r.account_id,g.revision,day,worst);
        RETURN jsonb_build_object('call',r.call_id); END$$;
      CREATE FUNCTION public.universal_import_mark_continuous_dispatch(context jsonb,command jsonb)
      RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$DECLARE
        r public.external_integration_calls; h public.flight_call_resource_holds;
        s public.flight_activation_scopes; g public.flight_activation_account_grants;
      BEGIN
        SELECT * INTO r FROM public.external_integration_calls WHERE call_id=(command->>'call_id')::uuid;
        SELECT * INTO h FROM public.flight_call_resource_holds WHERE call_id=r.call_id;
        SELECT * INTO s FROM public.flight_activation_scopes WHERE scope_id=h.scope_id;
      ${markGrant}
        IF g.revision IS DISTINCT FROM h.grant_revision THEN RAISE EXCEPTION 'REVISION'; END IF;
        RETURN jsonb_build_object('revision',g.revision); END$$;
      ALTER FUNCTION public.universal_import_select_continuous(uuid,uuid,text) OWNER TO otr_external_integration_meter_writer;
      ALTER FUNCTION public.flight_activation_reserve_call(jsonb,jsonb) OWNER TO otr_external_integration_meter_writer;
      ALTER FUNCTION public.universal_import_mark_continuous_dispatch(jsonb,jsonb) OWNER TO otr_external_integration_meter_writer;
      REVOKE CREATE ON SCHEMA public FROM otr_external_integration_meter_writer;
    `);
    await expect(select(actor, first)).rejects.toThrow("TRIP");
    await db.exec("SET SESSION AUTHORIZATION postgres");
    const pins: Record<string, string> = {};
    for (const name of signatures) {
      const { rows } = await db.query("SELECT pg_get_functiondef($1::regprocedure) body", ["public." + name]);
      pins[name] = createHash("sha256").update(rows[0].body).digest("hex");
    }
    const apply = (expected: Record<string, string>) => db.transaction(async (tx: typeof db) => {
      await tx.query("SELECT set_config('otr.maintenance.v3_account_preimages',$1,true)", [JSON.stringify(expected)]);
      await tx.exec(patch);
    });
    await expect(apply({ ...pins, [signatures[4]]: "stale" })).rejects.toThrow("V3_ACCOUNT_PREIMAGE");
    await expect(select(actor, first)).rejects.toThrow("TRIP");
    await db.exec("SET SESSION AUTHORIZATION postgres");
    await apply(pins);
    await db.exec(standingExpiry);
    await expect(db.exec("UPDATE public.flight_activation_scopes SET environment='PROD',expires_at='infinity'"))
      .rejects.toThrow("flight_activation_scopes_expires_at_check");
    await expect(db.exec("UPDATE public.flight_activation_scopes SET workload='OUT_OF_SCOPE',expires_at='infinity'"))
      .rejects.toThrow("flight_activation_scopes_expires_at_check");
    await db.exec("UPDATE public.flight_activation_scopes SET expires_at='infinity'");
    await expect(select(actor, first)).resolves.toEqual({ revision: 0 });
    await expect(select(actor, second)).resolves.toEqual({ revision: 0 });
    await expect(select(actor, foreign)).rejects.toThrow("TRIP");
    await expect(select(actor, first, false)).rejects.toThrow("TRIP");
    await expect(select(guest, first)).rejects.toThrow("TRIP");
    await expect(select(revoked, first)).rejects.toThrow("TRIP");
    await db.exec("SET SESSION AUTHORIZATION postgres");
    await db.query("INSERT INTO public.trip_sustained_dev_policy VALUES ($1,true,null,true,now()-interval '2 days')",
      [actor]);
    await db.query("INSERT INTO public.trip_create_receipts VALUES ($1,$2,$3::jsonb,now()-interval '1 day')",
      [actor, first, JSON.stringify({ formatVersion: 2 })]);
    await db.query("INSERT INTO public.flight_activation_account_grants VALUES ($1,$2,7,now()-interval '1 day',false)",
      [scope, actor]);
    await expect(select(actor, first, false)).rejects.toThrow("ACCOUNT");
    await expect(select(actor, first)).resolves.toEqual({ revision: 0 });
    await expect(select(actor, second)).resolves.toEqual({ revision: 0 });
    const call = randomUUID();
    await expect(reserve(actor, first, call)).resolves.toEqual({ call });
    await expect(reserve(actor, first, call)).resolves.toEqual({ call });
    await expect(reserve(actor, second, randomUUID())).rejects.toThrow("CP15_BUDGET");
    await expect(reserve(other, second, randomUUID())).resolves.toHaveProperty("call");
    await expect(mark(actor, first, call)).resolves.toEqual({ revision: 0 });
    await db.exec("SET SESSION AUTHORIZATION postgres");
    expect((await db.query("SELECT revision::int, revoked, expires_at<now() AS expired FROM public.flight_activation_account_grants")).rows)
      .toEqual([{ revision: 7, revoked: false, expired: true }]);
    expect((await db.query("SELECT count(*)::int count FROM public.flight_call_resource_holds")).rows)
      .toEqual([{ count: 2 }]);

    // Even a live legacy grant does not become the source of ordinary V3 limits.
    await db.query("UPDATE public.flight_activation_account_grants SET revision=8,expires_at=now()+interval '1 day' WHERE account_id=$1",
      [actor]);
    await expect(select(actor, first, false)).resolves.toEqual({ revision: 8 });
    await expect(select(actor, first)).resolves.toEqual({ revision: 0 });
    await expect(mark(actor, first, call)).resolves.toEqual({ revision: 0 });

    // A retained positive-revision hold remains on the original grant path.
    await db.exec("SET SESSION AUTHORIZATION postgres");
    const legacyCall = randomUUID();
    await db.query("INSERT INTO public.external_integration_calls VALUES ($1,$2,$3)", [legacyCall, actor, first]);
    await db.query("INSERT INTO public.flight_call_resource_holds VALUES ($1,$2,$3,8,current_date,10)", [legacyCall, scope, actor]);
    await expect(mark(actor, first, legacyCall, false)).resolves.toEqual({ revision: 8 });

    // Its expiry cannot disguise an explicit denial of new paid work.
    await db.exec("SET SESSION AUTHORIZATION postgres");
    await db.query("INSERT INTO public.flight_activation_account_grants VALUES ($1,$2,1,now()-interval '1 day',true)",
      [scope, other]);
    await expect(select(other, second)).rejects.toThrow("ACCOUNT");
    await db.exec("SET SESSION AUTHORIZATION postgres");
    await expect(db.query("INSERT INTO public.flight_call_resource_holds VALUES ($1,$2,$3,1,current_date,10)",
      [randomUUID(), scope, revoked])).rejects.toThrow("foreign key");
  } finally {
    await db.close();
  }
}, 20000);
