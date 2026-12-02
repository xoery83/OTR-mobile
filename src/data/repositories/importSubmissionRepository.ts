import { isDevSyncTransport } from "@/data/operations/transportMode";
import { Directory, File, Paths } from "expo-file-system";
import { z } from "zod";
import type { CaptureJobReadModel } from "../../domain/capture/captureSubmission";
import { requireAdoptedUserId } from "../auth/authRepository";
import { getAccountGeneration } from "../auth/accountGeneration";
import {
  assertAccountRequestContext,
  assertAccountRequestGeneration,
  withAccountApplyGate,
  type AccountScope,
} from "../auth/accountRequestContext";
import {
  matchesRetainedUniversalV3Task,
  retainableUniversalV3Task,
  universalV3Candidate,
  universalV3RetainedTask,
  type UniversalV3ExecutionStatus,
} from "../api/universalV3Contracts";

const decision = z.discriminatedUnion("action", [
  z.object({ action: z.literal("NEW") }),
  z.object({
    action: z.literal("LINK"),
    itemId: z.uuid(),
    revision: z.number().int().positive(),
  }),
]);
const submissionFields = {
  accountId: z.uuid(),
  tripId: z.uuid(),
  batchId: z.uuid(),
  confirmBeforeSave: z.boolean(),
  confirmed: z.boolean(),
  analysisOwner: z.literal("LOCAL_FIRST").optional(),
  analysisTask: universalV3RetainedTask.optional(),
  resolutions: z
    .record(
      z.uuid(),
      z.object({
        candidate: universalV3Candidate,
        decision,
        manual: z.boolean().optional(),
      }),
    )
    .default({}),
};
export const importSubmissionSchema = z.discriminatedUnion("version", [
  z.object({ ...submissionFields, version: z.literal(1) }),
  z.object({ ...submissionFields, version: z.literal(2) }),
]);
export type ImportSubmission = z.infer<typeof importSubmissionSchema>;
const submissionScope = z.object({
  accountId: z.uuid(),
  tripId: z.uuid(),
  batchId: z.uuid(),
});
export function importConfirmBeforeSave() {
  return isDevSyncTransport();
}
async function location(model: CaptureJobReadModel) {
  const accountId = await requireAdoptedUserId();
  const tripId = model.batch.context.tripPrior?.id ?? model.assignedTripId;
  if (accountId !== model.batch.accountId || !tripId)
    throw Error("IMPORT_SUBMISSION_SCOPE");
  const scope = submissionScope.parse({
    accountId,
    tripId,
    batchId: model.batch.batchId,
  });
  const directory = new Directory(Paths.document, "import-submissions", scope.accountId);
  return { scope, directory, file: new File(directory, `${scope.batchId}.json`) };
}
export async function readImportSubmission(
  model: CaptureJobReadModel,
): Promise<ImportSubmission | null> {
  const { scope, file } = await location(model);
  const previous = new File(file.uri.replace(/\.json$/, ".previous"));
  if (!file.exists && !previous.exists) return null; // Historical Activity never implies a new Submit.
  return readSubmissionRecord(
    scope,
    [file, previous].filter((candidate) => candidate.exists),
  );
}
function readSubmissionRecord(
  scope: z.infer<typeof submissionScope>,
  candidates: File[],
) {
  if (!candidates.length) return null;
  let record: ImportSubmission | undefined;
  for (const candidate of candidates) {
    try {
      record = importSubmissionSchema.parse(JSON.parse(candidate.textSync()));
      break;
    } catch {
      /* A failed native replacement may retain the previous valid intent. */
    }
  }
  if (!record) throw Error("IMPORT_SUBMISSION_CORRUPT");
  if (
    record.accountId !== scope.accountId ||
    record.tripId !== scope.tripId ||
    record.batchId !== scope.batchId
  )
    throw Error("IMPORT_SUBMISSION_SCOPE");
  return record;
}

