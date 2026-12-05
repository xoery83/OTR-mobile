import { beforeEach, expect, it, vi } from "vitest";
import { readItemDocumentLinkPicker } from "./p1DocumentLinks";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { localImportDocumentId } from "@/domain/trip/universalImportIdentity";
import { hashCaptureBytes } from "@/data/files/capturePayloadReader";
import { createHash } from "node:crypto";

const mocks = vi.hoisted(() => ({
  captureContext: vi.fn(),
  readItemDocumentLinkChoices: vi.fn(),
  enqueueItemDocumentLink: vi.fn(),
  hasImportOriginal: vi.fn(),
  readImportOriginal: vi.fn(),
  retainImportOriginal: vi.fn(),
  pick: vi.fn(),
  pickPhoto: vi.fn(),
  open: vi.fn(),
  remove: vi.fn(),
  inspectMedia: vi.fn(),
  list: vi.fn(),
  original: vi.fn(),
}));

vi.mock("@/data/auth/authRepository", () => ({
  requireAdoptedUserId: () => Promise.resolve(context.accountId),
}));
vi.mock("@/data/db/database", () => ({ readInitializedDatabase: vi.fn() }));
vi.mock("@/data/repositories/tripCoreV2Repository", () => ({
  createTripCoreV2Repository: () => mocks,
}));
const sha = async (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
vi.mock("@/data/repositories/tripCoreSha256", () => ({ tripCoreSha256Hex: sha }));
vi.mock("@/data/files/importOriginalFileStore", () => mocks);
vi.mock("@/data/operations/defaultImportDocuments", () => ({
  getDefaultImportDocumentsRepository: async () => mocks,
}));

vi.mock("@/native/capturePicker", () => ({ pickCaptureMaterial: mocks.pick }));
vi.mock("@/native/captureFileLease", () => ({ pickLeasedCapturePhoto: mocks.pickPhoto }));
vi.mock("@/native/captureUriReader", () => ({ openCaptureUriReader: mocks.open }));
vi.mock("@/native/importOriginalPreview", () => ({ inspectImportOriginalMedia: mocks.inspectMedia }));
vi.mock("expo-file-system", () => ({
  Paths: { cache: "file:///cache" },
  Directory: class {
    uri: string;
    constructor(root: string, name: string) { this.uri = `${root}/${name}`; }
  },
  File: class {
    exists = true;
    delete = mocks.remove;
    parentDirectory: { uri: string };
    constructor(uri: string) { this.parentDirectory = { uri: uri.slice(0, uri.lastIndexOf("/")) }; }
  },
}));

const context = {
  accountId: "153c5e9c-b1fb-4055-8e95-764ceeccb095",
  tripId: "2ce78fbb-81a5-4c11-93e2-912da14fbb3b",
  generation: getAccountGeneration(),
};
const retained = { id: "retained", revision: 2, sha256: "a".repeat(64), byteCount: 16 };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.captureContext.mockResolvedValue(context);
  mocks.readItemDocumentLinkChoices.mockResolvedValue({
    itemRevision: 4,
    canAddOriginal: true,
    pendingLink: false,
    acceptedDocumentIds: [retained.id, "missing"],
    candidates: [retained, { ...retained, id: "missing", sha256: "b".repeat(64) }],
  });
  mocks.hasImportOriginal.mockImplementation((_account, sha) => sha === retained.sha256);
  mocks.readImportOriginal.mockResolvedValue(new Uint8Array(16));
  mocks.inspectMedia.mockResolvedValue("image/heic");
  mocks.list.mockResolvedValue([]);
});

it("offers only existing originals and verifies the selected file before the existing scoped command", async () => {
  const picker = (await readItemDocumentLinkPicker(context.tripId, "item", context.generation))!;
  expect(picker.candidates).toEqual([retained]);
  const isCurrent = () => true;
  await picker.save(picker.candidates[0], isCurrent);
  expect(mocks.readImportOriginal).toHaveBeenCalledExactlyOnceWith(context.accountId, retained.sha256, 16);
  expect(mocks.enqueueItemDocumentLink).toHaveBeenCalledExactlyOnceWith(
    context, "item", retained.id, { itemRevision: 4, documentRevision: 2 }, isCurrent,
  );
});

