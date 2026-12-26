import { beforeEach, expect, it, vi } from "vitest";
import { advanceAccountGeneration, getAccountGeneration } from "./accountGeneration";
import { mcpConnectionsSchema } from "./mcpConnectionStatus";
import {
  readMcpConnectionStatus,
  readSavedMcpConnectionStatus,
  revokeMcpConnection,
} from "./mcpConnectionStatusRepository";

const fixture = vi.hoisted(() => ({
  accountId: "11111111-1111-4111-8111-111111111111",
  rows: new Map<string, string>(),
  get: vi.fn(),
  post: vi.fn(),
}));

vi.mock("expo-secure-store", () => ({
  getItemAsync: async (key: string) => fixture.rows.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => { fixture.rows.set(key, value); },
}));
vi.mock("./authRepository", () => ({
  requireAdoptedUserId: async () => fixture.accountId,
}));
vi.mock("@/data/api/authenticatedClient", () => ({
  createAuthenticatedApiClient: () => ({ get: fixture.get, post: fixture.post }),
}));

const primary = "11111111-1111-4111-8111-111111111111";
const secondary = "22222222-2222-4222-8222-222222222222";
const scope = () => ({ accountId: fixture.accountId, generation: getAccountGeneration() });

beforeEach(() => {
  fixture.accountId = primary;
  fixture.rows.clear();
  fixture.get.mockReset();
  fixture.post.mockReset();
});
it("keeps prior confirmations scoped per Account, and replaces one only on a verified result", async () => {
  const signal = new AbortController().signal;
  const observe = async (chatgpt: string) => {
    fixture.get.mockResolvedValueOnce({
      accountId: fixture.accountId,
      providers: { chatgpt, claude: "UNAVAILABLE" },
    });
    return (await readMcpConnectionStatus(scope(), signal)).providers;
  };
  expect(await readSavedMcpConnectionStatus(scope())).toBeUndefined();
  expect((await observe("UNKNOWN")).chatgpt).toBe("UNKNOWN");
  expect((await readSavedMcpConnectionStatus(scope()))?.providers.chatgpt).toBe("UNKNOWN");
  expect((await observe("CONNECTED")).chatgpt).toBe("CONNECTED");
  expect((await observe("UNAVAILABLE")).chatgpt).toBe("UNAVAILABLE");
  expect((await readSavedMcpConnectionStatus(scope()))?.providers.chatgpt).toBe("CONNECTED");

  const oldScope = scope();
  fixture.accountId = secondary;
  advanceAccountGeneration();
  await expect(readSavedMcpConnectionStatus(oldScope)).rejects.toThrow();
  expect(await readSavedMcpConnectionStatus(scope())).toBeUndefined();
  expect((await observe("NOT_CONNECTED")).chatgpt).toBe("NOT_CONNECTED");

  fixture.accountId = primary;
  advanceAccountGeneration();
  expect((await readSavedMcpConnectionStatus(scope()))?.providers.chatgpt).toBe("CONNECTED");
  expect((await observe("REVOKED")).chatgpt).toBe("REVOKED");
  expect((await readSavedMcpConnectionStatus(scope()))?.providers.chatgpt).toBe("REVOKED");
  expect(fixture.get).toHaveBeenCalledTimes(5);
});


