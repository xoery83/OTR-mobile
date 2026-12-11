import { describe, expect, it } from "vitest";
import { createMcpIssuerDeploymentPorts, type IssuerDatabaseConfig } from "./deploymentPorts";

const state = {
  host: "127.0.0.1",
  user: "isolated_issuer",
  database: "isolated_oauth",
  password: "isolated-fixture-placeholder",
};

function create(authority: IssuerDatabaseConfig) {
  return createMcpIssuerDeploymentPorts({
    authIssuer: "https://auth.example.invalid/auth/v1",
    publishableKey: "sb_publishable_isolated_fixture",
    maxIdentityLifetimeMs: 60_000,
    state,
    authority,
  });
}

describe("candidate deployment ports", () => {
  it.each([
    { ...state, host: "pg.example.invalid" },
    { ...state, host: "pg.example.invalid", ssl: { ca: "fixture", rejectUnauthorized: false } } as IssuerDatabaseConfig,
    { ...state, host: "pg.example.invalid", ssl: { ca: "fixture", checkServerIdentity: () => undefined } } as IssuerDatabaseConfig,
    { ...state, password: "" },
  ])("rejects unqualified database configuration before connecting", (authority) => {
    expect(() => create(authority)).toThrow(/dedicated credentials and verified TLS/);
  });

  it("requires both pools to target the same database", () => {
    expect(() => create({ ...state, database: "another_oauth" })).toThrow(/share the same database/);
  });

  it("provides independently managed state and authority query capacity", async () => {
    const ports = create(state);
    expect(typeof ports.statePool.connect).toBe("function");
    const signal = AbortSignal.abort();
    await expect(ports.statusQuery("SELECT 1", [], signal)).rejects.toMatchObject({ name: "AbortError" });
    await ports.close();
  });
});
