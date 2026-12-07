import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { addedRollbackRaises } from "./check-sqlstates.mjs";

test("rejects custom rollback outcomes in routine bodies", () => {
  const sql = `CREATE FUNCTION example() RETURNS void LANGUAGE plpgsql AS $body$
  BEGIN
    RAISE EXCEPTION 'stale' USING
      DETAIL = concat('error; ', 'details'),
      ERRCODE /* comment */ = ('40001');
    RAISE SQLSTATE $$40P01$$ USING MESSAGE = 'revision conflict';
    RAISE deadlock_detected USING MESSAGE = 'conflict';
    RAISE EXCEPTION USING ERRCODE = '40003';
  END;
  $body$;`;
  assert.deepEqual(addedRollbackRaises("", sql), [
    { code: "40001", line: 3 },
    { code: "40P01", line: 6 },
    { code: "deadlock_detected", line: 7 },
    { code: "40003", line: 8 },
  ]);
});

test("allows built-in outcomes, true rethrows, comments, comparisons and business codes", () => {
  const sql = `DO $body$
  BEGIN
    PERFORM $$RAISE SQLSTATE '40001';$$;
    PERFORM 'RAISE serialization_failure;';
    IF SQLSTATE = '40001' OR SQLSTATE = '40P01' THEN PERFORM 1; END IF;
    -- RAISE serialization_failure;
    /* /* nested comment */ RAISE SQLSTATE '40P01'; */
    RAISE EXCEPTION 'PROFILE_CONFLICT' USING ERRCODE = 'PT409';
  EXCEPTION WHEN serialization_failure OR SQLSTATE '40P01' THEN
    RAISE;
  END;
  $body$;`;
  assert.deepEqual(addedRollbackRaises("", sql), []);
});

test("allows untouched historical raises and rejects a second occurrence", () => {
  const before = "RAISE EXCEPTION 'historical' using ERRCODE='40001';";
  assert.deepEqual(
    addedRollbackRaises(
      before,
      "\nraise exception 'historical' using ERRCODE = '40001';",
    ),
    [],
  );
  assert.deepEqual(addedRollbackRaises(before, before + "\n" + before), [
    { code: "40001", line: 2 },
  ]);
});

test("CLI checks the changes and new SQL templates against a Git base", () => {
  const cwd = mkdtempSync(join(tmpdir(), "otr-sqlstate-guard-"));
  const guard = fileURLToPath(new URL("./check-sqlstates.mjs", import.meta.url));
  function run(command, ...args) {
    return spawnSync(command, args, { cwd, encoding: "utf8" });
  }
  try {
    assert.equal(run("git", "init", "-q").status, 0);
    const historical = "DO $$ BEGIN RAISE serialization_failure; END; $$;\n";
    writeFileSync(join(cwd, "previous.sql"), historical);
    assert.equal(run("git", "add", "previous.sql").status, 0);
    assert.equal(
      run(
        "git",
        "-c",
        "user.name=Fixture",
        "-c",
        "user.email=fixture@example.test",
        "-c",
        "commit.gpgsign=false",
        "-c",
        "core.hooksPath=/dev/null",
        "commit",
        "-qm",
        "fixture",
      ).status,
      0,
    );
    writeFileSync(join(cwd, "previous.sql"), "-- edited comment\n" + historical);
    assert.equal(run(process.execPath, guard, "HEAD").status, 0);
    writeFileSync(
      join(cwd, "new.sql.in"),
      "DO $$ BEGIN RAISE SQLSTATE '40P01'; END; $$;",
    );
    const rejected = run(process.execPath, guard, "HEAD");
    assert.equal(rejected.status, 1);
    assert.match(rejected.stderr, /new\.sql\.in:1: custom RAISE.*40P01/);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
