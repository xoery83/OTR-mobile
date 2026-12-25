import { afterEach, expect, it, vi } from "vitest";
import { ApiClientError } from "@/data/api/client";
import { contactEmailCacheKey } from "@/domain/auth/accountContactEmail";
import { createAccountContactEmailRepository } from "./accountContactEmailRepository";
import { getAccountGeneration } from "./accountGeneration";

const f = vi.hoisted(() => ({
  accountId: "04a34f73-c2a7-4a71-8fa5-a44005037792",
  values: new Map<string, string>(),
  get: vi.fn(),
  post: vi.fn(),
}));
vi.mock("./authRepository", () => ({ requireAdoptedUserId: async () => f.accountId }));
vi.mock("@/data/api/authenticatedClient", () => ({
  createAuthenticatedApiClient: () => ({ get: f.get, post: f.post }),
}));
vi.mock("expo-secure-store", () => ({
  getItemAsync: async (key: string) => f.values.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => { f.values.set(key, value); },
  deleteItemAsync: async (key: string) => { f.values.delete(key); },
}));

const signal = new AbortController().signal;
const repo = (accountId = f.accountId) =>
  createAccountContactEmailRepository({ accountId, generation: getAccountGeneration() }, signal);

afterEach(() => {
  f.values.clear();
  f.get.mockReset();
  f.post.mockReset();
});

it("retains only the verified address across an offline restart and clears it on authoritative empty read", async () => {
  const verified = { email: "verified@example.test", verifiedAt: "2026-12-06T06:00:00.000Z" };
  f.get.mockResolvedValueOnce({
    accountId: f.accountId,
    verified,
    pending: { email: "unverified@example.test" },
  });
  await repo().read();
  expect(JSON.parse(f.values.get(contactEmailCacheKey(f.accountId))!)).toEqual({ accountId: f.accountId, verified });

  f.get.mockRejectedValueOnce(new ApiClientError("offline", "network"));
  const restarted = repo();
  await expect(restarted.read()).rejects.toThrow("offline");
  await expect(restarted.readCachedVerified()).resolves.toEqual(verified);

  f.get.mockResolvedValueOnce({ accountId: f.accountId, verified: null, pending: null });
  await restarted.read();
  await expect(restarted.readCachedVerified()).resolves.toBeNull();
});

it("rejects another Account's cache and clears the current cache after a denied read", async () => {
  const other = "abb63c53-b440-4932-a64b-a7888fbee8b9";
  const verified = { email: "verified@example.test", verifiedAt: "2026-12-06T06:00:00.000Z" };
  f.values.set(contactEmailCacheKey(other), JSON.stringify({ accountId: other, verified }));
  await expect(repo(other).readCachedVerified()).rejects.toThrow();
  await expect(repo().readCachedVerified()).resolves.toBeNull();

  f.values.set(contactEmailCacheKey(f.accountId), JSON.stringify({ accountId: f.accountId, verified }));
  f.get.mockRejectedValueOnce(new ApiClientError("forbidden", "http", 403));
  await expect(repo().read()).rejects.toThrow("forbidden");
  await expect(repo().readCachedVerified()).resolves.toBeNull();
});

it("invalidates the cached address if verification or original-operation recovery is denied", async () => {
  const operationId = "abb63c53-b440-4932-a64b-a7888fbee8b9";
  const verified = { email: "verified@example.test", verifiedAt: "2026-12-06T06:00:00.000Z" };
  const populate = () => f.values.set(
    contactEmailCacheKey(f.accountId),
    JSON.stringify({ accountId: f.accountId, verified }),
  );
  populate();
  f.post.mockRejectedValueOnce(new ApiClientError("denied", "http", 403));
  await expect(repo().execute({ kind: "REQUEST_VERIFICATION", operationId, email: "new@example.test" }))
    .rejects.toThrow("denied");
  await expect(repo().readCachedVerified()).resolves.toBeNull();
  await expect(repo().rememberedOperation()).resolves.toBe(operationId);

  populate();
  f.get.mockRejectedValueOnce(new ApiClientError("session rejected", "http", 401));
  await expect(repo().recover(operationId)).rejects.toThrow("session rejected");
  await expect(repo().readCachedVerified()).resolves.toBeNull();
  await expect(repo().rememberedOperation()).resolves.toBe(operationId);
});
