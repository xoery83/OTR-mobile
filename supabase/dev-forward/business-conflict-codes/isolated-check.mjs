import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

assert(process.argv[2], "Pass the local PGlite module entry path.");
const { PGlite } = await import(pathToFileURL(process.argv[2]).href);
const packages = {
  runtime: {
    "public.trip_metadata_update_command(uuid,uuid,uuid,jsonb)": {
      METADATA_STALE_REVISION_OR_TUPLE: "PT409",
    },
    "public.mcp_managed_l3_trip_delete_approval(text,uuid,uuid,jsonb,boolean,uuid)": {
      OPERATION_APPROVAL_STALE_REVISION: "PT409",
    },
    "public.trip_person_cloud_create_command(uuid,uuid,uuid,jsonb)": {
      PERSON_CREATE_STALE: "PT409",
      PERSON_CREATE_OPERATION_BUSY: "PT503",
    },
  },
  "cp14-standing": {
    "public.cp14_context(jsonb,jsonb,text,text[],text)": {
      CP14_STANDING_CONFIG_INTEGRATION_CAS: "PT409",
    },
  },
  "auth-qa-close": {
    "otr_auth_guest_composite.close_qa_policy(boolean)": {
      AUTH_QA_CLOSE_CAS_FAILED: "PT409",
    },
  },
};
const db = new PGlite();
const roles = new Set();
const knownRow = /\('([^']+)', '([a-f0-9]{64})', '([a-f0-9]{64})', 'postgres', '\{postgres=X\/postgres,([^']+)\}', '\{search_path=pg_catalog\}', (true|false)\)/g;
const clauseRow = /\('([^']+)', '(raise\s+exception\s+''([A-Z0-9_]+)''\s+using\s+errcode\s*=\s*''40001'')', '(raise\s+exception\s+''[A-Z0-9_]+''\s+using\s+errcode\s*=\s*''(PT\d{3})'')'\)/gi;
const sha256 = (definition) => createHash("sha256").update(definition).digest("hex");

async function catalog(signature) {
  const result = await db.query(`
    SELECT pg_get_functiondef(oid) AS definition, to_jsonb(pg_proc) - 'prosrc' AS metadata
      FROM pg_proc WHERE oid = to_regprocedure($1)
  `, [signature]);
  assert.equal(result.rows.length, 1);
  return result.rows[0];
}

async function aborts(sql, message) {
  await assert.rejects(() => db.exec(sql), { message });
  await db.exec("ROLLBACK");
}

async function setGate(name, token) {
  await db.query("SELECT set_config($1, $2, false)", [name, token]);
}

function fixtureCall(signature) {
  const [name, types] = signature.slice(0, -1).split("(");
  return `SELECT ${name}(${types.split(",").map((type) => `NULL::${type}`).join(",")}) AS result`;
}

try {
  await db.exec(`
    CREATE SCHEMA otr_auth_guest_composite;
    CREATE ROLE fixture_denied;
  `);
  for (const [group, functions] of Object.entries(packages)) {
    const folder = new URL(group + "/", import.meta.url);
    let forward = readFileSync(new URL("forward.sql", folder), "utf8");
    let verify = readFileSync(new URL("verify.sql", folder), "utf8");
    const gateName = "otr.release.business_sqlstate_" + group.replaceAll("-", "_") + "_gate";
    const gateToken = "BUSINESS_SQLSTATE_" + group.replaceAll("-", "_").toUpperCase() + "_20261208";
    const records = [...forward.matchAll(knownRow)];
    const changes = [...forward.matchAll(clauseRow)];
    assert.deepEqual(records.map((record) => record[1]).sort(), Object.keys(functions).sort());
    assert.equal(changes.length, Object.values(functions).flatMap(Object.keys).length);

    const preimages = new Map();
    for (const [, signature, beforeHash, afterHash, acl, definer] of records) {
      const replacements = changes.filter((change) => change[1] === signature);
      const tags = Object.fromEntries(replacements.map((change) => [change[3], change[5]]));
      assert.deepEqual(tags, functions[signature]);
      const unescapeClause = (value) => value.replaceAll("''", "'");
      const branches = replacements.map(([, , before, tag, after, code]) => {
        assert.equal(before.replace("40001", code), after);
        return `WHEN '${tag}' THEN ${unescapeClause(before)};`;
      });
      await db.exec(`
        CREATE FUNCTION ${signature} RETURNS integer LANGUAGE plpgsql
          ${definer === "true" ? "SECURITY DEFINER" : ""}
          SET search_path = pg_catalog
        AS $fixture$
        BEGIN
          CASE current_setting('fixture.result', true)
            ${branches.join("\n")}
            WHEN 'engine' THEN RAISE EXCEPTION 'fixture transaction failure' USING ERRCODE='40001';
            ELSE RETURN 1;
          END CASE;
        END
        $fixture$;
        REVOKE ALL ON FUNCTION ${signature} FROM PUBLIC;
      `);
      for (const grant of acl.split(",")) {
        const [role, permission] = grant.split("=");
        assert.match(role, /^otr_[a-z_0-9]+$/);
        assert.equal(permission, "X/postgres");
        if (!roles.has(role)) {
          await db.exec(`CREATE ROLE "${role}"`);
          roles.add(role);
        }
        await db.exec(`GRANT EXECUTE ON FUNCTION ${signature} TO "${role}"`);
      }
      const before = await catalog(signature);
      let after = before.definition;
      for (const [, , oldClause, , newClause] of replacements) {
        after = after.replace(unescapeClause(oldClause), unescapeClause(newClause));
      }
      // Only the fingerprints change for this synthetic test. Run the committed SQL guards and
      // replacements unchanged against a PostgreSQL catalog with the recorded authority.
      for (const [recorded, fixture] of [[beforeHash, sha256(before.definition)], [afterHash, sha256(after)]]) {
        assert.ok(forward.includes(recorded) && verify.includes(recorded));
        forward = forward.replace(recorded, fixture);
        verify = verify.replace(recorded, fixture);
      }
      preimages.set(signature, before);
    }

    const readBack = async (state) => {
      const results = (await db.exec(verify))[2].rows;
      assert.equal(results.length, records.length);
      for (const result of results) {
        assert.equal(result.definition_state, state, result.signature);
        assert.equal(result.authority_matches, true, result.signature);
      }
    };
    await readBack("EXACT_PREIMAGE");
    await setGate("otr.auth.approved_project_ref", "fixture-wrong-target");
    await setGate(gateName, gateToken);
    await aborts(forward, "BUSINESS_SQLSTATE_EXACT_DEV_GATE_REQUIRED");
    const [, expectedProject] = forward.match(/current_setting\('otr\.auth\.approved_project_ref', true\)\s+IS DISTINCT FROM '([a-z]+)'/);
    await setGate("otr.auth.approved_project_ref", expectedProject);
    await setGate(gateName, "fixture-wrong-gate");
    await aborts(forward, "BUSINESS_SQLSTATE_EXACT_DEV_GATE_REQUIRED");
    await setGate(gateName, gateToken);

    const signatures = [...preimages.keys()];
    const last = signatures.at(-1);
    const original = preimages.get(last).definition;
    await db.exec(original.replace("ELSE RETURN 1", "ELSE RETURN 2"));
    await aborts(forward, "BUSINESS_SQLSTATE_PREIMAGE_MISMATCH: " + last);
    for (const earlier of signatures.slice(0, -1)) {
      assert.equal((await catalog(earlier)).definition, preimages.get(earlier).definition);
    }
    await db.exec(original);
    await db.exec(`GRANT EXECUTE ON FUNCTION ${last} TO fixture_denied;`);
    await aborts(forward, "BUSINESS_SQLSTATE_AUTHORITY_MISMATCH: " + last);
    await db.exec(`REVOKE EXECUTE ON FUNCTION ${last} FROM fixture_denied;`);

    await db.exec(forward);
    await db.exec(forward);
    await readBack("EXACT_POSTIMAGE");
    for (const [signature, tags] of Object.entries(functions)) {
      assert.deepEqual((await catalog(signature)).metadata, preimages.get(signature).metadata);
      const query = fixtureCall(signature);
      for (const [tag, code] of Object.entries(tags)) {
        await setGate("fixture.result", tag);
        await assert.rejects(() => db.query(query), { code, message: tag });
      }
      await setGate("fixture.result", "engine");
      await assert.rejects(() => db.query(query), { code: "40001", message: "fixture transaction failure" });
      await setGate("fixture.result", "valid");
      assert.equal((await db.query(query)).rows[0].result, 1);
      await db.exec("SET ROLE fixture_denied");
      await assert.rejects(() => db.query(query), { code: "42501" });
      await db.exec("RESET ROLE");
    }
    console.log(group + " SQLSTATE qualification passed");
  }
} finally {
  await db.close();
}
