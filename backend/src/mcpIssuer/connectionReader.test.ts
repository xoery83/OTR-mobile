import { describe, expect, it, vi } from "vitest";
import type { McpConsentPolicyPin } from "../../../src/data/auth/mcpOAuthConsentContract";
import {
  createMcpIssuerConnections,
  type McpIssuerConnectionQuery,
  type McpIssuerConnectionEvidence,
} from "./connectionReader";

const issuer = "https://issuer.example.invalid";
const resource = "https://api.example.invalid/mcp";
const accountId = "b3f99023-aef8-4971-80bf-8d8f9b908df6";
const otherAccount = "b8b5d757-73f2-4c14-b2db-f7f6030ab6f7";
const chatgpt = "4b53e8c8-2cc1-4c29-8626-f1dd17a02401";
const claude = "c64d8bbd-64e4-46aa-8742-91a2a623e232";
const policyHash = "a".repeat(64);
const now = 2_000_000;
const pin: McpConsentPolicyPin = {
  contractVersion: 1,
  policyHash,
  identityScopes: ["openid", "offline_access"],
  policy: {
    id: "mcp",
    version: "test",
    resource,
    permissions: ["otr.read"],
    business_scopes: ["otr.trips.read", "otr.trips.write"],
    allow_reuse: false,
    grant_ttl_seconds: 10,
  },
};
const active = (): McpIssuerConnectionEvidence => ({
  issuer,
  resource,
  accountId,
  clientId: chatgpt,
  policyHash,
  state: "ACTIVE",
  scope: "offline_access openid",
  expiresAt: now + 200,
  usableUntil: now + 100,
});

const configure = (
  read: (
    query: McpIssuerConnectionQuery & { signal: AbortSignal },
  ) => Promise<McpIssuerConnectionEvidence | null>,
  clients: { chatgpt?: string; claude?: string } = { chatgpt },
  clock = () => now,
) => createMcpIssuerConnections({ issuer, pin, clients, read, now: clock });

describe("new MCP issuer connection read", () => {
  it("scopes each provider read exactly and returns only the existing native wire fields", async () => {
    const read = vi.fn(async ({ clientId }: McpIssuerConnectionQuery) =>
      clientId === chatgpt ? active() : null,
    );
    expect(
      await configure(read, { chatgpt, claude })(accountId, new AbortController().signal),
    ).toEqual({
      accountId,
      providers: { chatgpt: "CONNECTED", claude: "NOT_CONNECTED" },
    });
    expect(read.mock.calls.map(([query]) => query)).toEqual(
      [chatgpt, claude].map((clientId) => ({
        issuer,
        resource,
        accountId,
        clientId,
        policyHash,
        signal: expect.any(AbortSignal),
      })),
    );
  });

  it.each([
    { accountId: otherAccount },
    { clientId: claude },
    { issuer: "https://legacy-issuer.example.invalid" },
    { resource: "https://api.example.invalid/different" },
    { policyHash: "b".repeat(64) },
    { scope: "openid openid" },
    { scope: "openid offline_access email" },
    { usableUntil: null },
    { usableUntil: now },
    { usableUntil: now + 201 },
  ])("keeps a mismatched or unproven snapshot unknown %j", async (override) => {
    const result = await configure(async () => ({ ...active(), ...override }))(
      accountId,
      new AbortController().signal,
    );
    expect(result.providers).toEqual({ chatgpt: "UNKNOWN", claude: "UNAVAILABLE" });
  });

  it.each([
    [{ state: "REVOKED" }, "REVOKED"],
    [{ state: "EXPIRED" }, "EXPIRED"],
    [{ expiresAt: now }, "EXPIRED"],
    [{}, "CONNECTED"],
  ] as const)(
    "projects current authoritative grant state %j",
    async (override, expected) => {
      const result = await configure(async () => ({ ...active(), ...override }))(
        accountId,
        new AbortController().signal,
      );
      expect(result.providers.chatgpt).toBe(expected);
    },
  );

  it("isolates a provider read failure and avoids probing unconfigured providers", async () => {
    const read = vi.fn(async () => {
      throw new Error("store unavailable");
    });
    expect(
      (await configure(read)(accountId, new AbortController().signal)).providers,
    ).toEqual({ chatgpt: "UNKNOWN", claude: "UNAVAILABLE" });
    expect(read).toHaveBeenCalledOnce();
  });

  it("uses one clock at the final projection, including expiry while another read was pending", async () => {
    let current = now;
    const reader = configure(
      async ({ clientId }) => {
        if (clientId === chatgpt) return active();
        current += 100;
        return null;
      },
      { chatgpt, claude },
      () => current,
    );
    expect((await reader(accountId, new AbortController().signal)).providers).toEqual({
      chatgpt: "UNKNOWN",
      claude: "NOT_CONNECTED",
    });
  });

  it("honors a canceled request even when the data source ignores its signal", async () => {
    const controller = new AbortController();
    const pending = configure(() => new Promise(() => {}))(accountId, controller.signal);
    controller.abort(new Error("request canceled"));
    await expect(pending).rejects.toThrow("request canceled");
  });
});
