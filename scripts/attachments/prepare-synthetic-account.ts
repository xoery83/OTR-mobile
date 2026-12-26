// Operator-only account preparation for the Documents and Storage synthetic DEV cohort.
import {
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  closeSync,
  fsyncSync,
  readFileSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { z } from "zod";
import {
  openReleasedQaReceiver,
  publicConfiguration,
} from "../auth/resend-inbound-otp-e2e";
import { createQaSessionRevoker } from "../auth/otp-test-cleanup";
import {
  refreshSupabaseDevSession,
  requestSupabaseDevEmailOtp,
  revokeSupabaseDevSession,
  SupabaseDevAuthError,
  verifySupabaseDevEmailOtp,
} from "../../src/data/auth/devSupabaseAuth";
import {
  createRequestBoundary,
  readBoundedJson,
} from "../../src/data/api/requestBoundary";

const roles = z.enum(["organizer", "uploader", "recipient"]);
const verified = z.object({
  id: z.uuid(),
  email: z.email(),
  is_anonymous: z.literal(false),
  created_at: z.iso.datetime({ offset: true }),
  email_confirmed_at: z.iso.datetime({ offset: true }),
});

function privateDirectory(path: string) {
  if (!existsSync(path)) mkdirSync(path, { mode: 0o700 });
  const stat = lstatSync(path);
  if (
    !stat.isDirectory() ||
    stat.uid !== process.getuid?.() ||
    (stat.mode & 0o777) !== 0o700
  )
    throw Error("QA_DIRECTORY_UNSAFE");
}

async function main() {
  const [mode, role, file] = process.argv.slice(2);
  if (process.argv.length !== 5 || !["--check", "--prepare"].includes(mode))
    throw Error("QA_EXECUTION_MODE_REQUIRED");
  const purpose = roles.parse(role);
  const published = parseEnv(readFileSync(file, "utf8"));
  process.env.OTR_DEV_OTP_TEST = "1";
  process.env.OTR_QA_RESEND_SCOPE = "dedicated-qa-team";
  process.env.EXPO_PUBLIC_OTR_DEV_SUPABASE_URL =
    published.EXPO_PUBLIC_OTR_DEV_SUPABASE_URL ?? "";
  process.env.EXPO_PUBLIC_OTR_DEV_SUPABASE_PUBLISHABLE_KEY =
    published.EXPO_PUBLIC_OTR_DEV_SUPABASE_PUBLISHABLE_KEY ?? "";
  const config = publicConfiguration(process.env);
  const parent = "/private/tmp/otr-hosted-otp-qa";
  const directory = join(parent, "documents-storage-v21");
  privateDirectory(parent);
  privateDirectory(directory);
  const journal = join(directory, purpose + ".jsonl");
  if (existsSync(journal)) throw Error("QA_ORIGINAL_OPERATION_EXISTS");
  delete process.env.OTR_QA_RESEND_API_KEY;
  const receiver = openReleasedQaReceiver({ keychain: true });
  await receiver.checkPermission();
  if (mode === "--check") {
    console.log("DEDICATED_QA_RECEIVING_READY");
    return;
  }

  const lease = receiver.createMailbox();
  const fd = openSync(journal, "wx", 0o600);
  const save = (phase: string, extra: Record<string, string> = {}) => {
    writeSync(
      fd,
      JSON.stringify({ phase, at: new Date().toISOString(), ...extra }) + "\n",
    );
    fsyncSync(fd);
  };
  const revoker = createQaSessionRevoker((token) =>
    revokeSupabaseDevSession(token, config),
  );
  try {
    save("REQUESTING", { email: lease.email, requestedAt: lease.requestedAt, purpose });
    await requestSupabaseDevEmailOtp(lease.email, { ...config, allowRegistration: true });
    save("RECEIVING");
    const message = await receiver.waitForOtp(lease);
    save("VERIFYING", { messageId: message.messageId });
    const session = await verifySupabaseDevEmailOtp(lease.email, message.code, config);
    if (!session.accessToken || !session.refreshToken || !session.identity)
      throw Error("QA_SESSION_INCOMPLETE");
    const boundary = createRequestBoundary(10000);
    try {
      const result = await boundary.run(() =>
        fetch(config.url + "/auth/v1/user", {
          redirect: "error",
          signal: boundary.signal,
          headers: {
            apikey: config.publishableKey,
            Authorization: "Bearer " + session.accessToken,
          },
        }),
      );
      if (!result.ok) throw Error("QA_IDENTITY_UNAVAILABLE");
      const user = verified.parse(await readBoundedJson(result, 32768, boundary));
      const created = Date.parse(user.created_at);
      if (
        user.email.toLowerCase() !== lease.email ||
        user.id !== session.identity.userId ||
        created < Date.parse(lease.requestedAt) - 5000 ||
        created > Date.now() + 5000
      )
        throw Error("QA_FRESH_IDENTITY_MISMATCH");
      revoker.bindProvenToken(session.accessToken);
      save("IDENTITY_VERIFIED", { accountId: user.id });
    } finally {
      boundary.close();
    }
    save("REVOKING_LOCAL_SESSION");
    await revoker.revokeOnce();
    const refreshed = await refreshSupabaseDevSession(
      session.refreshToken,
      config,
      session.identity,
    ).catch((error: unknown) => {
      if (error instanceof SupabaseDevAuthError && error.kind === "invalid_session")
        return null;
      throw error;
    });
    if (refreshed) {
      if (refreshed.accessToken && refreshed.identity?.userId === session.identity.userId)
        await revokeSupabaseDevSession(refreshed.accessToken, config);
      throw Error("QA_REVOCATION_UNCONFIRMED");
    }
    save("COMPLETE", { result: "FRESH_SYNTHETIC_ACCOUNT_LOCAL_SESSION_REVOKED" });
    console.log("FRESH_SYNTHETIC_ACCOUNT_LOCAL_SESSION_REVOKED");
  } catch (error) {
    const cleanupAcknowledged = await revoker.cleanupIfUnattempted();
    save("RECONCILIATION_REQUIRED", { cleanupAcknowledged: String(cleanupAcknowledged) });
    throw error;
  } finally {
    closeSync(fd);
  }
}

main().catch((error: unknown) => {
  console.error(
    error instanceof Error && /^[A-Z0-9_]{1,72}$/.test(error.message)
      ? error.message
      : "QA_PREPARATION_FAILED",
  );
  process.exitCode = 1;
});
