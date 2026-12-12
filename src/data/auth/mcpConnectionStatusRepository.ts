import * as SecureStore from "expo-secure-store";
import { createAuthenticatedApiClient } from "@/data/api/authenticatedClient";
import { assertAccountRequestContext, withAccountApplyGate, type AccountScope } from "./accountRequestContext";
import { requireAdoptedUserId } from "./authRepository";
import {
  mcpConnectionsPath, mcpConnectionsSchema,
  type McpConnectionProvider, type McpConnectionSnapshot,
} from "./mcpConnectionStatus";


const historyKey = (accountId: string) => `otr-mcp-connection-evidence-v1-${accountId}`;
type ConnectionProviders = McpConnectionSnapshot["providers"];
type ConnectionFence = { readers: number; revokeVersion: number; revoking: boolean };
const inFlightByAccount = new Map<string, ConnectionFence>();

function connectionFence(accountId: string) {
  let fence = inFlightByAccount.get(accountId);
  if (!fence) {
    fence = { readers: 0, revokeVersion: 0, revoking: false };
    inFlightByAccount.set(accountId, fence);
  }
  return fence;
}

function releaseConnectionFence(accountId: string, fence: ConnectionFence) {
  if (!fence.readers && !fence.revoking) inFlightByAccount.delete(accountId);
}

async function readHistory(accountId: string) {
  const raw = await SecureStore.getItemAsync(historyKey(accountId));
  const record = mcpConnectionsSchema.safeParse(JSON.parse(raw ?? "null"));
  return record.success && record.data.accountId === accountId ? record.data : undefined;
}

export async function readSavedMcpConnectionStatus(scope: AccountScope) {
  await assertAccountRequestContext(scope, requireAdoptedUserId);
  const saved = await readHistory(scope.accountId).catch(() => undefined);
  await assertAccountRequestContext(scope, requireAdoptedUserId);
  return saved;
}

function preserveConfirmation(
  latest: ConnectionProviders["chatgpt"],
  saved?: ConnectionProviders["chatgpt"],
) {
  return saved && (latest === "UNKNOWN" || latest === "UNAVAILABLE") ? saved : latest;
}

export async function readMcpConnectionStatus(scope: AccountScope, signal: AbortSignal) {
  const fence = connectionFence(scope.accountId);
  const revokeVersion = fence.revokeVersion;
  const assertNotSuperseded = () => {
    if (fence.revoking || fence.revokeVersion !== revokeVersion)
      throw new Error("MCP_CONNECTION_READ_SUPERSEDED");
  };
  fence.readers++;
  try {
    assertNotSuperseded();
    return await requestConnectionStatus(scope, signal, { assertNotSuperseded });
  } finally {
    fence.readers--;
    releaseConnectionFence(scope.accountId, fence);
  }
}

export async function revokeMcpConnection(
  scope: AccountScope,
  provider: McpConnectionProvider,
  signal: AbortSignal,
) {
  await assertAccountRequestContext(scope, requireAdoptedUserId);
  if (signal.aborted) throw new Error("MCP_CONNECTION_REQUEST_ABORTED");
  const fence = connectionFence(scope.accountId);
  if (fence.revoking) throw new Error("MCP_CONNECTION_REVOKE_IN_PROGRESS");
  fence.revoking = true;
  fence.revokeVersion++;
  try {
    // Prior positive proof cannot establish current access once revocation is attempted.
    await withAccountApplyGate(async () => {
      await assertAccountRequestContext(scope, requireAdoptedUserId);
      const saved = await readHistory(scope.accountId);
      await assertAccountRequestContext(scope, requireAdoptedUserId);
      if (!saved || signal.aborted) return;
      await SecureStore.setItemAsync(historyKey(scope.accountId), JSON.stringify({
        ...saved,
        providers: { ...saved.providers, [provider]: "UNKNOWN" },
      }));
    }).catch(() => {
      // Local evidence storage is optional. It must not block the user's request.
    });
    return await requestConnectionStatus(scope, signal, { revoke: provider });
  } finally {
    fence.revoking = false;
    releaseConnectionFence(scope.accountId, fence);
  }
}

async function requestConnectionStatus(
  scope: AccountScope,
  signal: AbortSignal,
  { revoke, assertNotSuperseded }: {
    revoke?: McpConnectionProvider;
    assertNotSuperseded?: () => void;
  },
) {
  await assertAccountRequestContext(scope, requireAdoptedUserId);
  assertNotSuperseded?.();
  if (signal.aborted) throw new Error("MCP_CONNECTION_REQUEST_ABORTED");
  const client = createAuthenticatedApiClient(
    {
      maxResponseBytes: 2048,
      signal,
      assertRequestCurrent: assertNotSuperseded,
      wrapFetch: (send) => (url, init) => send(url, { ...init, redirect: "error" }),
    },
    undefined,
    scope,
  );
  const snapshot = revoke
    ? await client.post(mcpConnectionsPath, { provider: revoke }, mcpConnectionsSchema)
    : await client.get(mcpConnectionsPath, mcpConnectionsSchema, {
      "X-Trip-XO-MCP-Connection-Capabilities": "1",
    });
  await assertAccountRequestContext(scope, requireAdoptedUserId);
  assertNotSuperseded?.();
  if (snapshot.accountId !== scope.accountId)
    throw Error("MCP_CONNECTION_ACCOUNT_MISMATCH");
  await withAccountApplyGate(async () => {
    await assertAccountRequestContext(scope, requireAdoptedUserId);
    assertNotSuperseded?.();
    if (signal.aborted) throw new Error("MCP_CONNECTION_REQUEST_ABORTED");
    const saved = await readHistory(scope.accountId);
    await assertAccountRequestContext(scope, requireAdoptedUserId);
    assertNotSuperseded?.();
    if (signal.aborted) throw new Error("MCP_CONNECTION_REQUEST_ABORTED");
    await SecureStore.setItemAsync(
      historyKey(scope.accountId),
      JSON.stringify({
        ...snapshot,
        providers: {
          chatgpt: preserveConfirmation(snapshot.providers.chatgpt, saved?.providers.chatgpt),
          claude: preserveConfirmation(snapshot.providers.claude, saved?.providers.claude),
        },
      }),
    );
  }).catch(() => {
    // Failure to store last-confirmed display evidence does not change the Reader response.
  });
  await assertAccountRequestContext(scope, requireAdoptedUserId);
  assertNotSuperseded?.();
  if (signal.aborted) throw new Error("MCP_CONNECTION_REQUEST_ABORTED");
  return snapshot;
}
