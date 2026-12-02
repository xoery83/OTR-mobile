import { File, Directory, Paths } from "expo-file-system";
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";
import { z } from "zod";
import { randomUUID } from "expo-crypto";
import { hasActiveGuestInventory } from "../auth/guestLocalWorkspace";
import { assertGuestPublicationNotRequested } from "../auth/guestPublicationHold";
import { canonicalCoreJson, type Json } from "@/domain/trip/tripCoreV2Json";
import {
  assertAccountRequestContext,
  withAccountApplyGate,
  type AccountScope,
} from "../auth/accountRequestContext";
import {
  hasImportOriginal,
  importOriginalUri,
  readImportOriginal,
  retainImportOriginal,
} from "@/data/files/importOriginalFileStore";
import type {
  CaptureDraftOwner,
  CaptureDraftSnapshot,
  CaptureDraftItem,
  CaptureSelection,
} from "@/features/capture/captureStaging";

const ownerSchema = z.object({ accountId: z.uuid(), tripPrior: z.uuid().nullable() });
const originalSchema = z.object({
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  byteCount: z
    .number()
    .int()
    .min(1)
    .max(12 * 1024 * 1024),
});
const itemSchema = z.object({
  stagingId: z.number().int().positive(),
  source: z.enum(["files", "photos", "camera", "magic_input", "clipboard"]),
  text: z
    .string()
    .max(1024 * 1024)
    .optional(),
  name: z.string().max(1024).nullable().optional(),
  typeHint: z.string().max(128).nullable().optional(),
  original: originalSchema.optional(),
});
const draftSchema = z.object({
  version: z.literal(1),
  owner: ownerSchema,
  editorText: z.string().max(1024 * 1024),
  tripTarget: z
    .object({ id: z.uuid(), name: z.string().max(1024) })
    .nullable()
    .optional(),
  items: z.array(itemSchema).max(100),
});

function record(owner: CaptureDraftOwner) {
  ownerSchema.parse(owner);
  const directory = new Directory(Paths.document, "import-drafts", owner.accountId);
  return {
    directory,
    file: new File(directory, `${owner.tripPrior ?? "unassigned"}.json`),
    previous: new File(directory, `${owner.tripPrior ?? "unassigned"}.previous`),
  };
}

function assertDraftWritable(accountId: string) {
  assertGuestPublicationNotRequested(accountId);
  if (hasActiveGuestInventory(accountId)) throw Error("GUEST_INVENTORY_FROZEN");
}
function readPersistedDraft(owner: CaptureDraftOwner) {
  const { file, previous } = record(owner);
  let failure: unknown;
  for (const candidate of [file, previous]) {
    if (!candidate.exists) continue;
    try {
      if (candidate.size > 48 * 1024 * 1024) throw Error("CAPTURE_DRAFT_INVALID");
      const value = draftSchema.parse(JSON.parse(candidate.textSync()));
      if (
        value.owner.accountId !== owner.accountId ||
        value.owner.tripPrior !== owner.tripPrior
      )
        throw Error("CAPTURE_DRAFT_OWNER_MISMATCH");
      return value;
    } catch (error) {
      failure = error;
    }
  }
  if (failure) throw failure;
  return null;
}

const inventorySchema = z.object({
  accountId: z.uuid(),
  generation: z.number().int().nonnegative(),
  files: z.array(
    z.object({
      store: z.enum(["import-drafts", "import-originals"]),
      name: z.string(),
      byteCount: z.number().int().nonnegative(),
      sha256: originalSchema.shape.sha256,
      draft: draftSchema.optional(),
    }),
  ),
  uncovered: z.array(z.string()),
});
export type CaptureDraftInventory = z.infer<typeof inventorySchema>;
export function captureDraftInventoryCheckpoint(input: CaptureDraftInventory) {
  const canonicalText = canonicalCoreJson(
    inventorySchema.parse(input) as unknown as Json,
  );
  const bytes = new TextEncoder().encode(canonicalText);
  return { canonicalText, bytes: bytes.length, sha256: bytesToHex(sha256(bytes)) };
}

