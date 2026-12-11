import { randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { createBetaMcpHandler } from "../../../mcp/beta";
import type { McpAuthorization } from "../../../mcp/server";

const resource = "https://api.example.invalid/mcp";
const closes: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(closes.splice(0).map((close) => close()));
});
function fixture() {
  const backend = vi.fn(async () => Response.json({ trips: [], nextCursor: null }));
  const auth: McpAuthorization = {
    accountId: randomUUID(),
    clientId: randomUUID(),
    resource,
    scopes: ["otr.trips.read"],
    expiresAt: Date.now() + 5000,
    read: async () => Response.json({}),
    betaBackend: backend,
  };
  const observeSuccessfulRead = vi.fn(
    async (_proof: McpAuthorization, _signal: AbortSignal) => {},
  );
  const handle = createBetaMcpHandler({
    resource,
    authorize: async () => auth,
    observeSuccessfulRead,
  });
  closes.push(handle.close);
  async function rpc(method: string, params?: unknown) {
    const response = await handle(
      new Request(resource, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      }),
    );
    const raw = await response.text();
    return JSON.parse(
      response.headers.get("Content-Type")?.includes("text/event-stream")
        ? raw
            .split("\n")
            .find((line) => line.startsWith("data:"))!
            .slice(5)
        : raw,
    );
  }
  const account = () =>
    rpc("tools/call", { name: "get_otr_account_context", arguments: {} });
  const list = () =>
    rpc("tools/call", {
      name: "list_trips",
      arguments: {
        call: {
          capabilityId: "otr.trip.list",
          toolName: "list_trips",
          pathParams: {},
          query: {},
          request: {},
        },
      },
    });
  return { backend, auth, observeSuccessfulRead, rpc, account, list };
}
it("observes successful exact MCP account and business reads only", async () => {
  const { backend, auth, observeSuccessfulRead, rpc, account, list } = fixture();
  await rpc("tools/list");
  expect(observeSuccessfulRead).not.toHaveBeenCalled();
  expect((await account()).result.structuredContent.accountId).toBe(auth.accountId);
  expect((await list()).result.structuredContent.httpStatus).toBe(200);
  expect(observeSuccessfulRead).toHaveBeenCalledTimes(2);
  for (const [proof] of observeSuccessfulRead.mock.calls) expect(proof).toBe(auth);
  backend.mockResolvedValueOnce(
    Response.json({ error: { code: "FORBIDDEN" } }, { status: 403 }),
  );
  expect((await list()).result.isError).toBe(true);
  backend.mockResolvedValueOnce(Response.json({ invalid: true }));
  expect((await list()).result.isError).toBe(true);
  expect(observeSuccessfulRead).toHaveBeenCalledTimes(2);
});
it("preserves successful tool responses during failed status observation", async () => {
  const { auth, observeSuccessfulRead, account, list } = fixture();
  observeSuccessfulRead.mockRejectedValue(new Error("status store unavailable"));
  expect((await account()).result.structuredContent.accountId).toBe(auth.accountId);
  expect((await list()).result.structuredContent.httpStatus).toBe(200);
});
