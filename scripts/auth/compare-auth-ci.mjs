import { readFileSync } from "node:fs";
import { relative, resolve } from "node:path";

function failures(reportPath, checkout) {
  const report = JSON.parse(readFileSync(reportPath, "utf8"));
  if (!Array.isArray(report.testResults) || report.numTotalTests <= 0) {
    throw new Error("The Auth run produced no test results.");
  }
  const found = new Map();
  const reason = (value) => String(value || "")
    .split(/\n\s+at /, 1)[0]
    .replaceAll(checkout, "<checkout>")
    .trim();
  for (const suite of report.testResults) {
    const file = relative(checkout, suite.name);
    if (file.startsWith("..")) throw new Error("Test report points outside its checkout.");
    for (const result of suite.assertionResults) {
      if (result.status === "failed") {
        found.set(`${file}: ${result.fullName}`, result.failureMessages.map(reason).join("\n"));
      }
    }
    if (suite.status === "failed" && suite.message) {
      found.set(file, reason(suite.message));
    }
  }
  return found;
}

const [candidatePath, baselinePath] = process.argv.slice(2);
const candidate = failures(candidatePath, process.cwd());
const baseline = failures(baselinePath, resolve("auth-ci-main"));
if (!candidate.size) throw new Error("The failed Auth run could not be attributed to tests.");
const introduced = [...candidate].filter(([test, failure]) => baseline.get(test) !== failure);
if (introduced.length) {
  console.error("New or different Auth test failures:");
  for (const [test] of introduced) console.error(test);
  process.exitCode = 1;
} else {
  console.log(`All ${candidate.size} Auth test failures reproduce on the PR base commit.`);
  for (const test of candidate.keys()) console.log(test);
}
