import { beforeEach, expect, it, vi } from "vitest";
import { encodeTripInvitationQr, tripInvitationQrBitmap } from "./encodeTripInvitationQr";
import { saveTripInvitationQr, shareTripInvitationQr } from "./shareTripInvitationQr";

const authorize = (request: () => Promise<boolean>) => request();

const mock = vi.hoisted(() => ({
  create: vi.fn(), write: vi.fn(), copy: vi.fn(), deleteFile: vi.fn(), deleteDirectory: vi.fn(),
  available: vi.fn(), share: vi.fn(), save: vi.fn(), authorizeAdd: vi.fn(), savePng: vi.fn(),
}));

vi.mock("expo", () => ({ requireNativeModule: () => mock }));
vi.mock("expo-crypto", () => ({ randomUUID: () => "test-export" }));
vi.mock("expo-file-system", () => ({
  Paths: { cache: "file:///test-cache" },
  Directory: class {
    get exists() { return mock.create.mock.calls.length > 0; }
    create = mock.create;
    delete = mock.deleteDirectory;
  },
  File: class {
    uri: string;
    constructor(directoryOrUri: unknown, name?: string) {
      this.uri = name ? `file:///test-cache/trip-invitation-test-export/${name}` : String(directoryOrUri);
    }
    exists = true;
    write = mock.write;
    copy = mock.copy;
    delete = mock.deleteFile;
  },
}));
vi.mock("expo-sharing", () => ({ isAvailableAsync: mock.available, shareAsync: mock.share }));
vi.mock("expo-image-manipulator", () => ({
  SaveFormat: { PNG: "png" },
  ImageManipulator: { manipulate: () => ({ renderAsync: async () => ({ saveAsync: mock.save }) }) },
}));

beforeEach(() => {
  vi.resetAllMocks();
  mock.available.mockResolvedValue(true);
  mock.share.mockResolvedValue(undefined);
  mock.authorizeAdd.mockResolvedValue(true);
  mock.savePng.mockResolvedValue(true);
  mock.save.mockResolvedValue({ uri: "file:///test-cache/rendered.png" });
});

it("exports a PNG rendered from the QR bitmap with its four-module border", async () => {
  const qr = encodeTripInvitationQr("https://example.test/invite#test-secret");
  const bmp = tripInvitationQrBitmap(qr);
  const side = (qr.modules + 8) * 8;
  const header = new DataView(bmp.buffer);
  expect([...bmp.slice(0, 2)]).toEqual([0x42, 0x4d]);
  expect(header.getInt32(18, true)).toBe(side);
  expect(header.getInt32(22, true)).toBe(-side);
  expect(bmp[54]).toBe(255);
  expect(bmp[54 + (32 * side + 32) * 3]).toBe(0);
  await shareTripInvitationQr(qr, () => true);
  expect(mock.write).toHaveBeenCalledExactlyOnceWith(bmp);
  expect(mock.save).toHaveBeenCalledExactlyOnceWith({ format: "png" });
  expect(mock.copy).toHaveBeenCalledOnce();
  expect(mock.share).toHaveBeenCalledExactlyOnceWith(
    "file:///test-cache/trip-invitation-test-export/trip-invitation.png",
    { mimeType: "image/png", UTI: "public.png" },
  );
  expect(mock.deleteFile).toHaveBeenCalledOnce();
  expect(mock.deleteDirectory).toHaveBeenCalledOnce();
});

it("does not create a file if the invitation changes while opening the share service", async () => {
  let current = true;
  mock.available.mockImplementationOnce(async () => { current = false; return true; });
  await shareTripInvitationQr(encodeTripInvitationQr("https://example.test/invite"), () => current);
  expect(mock.create).not.toHaveBeenCalled();
  expect(mock.share).not.toHaveBeenCalled();
});

it("deletes both temporary outputs if the invitation changes during conversion", async () => {
  let current = true;
  mock.save.mockImplementationOnce(async () => { current = false; return { uri: "file:///test-cache/rendered.png" }; });
  await shareTripInvitationQr(encodeTripInvitationQr("https://example.test/invite"), () => current);
  expect(mock.copy).not.toHaveBeenCalled();
  expect(mock.share).not.toHaveBeenCalled();
  expect(mock.deleteFile).toHaveBeenCalledOnce();
  expect(mock.deleteDirectory).toHaveBeenCalledOnce();
});

it("deletes the temporary directory even if the share service rejects", async () => {
  mock.share.mockRejectedValueOnce(Error("SHARE_FAILED"));
  await expect(shareTripInvitationQr(encodeTripInvitationQr("https://example.test/invite"), () => true))
    .rejects.toThrow("SHARE_FAILED");
  expect(mock.deleteDirectory).toHaveBeenCalledOnce();
});


it("reports a saved QR only after the Photos write completes", async () => {
  const qr = encodeTripInvitationQr("https://example.test/invite");
  let acknowledge: (saved: boolean) => void = () => {};
  mock.savePng.mockReturnValueOnce(new Promise<boolean>((resolve) => { acknowledge = resolve; }));
  const saved = saveTripInvitationQr(qr, () => true, authorize);
  await vi.waitFor(() => expect(mock.savePng).toHaveBeenCalledExactlyOnceWith(
    "file:///test-cache/trip-invitation-test-export/trip-invitation.png",
  ));
  expect(mock.deleteDirectory).not.toHaveBeenCalled();
  acknowledge(true);
  await expect(saved).resolves.toBe(true);
  expect(mock.share).not.toHaveBeenCalled();
  expect(mock.deleteDirectory).toHaveBeenCalledOnce();
});

it("does not export if add-only Photos access is denied", async () => {
  mock.authorizeAdd.mockResolvedValueOnce(false);
  await expect(saveTripInvitationQr(encodeTripInvitationQr("https://example.test/invite"), () => true, authorize))
    .rejects.toThrow("INVITATION_QR_PHOTOS_PERMISSION_DENIED");
  expect(mock.create).not.toHaveBeenCalled();
  expect(mock.savePng).not.toHaveBeenCalled();
});

it("does not export if the invitation expires while Photos permission is pending", async () => {
  let current = true;
  mock.authorizeAdd.mockImplementationOnce(async () => { current = false; return true; });
  await expect(saveTripInvitationQr(encodeTripInvitationQr("https://example.test/invite"), () => current, authorize))
    .resolves.toBe(false);
  expect(mock.create).not.toHaveBeenCalled();
  expect(mock.savePng).not.toHaveBeenCalled();
});

it("cleans up without reporting success when Photos rejects the PNG", async () => {
  mock.savePng.mockResolvedValueOnce(false);
  await expect(saveTripInvitationQr(encodeTripInvitationQr("https://example.test/invite"), () => true, authorize))
    .rejects.toThrow("INVITATION_QR_PHOTOS_SAVE_FAILED");
  expect(mock.deleteDirectory).toHaveBeenCalledOnce();
});