// Auth holds all Guest writers frozen; this enumerates real files, never a SQLite roster.
export async function readCaptureDraftInventory(scope: {
  accountId: string;
  generation: number;
  assertCurrent(): Promise<void>;
}): Promise<CaptureDraftInventory> {
  const accountId = z.uuid().parse(scope.accountId);
  const generation = z.number().int().nonnegative().parse(scope.generation);
  const current = async () => {
    await scope.assertCurrent();
    if (scope.accountId !== accountId || scope.generation !== generation)
      throw Error("CAPTURE_DRAFT_ADOPTION_SCOPE");
  };
  await current();
  const result: CaptureDraftInventory = {
    accountId,
    generation,
    files: [],
    uncovered: [],
  };
  const roots = new Directory(Paths.document).list();
  for (const store of ["import-drafts", "import-originals"] as const) {
    const root = roots.find((entry) => entry.name === store);
    if (!root) continue;
    if (!(root instanceof Directory)) throw Error("CAPTURE_DRAFT_INVENTORY_UNAVAILABLE");
    const directory = root.list().find((entry) => entry.name === accountId);
    if (!directory) continue;
    if (!(directory instanceof Directory))
      throw Error("CAPTURE_DRAFT_INVENTORY_UNAVAILABLE");
    for (const file of directory.list().sort((a, b) => a.name.localeCompare(b.name))) {
      const key = `${store}/${file.name}`;
      if (
        !(file instanceof File) ||
        file.size < 1 ||
        file.size > (store === "import-drafts" ? 48 : 12) * 1024 * 1024
      ) {
        result.uncovered.push(key);
        continue;
      }
      const bytes = await file.bytes();
      await current();
      if (bytes.length !== file.size) throw Error("CAPTURE_DRAFT_SOURCE_CHANGED");
      const digest = bytesToHex(sha256(bytes));
      const entry: CaptureDraftInventory["files"][number] = {
        store,
        name: file.name,
        byteCount: bytes.length,
        sha256: digest,
      };
      if (store === "import-originals") {
        if (file.name !== digest) result.uncovered.push(key);
      } else {
        const match = /^(unassigned|[a-fA-F0-9-]{36})\.(json|previous)$/.exec(file.name);
        try {
          if (!match) throw Error("UNSUPPORTED_VARIANT");
          const prior = match[1] === "unassigned" ? null : z.uuid().parse(match[1]);
          const raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
          const value = draftSchema.parse(raw);
          if (canonicalCoreJson(raw as Json) !== canonicalCoreJson(value as unknown as Json))
            throw Error("CAPTURE_DRAFT_UNKNOWN_FIELDS");
          if (
            value.owner.accountId !== accountId ||
            value.owner.tripPrior !== prior ||
            new Set(value.items.map((item) => item.stagingId)).size !==
              value.items.length ||
            value.items.some(
              (item) => item.source === "magic_input" && item.text === undefined,
            )
          )
            throw Error("CAPTURE_DRAFT_INVALID");
          entry.draft = value;
        } catch {
          result.uncovered.push(key);
        }
      }
      result.files.push(entry);
    }
  }
  const originals = result.files.filter((file) => file.store === "import-originals");
  for (const file of result.files)
    for (const item of file.draft?.items ?? []) {
      if (
        item.original &&
        item.source !== "clipboard" &&
        !originals.some(
          (original) =>
            original.name === item.original!.sha256 &&
            original.sha256 === item.original!.sha256 &&
            original.byteCount === item.original!.byteCount,
        )
      )
        result.uncovered.push(`import-originals/${item.original.sha256}`);
    }
  result.files.sort((a, b) =>
    `${a.store}/${a.name}`.localeCompare(`${b.store}/${b.name}`),
  );
  result.uncovered = [...new Set(result.uncovered)].sort();
  await current();
  return result;
}

