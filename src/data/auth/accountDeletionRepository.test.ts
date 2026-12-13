import { beforeEach, expect, it, vi } from "vitest";
import type { LocalSession } from "@/domain/auth/localSession";
import { createAccountDeletionRepository } from "./accountDeletionRepository";

const first = "10000000-0000-4000-8000-000000000001";
const second = "10000000-0000-4000-8000-000000000002";
const email = "qa@example.invalid";
const fresh: LocalSession = {
  accessToken: "provisional",
  refreshToken: "provisional-refresh",
  expiresAt: "2026-12-13T10:00:00Z",
  signInMethod: "email",
  verifiedEmailOtpAddress: email,
  identity: { userId: first, displayName: "QA", email },
};

const mocks = vi.hoisted(() => ({
  assertScope: vi.fn(),
  accessToken: vi.fn(),
  readLoginEmail: vi.fn(),
  sendOtp: vi.fn(),
  verifyOtp: vi.fn(),
  revoke: vi.fn(),
  read: vi.fn(),
  post: vi.fn(),
}));
vi.mock("./accountRequestContext", () => ({
  assertAccountRequestContext: mocks.assertScope,
  assertAccountRequestGeneration: vi.fn(),
}));
vi.mock("./authRepository", () => ({ requireAdoptedUserId: vi.fn() }));
vi.mock("./sessionAccessToken", () => ({ sessionAccessToken: mocks.accessToken }));
vi.mock("./devSupabaseAuth", () => ({
  readSupabaseDevDeletionEmail: mocks.readLoginEmail,
  requestSupabaseDevEmailOtp: mocks.sendOtp,
  verifySupabaseDevEmailOtp: mocks.verifyOtp,
  revokeSupabaseDevSession: mocks.revoke,
}));
vi.mock("@/data/api/client", () => ({ createApiClient: () => ({ post: mocks.post }) }));
vi.mock("@/data/api/authenticatedClient", () => ({
  createAuthenticatedApiClient: () => ({ get: mocks.read }),
}));

const create = () => createAccountDeletionRepository({ accountId: first, generation: 2 }, new AbortController().signal);
const receipt = {
  accountId: first,
  requestId: "30000000-0000-4000-8000-000000000001",
  status: "RECEIVED",
  receivedAt: "2026-12-13T10:00:00Z",
  dueAt: "2026-12-20T10:00:00Z",
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.accessToken.mockResolvedValue({ token: "active", userId: first });
  mocks.readLoginEmail.mockResolvedValue(email);
  mocks.verifyOtp.mockResolvedValue(fresh);
  mocks.revoke.mockResolvedValue(undefined);
  mocks.post.mockResolvedValue(receipt);
  mocks.read.mockResolvedValue(receipt);
});

it("binds OTP send and verification to the active Account’s verified address and disables registration", async () => {
  const repository = create();
  await expect(repository.sendVerification()).resolves.toBe(email);
  expect(mocks.accessToken).toHaveBeenCalledWith({ expectedUserId: first });
  expect(mocks.readLoginEmail).toHaveBeenCalledWith("active", first, { signal: expect.any(AbortSignal) });
  expect(mocks.sendOtp).toHaveBeenCalledWith(email, { allowRegistration: false, signal: expect.any(AbortSignal) });
  await expect(repository.verifyCode("01234567")).resolves.toEqual(fresh);
  expect(mocks.verifyOtp).toHaveBeenCalledWith(email, "01234567", { signal: expect.any(AbortSignal) });
  expect(mocks.post).not.toHaveBeenCalled();
  await expect(repository.submit(fresh)).resolves.toEqual(receipt);
  expect(mocks.post).toHaveBeenCalledOnce();
  expect(mocks.post).toHaveBeenCalledWith("/v1/account/deletion-request", { confirmed: true }, expect.anything());
});

it("keeps unverifiable addresses and a changed address out of the OTP flow", async () => {
  const repository = create();
  mocks.readLoginEmail.mockResolvedValueOnce(null);
  await expect(repository.sendVerification()).rejects.toThrow("ACCOUNT_DELETION_EMAIL_REQUIRED");
  expect(mocks.sendOtp).not.toHaveBeenCalled();
  await repository.sendVerification();
  mocks.readLoginEmail.mockResolvedValue("other@example.invalid");
  await expect(repository.sendVerification()).rejects.toThrow("ACCOUNT_DELETION_IDENTITY_MISMATCH");
  await expect(repository.verifyCode("01234567")).rejects.toThrow("ACCOUNT_DELETION_IDENTITY_MISMATCH");
  expect(mocks.sendOtp).toHaveBeenCalledOnce();
  expect(mocks.verifyOtp).not.toHaveBeenCalled();
});

it("rejects an expired code and a mismatched post-verification Account without modifying the current session", async () => {
  const repository = create();
  await repository.sendVerification();
  const expired = Error("fixture code expired");
  mocks.verifyOtp.mockRejectedValueOnce(expired);
  await expect(repository.verifyCode("01234567")).rejects.toBe(expired);
  mocks.verifyOtp.mockResolvedValueOnce({ ...fresh, identity: { ...fresh.identity!, userId: second } });
  await expect(repository.verifyCode("01234567")).rejects.toThrow("ACCOUNT_DELETION_IDENTITY_MISMATCH");
  expect(mocks.revoke).toHaveBeenCalledWith("provisional");
  mocks.verifyOtp.mockResolvedValueOnce({ ...fresh, accessToken: "active" });
  await expect(repository.verifyCode("01234567")).rejects.toThrow("ACCOUNT_DELETION_IDENTITY_MISMATCH");
  expect(mocks.revoke).not.toHaveBeenCalledWith("active");
  expect(mocks.post).not.toHaveBeenCalled();
});

it("reads the original same-Account receipt after response loss without another write", async () => {
  const repository = create();
  await repository.sendVerification();
  const session = await repository.verifyCode("01234567");
  mocks.post.mockRejectedValueOnce(Error("fixture lost response"));
  await expect(repository.submit(session)).rejects.toThrow("fixture lost response");
  await expect(repository.read()).resolves.toEqual(receipt);
  expect(mocks.post).toHaveBeenCalledOnce();
  mocks.read.mockResolvedValueOnce({ ...receipt, accountId: second });
  await expect(repository.read()).rejects.toThrow("ACCOUNT_DELETION_RESULT_BINDING");
});
