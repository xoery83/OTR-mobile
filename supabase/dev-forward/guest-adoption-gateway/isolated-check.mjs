import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const modulePath = process.argv[2];
assert.ok(modulePath, "Pass the PGlite module path");
const { PGlite } = await import(pathToFileURL(modulePath).href);
const db = new PGlite();
const sql = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
const gateway = "otr_trip_core_v2_gateway";
const writer = "otr_trip_core_v2_writer";
const predicate = "otr_auth_guest_composite.principal_allowed()";
const forward = sql("forward.sql");
const rollback = sql("rollback.sql");
const match = rollback.match(/\$definition\$(CREATE OR REPLACE FUNCTION[\s\S]+?)\$definition\$;/);
assert.ok(match, "The exact rollback definition provides the isolated preimage");

async function verify() {
  const results = await db.exec(sql("verify.sql"));
  const [row] = results.flatMap(({ rows }) => rows);
  assert.ok(row);
  return row;
}

async function allowed(role = gateway) {
  await db.exec(`SET SESSION AUTHORIZATION ${role}`);
  try {
    const { rows } = await db.query(`SELECT ${predicate} AS allowed`);
    return rows[0].allowed;
  } finally {
    await db.exec("RESET ROLE; RESET SESSION AUTHORIZATION; SET SESSION AUTHORIZATION postgres");
  }
}

try {
  await db.exec(`
    CREATE ROLE ${gateway} LOGIN NOINHERIT CONNECTION LIMIT 8;
    CREATE ROLE ${writer} NOLOGIN NOINHERIT;
    CREATE ROLE unrelated_guest_gateway LOGIN NOINHERIT;
    CREATE SCHEMA otr_auth_guest_composite;
    ${match[1]};
    REVOKE ALL ON FUNCTION ${predicate} FROM PUBLIC;
    GRANT USAGE ON SCHEMA otr_auth_guest_composite TO ${gateway}, unrelated_guest_gateway;
    GRANT EXECUTE ON FUNCTION ${predicate} TO ${gateway}, unrelated_guest_gateway;
  `);
  const before = await verify();
  assert.equal(before.definition_state, "EXACT_PREIMAGE");
  assert.equal(await allowed(), false);
  await db.exec(forward);
  assert.deepEqual(await verify(), { ...before, definition_state: "EXACT_POSTIMAGE" });
  for (const [limit, expected] of [[-1, false], [0, false], [1, true], [2, false], [8, true], [9, false]]) {
    await db.exec(`ALTER ROLE ${gateway} CONNECTION LIMIT ${limit}`);
    assert.equal(await allowed(), expected, `connection limit ${limit}`);
  }
  await db.exec(`ALTER ROLE ${gateway} CONNECTION LIMIT 8 VALID UNTIL '2000-01-01'`);
  assert.equal(await allowed(), false);
  await db.exec(`ALTER ROLE ${gateway} VALID UNTIL 'infinity' CREATEDB`);
  assert.equal(await allowed(), false);
  await db.exec(`ALTER ROLE ${gateway} NOCREATEDB; GRANT ${writer} TO unrelated_guest_gateway`);
  assert.equal(await allowed(), false);
  await db.exec(`REVOKE ${writer} FROM unrelated_guest_gateway`);
  assert.equal(await allowed("unrelated_guest_gateway"), false);
  assert.equal(await allowed(), true);
  await assert.rejects(db.exec(forward), /GUEST_ADOPTION_PRINCIPAL_PREIMAGE_MISMATCH/);
  await db.exec("ROLLBACK");
  await db.exec(rollback);
  assert.deepEqual(await verify(), before);
  assert.equal(await allowed(), false);
  console.log("Guest Adoption gateway exact forward, rollback and principal checks passed.");
} finally {
  await db.close();
}
