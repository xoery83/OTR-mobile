import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const renderer = fileURLToPath(new URL("./render-isolated-core-baseline.mjs", import.meta.url));
const render = (...args) => execFileSync(process.execPath, [renderer, ...args], { encoding: "utf8" });

test("rehearsal and install use one identical checked transaction", () => {
  const rehearsal = render();
  const install = render("--install");
  assert.match(rehearsal, /^\\set ON_ERROR_STOP on\n/);
  assert.deepEqual(rehearsal.match(/^(?:BEGIN|COMMIT|ROLLBACK);$/gm), ["BEGIN;", "ROLLBACK;"]);
  assert.deepEqual(install.match(/^(?:BEGIN|COMMIT|ROLLBACK);$/gm), ["BEGIN;", "COMMIT;"]);
  assert.equal(install.replace(/COMMIT;\n$/, "ROLLBACK;\n"), rehearsal);
  assert.match(rehearsal, /MCP_ISOLATED_CORE_BASELINE_PRECONDITION[\s\S]+CREATE TABLE public\.trip_sustained_dev_policy/);
  assert.match(rehearsal, /MCP_ISOLATED_CORE_BASELINE_POSTIMAGE[\s\S]+MCP_ISOLATED_CORE_BASELINE_POLICY_DRIFT[\s\S]+ROLLBACK;\n$/);
});

test("an unknown option emits no deployment SQL", () => {
  const result = spawnSync(process.execPath, [renderer, "--apply"], { encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
});

test("rollback validates the installed image before restoring the isolated original", () => {
  const rollback = render("--rollback");
  assert.deepEqual(rollback.match(/^(?:BEGIN|COMMIT|ROLLBACK);$/gm), ["BEGIN;", "COMMIT;"]);
  assert.match(rollback, /MCP_ISOLATED_CORE_BASELINE_POSTIMAGE[\s\S]+DROP TABLE public\.trip_sustained_dev_policy/);
  assert.match(rollback, /MCP_ISOLATED_CORE_BASELINE_ROLLBACK_DRIFT[\s\S]+COMMIT;\n$/);
  assert.doesNotMatch(rollback, /ALTER TABLE public\.trip_(?:core|create|metadata)_activation_gate DROP CONSTRAINT/);
  assert.doesNotMatch(rollback, /IF .*trip_core_source_review_row_allowed.* THEN RETURN NEW/i);
});