// The owning Auth caller qualifies this frozen source before and after copying.
// File restoration runs before the Session lease.
export async function adoptCaptureDraftInventory(
  input: CaptureDraftInventory,
  auth: {
    binding: { sourceGuestLocalId: string; targetAccountId: string; adoptionId: string };
    context: AccountScope;
    account(): Promise<string>;
    assertSourceGuest(): Promise<void>;
    assertSourceAuthorized(proof: CaptureDraftInventory): Promise<void>;
    assertTripReadable(tripId: string): Promise<void>;
  },
) {
  const proof = inventorySchema.parse(input);
  const binding = z
    .object({
      sourceGuestLocalId: z.uuid(),
      targetAccountId: z.uuid(),
      adoptionId: z.uuid(),
    })
    .parse(auth.binding);
  const context = Object.freeze({ ...auth.context });
  if (
    proof.accountId !== binding.sourceGuestLocalId ||
    context.accountId !== binding.targetAccountId ||
    proof.accountId === context.accountId ||
    proof.uncovered.length
  )
    throw Error("CAPTURE_DRAFT_ADOPTION_SCOPE");
  const pinned = captureDraftInventoryCheckpoint(proof).canonicalText;
  async function current() {
    await assertAccountRequestContext(context, auth.account);
    await auth.assertSourceGuest();
    await assertAccountRequestContext(context, auth.account);
  }
  async function sourceCurrent() {
    const actual = await readCaptureDraftInventory({
      accountId: proof.accountId,
      generation: proof.generation,
      assertCurrent: current,
    });
    if (captureDraftInventoryCheckpoint(actual).canonicalText !== pinned)
      throw Error("CAPTURE_DRAFT_SOURCE_CHANGED");
  }
  await current();
  await auth.assertSourceAuthorized(inventorySchema.parse(JSON.parse(pinned)));
  await sourceCurrent();
  const tripIds = new Set(
    proof.files.flatMap((file) =>
      file.draft
        ? [file.draft.owner.tripPrior, file.draft.tripTarget?.id].filter(
            (id): id is string => !!id,
          )
        : [],
    ),
  );
  for (const trip of tripIds) {
    await auth.assertTripReadable(trip);
    await current();
  }
  // Include valid hash-named orphan originals; they stay private, without execution rights.
  for (const file of proof.files.filter((file) => file.store === "import-originals")) {
    const bytes = await readImportOriginal(proof.accountId, file.sha256, file.byteCount);
    await current();
    if (!bytes) throw Error("CAPTURE_DRAFT_FILE_UNAVAILABLE");
    await retainImportOriginal(context.accountId, file.sha256, bytes);
  }
  const owners = [
    ...new Map(
      proof.files
        .filter((file) => file.draft)
        .map((file) => [file.draft!.owner.tripPrior, file.draft!.owner]),
    ).values(),
  ];
  for (const source of owners)
    await adoptCaptureDraft(
      source,
      { ...source, accountId: context.accountId },
      {
        context,
        account: auth.account,
        assertSourceGuest: current,
      },
    );
  await sourceCurrent();
  const restored = [];
  for (const source of owners) {
    const target = { ...source, accountId: context.accountId };
    const snapshot = await readCaptureDraft(target);
    await current();
    if (!snapshot) throw Error("CAPTURE_DRAFT_RESTORE_UNCONFIRMED");
    restored.push({ owner: target, snapshot });
  }
  for (const file of proof.files.filter((file) => file.store === "import-originals")) {
    if (!(await readImportOriginal(context.accountId, file.sha256, file.byteCount)))
      throw Error("CAPTURE_DRAFT_RESTORE_UNCONFIRMED");
    await current();
  }
  for (const trip of tripIds) {
    await auth.assertTripReadable(trip);
    await current();
  }
  await auth.assertSourceAuthorized(inventorySchema.parse(JSON.parse(pinned)));
  await sourceCurrent();
  // All external awaits are complete. Do not let a target edit become a restored marker.
  const destinationDrafts = [];
  for (const source of owners) {
    const target = { ...source, accountId: context.accountId };
    const prefix = source.tripPrior ?? "unassigned";
    const original = (proof.files.find(
      (file) => file.store === "import-drafts" && file.name === `${prefix}.json`,
    ) ??
      proof.files.find(
        (file) => file.store === "import-drafts" && file.name === `${prefix}.previous`,
      ))!.draft!;
    if (
      canonicalCoreJson(readPersistedDraft(target) as unknown as Json) !==
      canonicalCoreJson({ ...original, owner: target } as unknown as Json)
    )
      throw Error("CAPTURE_DRAFT_RESTORE_UNCONFIRMED");
    const expected = canonicalCoreJson({ ...original, owner: target } as unknown as Json);
    const { file, previous } = record(target);
    let pin: { name: string; sha256: string; byteCount: number } | undefined;
    for (const candidate of [file, previous]) {
      if (!candidate.exists) continue;
      try {
        const bytes = candidate.bytesSync();
        const value = draftSchema.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
        if (canonicalCoreJson(value as unknown as Json) === expected) {
          pin = { name: candidate.name, sha256: bytesToHex(sha256(bytes)), byteCount: bytes.length };
          break;
        }
      } catch { /* The normal reader may use the existing valid previous record. */ }
    }
    if (!pin) throw Error("CAPTURE_DRAFT_RESTORE_UNCONFIRMED");
    destinationDrafts.push({ owner: target, stagingIds: original.items.map(item => item.stagingId), file: pin });
  }
  const canonicalText = canonicalCoreJson({
    accountId: context.accountId, generation: context.generation, drafts: destinationDrafts,
    originals: proof.files.filter(file => file.store === "import-originals")
      .map(file => ({ sha256: file.sha256, byteCount: file.byteCount })),
  } as unknown as Json);
  const bytes = new TextEncoder().encode(canonicalText);
  return { drafts: restored, readback: { canonicalText, bytes: bytes.length, sha256: bytesToHex(sha256(bytes)) } };
}

