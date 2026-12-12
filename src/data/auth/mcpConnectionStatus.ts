import { z } from "zod";

export const mcpConnectionsPath = "/mcp/connections";
export const mcpConnectionProvider = z.enum(["chatgpt", "claude"]);
export const mcpConnectionStatus = z.enum([
  "CONNECTED",
  "NOT_CONNECTED",
  "EXPIRED",
  "REVOKED",
  "UNKNOWN",
  "UNAVAILABLE",
]);
export const mcpConnectionsSchema = z.strictObject({
  accountId: z.uuid(),
  providers: z.strictObject({
    chatgpt: mcpConnectionStatus,
    claude: mcpConnectionStatus,
  }),
  revocableProviders: z.array(mcpConnectionProvider).max(2).optional(),
});
export type McpConnectionProvider = z.infer<typeof mcpConnectionProvider>;
export type McpConnectionSnapshot = z.infer<typeof mcpConnectionsSchema>;
