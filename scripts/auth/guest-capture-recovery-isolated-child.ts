// DEV-only test entry, never imported by Native. Only synthetic test-case files are supported.
import { readFileSync } from "node:fs";
import { openGuestCaptureRecoveryCase, type RecoveryCase } from "../../src/data/auth/__fixtures__/guestCaptureRecoveryCase";

async function main() {
  if (process.env.OTR_SYNTHETIC_RECOVERY_CHILD !== "1") throw Error("ISOLATED_TEST_ONLY");
  const data = JSON.parse(readFileSync(process.argv[2], "utf8")) as RecoveryCase;
  const opened = await openGuestCaptureRecoveryCase(data);
  try {
    const result = await opened.owner.resume();
    process.stdout.write(JSON.stringify({ pid: process.pid, status: result.status,
      writes: opened.writes, checkpointWrites: opened.checkpointWrites, restored: result.restored }));
  } finally { opened.close(); }
}
void main().catch(() => { process.stderr.write("ISOLATED_RECOVERY_FAILED\n"); process.exitCode = 1; });
