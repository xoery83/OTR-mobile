import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const entry = fileURLToPath(new URL("./render-sydney-public-beta-state.mjs", import.meta.url));
const run = (mode) => spawnSync(process.execPath, [entry, mode], { encoding: "utf8" });

test("renders only the two supported state operations", () => {
  for (const mode of ["verify", "constructor"]) {
    const rejected = run(mode);
    assert.notEqual(rejected.status, 0);
    assert.equal(rejected.stdout, "");
  }
});

test("installs the exact public and legacy restrictions with dormant credentials", () => {
  const rendered = run("install");
  assert.equal(rendered.status, 0, rendered.stderr);
  const sql = rendered.stdout;
  assert.match(sql, /CREATE ROLE otr_public_beta_oauth_runtime NOLOGIN/);
  assert.doesNotMatch(sql, /SET ROLE|PASSWORD|DROP TABLE|TRUNCATE TABLE/);
  assert.equal((sql.match(/^CREATE POLICY sydney_public_beta_state/gm) ?? []).length, 4);
  assert.equal((sql.match(/^CREATE POLICY sydney_dev_exclude_public_state/gm) ?? []).length, 4);
  assert.equal((sql.match(/^CREATE OR REPLACE FUNCTION/gm) ?? []).length, 2);
  assert.match(sql, /MCP_SYDNEY_STATE_AMBIENT_GRANTS/);
  assert.match(sql, /MCP_SYDNEY_STATE_PREUSE_ONLY/);
  assert.match(sql, /COMMIT;\n$/);
});

test("undo checks vacant public state before dropping only the scoped objects", () => {
  const rendered = run("uninstall");
  assert.equal(rendered.status, 0, rendered.stderr);
  const sql = rendered.stdout;
  const beforeRemoval = sql.slice(0, sql.indexOf("DROP POLICY"));
  assert.match(beforeRemoval, /MCP_SYDNEY_STATE_PREUSE_ONLY/);
  assert.match(beforeRemoval, /MCP_SYDNEY_STATE_ROLE_ACTIVE/);
  assert.match(beforeRemoval, /MCP_SYDNEY_STATE_INSTALLED_POLICY_DRIFT/);
  assert.equal((sql.match(/^DROP POLICY sydney_/gm) ?? []).length, 8);
  assert.equal((sql.match(/^DROP ROLE otr_public_beta_oauth_runtime;/gm) ?? []).length, 1);
  assert.doesNotMatch(sql, /^(?:DELETE FROM|TRUNCATE|DROP TABLE|DROP SCHEMA)\b/m);
  assert.match(sql, /COMMIT;\n$/);
});
