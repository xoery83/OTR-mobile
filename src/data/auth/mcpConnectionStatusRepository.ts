import * as SecureStore from "expo-secure-store";
import { createAuthenticatedApiClient } from "@/data/api/authenticatedClient";
import { assertAccountRequestContext, withAccountApplyGate, type AccountScope } from "./accountRequestContext";
import { requireAdoptedUserId } from "./authRepository";
import { mcpConnectionsPath, mcpConnectionsSchema } from "./mcpConnectionStatus";


const historyKey = (accountId: string) => `otr-mcp-connection-evidence-v1-${accountId}`;
type ConnectionProviders = Awaited<ReturnType<typeof readMcpConnectionStatus>>;

async function readHistory(accountId: string) {
  const raw = await SecureStore.getItemAsync(historyKey(accountId));
  const record = mcpConnectionsSchema.safeParse(JSON.parse(raw ?? "null"));
  return record.success && record.data.accountId === accountId ? record.data.providers : undefined;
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
  await assertAccountRequestContext(scope, requireAdoptedUserId);
  const client = createAuthenticatedApiClient(
    {
      maxResponseBytes: 2048,
      signal,
      fetchImplementation: (url, init) => fetch(url, { ...init, redirect: "error" }),
    },
    undefined,
    scope,
  );
  const snapshot = await client.get(mcpConnectionsPath, mcpConnectionsSchema);
  await assertAccountRequestContext(scope, requireAdoptedUserId);
  if (snapshot.accountId !== scope.accountId)
    throw Error("MCP_CONNECTION_ACCOUNT_MISMATCH");
  await withAccountApplyGate(async () => {
    await assertAccountRequestContext(scope, requireAdoptedUserId);
    if (signal.aborted) throw new Error("MCP_CONNECTION_REQUEST_ABORTED");
    const saved = await readHistory(scope.accountId);
    await assertAccountRequestContext(scope, requireAdoptedUserId);
    if (signal.aborted) throw new Error("MCP_CONNECTION_REQUEST_ABORTED");
    await SecureStore.setItemAsync(
      historyKey(scope.accountId),
      JSON.stringify({
        accountId: scope.accountId,
        providers: {
          chatgpt: preserveConfirmation(snapshot.providers.chatgpt, saved?.chatgpt),
          claude: preserveConfirmation(snapshot.providers.claude, saved?.claude),
        },
      }),
    );
  }).catch(() => {
    // Failure to store last-confirmed display evidence does not change the Reader response.
  });
  await assertAccountRequestContext(scope, requireAdoptedUserId);
  if (signal.aborted) throw new Error("MCP_CONNECTION_REQUEST_ABORTED");
  return snapshot.providers;
}
