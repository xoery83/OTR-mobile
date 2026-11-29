import {
  assertAccountTransitionLease,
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

type AccountIndex = {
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
export type PreparedSessionInstall = {
  install(lease: AccountTransitionLease, signal?: AbortSignal): Promise<void>;
  release(): void;
  retainSessionOnFailure?: true;
};
export type PrepareEmptyGuestSession = (
  localId: string,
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
    await writeIndex({ activeUserId: session.identity.userId, accounts });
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

    async clearLocalSession() {
      const index = await readIndex();
      if (index.activeUserId || (await storage.getItem(legacySessionStorageKey)))
        await launch.markPreviouslySignedIn();
      if (!index.activeUserId) {
        await storage.deleteItem(legacySessionStorageKey);
        return;
      }
      await storage.deleteItem(accountSessionStorageKey(index.activeUserId));
      await writeIndex({
        activeUserId: null,
        accounts: index.accounts.filter(
          (account) => account.userId !== index.activeUserId,
        ),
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
      await storage.deleteItem(accountSessionStorageKey(userId));
      await writeIndex({
        activeUserId: index.activeUserId === userId ? null : index.activeUserId,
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
      if (stored?.kind === "GUEST" && index)
        throw new Error("LOCAL_PRINCIPAL_RECOVERY_REQUIRED");
      return stored ?? (index ? { kind: "SIGNED_OUT" } : null);
    },
    guestVerification,
    // Preparation opens the canonical Guest workspace before the transition gate.
    // Only the owning zero-data reader may qualify installation under that gate.
    async prepareSessionInstall(session: LocalSession, signal?: AbortSignal) {
      if (signal?.aborted) throw Error("AUTH_ACTIVATION_CANCELED");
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
      if (
        (await storage.getItem(`otr.mobile.guest-verification.v1.${localId}`)) !== null
      ) {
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
      const prepared = await options.prepareEmptyGuest(localId);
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
            const current = await launch.readStoredIdentity();
            if (
              current?.kind !== "GUEST" ||
              current.localId !== localId ||
              (await storage.getItem(accountIndexStorageKey)) !== null ||
              (await storage.getItem(legacySessionStorageKey)) !== null ||
              (await storage.getItem(`otr.mobile.guest-verification.v1.${localId}`)) !==
                null
            )
              throw Error("GUEST_ADOPTION_PREFLIGHT_REQUIRED");
            assertAccountTransitionLease(lease);
          };
          await assertGuest();
          const identity = candidate.identity!;
          const claims = identityFromAccessToken(candidate.accessToken);
          if (!identity.userId || (claims && claims.userId !== identity.userId))
            throw Error("SESSION_IDENTITY_MISMATCH");
          if ((await storage.getItem(accountSessionStorageKey(identity.userId))) !== null)
            throw Error("GUEST_ADOPTION_PREFLIGHT_REQUIRED");
          assertNotCanceled();
          const qualified = await prepared.qualify(lease);
          assertNotCanceled();
          const sessionKey = accountSessionStorageKey(identity.userId);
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
            await writeIndex({ activeUserId: identity.userId, accounts: [identity] });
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
      return { session, principal: await launch.readLaunchIdentity(session) };
    },
  };
}