it("does not enqueue after loss of focus or original bytes", async () => {
  const picker = (await readItemDocumentLinkPicker(context.tripId, "item", context.generation))!;
  const verified = picker.candidates[0];
  const focus = vi.fn().mockReturnValueOnce(true).mockReturnValueOnce(false);
  await expect(picker.save(verified, focus)).rejects.toThrow("CORE_DOCUMENT_LINK_UNAVAILABLE");
  mocks.readImportOriginal.mockResolvedValueOnce(null);
  await expect(picker.save(verified, () => true)).rejects.toThrow("CORE_DOCUMENT_LINK_UNAVAILABLE");
  expect(mocks.enqueueItemDocumentLink).not.toHaveBeenCalled();
});


it.each([null, "application/octet-stream", "application/pdf"])(
  "links an already saved private Trip original through the existing metadata and link path (%s)",
  async (declaredContentType) => {
  const isCurrent = () => true;
  const bytes = new Uint8Array([37, 80, 68, 70]);
  const sha256 = await sha(bytes);
  const document = {
    captureId: "source",
    originalFilename: "Saved.pdf",
    recordedAt: "2026-12-05T06:07:22.651Z",
    declaredContentType,
    kind: "FILE",
    localAvailable: true,
    sha256,
    byteCount: bytes.length,
  };
  mocks.list.mockResolvedValueOnce([
    document, { ...document, captureId: "copy" }, { ...document, captureId: "removed", sha256: "f".repeat(64) },
  ]);
  const duplicateId = localImportDocumentId(context.accountId, context.tripId, "f".repeat(64));
  mocks.readItemDocumentLinkChoices.mockResolvedValueOnce({
    ...(await mocks.readItemDocumentLinkChoices()),
    acceptedDocumentIds: [retained.id, duplicateId],
  });
  mocks.original.mockResolvedValue({ document, bytes });
  mocks.inspectMedia.mockResolvedValue("application/pdf");
  const picker = (await readItemDocumentLinkPicker(context.tripId, "item", context.generation))!;
  const id = localImportDocumentId(context.accountId, context.tripId, sha256);
  expect(picker.candidates.map(candidate => candidate.id)).toEqual([retained.id, id]);
  expect(mocks.list).toHaveBeenCalledExactlyOnceWith(context, "TRIP", { limit: 100, before: undefined });
  await picker.save(picker.candidates[1], isCurrent);
  expect(mocks.original).toHaveBeenCalledExactlyOnceWith(context, "TRIP", "source");
  expect(mocks.retainImportOriginal).toHaveBeenCalledExactlyOnceWith(context.accountId, sha256, bytes);
  expect(mocks.enqueueItemDocumentLink).toHaveBeenCalledExactlyOnceWith(
    context, "item", id, { itemRevision: 4 }, isCurrent,
    { title: "Saved.pdf", mediaType: "application/pdf", sha256, byteCount: bytes.length },
  );
  mocks.enqueueItemDocumentLink.mockClear();
  mocks.original.mockResolvedValueOnce({ document: { ...document, sha256: "b".repeat(64) }, bytes });
  await expect(picker.save(picker.candidates[1], isCurrent)).rejects.toThrow("CORE_DOCUMENT_LINK_UNAVAILABLE");
  expect(mocks.enqueueItemDocumentLink).not.toHaveBeenCalled();
});

