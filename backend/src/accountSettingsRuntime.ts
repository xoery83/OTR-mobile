import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { z } from "zod";
import { createAccountContactEmailAuthority } from "./accountContactEmailAuthority";
import { createAccountContactEmailPgStore } from "./accountContactEmailPg";
import { createAccountContactEmailResendSender } from "./accountContactEmailResend";
import { PrivateAccountProfileError } from "./privateAccountProfile";
import { createPrivateAccountProfilePort } from "./privateAccountProfileSupabase";
import { createResendEmailTransport } from "./resendEmailTransport";
import { createAccountContactEmailPgConnection } from "./tripCoreV2PgConnection";

const devUrl = "https://tuqigdxrvrerfewsxqgm.supabase.co";
const path = "/run/otr/account-settings-runtime.json";
const configSchema = z.strictObject({
  expiresAt: z.iso.datetime({ offset: true }).optional(),
  contactEmailAccess: z.literal("beta").optional(),
  accountIds: z.array(z.uuid()).min(1).max(64).optional(),
  privateProfile: z.boolean().default(false),
  contactEmail: z.strictObject({
    password: z.string().min(1).max(4096),
    ca: z.string().min(1).max(16384),
    resendKey: z.string().min(1).max(512),
    from: z.string().trim().min(1).max(254),
    verifierKeyHex: z.string().regex(/^[a-fA-F0-9]{64}$/),
  }).optional(),
}).refine((config) => {
  if (config.contactEmailAccess === "beta" && !config.contactEmail) return false;
  if (config.privateProfile || config.contactEmailAccess !== "beta")
    return !!config.expiresAt && (config.privateProfile || !!config.contactEmail);
  return true;
});

export async function loadDevAccountSettingsRuntime(env: Record<string, string | undefined>) {
  if (env.OTR_DEV_BACKEND_NETWORK_MODE !== "host" || env.OTR_DEV_SUPABASE_URL !== devUrl)
    return undefined;

  let file;
  try {
    file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw Error("ACCOUNT_SETTINGS_RUNTIME_UNAVAILABLE");
  }

  let config: z.infer<typeof configSchema>;
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.uid !== 0 || stat.gid !== 999 ||
        (stat.mode & 0o777) !== 0o440 || stat.nlink !== 1 || stat.size > 32768)
      throw Error();
    const body = await file.readFile("utf8");
    if (Buffer.byteLength(body) > 32768) throw Error();
    config = configSchema.parse(JSON.parse(body));
  } catch {
    throw Error("ACCOUNT_SETTINGS_RUNTIME_UNAVAILABLE");
  } finally {
    await file.close();
  }

  const betaContactEmail = config.contactEmailAccess === "beta";
  const expiresAt = config.expiresAt ? Date.parse(config.expiresAt) : 0;
  const lifetime = expiresAt - Date.now();
  if (lifetime > 86_400_000 || (!betaContactEmail && lifetime <= 0))
    throw Error("ACCOUNT_SETTINGS_RUNTIME_UNAVAILABLE");
  const allowedAccounts = config.accountIds && new Set(config.accountIds);
  let closed = false;
  const checkScope = (accountId: string, beta = false) => {
    if (closed || (!beta && Date.now() >= expiresAt))
      throw new PrivateAccountProfileError(503, "ACCOUNT_SETTINGS_CLOSED");
    if (!beta && allowedAccounts && !allowedAccounts.has(accountId))
      throw new PrivateAccountProfileError(403, "ACCOUNT_SETTINGS_FORBIDDEN");
  };

  const profile = config.privateProfile
    ? createPrivateAccountProfilePort({
        url: devUrl,
        publishableKey: env.OTR_DEV_SUPABASE_PUBLISHABLE_KEY ?? "",
      })
    : undefined;
  const contactConfig = config.contactEmail;
  const connection = contactConfig && createAccountContactEmailPgConnection({
    host: "db.tuqigdxrvrerfewsxqgm.supabase.co",
    port: 5432,
    database: "postgres",
    password: contactConfig.password,
    ca: contactConfig.ca,
  });
  const contact = contactConfig && connection && createAccountContactEmailAuthority({
    store: createAccountContactEmailPgStore(connection),
    sender: createAccountContactEmailResendSender(createResendEmailTransport({
      apiKey: contactConfig.resendKey,
      from: contactConfig.from,
    })),
    verifierKey: Buffer.from(contactConfig.verifierKeyHex, "hex"),
  });

  async function close() {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    await connection?.close();
  }
  const timer = betaContactEmail ? undefined : setTimeout(() => {
    void close().catch(() => console.info("ACCOUNT_SETTINGS_RUNTIME_CLOSE_FAILED"));
  }, lifetime);
  timer?.unref();

  return {
    ...(profile && {
      privateAccountProfilePort: {
        async read(...args: Parameters<typeof profile.read>) {
          checkScope(args[0].accountId);
          return profile.read(...args);
        },
        async save(...args: Parameters<typeof profile.save>) {
          checkScope(args[0].accountId);
          return profile.save(...args);
        },
        async receipt(...args: Parameters<typeof profile.receipt>) {
          checkScope(args[0].accountId);
          return profile.receipt(...args);
        },
      },
    }),
    ...(contact && {
      accountContactEmailPort: {
        async read(...args: Parameters<typeof contact.read>) {
          checkScope(args[0].id, betaContactEmail);
          return contact.read(...args);
        },
        async execute(...args: Parameters<typeof contact.execute>) {
          checkScope(args[0].id, betaContactEmail);
          return contact.execute(...args);
        },
        async recover(...args: Parameters<typeof contact.recover>) {
          checkScope(args[0].id, betaContactEmail);
          return contact.recover(...args);
        },
      },
    }),
    close,
  };
}
