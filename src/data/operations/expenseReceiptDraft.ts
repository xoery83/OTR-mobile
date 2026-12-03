import type { NewExpenseItemSource } from "../repositories/deferredExpenseItemRelation";
import { requireActiveUserId } from "@/data/auth/authRepository";
import {
  createTemporaryReceiptDraft,
  deleteTemporaryReceiptDraft,
  listRecoverableReceiptDrafts,
  prepareReceiptDraft,
  recordTemporaryReceiptDraft,
  updateTemporaryReceiptDraftRecord,
  type TemporaryReceiptDraft,
} from "@/data/files/receiptFileStore";
import { getDefaultLedgerExpenseRepository } from "@/data/repositories/defaultLedgerExpenseRepository";
import { getDefaultLedgerReceiptRepository } from "@/data/repositories/defaultLedgerReceiptRepository";
import type { LedgerExpenseCommand } from "@/data/repositories/ledgerExpenseRepository";
import { createLocalId } from "@/domain/localId";
import { assertExpenseAttachmentDrafts } from "@/domain/ledger/attachments";
import type { PreparedExpenseReceipt } from "@/data/repositories/ledgerReceiptRepository";

export async function selectExpenseReceiptDraft(
  sourceUri: string,
  mimeType: string,
  existingExpenseId?: string,
  existingCount = 0,
  originalFilename?: string | null,
  journeyId?: string,
  scan?: { sessionId: string; order: number },
) {
  if (existingExpenseId) throw new Error("Receipt drafts are only for New Expense.");
  assertExpenseAttachmentDrafts(
    Array.from({ length: existingCount + 1 }, (_, i) => String(i)),
  );
  const draft = await createTemporaryReceiptDraft({
    id: createLocalId("receipt-draft"),
    ownerUserId: await requireActiveUserId(),
    sourceUri,
    mimeType,
    originalFilename,
  });
  const selected = {
    ...draft,
    journeyId,
    scanSessionId: scan?.sessionId,
    scanOrder: scan?.order,
  };
  if (journeyId) recordTemporaryReceiptDraft(selected);
  return selected;
}

export async function selectExpenseReceiptDraftBatch(
  sources: readonly { uri: string; mimeType: string; name?: string | null }[],
  existingCount: number,
  journeyId: string | undefined,
): Promise<{ drafts: TemporaryReceiptDraft[]; error: Error | null }> {
  assertExpenseAttachmentDrafts(
    Array.from({ length: existingCount + sources.length }, (_, i) => String(i)),
  );
  const drafts: TemporaryReceiptDraft[] = [];
  for (const source of sources) {
    try {
      drafts.push(
        await selectExpenseReceiptDraft(
          source.uri,
          source.mimeType,
          undefined,
          existingCount + drafts.length,
          source.name,
          journeyId,
        ),
      );
    } catch (cause) {
      return {
        drafts,
        error:
          cause instanceof Error ? cause : new Error("Attachment could not be imported."),
      };
    }
  }
  return { drafts, error: null };
}

export async function restoreExpenseReceiptDrafts(journeyId: string) {
  const drafts = await listRecoverableReceiptDrafts(
    await requireActiveUserId(),
    journeyId,
  );
  const receipts = await getDefaultLedgerReceiptRepository();
  const pending: TemporaryReceiptDraft[] = [];
  for (const draft of drafts) {
    if (!(await receipts.getReceipt(draft.id))) pending.push(draft);
  }
  return pending.slice(0, 3);
}

export function discardExpenseReceiptDraft(draft: TemporaryReceiptDraft) {
  deleteTemporaryReceiptDraft(draft);
}

export function transferConfirmedReceiptDrafts(drafts: readonly TemporaryReceiptDraft[]) {
  const transferred: TemporaryReceiptDraft[] = [];
  try {
    for (const draft of drafts) {
      const ordinary = { ...draft, scanSessionId: undefined, scanOrder: undefined };
      updateTemporaryReceiptDraftRecord(ordinary);
      transferred.push(ordinary);
    }
  } catch (cause) {
    for (
      let index = Math.min(transferred.length, drafts.length - 1);
      index >= 0;
      index--
    ) {
      try {
        updateTemporaryReceiptDraftRecord(drafts[index]);
      } catch {
        /* verified files remain recoverable even if metadata rollback fails */
      }
    }
    throw cause;
  }
  return transferred;
}

export async function saveExpenseWithReceiptDraft(
  command: LedgerExpenseCommand,
  drafts: readonly TemporaryReceiptDraft[],
  expenseDraftId?: string,
  sourceItem?: NewExpenseItemSource,
) {
  assertExpenseAttachmentDrafts(drafts.map((draft) => draft.id));
  const activeUserId = drafts.length ? await requireActiveUserId() : null;
  if (drafts.length && drafts.some((draft) => draft.ownerUserId !== activeUserId))
    throw new Error("Receipt draft belongs to another account.");
  const prepared: PreparedExpenseReceipt[] = [];
  for (const draft of drafts) prepared.push(await prepareReceiptDraft(draft));
  const repository = await getDefaultLedgerExpenseRepository();
  const saved = sourceItem
    ? await repository.createExpense(command, prepared, expenseDraftId, sourceItem)
    : await repository.createExpense(command, prepared, expenseDraftId);
  for (const draft of drafts) {
    try {
      deleteTemporaryReceiptDraft(draft);
    } catch {
      // The durable copy and SQLite intent are committed; retain this duplicate candidate.
    }
  }
  return saved;
}

export async function saveExpenseEditWithReceiptDrafts(
  existing: { id: string; revision: number },
  command: LedgerExpenseCommand,
  drafts: readonly TemporaryReceiptDraft[],
  removedIds: readonly string[],
  expectedIds: readonly string[],
) {
  const activeUserId = await requireActiveUserId();
  if (drafts.some((draft) => draft.ownerUserId !== activeUserId))
    throw new Error("Receipt draft belongs to another account.");
  const prepared: PreparedExpenseReceipt[] = [];
  for (const draft of drafts) prepared.push(await prepareReceiptDraft(draft));
  const saved = await (
    await getDefaultLedgerExpenseRepository()
  ).updateExpense(existing.id, command, "Edited Expense.", {
    added: prepared,
    removedIds,
    expectedIds,
    expectedRevision: existing.revision,
  });
  for (const draft of drafts) {
    try {
      deleteTemporaryReceiptDraft(draft);
    } catch {
      /* committed durable copy remains authoritative */
    }
  }
  return saved;
}