it("uses same-Trip private bytes to recover an eligible accepted Document without changing its revision", async () => {
  const isCurrent = () => true;
  const bytes = new Uint8Array([37, 80, 68, 70]);
  const sha256 = await sha(bytes);
  const id = localImportDocumentId(context.accountId, context.tripId, sha256);
  const document = {
    captureId: "local-original",
    originalFilename: "Saved.pdf",
    recordedAt: "2026-12-05T06:07:22.651Z",
    declaredContentType: null,
    kind: "FILE",
    localAvailable: true,
    sha256,
    byteCount: bytes.length,
  };
  mocks.list.mockResolvedValue([document]);
  mocks.original.mockResolvedValue({ document, bytes });
  mocks.inspectMedia.mockResolvedValue("application/pdf");
  mocks.readItemDocumentLinkChoices.mockResolvedValueOnce({
    ...(await mocks.readItemDocumentLinkChoices()),
    acceptedDocumentIds: [id],
    candidates: [{
      id, title: "Renamed.pdf", mediaType: "application/pdf", sha256, byteCount: bytes.length,
      revision: 3, recordedAt: document.recordedAt,
    }],
  });
  const picker = (await readItemDocumentLinkPicker(context.tripId, "item", context.generation))!;
  expect(picker.candidates).toMatchObject([{ id, title: "Renamed.pdf", revision: 3 }]);
  await picker.save(picker.candidates[0], isCurrent);
  expect(mocks.enqueueItemDocumentLink).toHaveBeenCalledExactlyOnceWith(
    context, "item", id, { itemRevision: 4, documentRevision: 3 }, isCurrent, undefined,
  );
});

it("preserves qualified accepted and device sources if the local directory read fails", async () => {
  mocks.list.mockRejectedValueOnce(Error("DIRECTORY_READ_FAILED"));
  const picker = (await readItemDocumentLinkPicker(context.tripId, "item", context.generation))!;
  expect(picker.candidates).toEqual([retained]);
  expect(picker.canAddOriginal).toBe(true);
});

const attachment = new TextEncoder().encode("\0\0\0\x18ftypheic\0\0\0\0mif1heic");
function input(bytes: Uint8Array, sizeHint = bytes.length, temporaryUri = "file:///cache/DocumentPicker/selection") {
  const reader = {
    sizeHint,
    read: vi.fn().mockResolvedValueOnce(bytes).mockResolvedValue(null),
    close: vi.fn(),
  };
  mocks.pick.mockResolvedValue([{ temporaryUri, name: "Boarding.heic", typeHint: "application/octet-stream" }]);
  mocks.open.mockResolvedValue(reader);
  return reader;
}

it("retains exact HEIC Photos bytes without trusting the MIME hint or deleting the Photos URI", async () => {
  const reader = input(attachment);
  const release = vi.fn();
  const uri = "otr-capture-file://5325d363-215c-40ad-a6fc-4185f0204589";
  mocks.pickPhoto.mockResolvedValueOnce({ temporaryUri: uri, name: "Boarding.heic", release });
  const digest = await hashCaptureBytes(attachment, sha);
  const picker = (await readItemDocumentLinkPicker(context.tripId, "item", context.generation))!;
  const current = () => true;
  expect(await picker.addOriginal("photos", current)).toBe(true);
  expect(mocks.pickPhoto).toHaveBeenCalledExactlyOnceWith(current);
  expect(mocks.pick).not.toHaveBeenCalled();
  expect(mocks.open).toHaveBeenCalledExactlyOnceWith(uri);
  expect(mocks.inspectMedia).toHaveBeenCalledExactlyOnceWith(attachment);
  expect(mocks.inspectMedia.mock.invocationCallOrder[0])
    .toBeLessThan(mocks.retainImportOriginal.mock.invocationCallOrder[0]);
  expect(mocks.retainImportOriginal).toHaveBeenCalledExactlyOnceWith(context.accountId, digest, attachment);
  expect(mocks.enqueueItemDocumentLink).toHaveBeenCalledExactlyOnceWith(
    context, "item", localImportDocumentId(context.accountId, context.tripId, digest),
    { itemRevision: 4 }, current,
    { title: "Boarding.heic", mediaType: "image/heic", sha256: digest, byteCount: attachment.length },
  );
  expect(mocks.retainImportOriginal.mock.invocationCallOrder[0])
    .toBeLessThan(mocks.enqueueItemDocumentLink.mock.invocationCallOrder[0]);
  expect(reader.close).toHaveBeenCalledOnce();
  expect(release).toHaveBeenCalledOnce();
  expect(mocks.remove).not.toHaveBeenCalled();
});

