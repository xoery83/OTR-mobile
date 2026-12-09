import { z } from "zod";

export const mcpConnectionsPath = "/mcp/connections";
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
});
