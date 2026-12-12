import { approvedDevProjectRef, createOriginPinnedSupabaseFetch } from "./isolatedSupabase";

export const sharedDevMcpAuthOrigin = `https://${approvedDevProjectRef}.supabase.co`;

export function createSharedDevMcpTransport(url: string) {
  if (url !== sharedDevMcpAuthOrigin)
    throw new TypeError("MCP Shared DEV requires the canonical Shared DEV Supabase origin.");
  return createOriginPinnedSupabaseFetch(sharedDevMcpAuthOrigin);
}
