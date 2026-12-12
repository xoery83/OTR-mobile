import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

const render = mode => execFileSync(process.execPath, [
  fileURLToPath(new URL("render-shared-dev-install.mjs", import.meta.url)), mode,
], { encoding: "utf8" });

test("catalog checks never install or activate", () => {
  for (const mode of ["preflight", "verify"]) {
    const sql = render(mode);
    assert.match(sql, /^\\set ON_ERROR_STOP on\nBEGIN READ ONLY;/);
    assert.match(sql, /ROLLBACK;\s*$/);
    assert.doesNotMatch(sql, /^\s*(CREATE|GRANT|REVOKE|DROP|ALTER|INSERT|UPDATE|DELETE)\s/im);
  }
});

test("Shared DEV package is closed and has one commit with no legacy grants", () => {
  const sql = render("install");
  assert.equal(sql.match(/^BEGIN;$/gm)?.length, 1);
  assert.equal(sql.match(/^COMMIT;$/gm)?.length, 1);
  assert.equal(sql.match(/^CREATE ROLE \w+\s+NOLOGIN\b/gm)?.length, 4);
  assert.equal(sql.match(/^CREATE FUNCTION mcp_oauth_state\./gm)?.length, 9);
  assert.equal(sql.match(/^CREATE TABLE mcp_oauth_state\./gm)?.length, 4);
  assert.doesNotMatch(sql.replace(/--[^\n]*/g, ""), /\b(LOGIN|PASSWORD|BYPASSRLS)\b|CREATE OR REPLACE|ALTER TABLE (public|auth)\./i);
  assert.doesNotMatch(sql, /^GRANT [^;]+\bTO\s+(public|anon|authenticated|service_role|otr_trip_\w+|otr_mcp_operation_approval_gateway)\b/gim);
  assert.doesNotMatch(sql, /^GRANT EXECUTE [^;]*mcp_issuer_execute_typed_expense\(/gim);
  assert.match(sql, /p_issuer IS DISTINCT FROM 'https:\/\/mcp-issuer-dev\.xoery\.art' OR p_resource IS DISTINCT FROM 'https:\/\/api-dev\.xoery\.art\/mcp'/);
  assert.ok(sql.indexOf("LOCK TABLE public.otr_mcp_managed_consents") > sql.lastIndexOf("CREATE FUNCTION"));
  assert.match(sql, /SHARED_DEV_CONSENT_DRIFT[\s\S]+COMMIT;\s*$/);
});

test("pre-use removal refuses drift or nonempty state and has no cascading drops", () => {
  const sql = render("uninstall");
  assert.doesNotMatch(sql, /\bCASCADE\b|DROP OWNED|DROP TABLE public\.|DROP ROLE otr_trip_/i);
  assert.match(sql, /SHARED_DEV_FUNCTION_DRIFT[\s\S]*NOWAIT;[\s\S]*SHARED_DEV_NONEMPTY_HOLD[\s\S]*DROP POLICY/);
  assert.match(sql, /DROP SCHEMA mcp_oauth_state RESTRICT;[\s\S]*SHARED_DEV_BASELINE_DRIFT[\s\S]*COMMIT;/);
});
