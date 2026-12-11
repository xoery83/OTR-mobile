import { beforeEach, expect, it, vi } from "vitest";
import { advanceAccountGeneration, getAccountGeneration } from "./accountGeneration";
import {
  readMcpConnectionStatus,
  readSavedMcpConnectionStatus,
} from "./mcpConnectionStatusRepository";

const fixture = vi.hoisted(() => ({
  accountId: "11111111-1111-4111-8111-111111111111",
  rows: new Map<string, string>(),
  get: vi.fn(),
}));

vi.mock("expo-secure-store", () => ({
  getItemAsync: async (key: string) => fixture.rows.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => { fixture.rows.set(key, value); },
}));
vi.mock("./authRepository", () => ({
  requireAdoptedUserId: async () => fixture.accountId,
}));
vi.mock("@/data/api/authenticatedClient", () => ({
  createAuthenticatedApiClient: () => ({ get: fixture.get }),
}));

const primary = "11111111-1111-4111-8111-111111111111";
const secondary = "22222222-2222-4222-8222-222222222222";
const scope = () => ({ accountId: fixture.accountId, generation: getAccountGeneration() });

beforeEach(() => {
  fixture.accountId = primary;
  fixture.rows.clear();
  fixture.get.mockReset();
});
it("keeps prior confirmations scoped per Account, and replaces one only on a verified result", async () => {
  const signal = new AbortController().signal;
  const observe = async (chatgpt: string) => {
    fixture.get.mockResolvedValueOnce({
      accountId: fixture.accountId,
      providers: { chatgpt, claude: "UNAVAILABLE" },
    });
    return await readMcpConnectionStatus(scope(), signal);
  };
  expect(await readSavedMcpConnectionStatus(scope())).toBeUndefined();
  expect((await observe("UNKNOWN")).chatgpt).toBe("UNKNOWN");
  expect((await readSavedMcpConnectionStatus(scope()))?.chatgpt).toBe("UNKNOWN");
  expect((await observe("CONNECTED")).chatgpt).toBe("CONNECTED");
  expect((await observe("UNAVAILABLE")).chatgpt).toBe("UNAVAILABLE");
  expect((await readSavedMcpConnectionStatus(scope()))?.chatgpt).toBe("CONNECTED");

  const oldScope = scope();
  fixture.accountId = secondary;
  advanceAccountGeneration();
  await expect(readSavedMcpConnectionStatus(oldScope)).rejects.toThrow();
  expect(await readSavedMcpConnectionStatus(scope())).toBeUndefined();
  expect((await observe("NOT_CONNECTED")).chatgpt).toBe("NOT_CONNECTED");

  fixture.accountId = primary;
  advanceAccountGeneration();
  expect((await readSavedMcpConnectionStatus(scope()))?.chatgpt).toBe("CONNECTED");
  expect((await observe("REVOKED")).chatgpt).toBe("REVOKED");
  expect((await readSavedMcpConnectionStatus(scope()))?.chatgpt).toBe("REVOKED");
  expect(fixture.get).toHaveBeenCalledTimes(5);
});


it("returns and saves Reader evidence with the React Native AbortSignal API", async () => {
  const controller = new AbortController();
  Object.defineProperty(controller.signal, "throwIfAborted", { value: undefined });
  const providers = { chatgpt: "CONNECTED", claude: "UNAVAILABLE" };
  fixture.get.mockResolvedValueOnce({ accountId: primary, providers });

  await expect(readMcpConnectionStatus(scope(), controller.signal)).resolves.toEqual(providers);
  await expect(readSavedMcpConnectionStatus(scope())).resolves.toEqual(providers);
});

it("discards a Reader response when the sheet closes before it resolves", async () => {
  const controller = new AbortController();
  Object.defineProperty(controller.signal, "throwIfAborted", { value: undefined });
  fixture.get.mockImplementationOnce(async () => {
    controller.abort();
    return {
      accountId: primary,
      providers: { chatgpt: "CONNECTED", claude: "UNAVAILABLE" },
    };
  });

  await expect(readMcpConnectionStatus(scope(), controller.signal)).rejects.toThrow(
    "MCP_CONNECTION_REQUEST_ABORTED",
  );
  expect(fixture.rows.size).toBe(0);
});
