import { beforeEach, expect, it, vi } from "vitest";
import { readItemDocumentLinkPicker } from "./p1DocumentLinks";

const mocks = vi.hoisted(() => ({
  captureContext: vi.fn(),
  readItemDocumentLinkChoices: vi.fn(),
  enqueueItemDocumentLink: vi.fn(),
  hasImportOriginal: vi.fn(),
  readImportOriginal: vi.fn(),
}));

vi.mock("@/data/auth/authRepository", () => ({ requireAdoptedUserId: vi.fn() }));
vi.mock("@/data/db/database", () => ({ readInitializedDatabase: vi.fn() }));
vi.mock("@/data/repositories/tripCoreV2Repository", () => ({
  createTripCoreV2Repository: () => mocks,
}));
vi.mock("@/data/repositories/tripCoreSha256", () => ({ tripCoreSha256Hex: vi.fn() }));
vi.mock("@/data/files/importOriginalFileStore", () => mocks);

const context = { accountId: "confirmed-account", tripId: "trip", generation: 3 };
const retained = { id: "retained", revision: 2, sha256: "a".repeat(64), byteCount: 16 };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.captureContext.mockResolvedValue(context);
  mocks.readItemDocumentLinkChoices.mockResolvedValue({
    itemRevision: 4,
    pendingLink: false,
    candidates: [retained, { ...retained, id: "missing", sha256: "b".repeat(64) }],
  });
  mocks.hasImportOriginal.mockImplementation((_account, sha) => sha === retained.sha256);
  mocks.readImportOriginal.mockResolvedValue(new Uint8Array(16));
});

it("offers only existing originals and verifies the selected file before the existing scoped command", async () => {
  const picker = (await readItemDocumentLinkPicker("trip", "item", 3))!;
  expect(picker.candidates).toEqual([retained]);
  const isCurrent = () => true;
  await picker.save(picker.candidates[0], isCurrent);
  expect(mocks.readImportOriginal).toHaveBeenCalledExactlyOnceWith(context.accountId, retained.sha256, 16);
  expect(mocks.enqueueItemDocumentLink).toHaveBeenCalledExactlyOnceWith(
    context, "item", retained.id, { itemRevision: 4, documentRevision: 2 }, isCurrent,
  );
});

it("does not enqueue after loss of focus or original bytes", async () => {
  const picker = (await readItemDocumentLinkPicker("trip", "item", 3))!;
  const verified = picker.candidates[0];
  const focus = vi.fn().mockReturnValueOnce(true).mockReturnValueOnce(false);
  await expect(picker.save(verified, focus)).rejects.toThrow("CORE_DOCUMENT_LINK_UNAVAILABLE");
  mocks.readImportOriginal.mockResolvedValueOnce(null);
  await expect(picker.save(verified, () => true)).rejects.toThrow("CORE_DOCUMENT_LINK_UNAVAILABLE");
  expect(mocks.enqueueItemDocumentLink).not.toHaveBeenCalled();
});
