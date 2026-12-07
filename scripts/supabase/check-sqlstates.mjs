import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const rollbackConditions = new Set([
  "deadlock_detected",
  "serialization_failure",
  "statement_completion_unknown",
  "transaction_integrity_constraint_violation",
  "transaction_rollback",
]);
const raiseLevels = new Set(["debug", "exception", "info", "log", "notice", "warning"]);
const sqlFiles = ["*.sql", "*.sql.in"];

function rollbackCode(token) {
  if (token?.literal && /^40[0-9A-Z]{3}$/i.test(token.value)) {
    return token.value.toUpperCase();
  }
  if (rollbackConditions.has(token?.value)) return token.value;
  return null;
}

function tokens(sql, start = 0, end = sql.length) {
  const lexer =
    /--[^\r\n]*|\/\*|\$(?:[a-z_]\w*)?\$|e'(?:''|\\.|[^'\\])*'|'(?:''|[^'])*'|"(?:""|[^"])*"|[a-z_][\w$]*|[^\s]/gis;
  lexer.lastIndex = start;
  const result = [];
  for (let match; (match = lexer.exec(sql)) && match.index < end;) {
    const raw = match[0];
    if (raw.startsWith("--")) continue;
    if (raw === "/*") {
      const boundary = /\/\*|\*\//g;
      boundary.lastIndex = lexer.lastIndex;
      let depth = 1;
      while (depth && (match = boundary.exec(sql))) depth += match[0] === "/*" ? 1 : -1;
      lexer.lastIndex = depth ? end : boundary.lastIndex;
      continue;
    }
    if (raw.startsWith("$") && raw.endsWith("$") && raw.length > 1) {
      const close = sql.indexOf(raw, lexer.lastIndex);
      if (close < 0 || close >= end) break;
      const previous = result.at(-1)?.value;
      if (["as", "do", "plpgsql"].includes(previous) && !result.at(-1).literal) {
        result.push(...tokens(sql, lexer.lastIndex, close));
      } else {
        result.push({
          value: sql.slice(lexer.lastIndex, close),
          literal: true,
          offset: match.index,
        });
      }
      lexer.lastIndex = close + raw.length;
      continue;
    }
    const literal = raw.startsWith("'") || /^e'/i.test(raw) || raw.startsWith('"');
    result.push({
      value: literal ? raw.slice(/^e'/i.test(raw) ? 2 : 1, -1) : raw.toLowerCase(),
      literal,
      offset: match.index,
    });
  }
  return result;
}

function word(token, value) {
  return token?.value === value && !token.literal;
}

function raiseCode(statement) {
  let index = 0;
  if (!statement[0]?.literal && raiseLevels.has(statement[0]?.value)) index += 1;
  const condition = statement[index];
  if (word(condition, "sqlstate")) return rollbackCode(statement[index + 1]);
  if (condition && !condition.literal && rollbackConditions.has(condition.value)) {
    return condition.value;
  }

  let depth = 0;
  let using = false;
  let option = false;
  for (; index < statement.length; index += 1) {
    const token = statement[index];
    if (token.literal) continue;
    if (token.value === "(" || token.value === "[") depth += 1;
    if (token.value === ")" || token.value === "]") depth -= 1;
    if (depth !== 0) continue;
    if (word(token, "using") || (using && word(token, ","))) {
      using = true;
      option = true;
    } else if (option) {
      if (word(token, "errcode") && word(statement[index + 1], "=")) {
        let valueIndex = index + 2;
        while (word(statement[valueIndex], "(")) valueIndex += 1;
        return rollbackCode(statement[valueIndex]);
      }
      option = false;
    }
  }
  return null;
}

function customRaises(sql) {
  const input = tokens(sql);
  const raises = [];
  for (let index = 0; index < input.length; index += 1) {
    const token = input[index];
    if (!word(token, "raise")) continue;
    let end = index + 1;
    while (end < input.length && !word(input[end], ";")) end += 1;
    const statement = input.slice(index + 1, end);
    const code = raiseCode(statement);
    if (code) {
      raises.push({
        code,
        signature: JSON.stringify(
          statement.map(({ literal, value }) => [literal, value]),
        ),
        line: sql.slice(0, token.offset).split("\n").length,
      });
    }
    index += statement.length;
  }
  return raises;
}

export function addedRollbackRaises(before, after) {
  const existing = new Map();
  for (const { signature } of customRaises(before)) {
    existing.set(signature, (existing.get(signature) ?? 0) + 1);
  }
  const violations = [];
  for (const { code, signature, line } of customRaises(after)) {
    const remaining = existing.get(signature) ?? 0;
    if (remaining > 0) existing.set(signature, remaining - 1);
    else violations.push({ code, line });
  }
  return violations;
}

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
}

function defaultBase() {
  try {
    return git("merge-base", "HEAD", "origin/main").trim();
  } catch {
    return "HEAD";
  }
}

function main(ref = defaultBase()) {
  const base = git("rev-parse", "--verify", "--end-of-options", ref + "^{commit}").trim();
  const changed = git(
    "diff",
    "--name-only",
    "--no-renames",
    "-z",
    base,
    "--",
    ...sqlFiles,
  );
  const untracked = git(
    "ls-files",
    "--others",
    "--exclude-standard",
    "-z",
    "--",
    ...sqlFiles,
  );
  const files = new Set(
    [...changed.split("\0"), ...untracked.split("\0")].filter(Boolean),
  );
  for (const file of files) {
    if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) continue;
    const previous = git("--literal-pathspecs", "ls-tree", "-z", base, "--", file);
    const before = previous ? git("show", base + ":" + file) : "";
    for (const { line, code } of addedRollbackRaises(
      before,
      readFileSync(file, "utf8"),
    )) {
      console.error(
        `${file}:${line}: custom RAISE uses PostgreSQL rollback condition ${code}. ` +
          "Use the owning business error contract, for example PT409 for a revision conflict.",
      );
      process.exitCode = 1;
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv[2]);
}