it.each([
  ["oversize", attachment, 10 * 1024 * 1024 + 1],
  ["unknown content", new Uint8Array([5, 4, 3]), 3],
])("rejects %s Files selection and releases only its copied cache file", async (_label, bytes, size) => {
  const reader = input(bytes, size);
  mocks.inspectMedia.mockResolvedValueOnce(null);
  const picker = (await readItemDocumentLinkPicker(context.tripId, "item", context.generation))!;
  await expect(picker.addOriginal("files", () => true)).rejects.toThrow();
  if (size > 10 * 1024 * 1024) {
    expect(reader.read).not.toHaveBeenCalled();
    expect(mocks.inspectMedia).not.toHaveBeenCalled();
  } else {
    expect(mocks.inspectMedia).toHaveBeenCalledExactlyOnceWith(bytes);
  }
  expect(reader.close).toHaveBeenCalledOnce();
  expect(mocks.remove).toHaveBeenCalledOnce();
  expect(mocks.retainImportOriginal).not.toHaveBeenCalled();
  expect(mocks.enqueueItemDocumentLink).not.toHaveBeenCalled();
});

it("keeps the verified original in the same private vault if focus is lost at retain", async () => {
  input(new TextEncoder().encode("%PDF-1.7 accepted-by-mocked-native"));
  mocks.inspectMedia.mockResolvedValueOnce("application/pdf");
  let focused = true;
  mocks.retainImportOriginal.mockImplementationOnce(() => { focused = false; });
  const picker = (await readItemDocumentLinkPicker(context.tripId, "item", context.generation))!;
  expect(await picker.addOriginal("files", () => focused)).toBe(false);
  expect(mocks.retainImportOriginal).toHaveBeenCalledOnce();
  expect(mocks.enqueueItemDocumentLink).not.toHaveBeenCalled();
  expect(mocks.remove).toHaveBeenCalledOnce();
});

it("does not delete a URI outside the system DocumentPicker copy directory", async () => {
  input(new Uint8Array([5, 4, 3]), 3, "file:///documents/user-original");
  mocks.inspectMedia.mockResolvedValueOnce(null);
  const picker = (await readItemDocumentLinkPicker(context.tripId, "item", context.generation))!;
  await expect(picker.addOriginal("files", () => true)).rejects.toThrow();
  expect(mocks.remove).not.toHaveBeenCalled();
});

it.each([null, "image/gif"])("does not retain a malformed or unsupported file (%s)", async (format) => {
  const bytes = new TextEncoder().encode("%PDF-");
  input(bytes);
  mocks.inspectMedia.mockResolvedValueOnce(format);
  const picker = (await readItemDocumentLinkPicker(context.tripId, "item", context.generation))!;
  await expect(picker.addOriginal("files", () => true)).rejects.toThrow("CORE_DOCUMENT_ORIGINAL_TYPE_UNAVAILABLE");
  expect(mocks.inspectMedia).toHaveBeenCalledExactlyOnceWith(bytes);
  expect(mocks.retainImportOriginal).not.toHaveBeenCalled();
  expect(mocks.enqueueItemDocumentLink).not.toHaveBeenCalled();
  expect(mocks.remove).toHaveBeenCalledOnce();
});

it("discards a native format result after losing the original sheet scope", async () => {
  input(attachment);
  let current = true;
  mocks.inspectMedia.mockImplementationOnce(async () => {
    current = false;
    return "image/heic";
  });
  const picker = (await readItemDocumentLinkPicker(context.tripId, "item", context.generation))!;
  expect(await picker.addOriginal("files", () => current)).toBe(false);
  expect(mocks.retainImportOriginal).not.toHaveBeenCalled();
  expect(mocks.enqueueItemDocumentLink).not.toHaveBeenCalled();
});
