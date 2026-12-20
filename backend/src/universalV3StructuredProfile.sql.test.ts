import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { expect, it } from "vitest";
import { universalV3RentalEvidenceProfile, universalV3StructuredProfile } from "./universalV3Profile";

const load = (name: string) => readFile(new URL(`../sql/${name}`, import.meta.url), "utf8");
const patch = () => load("dev-v3-structured-profile/candidate.sql");
const rentalPatch = () => load("dev-v3-rental-evidence-profile/candidate.sql");

it("pins the same structured provider profile in TypeScript and PostgreSQL", async () => {
  const literal = (await patch()).match(/\$profile\$(.*?)\$profile\$/)?.[1];
  expect(JSON.parse(literal!)).toEqual(universalV3StructuredProfile);
  const rental = await rentalPatch();
  expect(JSON.parse(rental.match(/\$previous\$(.*?)\$previous\$/)![1])).toEqual(universalV3StructuredProfile);
  expect(JSON.parse(rental.match(/\$profile\$(.*?)\$profile\$/)![1])).toEqual(universalV3RentalEvidenceProfile);
});

it.skipIf(!process.env.OTR_R22_PGLITE_ENTRY)("CAS-checks exact profile splices and restores all definitions on late drift", async () => {
  const { PGlite } = await import(pathToFileURL(process.env.OTR_R22_PGLITE_ENTRY!).href);
  const db = new PGlite();
  const [scope, bind, meter, reader, overlay, budget, candidate, rentalCandidate] = await Promise.all([
    load("universal_sustained_provider_candidate.sql"),
    load("universal_provider_admission_candidate.sql"),
    load("universal_model_task_dependency_candidate.sql"),
    load("universal_v3_task_read_candidate.sql"),
    load("universal_v3_provider_admission_candidate.sql"),
    load("dev-v3-account-budget/candidate.sql"),
    patch(),
    rentalPatch(),
  ]);
  const declaration = (file: string, name: string) => {
    const sql = file.match(new RegExp(`^create (?:or replace )?function public\\.${name}\\([\\s\\S]*?\\$\\$;`, "im"))?.[0];
    if (!sql) throw Error("FIXTURE_FUNCTION_MISSING " + name);
    return sql;
  };
  const targets = [
    "universal_import_continuous_scope(public.external_integration_calls,jsonb,text,boolean)",
    "universal_import_validate_binding(jsonb,public.external_integration_calls,boolean)",
    "cp_llm_validate_binding(jsonb,public.external_integration_calls,jsonb,boolean)",
    "cp_llm_guard_model_task_admissions()",
    "universal_import_read_admitted_price(uuid,uuid,uuid,uuid)",
    "flight_activation_reserve_call(jsonb,jsonb)",
    "model_task_read_universal_v3_receipt(uuid,uuid,uuid,uuid)",
  ];
  const sources = [scope, bind, meter, meter, scope, meter, reader];
  const editing = overlay.slice(overlay.indexOf("create function pg_temp.otr_v3_edit"),
    overlay.indexOf("revoke create on schema public"));
  const installOverlayAt = editing.indexOf("do $v3$");
  const sustainedBind = scope.slice(scope.indexOf(" SELECT prosrc,pg_get_functiondef(oid) INTO body,definition FROM pg_proc WHERE oid='public.universal_import_validate_binding"),
    scope.indexOf(" SELECT prosrc,pg_get_functiondef(oid) INTO body,definition FROM pg_proc WHERE oid='public.cp15_flight_admission"));
  const taskHooks = (bind.match(/do \$universal_hook\$[\s\S]*?end \$universal_hook\$;/g) ?? [])
    .filter((body) => body.includes("cp_llm_validate_binding") || body.includes("cp_llm_guard_model_task_admissions"));
  if (taskHooks.length !== 2) throw Error("FIXTURE_TASK_HOOK_MISSING");
  const reserveGrant = (budget.match(/'select \* into g .*?account_id=r.account_id;'/)?.[0] ?? "").slice(1, -1);
  if (!reserveGrant || !editing) throw Error("FIXTURE_ANCHOR_MISSING");
  try {
    // Checked-in routine bodies plus the V3 overlay. The narrow reserve splice
    // fixture represents the profile predicate from the account-budget overlay.
    // This verifies function replacements and metadata, not live authorization.
    await db.exec(`
      SET check_function_bodies=off;
      CREATE TABLE public.external_integration_calls(call_id uuid);
      CREATE ROLE fixture_caller;
      ${declaration(reader, "universal_import_v3_profile")}
      ${targets.map((target, index) => declaration(sources[index], target.split("(")[0])).join("\n")}
      ${editing.slice(0, installOverlayAt)}
      DO $$DECLARE body text; definition text; old text; BEGIN
      ${sustainedBind}
      END $$;
      ${taskHooks.join("\n")}
      ${editing.slice(installOverlayAt)}
      DO $$DECLARE body text; definition text; BEGIN
        SELECT prosrc,pg_get_functiondef(oid) INTO body,definition FROM pg_proc
          WHERE oid='public.flight_activation_reserve_call(jsonb,jsonb)'::regprocedure;
        IF strpos(body,$needle$${reserveGrant}$needle$)=0 THEN RAISE EXCEPTION 'FIXTURE_RESERVE_ANCHOR'; END IF;
        EXECUTE replace(definition,body,replace(body,$needle$${reserveGrant}$needle$,
          $needle$${reserveGrant}
          IF b->'profile'=public.universal_import_v3_profile() THEN NULL; END IF;$needle$));
      END $$;
      REVOKE ALL ON FUNCTION public.model_task_read_universal_v3_receipt(uuid,uuid,uuid,uuid) FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION public.model_task_read_universal_v3_receipt(uuid,uuid,uuid,uuid) TO fixture_caller;
    `);
    const snapshot = () => db.query("SELECT oid::int,proowner::int,proacl::text,proconfig::text,pg_get_functiondef(oid) definition FROM pg_proc WHERE oid=ANY($1::regprocedure[]) ORDER BY proname", [targets.map((target) => "public." + target)]);
    const pins = async () => Object.fromEntries(await Promise.all(targets.map(async (target) => {
      const { rows } = await db.query("SELECT pg_get_functiondef($1::regprocedure) definition", ["public." + target]);
      return [target, createHash("sha256").update(rows[0].definition).digest("hex")];
    })));
    const preimages = await pins();
    const before = (await snapshot()).rows;
    const install = (pins: typeof preimages) => db.transaction(async (tx: typeof db) => {
      await tx.query("SELECT set_config('otr.maintenance.v3_structured_preimages',$1,true)", [JSON.stringify(pins)]);
      await tx.exec(candidate);
    });
    await expect(install({ ...preimages, [targets.at(-1)!]: "stale" })).rejects.toThrow("V3_STRUCTURED_PREIMAGE_DRIFT");
    expect((await snapshot()).rows).toEqual(before);
    await install(preimages);
    const after = (await snapshot()).rows;
    expect(after.map(({ definition, ...metadata }: typeof after[number]) => metadata))
      .toEqual(before.map(({ definition, ...metadata }: typeof before[number]) => metadata));
    for (const row of after) {
      expect(row.definition).toContain(universalV3StructuredProfile.output_schema_sha256);
      expect(row.definition).toContain("public.universal_import_v3_profile()");
    }
    await expect(install(preimages)).rejects.toThrow("V3_STRUCTURED_PREIMAGE_DRIFT");
    expect((await snapshot()).rows).toEqual(after);
    const rentalPreimages = await pins();
    const installRental = (next: typeof preimages) => db.transaction(async (tx: typeof db) => {
      await tx.query("SELECT set_config('otr.maintenance.v3_rental_evidence_preimages',$1,true)", [JSON.stringify(next)]);
      await tx.exec(rentalCandidate);
    });
    await expect(installRental(preimages)).rejects.toThrow("V3_RENTAL_EVIDENCE_PREIMAGE_DRIFT");
    await expect(installRental({ ...rentalPreimages, [targets.at(-1)!]: "stale" }))
      .rejects.toThrow("V3_RENTAL_EVIDENCE_PREIMAGE_DRIFT");
    expect((await snapshot()).rows).toEqual(after);
    await installRental(rentalPreimages);
    const withRental = (await snapshot()).rows;
    expect(withRental.map(({ definition, ...metadata }: typeof withRental[number]) => metadata))
      .toEqual(after.map(({ definition, ...metadata }: typeof after[number]) => metadata));
    for (const row of withRental) {
      expect(row.definition).toContain(universalV3RentalEvidenceProfile.output_schema_sha256);
      expect(row.definition).toContain(universalV3StructuredProfile.output_schema_sha256);
      expect(row.definition).toContain("public.universal_import_v3_profile()");
    }
    expect(withRental.find(({ definition }: typeof withRental[number]) =>
      definition.includes("FUNCTION public.model_task_read_universal_v3_receipt"))?.definition)
      .toMatch(/THEN 3 WHEN .* THEN 2 ELSE 1 END/);
  } finally {
    await db.close();
  }
}, 20000);
