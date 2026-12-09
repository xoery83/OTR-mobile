import { createAuthenticatedApiClient } from "@/data/api/authenticatedClient";
import { assertAccountRequestContext, type AccountScope } from "./accountRequestContext";
import { requireAdoptedUserId } from "./authRepository";
import { mcpConnectionsPath, mcpConnectionsSchema } from "./mcpConnectionStatus";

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
  return snapshot.providers;
}
