import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const entry = fileURLToPath(new URL("./render-sydney-public-beta-writer.mjs", import.meta.url));
const run = (mode) => spawnSync(process.execPath, [entry, mode], { encoding: "utf8" });

test("both Writer directions guard the target, dormant roles, public records and exact catalog", () => {
  for (const mode of ["install", "uninstall"]) {
    const result = run(mode);
    assert.equal(result.status, 0, result.stderr);
    const sql = result.stdout;
    const beforeChange = sql.slice(0, sql.indexOf("DO $change$"));
    assert.match(beforeChange, /SYDNEY_PUBLIC_BETA_WRITER/);
    assert.match(beforeChange, /MCP_SYDNEY_WRITER_PREUSE_ONLY/);
    assert.match(beforeChange, /MCP_SYDNEY_WRITER_AUTHORITY_DRIFT/);
    assert.match(sql, /MCP_SYDNEY_WRITER_PATCH_DRIFT/);
    assert.doesNotMatch(sql, /^(?:GRANT|REVOKE|ALTER ROLE|DELETE FROM|TRUNCATE|DROP TABLE)\b/m);
    assert.match(sql, /COMMIT;\n$/);
  }
});

test("unsupported Writer renderer modes produce no SQL", () => {
  const result = run("activate");
  assert.notEqual(result.status, 0);
  assert.equal(result.stdout, "");
});
