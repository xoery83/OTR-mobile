import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const [modulePath] = process.argv.slice(2);
assert(modulePath, "Pass the local PGlite module entry path.");
const { PGlite } = await import(pathToFileURL(modulePath).href);
const directory = new URL("./", import.meta.url);
const functions = [
  {
    name: "act_on_ledger_review_finding",
    signature: "public.act_on_ledger_review_finding(uuid,uuid,uuid,text,bigint,text,text)",
    source: "20260913000300_ledger_2_stage_8_review_actions.sql",
    staleTags: ["REVIEW_FINDING_STALE"],
    legacyPublicRoleGrants: true,
  },
  {
    name: "act_on_ledger_review_finding_v2",
    signature: "public.act_on_ledger_review_finding_v2(uuid,uuid,uuid,text,bigint,bigint,text,text)",
    source: "20260917000100_review_v2_personal_decisions.sql",
    staleTags: ["REVIEW_FINDING_STALE", "REVIEW_DECISION_STALE"],
  },
  {
    name: "reconcile_ledger_review_v2",
    signature: "public.reconcile_ledger_review_v2(uuid,jsonb,jsonb)",
    source: "20260923000100_settlement_2_phase_3a_human_findings.sql",
    staleTags: ["REVIEW_SNAPSHOT_STALE"],
  },
  {
    name: "ledger_raise_human_review_finding_3a",
    signature: "public.ledger_raise_human_review_finding_3a(uuid,uuid,uuid,text,uuid,uuid,uuid,uuid,bigint,text,uuid)",
    source: "20260923000100_settlement_2_phase_3a_human_findings.sql",
    staleTags: ["REVIEW_TARGET_STALE", "REVIEW_TARGET_STALE", "REVIEW_TARGET_STALE"],
  },
];
const fixture = readFileSync(new URL("fixture.sql", directory), "utf8");
const db = new PGlite();
const profile = async (signature) => {
  const result = await db.query(`
    SELECT pg_catalog.pg_get_functiondef(p.oid) AS definition,
           to_jsonb(p) - 'prosrc' AS identity_metadata,
           pg_catalog.pg_get_userbyid(p.proowner) AS owner,
           p.proacl::text AS acl
    FROM pg_catalog.pg_proc p
    WHERE p.oid = pg_catalog.to_regprocedure($1)
  `, [signature]);
  assert.equal(result.rows.length, 1, signature);
  return result.rows[0];
};
const snapshots = [];
try {
  await db.exec(fixture);
  for (const fn of functions) {
    const migration = readFileSync(new URL("../../migrations/" + fn.source, directory), "utf8");
    const start = migration.toLowerCase().indexOf("create or replace function public." + fn.name + "(");
    assert.notEqual(start, -1, fn.signature);
    const end = migration.indexOf("$$;", start) + 3;
    assert.ok(end > start, fn.signature);
    await db.exec(migration.slice(start, end));
    // The live legacy ACL includes explicit default grants beyond PUBLIC.
    const roles = fn.legacyPublicRoleGrants ? "anon, authenticated, service_role" : "service_role";
    await db.exec(`REVOKE ALL ON FUNCTION ${fn.signature} FROM PUBLIC; GRANT EXECUTE ON FUNCTION ${fn.signature} TO ${roles};`);
    const preimage = await profile(fn.signature);
    const expectedTags = [...preimage.definition.matchAll(/raise exception '([A-Z_]+)' using errcode = '40001'/gi)].map((m) => m[1]);
    assert.deepEqual(expectedTags, fn.staleTags);
    const replaced = preimage.definition.replaceAll("using errcode = '40001'", "using errcode = 'PT409'");
    snapshots.push({
      preimage, replaced, signature: fn.signature,
    });
  }
  const forward = readFileSync(new URL("20261208000100_ledger_review_conflict_codes.sql", directory), "utf8");
  const verify = readFileSync(new URL("verify.sql", directory), "utf8");
  const checks = [
    ["SELECT public.act_on_ledger_review_finding($1,$2,$3,'DISMISSED',1,'stale','legacy-stale')",
      ["actor", "trip", "finding"], "REVIEW_FINDING_STALE"],
    ["SELECT public.act_on_ledger_review_finding_v2($1,$2,$3,'DISMISSED',1,0,null,'finding-stale')",
      ["actor", "trip", "finding"], "REVIEW_FINDING_STALE"],
    ["SELECT public.act_on_ledger_review_finding_v2($1,$2,$3,'DISMISSED',2,9,null,'decision-stale')",
      ["actor", "trip", "finding"], "REVIEW_DECISION_STALE"],
    ["SELECT public.reconcile_ledger_review_v2($1,'[]','{}')", ["trip"], "REVIEW_SNAPSHOT_STALE"],
    ["SELECT public.ledger_raise_human_review_finding_3a($1,$2,$3,'EXPENSE',$4,null,null,null,1,null,$3)",
      ["actor", "trip", "human", "expense"], "REVIEW_TARGET_STALE"],
    ["SELECT public.ledger_raise_human_review_finding_3a($1,$2,$3,'PERSONAL_PAYMENT',null,null,$4,null,1,null,$3)",
      ["actor", "trip", "human", "payment"], "REVIEW_TARGET_STALE"],
    ["SELECT public.ledger_raise_human_review_finding_3a($1,$2,$3,'SETTLEMENT',null,null,null,$4,1,null,$3)",
      ["actor", "trip", "human", "settlement"], "REVIEW_TARGET_STALE"],
  ];
  const ids = Object.fromEntries(
    ["actor", "trip", "finding", "human", "expense", "payment", "settlement"]
      .map((label, i) => [label, "10000000-0000-4000-8000-00000000000" + (i + 1)]),
  );
  const cases = async (code) => {
    for (const [sql, params, message] of checks) {
      await assert.rejects(db.query(sql, params.map((id) => ids[id])), { code, message });
    }
  };
  const readOnlyCheck = async (state) => {
    const { rows } = await db.query(verify);
    assert.equal(rows.length, functions.length);
    for (const fn of functions) {
      const row = rows.find((entry) => entry.signature === fn.signature);
      const legacy = Boolean(fn.legacyPublicRoleGrants);
      assert.ok(row?.exists && row.definition_state === state &&
        row.service_role_exec && !row.security_definer && row.owner === "postgres");
      assert.equal(row.anon_exec, legacy);
      assert.equal(row.authenticated_exec, legacy);
      assert.deepEqual(row.execute_acl, [
        "postgres=X/postgres",
        ...(legacy ? ["anon=X/postgres", "authenticated=X/postgres"] : []),
        "service_role=X/postgres",
      ]);
    }
    return rows;
  };
  const counts = async () => (await db.query(`
    SELECT (SELECT count(*) FROM public.ledger_review_finding_actions)::int AS actions,
           (SELECT count(*) FROM public.ledger_review_decisions)::int AS decisions,
           (SELECT count(*) FROM public.ledger_review_findings WHERE origin = 'HUMAN')::int AS human
  `)).rows[0];
  await readOnlyCheck("EXPECTED_PREIMAGE");
  await db.exec("SET ROLE service_role");
  await cases("40001");
  assert.deepEqual(await counts(), { actions: 0, decisions: 0, human: 0 });
  const actionSql = "SELECT public.act_on_ledger_review_finding_v2($1,$2,$3,'DISMISSED',2,0,null,'owned-original') AS value";
  const actionParams = [ids.actor, ids.trip, ids.finding];
  const original = (await db.query(actionSql, actionParams)).rows[0].value;
  assert.equal(original.idempotentReplay, false);
  await db.exec("RESET ROLE");
  await assert.rejects(db.exec(forward), /LEDGER_REVIEW_CONFLICT_EXACT_DEV_GATE_REQUIRED/);
  await db.exec("ROLLBACK");
  await readOnlyCheck("EXPECTED_PREIMAGE");
  await db.exec("SET otr.auth.approved_project_ref = 'tuqigdxrvrerfewsxqgm'; SET otr.release.ledger_review_conflict_gate = 'LEDGER_REVIEW_PT409_20261208';");

  // A late mismatch must roll back earlier definitions in the same transaction.
  const last = snapshots.at(-1);
  await db.exec(last.preimage.definition.replace("  existing public.ledger_review_findings;", "  existing public.ledger_review_findings; -- fixture drift"));
  await assert.rejects(db.exec(forward), /LEDGER_REVIEW_CONFLICT_PREIMAGE_MISMATCH/);
  await db.exec("ROLLBACK");
  for (const fn of snapshots.slice(0, -1)) {
    assert.deepEqual(await profile(fn.signature), fn.preimage);
  }
  await db.exec(last.preimage.definition);

  await db.exec(forward);
  await readOnlyCheck("EXPECTED_POSTIMAGE");
  for (const fn of snapshots) {
    const actual = await profile(fn.signature);
    assert.deepEqual(actual, { ...fn.preimage, definition: fn.replaced });
  }
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`SET ROLE ${role}`);
    await assert.rejects(
      db.query(
        "SELECT public.act_on_ledger_review_finding($1,$2,$3,'DISMISSED',1,'stale','legacy-stale')",
        [ids.actor, ids.trip, ids.finding],
      ),
      { code: "42501" },
    );
  }
  await db.exec("SET ROLE service_role");
  await cases("PT409");
  const replay = (await db.query(actionSql, actionParams)).rows[0].value;
  assert.deepEqual(replay, { ...original, idempotentReplay: true });
  assert.deepEqual(await counts(), { actions: 1, decisions: 1, human: 0 });
  await assert.rejects(
    db.query(actionSql.replace(",null,'owned-original'", ",'changed','owned-original'"), actionParams),
    { code: "23505", message: "IDEMPOTENCY_CONFLICT" },
  );
  await db.exec("RESET ROLE");
  await db.exec(forward);
  await readOnlyCheck("EXPECTED_POSTIMAGE");
  console.log(JSON.stringify({ staleCases: checks.length, status: "PASS", functions: functions.length, oldCode: "40001", newCode: "PT409" }));
} finally {
  await db.close();
}
