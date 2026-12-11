import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const renderer = fileURLToPath(new URL("./render-isolated-fresh-trip-ledger.mjs", import.meta.url));
const render = (...args) => execFileSync(process.execPath, [renderer, ...args], { encoding: "utf8" });

test("the empty isolation gate and exact R3 initializer are used for both modes", () => {
  const rehearsal = render();
  const install = render("--install");
  assert.match(rehearsal, /^\\set ON_ERROR_STOP on\n/);
  assert.equal(install.replace(/COMMIT;\n$/, "ROLLBACK;\n"), rehearsal);
  assert.deepEqual(rehearsal.match(/^(?:BEGIN|COMMIT|ROLLBACK);$/gm), ["BEGIN;", "ROLLBACK;"]);
  assert.match(rehearsal, /MCP_ISOLATED_FRESH_LEDGER_SCOPE_REQUIRED[\s\S]+6aff434d[\s\S]+CREATE OR REPLACE FUNCTION public\.add_trip_creator_as_journey_member[\s\S]+73de5cd8[\s\S]+ROLLBACK;\n$/);
  assert.doesNotMatch(rehearsal, /(?:ALTER TABLE|GRANT |REVOKE |otr_dev_migrations\.lineage)/i);
});

test("unsupported modes cannot emit install SQL", () => {
  const result = spawnSync(process.execPath, [renderer, "--apply"], { encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
});
