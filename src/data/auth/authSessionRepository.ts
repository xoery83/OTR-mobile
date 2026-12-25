import { z } from "zod";
import { contactEmailCacheKey } from "@/domain/auth/accountContactEmail";
import { getAccountGeneration } from "./accountGeneration";
import { noteGuestComposerTarget } from "./guestPublicationHold";
import {
  assertAccountRequestGeneration,
  assertAccountTransitionLease,
  withAccountApplyGate,
  type AccountTransitionLease,
} from "./accountRequestContext";
import {
  createGuestVerificationSession,
  type GuestVerificationBinding,
} from "./guestVerificationSession";
import {
  createGuestPrincipalRepository,
  type LaunchIdentity,
} from "./guestPrincipalRepository";
import {
  identityFromAccessToken,
  type AccountIdentity,
  type LocalSession,
} from "@/domain/auth/localSession";

const legacySessionStorageKey = "otr.mobile.session.v1";
const accountIndexStorageKey = "otr.mobile.accounts.v2";
const accountSessionStorageKey = (userId: string) => `otr.mobile.session.v2.${userId}`;

const guestComposerTargetKey = (localId: string) => `otr.mobile.guest-composer-target.v1.${localId}`;
const guestComposerTargetSchema = z.strictObject({
  targetAccountId: z.uuid(),
  operationId: z.uuid(),
  inventorySha256: z.string().regex(/^[a-f0-9]{64}$/),
});

const signInHistorySchema = z.object({
  accountId: z.string().min(1),
  method: z.enum(["apple", "google", "email"]),
  email: z.email().optional(),
});

export type SignInHistoryContext = "ordinary" | "add-account" | { accountId: string };
type SignInHistory = z.infer<typeof signInHistorySchema>;

function signInHistory(index: AccountIndex): SignInHistory[] {
  return Array.isArray(index.signInHistory)
    ? index.signInHistory.flatMap((value) => {
      const parsed = signInHistorySchema.safeParse(value);
      return parsed.success ? [parsed.data] : [];
    })
    : [];
}

type AccountIndex = {
  signInHistory?: SignInHistory[];
  activeUserId: string | null;
  accounts: AccountIdentity[];
};

export type SecureSessionStorage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  deleteItem(key: string): Promise<void>;
};

export type EmptyGuestSessionQualification = {
  assertCurrent(): Promise<void>;
};
export type EmptyGuestSessionPreparation = {
  qualify(lease: AccountTransitionLease): Promise<EmptyGuestSessionQualification>;
  release(): void;
};
export type PrepareLocalGuestTarget = Readonly<{
  accountId: string;
  reserveComposer(inventorySha256: string, qualify?: (operationId: string) => Promise<void>): Promise<{
    operationId: string;
    assertCurrent(): Promise<void>;
  }>;
}>;
export type PreparedSessionInstall = {
  install(lease: AccountTransitionLease, signal?: AbortSignal): Promise<void>;
  release(): void;
  retainSessionOnFailure?: true;
};
export type PrepareEmptyGuestSession = (
  localId: string,
  target: PrepareLocalGuestTarget,
) => Promise<EmptyGuestSessionPreparation>;
export type PublishedGuestSessionPreparation = {
  binding: GuestVerificationBinding;
  qualifyLocalCache(lease: AccountTransitionLease): Promise<void>;
};