// Use the existing bounded original store, not a second file-custody system.
export async function retainCaptureDraftSelection(
  accountId: string,
  selection: CaptureSelection,
  isCurrent: () => boolean = () => true,
): Promise<CaptureSelection> {
  if (!isCurrent()) throw Error("CAPTURE_CONTEXT_STALE");
  assertDraftWritable(accountId);
  if (!selection.temporaryUri?.startsWith("file://")) return selection;
  const file = new File(selection.temporaryUri);
  if (!file.exists || file.size < 1 || file.size > 12 * 1024 * 1024)
    throw Error("CAPTURE_DRAFT_FILE_UNAVAILABLE");
  const bytes = await file.bytes();
  const digest = bytesToHex(sha256(bytes));
  await withAccountApplyGate(async () => {
    if (!isCurrent()) throw Error("CAPTURE_CONTEXT_STALE");
    assertDraftWritable(accountId);
    await retainImportOriginal(accountId, digest, bytes);
  });
  const originalUri = importOriginalUri(accountId, digest);
  return {
    ...selection,
    temporaryUri: originalUri,
    previewUri: selection.previewUri ?? (selection.typeHint?.startsWith("image/") ? originalUri : undefined),
    size: bytes.length,
    draftOriginal: { sha256: digest, byteCount: bytes.length },
  };
}

export function saveCaptureDraft(owner: CaptureDraftOwner, snapshot: CaptureDraftSnapshot) {
  const value = draftSchema.parse({
    version: 1,
    owner,
    editorText: snapshot.editorText,
    tripTarget: snapshot.tripTarget,
    items: snapshot.items.map((item) =>
      item.source === "magic_input"
        ? { stagingId: item.stagingId, source: item.source, text: item.text }
        : {
            stagingId: item.stagingId,
            source: item.source,
            name: item.name,
            typeHint: item.typeHint,
            original: item.source !== "clipboard" ? item.draftOriginal : undefined,
          },
    ),
  });
  writePersistedDraft(value);
}

