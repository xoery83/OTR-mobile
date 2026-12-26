import { randomUUID } from "node:crypto";
import { it, expect, vi } from "vitest";
import { authorizeFile } from "./managedAttachmentConsent";
import delta from "../docs/mcp/ATTACHMENT_DELTA_V21.json";
import registry from "../docs/mcp/beta-contract-v1/CAPABILITY_REGISTRY_V1.json";
it("preserves the 103 existing capabilities, names and grants", async () => {
  expect(registry.capabilities).toHaveLength(delta.baseCapabilities);
  const names = new Set(registry.capabilities.map((r) => r.toolName));
  const ids = new Set(registry.capabilities.map((r) => r.capabilityId));
  for (const row of delta.capabilities) {
    expect(ids.has(row.capabilityId)).toBe(false);
    expect(names.has(row.toolName)).toBe(false);
    ids.add(row.capabilityId);
    names.add(row.toolName);
  }
  expect(ids.size).toBe(106);
});
it("binds separate file consent to the original session, policy, account and client without mutating the grant", async () => {
  const auth = {
    accountId: randomUUID(),
    clientId: randomUUID(),
    resource: "https://synthetic.invalid/mcp",
    managedConsent: {
      sessionId: randomUUID(),
      policyHash: "b".repeat(64),
      evidenceId: randomUUID(),
    },
    scopes: ["otr.trips.read", "otr.trips.write"],
    expiresAt: Date.now() + 10000,
    read: vi.fn(),
  };
  const proof = {
    accountId: auth.accountId,
    clientId: auth.clientId,
    resource: auth.resource,
    ...auth.managedConsent,
    explicit: true,
    version: delta.version,
    generation: 8,
    scopes: ["otr.files.write"],
    expiresAt: auth.expiresAt,
  };
  const grant = (p: unknown, scope = "otr.files.write") =>
    authorizeFile(auth, scope, new AbortController().signal, async () => p);
  for (const patch of [
    { accountId: randomUUID() },
    { clientId: randomUUID() },
    { resource: "https://other.invalid/mcp" },
    { policyHash: "a".repeat(64) },
    { sessionId: randomUUID() },
    { evidenceId: randomUUID() },
    { explicit: false },
    { generation: 0 },
    { expiresAt: 1 },
    { scopes: [] },
  ])
    await expect(grant({ ...proof, ...patch })).rejects.toThrow();
  await expect(grant(proof, "otr.files.read")).rejects.toThrow();
  const newGrant = await grant(proof);
  expect(newGrant.fileConsentGeneration).toBe(8);
  expect(newGrant.scopes).toContain("otr.files.write");
  expect(auth.scopes).toEqual(["otr.trips.read", "otr.trips.write"]);
});
