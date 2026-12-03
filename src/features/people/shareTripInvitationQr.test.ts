import { beforeEach, expect, it, vi } from "vitest";
import { encodeTripInvitationQr, tripInvitationQrSvg } from "./encodeTripInvitationQr";
import { shareTripInvitationQr } from "./shareTripInvitationQr";

const mock = vi.hoisted(() => ({
  create: vi.fn(),
  write: vi.fn(),
  deleteFile: vi.fn(),
  deleteDirectory: vi.fn(),
  available: vi.fn(),
  share: vi.fn(),
}));

vi.mock("expo-crypto", () => ({ randomUUID: () => "test-export" }));
vi.mock("expo-file-system", () => ({
  Paths: { cache: "file:///test-cache" },
  Directory: class {
    get exists() { return mock.create.mock.calls.length > 0; }
    create = mock.create;
    delete = mock.deleteDirectory;
  },
  File: class {
    get exists() { return mock.write.mock.calls.length > 0; }
    uri = "file:///test-cache/trip-invitation-test-export/trip-invitation.svg";
    write = mock.write;
    delete = mock.deleteFile;
  },
}));
vi.mock("expo-sharing", () => ({ isAvailableAsync: mock.available, shareAsync: mock.share }));

beforeEach(() => {
  vi.resetAllMocks();
  mock.available.mockResolvedValue(true);
  mock.share.mockResolvedValue(undefined);
});

it("exports the displayed QR modules with a four-module border and no raw link text", async () => {
  const url = "https://example.test/invite#test-secret";
  const qr = encodeTripInvitationQr(url);
  const svg = tripInvitationQrSvg(qr);
  expect(svg).toContain(`viewBox="0 0 ${qr.modules + 8} ${qr.modules + 8}"`);
  expect(svg).toContain('<path d="M4 4h7v1h-7z');
  expect(svg).not.toContain(url);
  await shareTripInvitationQr(qr, () => true);
  expect(mock.write).toHaveBeenCalledExactlyOnceWith(svg);
  expect(mock.share).toHaveBeenCalledExactlyOnceWith(
    "file:///test-cache/trip-invitation-test-export/trip-invitation.svg",
    { mimeType: "image/svg+xml", UTI: "public.svg-image" },
  );
  expect(mock.deleteFile).toHaveBeenCalledOnce();
  expect(mock.deleteDirectory).toHaveBeenCalledOnce();
});

it("does not create a file if the owning invitation changes while opening the share service", async () => {
  mock.available.mockImplementationOnce(async () => {
    current = false;
    return true;
  });
  let current = true;
  await shareTripInvitationQr(encodeTripInvitationQr("https://example.test/invite"), () => current);
  expect(mock.create).not.toHaveBeenCalled();
  expect(mock.share).not.toHaveBeenCalled();
});

it("deletes the temporary file even if the share service rejects", async () => {
  mock.share.mockRejectedValueOnce(Error("SHARE_FAILED"));
  await expect(shareTripInvitationQr(encodeTripInvitationQr("https://example.test/invite"), () => true))
    .rejects.toThrow("SHARE_FAILED");
  expect(mock.deleteFile).toHaveBeenCalledOnce();
  expect(mock.deleteDirectory).toHaveBeenCalledOnce();
});
