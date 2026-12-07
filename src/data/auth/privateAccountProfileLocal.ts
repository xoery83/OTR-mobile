import type * as SQLite from "expo-sqlite";
import { z } from "zod";
import { coreUuid } from "@/domain/trip/tripCoreV2";
import {
  privateProfileChanges,
  privateProfileDraft,
  privateProfileNameDraftSchema,
  type PrivateProfileNameDraft,
} from "@/domain/auth/privateAccountProfile";
import {
  privateAccountProfileMutationBytes,
  privateAccountProfileMutationSchema,
  privateAccountProfileSnapshotSchema,
  type PrivateAccountProfileSnapshot,
} from "@/data/api/privateAccountProfileContracts";
import {
  assertAccountRequestContext,
  withAccountApplyGate,
  type AccountScope,
} from "./accountRequestContext";

const pendingProfileOperationSchema = z.strictObject({
  mutation: privateAccountProfileMutationSchema,
  phase: z.enum(["STAGED", "DISPATCHED", "CONFLICT"]),
});

export type PendingProfileOperation = z.infer<typeof pendingProfileOperationSchema>;

export type PrivateProfileDatabase = Pick<SQLite.SQLiteDatabase,
  "getFirstAsync" | "runAsync" | "withTransactionAsync">;
export type PrivateProfileLocalState = Readonly<{
  accountId: string;
  accepted: PrivateAccountProfileSnapshot | null;
  draft: PrivateProfileNameDraft;
  pending?: PendingProfileOperation;
}>;
type Row = {
  accepted_snapshot_json: string | null;
  draft_json: string;
  pending_operation_json?: string | null;
};

// Only a private draft under the original Guest principal is valid in a Guest database.
export async function readGuestPrivateProfile(
  database: Pick<PrivateProfileDatabase, "getFirstAsync">,
  localId: string,
) {
  const hasPendingColumn = await database.getFirstAsync(
    "SELECT 1 FROM pragma_table_info('account_private_profile_local') WHERE name='pending_operation_json'",
  );
  const pendingCheck = hasPendingColumn ? " OR pending_operation_json IS NOT NULL" : "";
  if (await database.getFirstAsync(
    `SELECT 1 FROM account_private_profile_local
     WHERE account_id<>? OR accepted_snapshot_json IS NOT NULL${pendingCheck} LIMIT 1`,
    localId,
  )) throw Error("GUEST_PRIVATE_PROFILE_SCOPE");
  const row = await database.getFirstAsync<{ draft_json: string }>(
    "SELECT draft_json FROM account_private_profile_local WHERE account_id=?",
    localId,
  );
  return row ? privateProfileNameDraftSchema.parse(JSON.parse(row.draft_json)) : null;
}

// The caller holds the existing Guest-to-target binding. An existing target draft wins;
// the original Guest row stays intact, including when the target has an accepted profile.
export async function seedAdoptedPrivateProfile(
  database: PrivateProfileDatabase,
  targetAccountId: string,
  draft: PrivateProfileNameDraft,
  assertCurrent: () => Promise<void>,
) {
  const accountId = coreUuid.parse(targetAccountId);
  await withAccountApplyGate(() => database.withTransactionAsync(async () => {
    await assertCurrent();
    await database.runAsync(
      `INSERT INTO account_private_profile_local(account_id,accepted_snapshot_json,draft_json,updated_at)
       VALUES(?,NULL,?,?) ON CONFLICT(account_id) DO NOTHING`,
      accountId, JSON.stringify(draft), new Date().toISOString(),
    );
    if (!await database.getFirstAsync("SELECT 1 FROM account_private_profile_local WHERE account_id=?", accountId))
      throw Error("PRIVATE_PROFILE_LOCAL_UNAVAILABLE");
    await assertCurrent();
  }));
}

