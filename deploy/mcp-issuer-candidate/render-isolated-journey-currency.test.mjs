import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const renderer = fileURLToPath(new URL("./render-isolated-journey-currency.mjs", import.meta.url));
const render = (...args) => execFileSync(process.execPath, [renderer, ...args], { encoding: "utf8" });

test("Currency authority rehearsal uses the exact isolated install transaction and rolls it back", () => {
  const rehearsal = render();
  const install = render("--install");
  assert.equal(install.replace(/COMMIT;\n$/, "ROLLBACK;\n"), rehearsal);
  assert.deepEqual(rehearsal.match(/^(?:BEGIN|COMMIT|ROLLBACK);$/gm), ["BEGIN;", "ROLLBACK;"]);
  assert.match(install, /MCP_CURRENCY_ISOLATED_TARGET_REQUIRED[\s\S]+MCP_CURRENCY_INSTALL_REQUIRES_DORMANT_BASELINE/);
  assert.match(install, /currency_originals[\s\S]+CREATE FUNCTION mcp_oauth_state\.mcp_issuer_commit_approved_journey_currency[\s\S]+currency_installed/);
  assert.doesNotMatch(install, /^ALTER ROLE|^INSERT INTO public\.mcp_operation_approval_contexts/im);
});

test("Currency disable refuses a live Writer and retains the audit and scoped Delete compatibility", () => {
  const disable = render("--disable");
  assert.match(disable, /MCP_CURRENCY_DISABLE_REQUIRES_DRAINED_ROLES[\s\S]+currency_installed[\s\S]+REVOKE EXECUTE/);
  assert.match(disable, /REVOKE EXECUTE ON FUNCTION mcp_oauth_state\.mcp_issuer_commit_approved_journey_currency/);
  assert.doesNotMatch(disable, /^CREATE OR REPLACE FUNCTION public\.mcp_managed_l3_(?:trip_delete_approval|assert_lifecycle)/im);
  assert.match(disable, /currency_disabled[\s\S]+COMMIT;\n$/);
  assert.doesNotMatch(disable, /^(?:DROP|DELETE|TRUNCATE|ALTER ROLE)\b/im);
  assert.doesNotMatch(disable, /^REVOKE EXECUTE ON FUNCTION public\.ledger_(?:acknowledge|commit)/im);
});

test("Currency renderer does not emit SQL for unsupported arguments", () => {
  for (const args of [["--apply"], ["--install", "--disable"]]) {
    const result = spawnSync(process.execPath, [renderer, ...args], { encoding: "utf8" });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
  }
});