function writePersistedDraft(value: z.infer<typeof draftSchema>) {
  const owner = value.owner;
  assertDraftWritable(owner.accountId);
  const { directory, file, previous } = record(owner);
  directory.create({ idempotent: true, intermediates: true });
  const pending = new File(directory, `.pending-${randomUUID()}`);
  try {
    pending.create({ overwrite: false });
    pending.write(JSON.stringify(value));
    if (!value.items.length && !value.editorText) {
      // Clear All must not resurrect the prior draft through the fallback.
      pending.copySync(previous, { overwrite: true });
    } else if (file.exists) {
      // Expo overwrite removes its destination first. Keep the last valid roster.
      let prior;
      try {
        prior = draftSchema.parse(JSON.parse(file.textSync()));
      } catch {
        /* Retain the existing fallback. */
      }
      if (
        prior?.owner.accountId === owner.accountId &&
        prior.owner.tripPrior === owner.tripPrior
      )
        file.copySync(previous, { overwrite: true });
    }
    pending.moveSync(file, { overwrite: true });
  } finally {
    if (pending.exists && pending.uri !== file.uri) pending.delete();
  }
}

export async function readCaptureDraft(
  owner: CaptureDraftOwner,
  { verifyOriginals = true } = {},
): Promise<CaptureDraftSnapshot | null> {
  const { file, previous } = record(owner);
  let value: z.infer<typeof draftSchema> | undefined;
  let failure: unknown;
  for (const candidate of [file, previous]) {
    if (!candidate.exists) continue;
    try {
      if (candidate.size > 48 * 1024 * 1024) throw Error("CAPTURE_DRAFT_INVALID");
      const parsed = draftSchema.parse(JSON.parse(await candidate.text()));
      if (
        parsed.owner.accountId !== owner.accountId ||
        parsed.owner.tripPrior !== owner.tripPrior
      )
        throw Error("CAPTURE_DRAFT_OWNER_MISMATCH");
      value = parsed;
      break;
    } catch (error) {
      failure = error;
    }
  }
  if (!value) {
    if (failure) throw failure;
    return null;
  }
  if (new Set(value.items.map((item) => item.stagingId)).size !== value.items.length)
    throw Error("CAPTURE_DRAFT_INVALID");
  const items: CaptureDraftItem[] = [];
  for (const item of value.items) {
    if (item.source === "magic_input") {
      if (item.text === undefined) throw Error("CAPTURE_DRAFT_INVALID");
      items.push({ source: item.source, stagingId: item.stagingId, text: item.text });
    } else if (item.source === "clipboard") {
      // Native paste tokens are session-only. Keep a visible placeholder, never a stale capability.
      items.push({
        source: "clipboard",
        stagingId: item.stagingId,
        token: "",
        temporaryUri: "",
        name: null,
        typeHint: item.typeHint ?? "",
        size: 0,
        availability: "unavailable",
      });
    } else {
      let available = false;
      if (item.original) {
        try {
          const { sha256: digest, byteCount } = item.original;
          available = verifyOriginals
            ? Boolean(await readImportOriginal(owner.accountId, digest, byteCount))
            : hasImportOriginal(owner.accountId, digest, byteCount);
        } catch {
          /* Keep missing/corrupt originals visible for reselection. */
        }
      }
      items.push({
        source: item.source,
        stagingId: item.stagingId,
        name: item.name ?? null,
        typeHint: item.typeHint ?? null,
        temporaryUri: available
          ? importOriginalUri(owner.accountId, item.original!.sha256)
          : null,
        draftOriginal: item.original,
        size: item.original?.byteCount,
        availability: available ? "unverified" : "unavailable",
      });
    }
  }
  return {
    editorText: value.editorText,
    tripTarget: value.tripTarget,
    items,
    selecting: false,
    error: null,
  };
}