// A local draft is not a server receipt. The enclosing Account repository owns this data source.
export function createPrivateProfileLocalStore(
  database: PrivateProfileDatabase,
  account: () => Promise<string>,
  now: () => string = () => new Date().toISOString(),
  assertWritable?: () => Promise<unknown>,
  operationStorage = false,
) {
  async function scoped<T>(input: AccountScope, work: (scope: AccountScope) => Promise<T>) {
    const scope = Object.freeze({ ...input });
    coreUuid.parse(scope.accountId);
    const result = await withAccountApplyGate(async () => {
      await assertAccountRequestContext(scope, account);
      let result!: T;
      await database.withTransactionAsync(async () => {
        await assertAccountRequestContext(scope, account);
        result = await work(scope);
        await assertAccountRequestContext(scope, account);
      });
      return result;
    });
    await assertAccountRequestContext(scope, account);
    return result;
  }
  async function read(scope: AccountScope): Promise<PrivateProfileLocalState | null> {
    const row = await database.getFirstAsync<Row>(
      operationStorage
        ? "SELECT accepted_snapshot_json,draft_json,pending_operation_json FROM account_private_profile_local WHERE account_id=?"
        : "SELECT accepted_snapshot_json,draft_json FROM account_private_profile_local WHERE account_id=?",
      scope.accountId,
    );
    if (!row) return null;
    try {
      const accepted = row.accepted_snapshot_json === null ? null
        : privateAccountProfileSnapshotSchema.parse(JSON.parse(row.accepted_snapshot_json));
      if (accepted && accepted.accountId !== scope.accountId) throw Error();
      return { accountId: scope.accountId, accepted,
        draft: privateProfileNameDraftSchema.parse(JSON.parse(row.draft_json)),
        ...(row.pending_operation_json == null ? {} : {
          pending: pendingProfileOperationSchema.parse(JSON.parse(row.pending_operation_json)),
        }),
      };
    } catch { throw Error("PRIVATE_PROFILE_LOCAL_INVALID"); }
  }
  async function write(value: PrivateProfileLocalState) {
    await database.runAsync(
      `INSERT INTO account_private_profile_local(account_id,accepted_snapshot_json,draft_json,updated_at)
       VALUES(?,?,?,?) ON CONFLICT(account_id) DO UPDATE SET
       accepted_snapshot_json=excluded.accepted_snapshot_json,draft_json=excluded.draft_json,updated_at=excluded.updated_at`,
      value.accountId, value.accepted === null ? null : JSON.stringify(value.accepted),
      JSON.stringify(value.draft), now(),
    );
    if (operationStorage)
      await database.runAsync(
        "UPDATE account_private_profile_local SET pending_operation_json=? WHERE account_id=?",
        value.pending ? JSON.stringify(value.pending) : null, value.accountId,
      );
  }
  function requireOperationStorage() {
    if (!operationStorage) throw Error("PRIVATE_PROFILE_SYNC_CLOSED");
  }

  function changesFrom(accepted: PrivateAccountProfileSnapshot | null, draft: PrivateProfileNameDraft) {
    const fields = accepted?.fields ?? {};
    const changes = privateProfileChanges(fields, draft);
    if (draft.globalAkaDraft !== undefined &&
        JSON.stringify(draft.globalAkaDraft) !== JSON.stringify(fields.globalAka ?? []))
      changes.globalAka = draft.globalAkaDraft;
    return changes;
  }

  return {
    read(input: AccountScope) { return scoped(input, read); },
    saveDraft(input: AccountScope, value: PrivateProfileNameDraft) {
      const draft = privateProfileNameDraftSchema.parse(value);
      return scoped(input, async (scope) => {
        await assertWritable?.();
        const prior = await read(scope);
        const result = { ...prior, accountId: scope.accountId, accepted: prior?.accepted ?? null, draft };
        await write(result);
        return result;
      });
    },
    stageSave(input: AccountScope, value: PrivateProfileNameDraft, operationId: string) {
      requireOperationStorage();
      const draft = privateProfileNameDraftSchema.parse(value);
      return scoped(input, async (scope) => {
        const prior = await read(scope);
        const accepted = prior?.accepted ?? null;
        const changes = changesFrom(accepted, draft);
        const pending = prior?.pending ?? (Object.keys(changes).length ? {
          phase: "STAGED" as const,
          mutation: privateAccountProfileMutationSchema.parse({
            operationId, expectedRevision: accepted?.revision ?? 0, changes,
          }),
        } : undefined);
        if (pending && !prior?.pending &&
            new TextEncoder().encode(JSON.stringify(pending.mutation)).byteLength > privateAccountProfileMutationBytes)
          throw Error("PRIVATE_PROFILE_CHANGES_TOO_LARGE");
        const result = { accountId: scope.accountId, accepted, draft, ...(pending ? { pending } : {}) };
        await write(result);
        return result;
      });
    },
    markDispatch(input: AccountScope, operationId: string) {
      requireOperationStorage();
      return scoped(input, async (scope) => {
        const prior = await read(scope);
        if (prior?.pending?.mutation.operationId !== operationId || prior.pending.phase !== "STAGED")
          return false;
        await write({ ...prior, pending: { ...prior.pending, phase: "DISPATCHED" } });
        return true;
      });
    },
    markConflict(input: AccountScope, operationId: string, phase: "STAGED" | "DISPATCHED") {
      requireOperationStorage();
      return scoped(input, async (scope) => {
        const prior = await read(scope);
        if (prior?.pending?.mutation.operationId !== operationId || prior.pending.phase !== phase)
          return;
        await write({ ...prior, pending: { ...prior.pending, phase: "CONFLICT" } });
      });
    },
    confirmReadback(input: AccountScope, operationId: string, value: PrivateAccountProfileSnapshot) {
      requireOperationStorage();
      const accepted = privateAccountProfileSnapshotSchema.parse(value);
      return scoped(input, async (scope) => {
        const prior = await read(scope);
        if (prior?.pending?.mutation.operationId !== operationId || prior.pending.phase !== "DISPATCHED")
          return prior;
        const { mutation } = prior.pending;
        if (accepted.accountId !== scope.accountId || accepted.revision <= mutation.expectedRevision ||
            accepted.revision < (prior.accepted?.revision ?? 0))
          throw Error("PRIVATE_PROFILE_READBACK_MISMATCH");
        const fieldsMatch = Object.entries(mutation.changes).every(([key, value]) =>
          JSON.stringify(accepted.fields[key as keyof typeof accepted.fields]) === JSON.stringify(value));
        if (!fieldsMatch) {
          // A newer remote edit can supersede a proven receipt. Keep the local draft for review.
          if (accepted.revision === mutation.expectedRevision + 1)
            throw Error("PRIVATE_PROFILE_READBACK_MISMATCH");
          const result = { ...prior, pending: { ...prior.pending, phase: "CONFLICT" as const } };
          await write(result);
          return result;
        }
        const result = { accountId: scope.accountId, accepted, draft: prior.draft };
        await write(result);
        return result;
      });
    },
    cacheServer(input: AccountScope, value: PrivateAccountProfileSnapshot) {
      const incoming = privateAccountProfileSnapshotSchema.parse(value);
      return scoped(input, async (scope) => {
        if (incoming.accountId !== scope.accountId) throw Error("PRIVATE_PROFILE_ACCOUNT_MISMATCH");
        const prior = await read(scope);
        if (prior?.accepted && incoming.revision < prior.accepted.revision)
          throw Error("PRIVATE_PROFILE_STALE_SNAPSHOT");
        if (prior?.accepted && incoming.revision === prior.accepted.revision &&
          JSON.stringify(incoming) !== JSON.stringify(prior.accepted))
          throw Error("PRIVATE_PROFILE_SNAPSHOT_CHANGED");
        // Preserve both editor formats and the original CAS base until the user reviews changes.
        if (prior && (prior.pending || Object.keys(changesFrom(prior.accepted, prior.draft)).length))
          return { kind: "DRAFT_PRESERVED" as const, value: prior, incoming };
        const result = { accountId: scope.accountId, accepted: incoming,
          draft: privateProfileDraft(incoming.fields) };
        if (prior?.draft.mode === result.draft.mode) {
          if (result.draft.mode === "UNSPLIT") {
            result.draft = { ...result.draft, familyName: prior.draft.familyName, givenNames: prior.draft.givenNames };
          } else {
            result.draft = { ...result.draft, fullName: prior.draft.fullName };
          }
        }
        await write(result);
        return { kind: "CACHED" as const, value: result };
      });
    },
  };
}
