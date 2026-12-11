import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const renderer = fileURLToPath(new URL("./render-isolated-managed-authority.mjs", import.meta.url));
const render = (...args) => execFileSync(process.execPath, [renderer, ...args], { encoding: "utf8" });

test("Managed authority rehearses its exact install transaction without committing", () => {
  const rehearsal = render();
  const install = render("--install");
  assert.match(install, /^\\set ON_ERROR_STOP on\nBEGIN;\n/);
  assert.deepEqual(rehearsal.match(/^(?:BEGIN|COMMIT|ROLLBACK);$/gim), ["BEGIN;", "ROLLBACK;"]);
  assert.equal(install.replace(/COMMIT;\n$/, "ROLLBACK;\n"), rehearsal);
  assert.match(install, /MCP_ISOLATED_MANAGED_PRECONDITION[\s\S]+CREATE SCHEMA otr_auth_guest_composite/);
  assert.match(install, /MCP_ISOLATED_MANAGED_POSTIMAGE[\s\S]+MCP_ISOLATED_MANAGED_AUTHORITY_DRIFT[\s\S]+COMMIT;\n$/);
});

test("the installed Core helpers cannot open unrelated adoption, Claim or Source Review flows", () => {
  const sql = render();
  assert.match(sql, /CREATE FUNCTION otr_auth_guest_composite\.mutation_allowed\(\)/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION otr_auth_guest_composite\.mutation_allowed\(\) TO otr_trip_core_v2_writer/);
  assert.doesNotMatch(sql, /CREATE (?:OR REPLACE )?FUNCTION otr_auth_guest_composite\.(?:publish|seal_stage|begin_scope|confirm_and_issue)\(/i);
  assert.doesNotMatch(sql, /AND public\.trip_member_claim_read_state_allowed\(trip\) THEN RETURN NEW/i);
  assert.doesNotMatch(sql, /AND public\.trip_core_source_review_row_allowed\(tg_table_name/i);
  assert.doesNotMatch(sql, /GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA otr_auth_guest_composite/i);
});

test("unknown Managed modes emit no SQL", () => {
  const result = spawnSync(process.execPath, [renderer, "--apply"], { encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
});

test("Metadata rejects access loss while holding the Trip read lock", () => {
  const reader = render().match(/CREATE OR REPLACE FUNCTION public\.trip_metadata_snapshot\(p_actor[\s\S]+?END \$\$;/)?.[0];
  assert.match(reader, /FROM public\.trips WHERE id=p_trip FOR SHARE;[\s\S]+FROM public\.journey_removed_users WHERE trip_id=p_trip AND user_id=p_actor\)\s+THEN RAISE EXCEPTION 'METADATA_FORBIDDEN' USING ERRCODE='42501'; END IF;[\s\S]+ IF p_operation IS NULL THEN/);
});
