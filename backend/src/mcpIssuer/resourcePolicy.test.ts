import { describe, expect, it } from "vitest";
import { isExactMcpResource, permitsMcpTokenResource } from "./resourcePolicy";

const resource = "https://mcp.example.invalid/mcp";
const other = "https://other.example.invalid/mcp";
const authorization = { resource: [resource], resources: { [resource]: "openid" } };
const refresh = { grant_type: "refresh_token" };
const exchange = { grant_type: "authorization_code" };

describe("MCP issuer resource binding", () => {
  it("accepts only one exact stored indicator", () => {
    expect(isExactMcpResource(resource, resource)).toBe(true);
    expect(isExactMcpResource([resource], resource)).toBe(true);
    for (const value of [undefined, [], [resource, resource], [resource, other], other]) {
      expect(isExactMcpResource(value, resource)).toBe(false);
    }
  });

  it("inherits the durable grant resource when a refresh omits its target", () => {
    expect(permitsMcpTokenResource(refresh, authorization, resource)).toBe(true);
    expect(
      permitsMcpTokenResource({ ...refresh, resource }, authorization, resource),
    ).toBe(true);
    expect(permitsMcpTokenResource(exchange, authorization, resource)).toBe(false);
    expect(
      permitsMcpTokenResource({ ...exchange, resource }, authorization, resource),
    ).toBe(true);
  });

  it("rejects missing, changed or broader original authorization", () => {
    for (const original of [
      {},
      { resources: authorization.resources },
      { resource },
      { resource: other, resources: authorization.resources },
      { resource, resources: { [other]: "openid" } },
      { resource, resources: { [resource]: "openid", [other]: "openid" } },
      { resource, resources: { [resource]: "openid email" } },
    ]) {
      expect(permitsMcpTokenResource(refresh, original, resource)).toBe(false);
      expect(permitsMcpTokenResource({ ...refresh, resource }, original, resource)).toBe(
        false,
      );
    }
  });

  it("rejects expansion, duplicates, empty targets and unsupported grants", () => {
    for (const value of [other, [resource, resource], [resource, other], "", null]) {
      expect(
        permitsMcpTokenResource({ ...refresh, resource: value }, authorization, resource),
      ).toBe(false);
    }
    expect(
      permitsMcpTokenResource(
        { grant_type: "client_credentials", resource },
        authorization,
        resource,
      ),
    ).toBe(false);
  });
});