export function createAuthRepository(
  storage: SecureSessionStorage,
  createGuestId: () => string = () => {
    throw new Error("Guest creation belongs to the launch boundary.");
  },
  options: {
    prepareEmptyGuest?: PrepareEmptyGuestSession;
    preparePublishedGuest?: (
      localId: string,
      targetAccountId: string,
      signal?: AbortSignal,
    ) => Promise<PublishedGuestSessionPreparation>;
  } = {},
) {
  const launch = createGuestPrincipalRepository(storage, createGuestId);
  async function readIndex(): Promise<AccountIndex> {
    const raw = await storage.getItem(accountIndexStorageKey);
    if (!raw) return { activeUserId: null, accounts: [] };
    try {
      const parsed = JSON.parse(raw) as AccountIndex;
      return Array.isArray(parsed.accounts)
        ? parsed
        : { activeUserId: null, accounts: [] };
    } catch {
      return { activeUserId: null, accounts: [] };
    }
  }

  async function writeIndex(index: AccountIndex) {
    await storage.setItem(
      accountIndexStorageKey,
      JSON.stringify({
        ...index,
        // Provider name suggestions belong only to the private Account Session.
        accounts: index.accounts.map(({ userId, displayName, email }) => ({
          userId,
          displayName,
          email,
        })),
      }),
    );
  }

  async function readPrincipalIndex(): Promise<AccountIndex | null> {
    const raw = await storage.getItem(accountIndexStorageKey);
    if (raw === null) return null;
    try {
      const index = JSON.parse(raw) as Partial<AccountIndex> | null;
      if (!index || !Array.isArray(index.accounts)) throw new Error();
      const ids = index.accounts.map((account) => account?.userId);
      if (
        ids.some((id) => typeof id !== "string" || !id) ||
        new Set(ids).size !== ids.length ||
        (index.activeUserId !== null &&
          (typeof index.activeUserId !== "string" ||
            !index.activeUserId ||
            !ids.includes(index.activeUserId)))
      )
        throw new Error();
      return index as AccountIndex;
    } catch {
      throw new Error("LOCAL_PRINCIPAL_RECOVERY_REQUIRED");
    }
  }

  async function readAccountSession(userId: string): Promise<LocalSession | null> {
    const raw = await storage.getItem(accountSessionStorageKey(userId));
    if (!raw) return null;
    const session = JSON.parse(raw) as LocalSession;
    const claims = identityFromAccessToken(session.accessToken);
    if (session.identity?.userId !== userId || (claims && claims.userId !== userId))
      throw new Error("SESSION_IDENTITY_MISMATCH");
    return session;
  }

  async function storeAccountSession(
    session: LocalSession & { identity: AccountIdentity },
  ) {
    const claims = identityFromAccessToken(session.accessToken);
    if (!session.identity.userId || (claims && claims.userId !== session.identity.userId))
      throw new Error("SESSION_IDENTITY_MISMATCH");
    if (!(await hasCommittedAccount(session.identity.userId)))
      await launch.assertNoGuestAdoption();
    await launch.markPreviouslySignedIn();
    const index = await readIndex();
    const accounts = index.accounts.filter(
      (account) => account.userId !== session.identity.userId,
    );
    accounts.push(session.identity);
    await storage.setItem(
      accountSessionStorageKey(session.identity.userId),
      JSON.stringify(session),
    );
    await writeIndex({
      ...index,
      activeUserId: session.identity.userId,
      accounts,
    });
    await storage.deleteItem(legacySessionStorageKey);
  }

  async function hasCommittedAccount(userId: string) {
    const index = await readPrincipalIndex();
    return (
      index?.activeUserId === userId &&
      (await readAccountSession(userId))?.identity?.userId === userId
    );
  }

  const repository = {
    // Diagnostics may observe only an already adopted active v2 session.
    // Startup/auth owns legacy adoption; this boundary never installs or deletes.
    async readAdoptedLocalSession(): Promise<LocalSession | null> {
      const index = await readIndex();
      if (index.activeUserId) {
        const session = await readAccountSession(index.activeUserId);
        if (!session) throw new Error("SESSION_NOT_ADOPTED");
        return session;
      }
      if (await storage.getItem(legacySessionStorageKey))
        throw new Error("SESSION_NOT_ADOPTED");
      return null;
    },

    async readLocalSession(): Promise<LocalSession | null> {
      const index = await readIndex();
      if (index.activeUserId) {
        const session = await readAccountSession(index.activeUserId);
        if (!session) throw new Error("SESSION_NOT_ADOPTED");
        return session;
      }

      const raw = await storage.getItem(legacySessionStorageKey);
      if (!raw) return null;
      const legacy = JSON.parse(raw) as LocalSession;
      const identity = legacy.identity ?? identityFromAccessToken(legacy.accessToken);
      if (identity) {
        const adopted = { ...legacy, identity };
        await storeAccountSession(adopted);
        return adopted;
      }
      return legacy;
    },

    async writeLocalSession(session: LocalSession) {
      if (session.identity)
        return storeAccountSession({ ...session, identity: session.identity });
      await launch.assertNoGuestAdoption();
      await storage.setItem(legacySessionStorageKey, JSON.stringify(session));
    },

    async clearLocalSession(options?: { rememberVerifiedMethod: true }) {
      const index = await readIndex();
      if (index.activeUserId || (await storage.getItem(legacySessionStorageKey)))
        await launch.markPreviouslySignedIn();
      if (!index.activeUserId) {
        await storage.deleteItem(legacySessionStorageKey);
        return;
      }
      const history = signInHistory(index);
      // An older or interrupted preference write may have left the committed session
      // as the only evidence of the login method. Preserve only that method on explicit logout.
      const fallback = options?.rememberVerifiedMethod && history.length === 0
        ? signInHistorySchema.safeParse({
            accountId: index.activeUserId,
            method: await readAccountSession(index.activeUserId).then(session => session?.signInMethod, () => undefined),
          })
        : undefined;
      await storage.deleteItem(accountSessionStorageKey(index.activeUserId));
      await storage.deleteItem(contactEmailCacheKey(index.activeUserId)).catch(() => undefined);
      await writeIndex({
        ...index,
        ...(fallback?.success ? { signInHistory: [fallback.data] } : {}),
        activeUserId: null,
        accounts: index.accounts.filter(
          (account) => account.userId !== index.activeUserId,
        ),
      });
    },

    async readSignInHistory(context: SignInHistoryContext) {
      const history = signInHistory(await readIndex());
      const latest = typeof context === "object"
        ? history.find((entry) => entry.accountId === context.accountId)
        : history[0];
      if (!latest) return null;
      return {
        method: latest.method,
        email: latest.method === "email" && context !== "add-account" ? latest.email : undefined,
      };
    },

    async recordSuccessfulSignIn(session: LocalSession, generation: number) {
      const accountId = session.identity?.userId;
      if (!accountId || !session.signInMethod) return;
      const parsed = signInHistorySchema.safeParse({
        accountId,
        method: session.signInMethod,
        email: session.signInMethod === "email" ? session.verifiedEmailOtpAddress : undefined,
      });
      if (!parsed.success) return;
      await withAccountApplyGate(async () => {
        if (generation !== getAccountGeneration() || !(await hasCommittedAccount(accountId))) return;
        const index = await readIndex();
        const history = signInHistory(index);
        const email = parsed.data.method === "email"
          ? parsed.data.email
          : history.find((entry) => entry.accountId === accountId)?.email;
        await writeIndex({
          ...index,
          signInHistory: [
            { ...parsed.data, email },
            ...history.filter((entry) => entry.accountId !== accountId),
          ],
        });
      });
    },

    async listAccounts() {
      const index = await readIndex();
      return index.accounts.map(({ userId, displayName, email }) => ({
        userId,
        displayName,
        email,
        active: userId === index.activeUserId,
      }));
    },

    async selectAccount(userId: string) {
      await launch.assertNoGuestAdoption();
      const [index, session] = await Promise.all([
        readIndex(),
        readAccountSession(userId),
      ]);
      if (!session || !index.accounts.some((account) => account.userId === userId))
        return false;
      await writeIndex({ ...index, activeUserId: userId });
      return true;
    },

    async removeAccount(userId: string) {
      const index = await readIndex();
      if (index.activeUserId === userId) throw Error("ACTIVE_ACCOUNT_REMOVAL_REQUIRES_SIGN_OUT");
      await storage.deleteItem(accountSessionStorageKey(userId));
      await storage.deleteItem(contactEmailCacheKey(userId)).catch(() => undefined);
      await writeIndex({
        ...index,
        signInHistory: signInHistory(index).filter((entry) => entry.accountId !== userId),
        accounts: index.accounts.filter((account) => account.userId !== userId),
      });
    },
  };
  const guestVerification = createGuestVerificationSession({
    storage,
    accountSessionKey: accountSessionStorageKey,
    async assertGuest(localId) {
      const index = await readPrincipalIndex();
      const legacy = await storage.getItem(legacySessionStorageKey);
      const principal = await launch.readStoredIdentity();
      if (
        index !== null ||
        legacy !== null ||
        principal?.kind !== "GUEST" ||
        principal.localId !== localId
      )
        throw Error("GUEST_LOCAL_SCOPE_REQUIRED");
    },
  });
  async function readComposerTarget(localId: string) {
    const target = await storage.getItem(guestComposerTargetKey(localId));
    if (target !== null) noteGuestComposerTarget(localId);
    return target;
  }
  return {
    ...repository,
    async readCommittedLocalPrincipal(): Promise<LaunchIdentity | null> {
      const index = await readPrincipalIndex();
      const session = index?.activeUserId
        ? await readAccountSession(index.activeUserId)
        : null;
      if (index?.activeUserId && !session) throw new Error("SESSION_NOT_ADOPTED");
      if (session?.identity?.userId)
        return { kind: "ACCOUNT", accountId: session.identity.userId };
      if (session) throw new Error("LOCAL_PRINCIPAL_RECOVERY_REQUIRED");
      if ((await storage.getItem(legacySessionStorageKey)) !== null)
        throw new Error("SESSION_NOT_ADOPTED");
      const stored = await launch.readStoredIdentity();
      if (stored?.kind === "GUEST") {
        if (index) throw new Error("LOCAL_PRINCIPAL_RECOVERY_REQUIRED");
        await readComposerTarget(stored.localId);
      }
      return stored ?? (index ? { kind: "SIGNED_OUT" } : null);
    },
    guestVerification,
    // Preparation opens the canonical Guest workspace before the transition gate.
    // Only the owning private-inventory reader may qualify installation under that gate.
    async prepareSessionInstall(session: LocalSession, signal?: AbortSignal) {
      if (signal?.aborted) throw Error("AUTH_ACTIVATION_CANCELED");
      const generation = getAccountGeneration();
      const candidate = JSON.parse(JSON.stringify(session)) as LocalSession;
      const principal = await launch.readStoredIdentity();
      if (
        principal?.kind !== "GUEST" ||
        (candidate.identity && (await hasCommittedAccount(candidate.identity.userId)))
      )
        return {
          install: async (_lease: AccountTransitionLease, signal?: AbortSignal) => {
            if (signal?.aborted) throw Error("AUTH_ACTIVATION_CANCELED");
            await repository.writeLocalSession(candidate);
            if (signal?.aborted) throw Error("AUTH_ACTIVATION_CANCELED");
          },
          release() {},
        };
      if (!candidate.identity) throw Error("GUEST_ADOPTION_PREFLIGHT_REQUIRED");
      const localId = principal.localId;
      const composerKey = guestComposerTargetKey(localId);
      const originalComposerTarget = await readComposerTarget(localId);
      if (originalComposerTarget !== null &&
          guestComposerTargetSchema.parse(JSON.parse(originalComposerTarget)).targetAccountId !== candidate.identity.userId)
        throw Error("GUEST_ADOPTION_LOCAL_TARGET_MISMATCH");
      if (
        (await storage.getItem(`otr.mobile.guest-verification.v1.${localId}`)) !== null
      ) {
        if (originalComposerTarget !== null)
          throw Error("GUEST_ADOPTION_LOCAL_RECOVERY_REQUIRED");
        if (!options.preparePublishedGuest)
          throw Error("GUEST_ADOPTION_PREFLIGHT_REQUIRED");
        const prepared = await options.preparePublishedGuest(
          localId,
          candidate.identity.userId,
          signal,
        );
        if (signal?.aborted) throw Error("AUTH_ACTIVATION_CANCELED");
        const binding = { ...prepared.binding };
        if (
          binding.sourceGuestLocalId !== localId ||
          binding.targetAccountId !== candidate.identity.userId
        )
          throw Error("GUEST_ADOPTION_TARGET_MISMATCH");
        return {
          retainSessionOnFailure: true as const,
          release() {},
          async install(lease: AccountTransitionLease, signal?: AbortSignal) {
            const check = () => {
              assertAccountTransitionLease(lease);
              if (signal?.aborted) throw Error("AUTH_ACTIVATION_CANCELED");
            };
            check();
            await prepared.qualifyLocalCache(lease);
            check();
            const verified = await guestVerification.readForTransition(binding, lease);
            if (verified.status !== "SESSION" || !verified.session.identity)
              throw Error("GUEST_ADOPTION_VERIFICATION_REQUIRED");
            check();
            // Promote the existing canonical slot; no Token/Keychain copy or source release.
            await writeIndex({
              activeUserId: binding.targetAccountId,
              accounts: [verified.session.identity],
            });
            await launch.markPreviouslySignedIn();
          },
        };
      }
      if (!options.prepareEmptyGuest) throw Error("GUEST_ADOPTION_PREFLIGHT_REQUIRED");
      const identity = candidate.identity;
      const claims = identityFromAccessToken(candidate.accessToken);
      if (!identity.userId || (claims && claims.userId !== identity.userId))
        throw Error("SESSION_IDENTITY_MISMATCH");
      const sessionKey = accountSessionStorageKey(identity.userId);
      const assertUncommittedGuest = async () => {
        const current = await launch.readStoredIdentity();
        if (current?.kind !== "GUEST" || current.localId !== localId ||
            (await storage.getItem(accountIndexStorageKey)) !== null ||
            (await storage.getItem(legacySessionStorageKey)) !== null ||
            (await storage.getItem(`otr.mobile.guest-verification.v1.${localId}`)) !== null)
          throw Error("GUEST_ADOPTION_PREFLIGHT_REQUIRED");
      };
      let composerReservation: string | null = null;
      const prepared = await options.prepareEmptyGuest(localId, {
        accountId: identity.userId,
        reserveComposer(inventorySha256, qualify) {
          return withAccountApplyGate(async () => {
            if (signal?.aborted) throw Error("AUTH_ACTIVATION_CANCELED");
            assertAccountRequestGeneration({ accountId: localId, generation });
            await assertUncommittedGuest();
            assertAccountRequestGeneration({ accountId: localId, generation });
            const raw = await readComposerTarget(localId);
            const pin = raw === null ? guestComposerTargetSchema.parse({
              targetAccountId: identity.userId, operationId: createGuestId(), inventorySha256,
            }) : guestComposerTargetSchema.parse(JSON.parse(raw));
            if (pin.targetAccountId !== identity.userId)
              throw Error("GUEST_ADOPTION_LOCAL_TARGET_MISMATCH");
            if (pin.inventorySha256 !== inventorySha256)
              throw Error("GUEST_ADOPTION_LOCAL_RECOVERY_REQUIRED");
            if (qualify) {
              await qualify(pin.operationId);
              if (signal?.aborted) throw Error("AUTH_ACTIVATION_CANCELED");
              await assertUncommittedGuest();
              assertAccountRequestGeneration({ accountId: localId, generation });
            }
            const expected = raw ?? JSON.stringify(pin);
            if (raw === null) {
              if ((await storage.getItem(sessionKey)) !== null)
                throw Error("GUEST_ADOPTION_PREFLIGHT_REQUIRED");
              assertAccountRequestGeneration({ accountId: localId, generation });
              async function readWrittenTarget() {
                try {
                  return await readComposerTarget(localId);
                } catch (error) {
                  // An unreadable outcome may have committed the target.
                  noteGuestComposerTarget(localId);
                  throw error;
                }
              }
              try {
                await storage.setItem(composerKey, expected);
              } catch (error) {
                try { await readWrittenTarget(); }
                catch { /* The readback already kept the uncertain source frozen. */ }
                throw error;
              }
              if (await readWrittenTarget() !== expected)
                throw Error("GUEST_ADOPTION_LOCAL_RECOVERY_REQUIRED");
            }
            async function assertCurrent() {
              if (signal?.aborted) throw Error("AUTH_ACTIVATION_CANCELED");
              await assertUncommittedGuest();
              if ((await storage.getItem(composerKey)) !== expected)
                throw Error("GUEST_ADOPTION_LOCAL_RECOVERY_REQUIRED");
            }
            await assertCurrent();
            composerReservation = expected;
            return { operationId: pin.operationId, assertCurrent };
          });
        },
      }).catch((error: unknown) => {
        if (originalComposerTarget !== null && error instanceof Error &&
            error.message === "GUEST_ADOPTION_PREFLIGHT_REQUIRED")
          throw Error("GUEST_ADOPTION_LOCAL_RECOVERY_REQUIRED");
        throw error;
      });
      if (originalComposerTarget !== null && composerReservation === null) {
        prepared.release();
        throw Error("GUEST_ADOPTION_LOCAL_RECOVERY_REQUIRED");
      }
      return {
        // A committed Guest-origin index cannot be rolled back by deleting its credential.
        retainSessionOnFailure: true as const,
        release: () => prepared.release(),
        install: async (lease: AccountTransitionLease, signal?: AbortSignal) => {
          const assertNotCanceled = () => {
            if (signal?.aborted) throw Error("AUTH_ACTIVATION_CANCELED");
          };
          assertNotCanceled();
          const assertGuest = async () => {
            assertAccountTransitionLease(lease);
            await assertUncommittedGuest();
            if ((await storage.getItem(composerKey)) !== composerReservation)
              throw Error("GUEST_ADOPTION_LOCAL_RECOVERY_REQUIRED");
            assertAccountTransitionLease(lease);
          };
          await assertGuest();
          const existing = await storage.getItem(sessionKey);
          if (existing !== null && (composerReservation === null ||
              (JSON.parse(existing) as LocalSession).identity?.userId !== identity.userId))
            throw Error("GUEST_ADOPTION_PREFLIGHT_REQUIRED");
          assertNotCanceled();
          const qualified = await prepared.qualify(lease);
          assertNotCanceled();
          const sessionText = JSON.stringify(candidate);
          try {
            await assertGuest();
            await qualified.assertCurrent();
            assertNotCanceled();
            await storage.setItem(sessionKey, sessionText);
            await assertGuest();
            await qualified.assertCurrent();
            assertAccountTransitionLease(lease);
            assertNotCanceled();
            // This index is the visibility commit. The original Guest DB/files remain intact.
            await writeIndex({
              activeUserId: identity.userId,
              accounts: [identity],
            });
            await launch.markPreviouslySignedIn();
          } catch (error) {
            // Readback must independently prove no index commit and the original
            // Guest before deleting only our exact fresh credential. Unreadable or
            // committed outcomes remain for existing transition recovery.
            try {
              await assertGuest();
              if ((await storage.getItem(sessionKey)) === sessionText)
                await storage.deleteItem(sessionKey);
            } catch {
              /* UNKNOWN: retain credentials, never widen cleanup. */
            }
            throw error;
          }
        },
      };
    },
    async readLocalAuthSnapshot() {
      const session = await repository.readLocalSession();
      const principal = await launch.readLaunchIdentity(session);
      if (principal.kind === "GUEST") await readComposerTarget(principal.localId);
      return { session, principal };
    },
  };
}