// Internal read-only port. Auth owns the frozen Guest/provisional target guard.
export function createScopedImportSubmissionReader(
  owner: Readonly<{
    accountId: string;
    generation: number;
    assertCurrent(): Promise<void>;
  }>,
) {
  const accountId = z.uuid().parse(owner.accountId);
  const generation = z.number().int().nonnegative().parse(owner.generation);
  async function current() {
    await owner.assertCurrent();
    if (owner.accountId !== accountId || owner.generation !== generation)
      throw Error("IMPORT_SUBMISSION_SCOPE");
  }
  function files() {
    // Enumerate accessible parents so an unreadable path cannot masquerade as absence.
    const root = new Directory(Paths.document)
      .list()
      .find((entry) => entry.name === "import-submissions");
    if (!root) return [];
    if (!(root instanceof Directory)) throw Error("IMPORT_SUBMISSION_CORRUPT");
    const directory = root.list().find((entry) => entry.name === accountId);
    if (!directory) return [];
    if (!(directory instanceof Directory)) throw Error("IMPORT_SUBMISSION_CORRUPT");
    return directory.list().map((entry) => {
      if (!(entry instanceof File)) throw Error("IMPORT_SUBMISSION_CORRUPT");
      const match = /^([a-fA-F0-9-]{36})\.(json|previous|pending)$/.exec(entry.name);
      if (!match) throw Error("IMPORT_SUBMISSION_CORRUPT");
      return { file: entry, batchId: z.uuid().parse(match[1]), variant: match[2] };
    });
  }
  return {
    async read(input: {
      tripId: string;
      batchId: string;
    }): Promise<ImportSubmission | null> {
      const scope = submissionScope.parse({ ...input, accountId });
      await current();
      const entries = files();
      const candidates = ["json", "previous"].flatMap((variant) =>
        entries
          .filter((entry) => entry.batchId === scope.batchId && entry.variant === variant)
          .map((entry) => entry.file),
      );
      const record = readSubmissionRecord(scope, candidates);
      await current();
      return record;
    },
    async inventory() {
      await current();
      const entries = files()
        .map(({ file, batchId, variant }) => {
          const record = importSubmissionSchema.parse(JSON.parse(file.textSync()));
          if (record.accountId !== accountId || record.batchId !== batchId)
            throw Error("IMPORT_SUBMISSION_SCOPE");
          return { batchId, variant, record };
        })
        .sort((a, b) =>
          `${a.batchId}.${a.variant}`.localeCompare(`${b.batchId}.${b.variant}`),
        );
      await current();
      return entries;
    },
  };
}
async function createImportSubmission(
  model: CaptureJobReadModel,
  account: AccountScope,
  analysisOwner?: ImportSubmission["analysisOwner"],
) {
  const prior = await readImportSubmission(model);
  assertAccountRequestGeneration(account);
  if (prior) return prior;
  const { scope, directory, file } = await location(model);
  const confirmBeforeSave = importConfirmBeforeSave();
  const record = importSubmissionSchema.parse({
    ...scope,
    version: 2,
    confirmBeforeSave,
    analysisOwner,
    confirmed: !confirmBeforeSave,
  });
  assertAccountRequestGeneration(account);
  directory.create({ idempotent: true, intermediates: true });
  const pending = new File(directory, `${scope.batchId}.pending`);
  try {
    pending.create({ overwrite: true });
    pending.write(JSON.stringify(record));
    pending.move(file, { overwrite: false });
  } catch (error) {
    // A failed first write must not publish an unreadable intent.
    const scratch = new File(directory, `${scope.batchId}.pending`);
    try {
      if (scratch.exists) scratch.delete();
    } catch {
      // Leave uncommitted evidence if storage cannot be accessed.
    }
    throw error;
  }
  return record;
}
async function editImportSubmission(
  model: CaptureJobReadModel,
  edit: (prior: ImportSubmission) => ImportSubmission,
  account: AccountScope,
  observingOriginalTask = false,
) {
  const { file, directory } = await location(model);
  const prior = await readImportSubmission(model);
  if (!prior) throw Error("IMPORT_SUBMISSION_MISSING");
  const priorTaskId = prior.analysisTask?.taskId;
  const priorTaskState = prior.analysisTask?.state;
  const edited = edit(prior);
  if (observingOriginalTask && edited === prior) return prior;
  const next = importSubmissionSchema.parse(edited);
  if (
    next.accountId !== prior.accountId ||
    next.tripId !== prior.tripId ||
    next.batchId !== prior.batchId ||
    next.confirmBeforeSave !== prior.confirmBeforeSave ||
    next.version !== prior.version ||
    next.analysisOwner !== prior.analysisOwner ||
    (!observingOriginalTask && (
      next.analysisTask?.taskId !== priorTaskId ||
      next.analysisTask?.state !== priorTaskState
    )) ||
    (prior.confirmed && !next.confirmed)
  )
    throw Error("IMPORT_SUBMISSION_SCOPE");
  assertAccountRequestGeneration(account);
  // Synchronous native replacement has no await after the generation check.
  const pending = new File(directory, `${prior.batchId}.pending`);
  pending.create({ overwrite: true });
  pending.write(JSON.stringify(next));
  if (file.exists)
    file.copySync(new File(directory, `${prior.batchId}.previous`), { overwrite: true });
  pending.move(file, { overwrite: true });
  return next;
}

let mutation = Promise.resolve();
function queueImportSubmissionMutation(
  model: CaptureJobReadModel,
  change: (account: AccountScope) => Promise<ImportSubmission>,
) {
  const account = Object.freeze({
    accountId: model.batch.accountId,
    generation: getAccountGeneration(),
  });
  const result = mutation.then(() => withAccountApplyGate(async () => {
    await assertAccountRequestContext(account, requireAdoptedUserId);
    return change(account);
  }));
  mutation = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

export function retainImportSubmission(
  model: CaptureJobReadModel,
  analysisOwner?: ImportSubmission["analysisOwner"],
) {
  return queueImportSubmissionMutation(model, (account) => createImportSubmission(model, account, analysisOwner));
}

export function updateImportSubmission(
  model: CaptureJobReadModel,
  edit: (prior: ImportSubmission) => ImportSubmission,
) {
  return queueImportSubmissionMutation(model, (account) => editImportSubmission(model, edit, account));
}

export function retainImportTaskObservation(
  model: CaptureJobReadModel,
  observed: UniversalV3ExecutionStatus,
  assertCurrent: () => void,
) {
  return queueImportSubmissionMutation(model, (account) =>
    editImportSubmission(model, (prior) => {
      assertCurrent();
      if (!matchesRetainedUniversalV3Task(prior.analysisTask, observed))
        throw Error("IMPORT_SUBMISSION_TASK_MISMATCH");
      const analysisTask = retainableUniversalV3Task(observed);
      if (!analysisTask || (analysisTask.taskId === prior.analysisTask?.taskId &&
          analysisTask.state === prior.analysisTask.state)) return prior;
      return { ...prior, analysisTask };
    }, account, true),
  );
}