it("returns and saves Reader evidence with the React Native AbortSignal API", async () => {
  const controller = new AbortController();
  Object.defineProperty(controller.signal, "throwIfAborted", { value: undefined });
  const providers = { chatgpt: "CONNECTED", claude: "UNAVAILABLE" };
  fixture.get.mockResolvedValueOnce({ accountId: primary, providers });

  await expect(readMcpConnectionStatus(scope(), controller.signal)).resolves.toEqual({ accountId: primary, providers });
  await expect(readSavedMcpConnectionStatus(scope())).resolves.toEqual({ accountId: primary, providers });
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

it("uses the same first-party connection endpoint and replaces only verified status", async () => {
  const { signal } = new AbortController();
  fixture.get.mockResolvedValueOnce({
    accountId: primary, providers: { chatgpt: "CONNECTED", claude: "CONNECTED" },
  });
  await readMcpConnectionStatus(scope(), signal);
  fixture.post.mockResolvedValueOnce({
    accountId: primary, providers: { chatgpt: "REVOKED", claude: "UNKNOWN" },
    revocableProviders: ["chatgpt", "claude"],
  });
  await expect(revokeMcpConnection(scope(), "chatgpt", signal)).resolves.toEqual({
    accountId: primary, providers: { chatgpt: "REVOKED", claude: "UNKNOWN" },
    revocableProviders: ["chatgpt", "claude"],
  });
  expect(fixture.post).toHaveBeenCalledExactlyOnceWith(
    "/mcp/connections", { provider: "chatgpt" }, expect.anything(),
  );
  await expect(readSavedMcpConnectionStatus(scope())).resolves.toEqual({
    accountId: primary, providers: { chatgpt: "REVOKED", claude: "CONNECTED" },
    revocableProviders: ["chatgpt", "claude"],
  });
});

it("qualifies GET capabilities explicitly and clears cached support on legacy readback", async () => {
  const { signal } = new AbortController();
  const legacy = { accountId: primary, providers: { chatgpt: "CONNECTED", claude: "UNKNOWN" } };
  const supported = { ...legacy, revocableProviders: ["claude"] };
  expect(mcpConnectionsSchema.parse(legacy).revocableProviders).toBeUndefined();
  expect(mcpConnectionsSchema.parse(supported).revocableProviders).toEqual(["claude"]);
  expect(mcpConnectionsSchema.safeParse({ ...legacy, revocableProviders: ["gemini"] }).success)
    .toBe(false);
  fixture.get.mockResolvedValueOnce(supported).mockResolvedValueOnce(legacy);

  await expect(readMcpConnectionStatus(scope(), signal)).resolves.toEqual(supported);
  expect(fixture.get).toHaveBeenCalledExactlyOnceWith(
    "/mcp/connections", mcpConnectionsSchema, { "X-Trip-XO-MCP-Connection-Capabilities": "1" },
  );
  await expect(readSavedMcpConnectionStatus(scope())).resolves.toEqual(supported);
  await expect(readMcpConnectionStatus(scope(), signal)).resolves.toEqual(legacy);
  await expect(readSavedMcpConnectionStatus(scope())).resolves.toEqual(legacy);
});

it("does not repeat an uncertain POST or restore its old connected badge", async () => {
  const { signal } = new AbortController();
  fixture.get.mockResolvedValueOnce({
    accountId: primary, providers: { chatgpt: "CONNECTED", claude: "CONNECTED" },
  });
  await readMcpConnectionStatus(scope(), signal);
  fixture.post.mockRejectedValueOnce(Error("response lost"));
  await expect(revokeMcpConnection(scope(), "claude", signal)).rejects.toThrow("response lost");
  expect(fixture.post).toHaveBeenCalledOnce();
  expect(fixture.get).toHaveBeenCalledOnce();
  await expect(readSavedMcpConnectionStatus(scope())).resolves.toEqual({
    accountId: primary, providers: { chatgpt: "CONNECTED", claude: "UNKNOWN" },
  });
});

it("discards a revocation response after the active Account changes", async () => {
  const { signal } = new AbortController();
  fixture.post.mockImplementationOnce(async () => {
    fixture.accountId = secondary;
    advanceAccountGeneration();
    return { accountId: primary, providers: { chatgpt: "REVOKED", claude: "UNKNOWN" } };
  });
  await expect(revokeMcpConnection(scope(), "chatgpt", signal)).rejects.toThrow();
  await expect(readSavedMcpConnectionStatus(scope())).resolves.toBeUndefined();
});

it.each(["REVOKED", "UNKNOWN"] as const)("fences stale GET evidence across a revoke that ends %s", async (terminal) => {
  const { signal } = new AbortController();
  const connected = {
    accountId: primary,
    providers: { chatgpt: "CONNECTED", claude: "CONNECTED" },
    revocableProviders: ["chatgpt", "claude"],
  };
  fixture.get.mockResolvedValueOnce(connected);
  await readMcpConnectionStatus(scope(), signal);
  let finishRead!: (value: unknown) => void;
  fixture.get.mockImplementationOnce(() => new Promise((resolve) => { finishRead = resolve; }));
  const stale = expect(readMcpConnectionStatus(scope(), signal)).rejects.toThrow(
    "MCP_CONNECTION_READ_SUPERSEDED",
  );
  await vi.waitFor(() => expect(fixture.get).toHaveBeenCalledTimes(2));

  let finishRevoke!: (value: unknown) => void;
  let loseRevokeResponse!: (error: Error) => void;
  fixture.post.mockImplementationOnce(() => new Promise((resolve, reject) => {
    finishRevoke = resolve;
    loseRevokeResponse = reject;
  }));
  const mutation = revokeMcpConnection(scope(), "chatgpt", signal);
  const outcome = terminal === "REVOKED"
    ? expect(mutation).resolves.toMatchObject({ providers: { chatgpt: terminal } })
    : expect(mutation).rejects.toThrow("response lost");
  await vi.waitFor(() => expect(fixture.post).toHaveBeenCalledOnce());
  await expect(readMcpConnectionStatus(scope(), signal)).rejects.toThrow("MCP_CONNECTION_READ_SUPERSEDED");
  expect(fixture.get).toHaveBeenCalledTimes(2);

  if (terminal === "REVOKED") {
    finishRevoke({ ...connected, providers: { ...connected.providers, chatgpt: terminal } });
  } else {
    loseRevokeResponse(new Error("response lost"));
  }
  await outcome;
  finishRead(connected);
  await stale;
  await expect(readSavedMcpConnectionStatus(scope())).resolves.toMatchObject({
    providers: { chatgpt: terminal, claude: "CONNECTED" },
  });
});

it("recovers a lost private file decision by operation and rejects stale readback or a different client", async () => {
  const { fileConsentRepository } = await import("./mcpFileConsentRepository");
  const tripId = "33333333-3333-4333-8333-333333333333";
  vi.stubEnv("EXPO_PUBLIC_OTR_ATTACHMENT_QA_ACCOUNT", primary);
  vi.stubEnv("EXPO_PUBLIC_OTR_ATTACHMENT_QA_TRIP", tripId);
  vi.stubEnv("EXPO_PUBLIC_OTR_ATTACHMENT_QA_CLIENT", secondary);
  try {
    const repo = fileConsentRepository(scope(), new AbortController().signal);
    const prior = {
      clientId: secondary, tripId, version: "otr.mcp.attachments/2.1", evidenceId: tripId,
      generation: 0, scopes: [], expiresAt: Date.now() + 60000, lastOperation: null,
    };
    fixture.get.mockResolvedValue(prior);
    const initial = await repo.inspect();
    fixture.post.mockImplementationOnce(async (_, body) => {
      fixture.get.mockResolvedValue({ ...prior, generation: 1, scopes: body.scopes, lastOperation: body.operationId });
      throw Error("RESPONSE_LOST");
    });
    const granted = await repo.decide(initial, "UPLOAD");
    expect(granted.scopes).toEqual(["otr.files.read", "otr.files.write"]);
    expect(fixture.post).toHaveBeenCalledOnce();
    fixture.post.mockRejectedValueOnce(Error("NO_CONFIRMATION"));
    await expect(repo.decide(granted, "REVOKE")).rejects.toThrow("FILE_CONSENT_UNCONFIRMED");
    fixture.get.mockResolvedValue({ ...prior, clientId: primary });
    await expect(repo.inspect()).rejects.toThrow("FILE_CONSENT_MISMATCH");
    fixture.accountId = secondary;
    await expect(repo.decide(initial, "STATUS")).rejects.toThrow();
    expect(fixture.post).toHaveBeenCalledTimes(2);
  } finally { vi.unstubAllEnvs(); }
});