// Local-only Guest handoff. Reuses the normal draft and original stores; never submits.
// Auth supplies the frozen Guest lease and the verified target Account scope.
export async function adoptCaptureDraft(
  sourceInput: CaptureDraftOwner,
  targetInput: CaptureDraftOwner,
  auth: {
    context: AccountScope;
    account(): Promise<string>;
    assertSourceGuest(): Promise<void>;
  },
): Promise<CaptureDraftSnapshot | null> {
  const source = ownerSchema.parse(sourceInput),
    target = ownerSchema.parse(targetInput);
  const context = Object.freeze({ ...auth.context });
  if (
    source.accountId === target.accountId ||
    target.accountId !== context.accountId ||
    source.tripPrior !== target.tripPrior
  )
    throw Error("CAPTURE_DRAFT_ADOPTION_SCOPE");
  async function current() {
    await assertAccountRequestContext(context, auth.account);
    await auth.assertSourceGuest();
    await assertAccountRequestContext(context, auth.account);
  }
  const stored = readPersistedDraft;
  await current();
  const original = stored(source);
  if (!original) return null;
  if (
    new Set(original.items.map((item) => item.stagingId)).size !==
      original.items.length ||
    original.items.some(
      (item) => item.source === "magic_input" && item.text === undefined,
    )
  )
    throw Error("CAPTURE_DRAFT_INVALID");
  // Preserve schema1's stored fields exactly, not readCaptureDraft's lossy UI projection.
  const expected = draftSchema.parse({ ...original, owner: target });
  // Partial original copies are harmless and idempotent; the draft is installed only after all verify.
  for (const item of original.items) {
    if (!item.original || item.source === "clipboard") continue;
    const bytes = await readImportOriginal(
      source.accountId,
      item.original.sha256,
      item.original.byteCount,
    );
    await current();
    if (!bytes) throw Error("CAPTURE_DRAFT_FILE_UNAVAILABLE");
    await retainImportOriginal(target.accountId, item.original.sha256, bytes);
    await current();
  }
  await withAccountApplyGate(async () => {
    await current();
    // No await between the final stored-field comparison and normal synchronous save.
    if (JSON.stringify(stored(source)) !== JSON.stringify(original))
      throw Error("CAPTURE_DRAFT_SOURCE_CHANGED");
    const existing = stored(target);
    if (
      existing &&
      JSON.stringify(existing) !== JSON.stringify(expected) &&
      (existing.items.length || existing.editorText || existing.tripTarget)
    )
      throw Error("CAPTURE_DRAFT_TARGET_CONFLICT");
    if (!existing || JSON.stringify(existing) !== JSON.stringify(expected))
      writePersistedDraft(expected);
    if (JSON.stringify(stored(target)) !== JSON.stringify(expected))
      throw Error("CAPTURE_DRAFT_RESTORE_UNCONFIRMED");
  });
  await current();
  const restored = await readCaptureDraft(target);
  await current();
  return restored;
}

export async function readCaptureDraftPreview(accountId: string, item: CaptureDraftItem) {
  if (item.source === "magic_input") return { text: item.text };
  if (!item.temporaryUri?.startsWith("file://") || item.availability === "unavailable")
    throw Error("CAPTURE_DRAFT_FILE_UNAVAILABLE");
  const file = new File(item.temporaryUri);
  if (!file.exists || file.size < 1 || file.size > 12 * 1024 * 1024)
    throw Error("CAPTURE_DRAFT_FILE_UNAVAILABLE");
  const bytes =
    item.source !== "clipboard" && item.draftOriginal
      ? await readImportOriginal(
          accountId,
          item.draftOriginal.sha256,
          item.draftOriginal.byteCount,
        )
      : await file.bytes();
  if (!bytes) throw Error("CAPTURE_DRAFT_FILE_UNAVAILABLE");
  if (item.typeHint === "text/plain")
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
  return {
    bytes,
    document: {
      sha256: bytesToHex(sha256(bytes)),
      byteCount: bytes.length,
      originalFilename: item.name,
    },
  };
}
