import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { ApiClientError, createApiClient, readLastApiFailure } from "./client";

const responseSchema = z.object({ id: z.string() });

function response(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

describe("OTR API client", () => {
  it("injects auth and validates typed responses", async () => {
    const fetchImplementation = async (_url: string, init?: RequestInit) => {
      expect(init?.headers).toEqual({ Authorization: "Bearer access-token" });
      return response(200, { id: "trip-1" });
    };

    const client = createApiClient({
      baseUrl: "https://api.example.com",
      accessToken: "access-token",
      fetchImplementation: fetchImplementation as typeof fetch,
    });

    await expect(client.get("/trips", responseSchema)).resolves.toEqual({
      id: "trip-1",
    });
  });

  it("sends typed JSON posts with auth and idempotency headers", async () => {
    const fetchImplementation = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(init).toMatchObject({
        method: "POST",
        headers: {
          Authorization: "Bearer access-token",
          "Content-Type": "application/json",
          "Idempotency-Key": "operation-1",
        },
        body: JSON.stringify({ title: "Train" }),
      });
      return response(200, { id: "expense-1" });
    });
    const client = createApiClient({
      baseUrl: "https://api.example.com",
      accessToken: "access-token",
      fetchImplementation: fetchImplementation as typeof fetch,
    });

    await expect(
      client.post("/expenses", { title: "Train" }, responseSchema, {
        "Idempotency-Key": "operation-1",
      }),
    ).resolves.toEqual({ id: "expense-1" });
  });

  it("normalizes HTTP and invalid-payload failures", async () => {
    const httpClient = createApiClient({
      baseUrl: "https://api.example.com",
      fetchImplementation: (async () => response(403, {})) as typeof fetch,
    });
    const invalidPayloadClient = createApiClient({
      baseUrl: "https://api.example.com",
      fetchImplementation: (async () => response(200, { id: 42 })) as typeof fetch,
    });

    await expect(httpClient.get("/trips", responseSchema)).rejects.toMatchObject({
      kind: "http",
      status: 403,
    } satisfies Partial<ApiClientError>);
    await expect(
      invalidPayloadClient.get("/trips", responseSchema),
    ).rejects.toMatchObject({ kind: "validation" } satisfies Partial<ApiClientError>);
    expect(readLastApiFailure()).toMatchObject({
      status: 200,
      code: "id:invalid_type",
    });
    // Timestamp digits are unrelated to the rejected payload.
    expect(JSON.stringify({ ...readLastApiFailure(), at: undefined })).not.toContain(
      "42",
    );
    const invalidFormatClient = createApiClient({
      baseUrl: "https://api.example.com",
      fetchImplementation: (async () =>
        response(200, { digest: "not-a-digest" })) as typeof fetch,
    });
    await expect(
      invalidFormatClient.get(
        "/trips",
        z.object({ digest: z.string().regex(/^[a-f0-9]{64}$/) }),
      ),
    ).rejects.toMatchObject({ kind: "validation" });
    expect(readLastApiFailure()?.code).toBe("digest:invalid_format(12 chars)");
    expect(JSON.stringify(readLastApiFailure())).not.toContain("not-a-digest");
  });

  it.each([
    { status: 503, header: "90", expected: 90_000, bounded: true },
    { status: 429, header: "Tue, 08 Dec 2026 00:02:00 GMT", expected: 120_000, bounded: false },
    { status: 503, header: "invalid", expected: undefined, bounded: true },
    { status: 429, header: "90", expected: 90_000, bounded: true, body: "<html>Rate limited</html>" },
    { status: 503, header: "Tue, 08 Dec 2026 00:02:00 GMT", expected: 120_000, bounded: true, body: "oversized" },
  ])("retains valid Retry-After on the tested transport (%j)", async ({ status, header, expected, bounded, body }) => {
    const now = Date.parse("2026-12-08T00:00:00Z");
    vi.spyOn(Date, "now").mockReturnValue(now);
    try {
      const client = createApiClient({
        baseUrl: "https://api.example.com",
        fetchImplementation: async () => new Response(body === "oversized" ? "x".repeat(8193) : body ?? "{}", {
          status, headers: { "Retry-After": header },
        }),
        ...(bounded ? { maxResponseBytes: 1024 } : {}),
      });
      await expect(client.get("/trips", responseSchema)).rejects.toMatchObject({
        status,
        retryAfterAt: expected === undefined ? undefined : now + expected,
      });
    } finally {
      vi.restoreAllMocks();
    }
  });

  it.each([
    ["empty", ""],
    ["plain text", "upstream conflict"],
    ["over limit", "x".repeat(8193)],
  ])(
    "keeps HTTP 409 when the bounded response body is %s",
    async (_case, body) => {
      const client = createApiClient({
        baseUrl: "https://api.example.com",
        maxResponseBytes: 4096,
        fetchImplementation: async () => new Response(body, { status: 409 }),
      });

      await expect(client.post("/trips", {}, responseSchema)).rejects.toMatchObject({
        kind: "http",
        status: 409,
      });
      expect(readLastApiFailure()).toMatchObject({ kind: "http", status: 409 });
    },
  );

  it("rejects retry advice from a response whose account scope expired during the read", async () => {
    let accountChanged = false;
    const client = createApiClient({
      baseUrl: "https://api.example.com",
      maxResponseBytes: 4096,
      assertRequestCurrent() {
        if (accountChanged) throw new Error("Account scope expired");
      },
      fetchImplementation: async () => new Response(
        new ReadableStream({
          pull() {
            accountChanged = true;
            throw new Error("Body unavailable");
          },
        }, { highWaterMark: 0 }),
        { status: 503, headers: { "Retry-After": "90" } },
      ),
    });

    await expect(client.get("/trips", responseSchema)).rejects.toMatchObject({
      kind: "network",
      status: undefined,
      retryAfterAt: undefined,
    });
  });

  it("does not turn an unreadable receipt lookup into HTTP 404 evidence", async () => {
    const client = createApiClient({
      baseUrl: "https://api.example.com",
      maxResponseBytes: 4096,
      fetchImplementation: async () => new Response("<html>Gateway unavailable</html>", { status: 404 }),
    });

    await expect(client.get("/trips/operations/fixture", responseSchema)).rejects.toMatchObject({
      kind: "validation",
      code: "INVALID_RESPONSE",
    });
  });

  it.each(["PROFILE_CONFLICT", "PROFILE_OPERATION_COLLISION"])(
    "exposes safe %s only for the Profile write route",
    async (code) => {
      const client = createApiClient({
        baseUrl: "https://api.example.com",
        maxResponseBytes: 4096,
        fetchImplementation: async () => Response.json({ error: { code } }, { status: 409 }),
      });
      await expect(client.post("/v1/account/private-profile/operations", {}, responseSchema))
        .rejects.toMatchObject({ status: 409, code });
      await expect(client.post("/trips", {}, responseSchema))
        .rejects.toMatchObject({ status: 409, code: undefined });
    },
  );

  it("records a failed route without identifiers, query or credentials", async () => {
    const client = createApiClient({
      baseUrl: "https://api.example.com",
      accessToken: "secret-token",
      fetchImplementation: (async () =>
        response(409, {
          error: { code: "STALE_REVIEW_CHECKPOINT", requestId: "trace-1" },
        })) as typeof fetch,
    });
    await expect(
      client.post(
        "/v2/trips/10000000-0000-4000-8000-000000000001/settlement-review?private=value",
        { private: "receipt" },
        responseSchema,
      ),
    ).rejects.toBeInstanceOf(ApiClientError);
    expect(readLastApiFailure()).toMatchObject({
      method: "POST",
      route: "/v2/trips/:id/settlement-review",
      status: 409,
      code: "STALE_REVIEW_CHECKPOINT",
      requestId: "trace-1",
    });
    expect(JSON.stringify(readLastApiFailure())).not.toMatch(
      /secret-token|private|receipt|10000000/,
    );
  });

  it("normalizes timeouts", async () => {
    const client = createApiClient({
      baseUrl: "https://api.example.com",
      timeoutMs: 1,
      fetchImplementation: ((_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        })) as typeof fetch,
    });

    await expect(client.get("/trips", responseSchema)).rejects.toMatchObject({
      kind: "timeout",
    } satisfies Partial<ApiClientError>);
  });

  it("refreshes after one 401 and replays the identical JSON request once", async () => {
    const fetchImplementation = vi
      .fn()
      .mockResolvedValueOnce(response(401, {}))
      .mockResolvedValueOnce(response(200, { id: "expense-1" }));
    const accessTokenProvider = vi
      .fn()
      .mockResolvedValueOnce("expired-token")
      .mockResolvedValueOnce("fresh-token");
    const client = createApiClient({
      baseUrl: "https://api.example.com",
      accessTokenProvider,
      fetchImplementation,
    });

    await expect(
      client.post("/expenses", { id: "stable-id" }, responseSchema, {
        "Idempotency-Key": "stable-operation",
      }),
    ).resolves.toEqual({ id: "expense-1" });

    expect(fetchImplementation).toHaveBeenCalledTimes(2);
    expect(fetchImplementation.mock.calls[0]?.[1]).toMatchObject({
      body: JSON.stringify({ id: "stable-id" }),
      headers: expect.objectContaining({
        Authorization: "Bearer expired-token",
        "Idempotency-Key": "stable-operation",
      }),
    });
    expect(fetchImplementation.mock.calls[1]?.[1]).toMatchObject({
      body: JSON.stringify({ id: "stable-id" }),
      headers: expect.objectContaining({
        Authorization: "Bearer fresh-token",
        "Idempotency-Key": "stable-operation",
      }),
    });
    expect(accessTokenProvider).toHaveBeenNthCalledWith(1, false);
    expect(accessTokenProvider).toHaveBeenNthCalledWith(2, true, "expired-token");
  });

  it("does not retry a second 401", async () => {
    const fetchImplementation = vi.fn(async () => response(401, {}));
    const accessTokenProvider = vi
      .fn()
      .mockResolvedValueOnce("expired-token")
      .mockResolvedValueOnce("fresh-token");
    const client = createApiClient({
      baseUrl: "https://api.example.com",
      accessTokenProvider,
      fetchImplementation,
    });

    await expect(client.get("/trips", responseSchema)).rejects.toMatchObject({
      status: 401,
    });
    expect(fetchImplementation).toHaveBeenCalledTimes(2);
    expect(accessTokenProvider).toHaveBeenCalledTimes(2);
  });
});

describe("bounded API metadata-only diagnostics", () => {
  const route =
    "/v2/trips/10000000-0000-4000-8000-000000000001/core/operations/10000000-0000-4000-8000-000000000002?private=secret";
  it.each([
    [
      "30000000-0000-4000-8000-000000000001",
      undefined,
      "30000000-0000-4000-8000-000000000001",
    ],
    [
      "PRIVATE_TOKEN",
      "30000000-0000-4000-8000-000000000002",
      "30000000-0000-4000-8000-000000000002",
    ],
    [{ token: "PRIVATE_TOKEN" }, "PRIVATE_HEADER", undefined],
  ])(
    "retains only a valid response request ID (%#)",
    async (bodyId, headerId, expected) => {
      const log = vi.spyOn(console, "info").mockImplementation(() => {});
      try {
        const client = createApiClient({
          baseUrl: "https://api.example.com",
          accessToken: "PRIVATE_TOKEN",
          maxResponseBytes: 1024,
          fetchImplementation: async () =>
            new Response(
              JSON.stringify({
                error: {
                  code: "CORE_EXECUTION_UNAVAILABLE",
                  requestId: bodyId,
                  message: "PRIVATE_BODY",
                },
              }),
              {
                status: 503,
                headers: headerId ? { "x-request-id": headerId } : undefined,
              },
            ),
        });
        await expect(
          client.post(route, { token: "PRIVATE_INTENT" }, responseSchema),
        ).rejects.toMatchObject({
          kind: "http",
          status: 503,
          requestId: expected,
          details: undefined,
        });
        expect(readLastApiFailure()).toMatchObject({
          requestId: expected,
          code: "CORE_EXECUTION_UNAVAILABLE",
        });
        expect(JSON.stringify([readLastApiFailure(), log.mock.calls])).not.toMatch(
          /PRIVATE_|private=/,
        );
      } finally {
        log.mockRestore();
      }
    },
  );
  it("retains safe Core HTTP status/code without changing original error mapping", async () => {
    const log = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      const client = createApiClient({
        baseUrl: "https://api.example.com",
        accessToken: "PRIVATE_TOKEN",
        maxResponseBytes: 128,
        fetchImplementation: async () =>
          new Response(
            JSON.stringify({
              error: {
                code: "CORE_EXECUTION_UNAVAILABLE",
                message: "PRIVATE_BODY",
                token: "PRIVATE_TOKEN",
              },
            }),
            { status: 503 },
          ),
      });
      await expect(client.get(route, responseSchema)).rejects.toMatchObject({
        kind: "http",
        status: 503,
        code: undefined,
      });
      expect(readLastApiFailure()).toMatchObject({
        route: "/v2/trips/:id/core/operations/:id",
        kind: "http",
        status: 503,
        code: "CORE_EXECUTION_UNAVAILABLE",
      });
      expect(JSON.stringify([readLastApiFailure(), log.mock.calls])).not.toMatch(
        /PRIVATE_|private=|10000000/,
      );
    } finally {
      log.mockRestore();
    }
  });
  it.each([
    ["GET", "collection", 503, "CORE_CONNECTION_BUSY"],
    ["GET", "collection", 403, undefined],
    ["GET", "access-loss", 503, undefined],
    ["POST", "collection", 503, undefined],
  ] as const)("preserves bounded busy only for the exact collection read (%s %s %s)", async (
    method, endpoint, status, code,
  ) => {
    const client = createApiClient({
      baseUrl: "https://api.example.com",
      maxResponseBytes: 1024,
      fetchImplementation: async () => new Response(JSON.stringify({
        error: { code: "CORE_CONNECTION_BUSY", message: "PRIVATE_BODY" },
      }), { status }),
    });
    const path = "/v2/trips/10000000-0000-4000-8000-000000000001/core/" + endpoint;
    const result = method === "GET"
      ? client.get(path, responseSchema)
      : client.post(path, {}, responseSchema);
    await expect(result).rejects.toMatchObject({ kind: "http", status, code, details: undefined });
    expect(readLastApiFailure()).toMatchObject({ status, code });
  });
  it("records actual missing-stream code without choosing a fetch replacement", async () => {
    const client = createApiClient({
      baseUrl: "https://api.example.com",
      maxResponseBytes: 128,
      fetchImplementation: async () => new Response(null, { status: 200 }),
    });
    await expect(client.get(route, responseSchema)).rejects.toMatchObject({
      code: "STREAM_UNAVAILABLE",
    });
    expect(readLastApiFailure()).toMatchObject({
      kind: "validation",
      code: "STREAM_UNAVAILABLE",
    });
  });
  it("records existing bounded-body limit failure without retaining content", async () => {
    const client = createApiClient({
      baseUrl: "https://api.example.com",
      maxResponseBytes: 4,
      fetchImplementation: async () =>
        new Response(JSON.stringify({ id: "PRIVATE_BODY" }), { status: 200 }),
    });
    await expect(client.get(route, responseSchema)).rejects.toMatchObject({
      code: "BODY_LIMIT",
    });
    expect(readLastApiFailure()?.code).toBe("BODY_LIMIT");
    expect(JSON.stringify(readLastApiFailure())).not.toContain("PRIVATE_BODY");
  });
  it("does not log arbitrary response error codes", async () => {
    const client = createApiClient({
      baseUrl: "https://api.example.com",
      maxResponseBytes: 128,
      fetchImplementation: async () =>
        new Response(JSON.stringify({ error: { code: "PRIVATE_UNTRUSTED_CODE" } }), {
          status: 503,
        }),
    });
    await expect(client.get(route, responseSchema)).rejects.toBeInstanceOf(
      ApiClientError,
    );
    expect(readLastApiFailure()?.code).toBeUndefined();
    expect(JSON.stringify(readLastApiFailure())).not.toContain("PRIVATE_UNTRUSTED");
  });
});

it("bounded diagnostic identifies safe error stage/name without exception messages", async () => {
  for (const stage of ["AUTH", "FETCH", "READ", "VALIDATE"] as const) {
    const fail = () => {
      throw new TypeError("PRIVATE_EXCEPTION_BODY");
    };
    const client = createApiClient({
      baseUrl: "https://api.example.com",
      maxResponseBytes: 128,
      ...(stage === "AUTH" ? { accessTokenProvider: async () => fail() } : {}),
      fetchImplementation: async () => {
        if (stage === "FETCH") return fail();
        const response = new Response(JSON.stringify({ id: "okay" }), { status: 200 });
        if (stage === "READ")
          Object.defineProperty(response, "body", { value: { getReader: fail } });
        return response;
      },
    });
    const schema = stage === "VALIDATE" ? z.unknown().transform(fail) : responseSchema;
    await expect(
      client.get(
        "/v2/trips/10000000-0000-4000-8000-000000000001/core/operations/10000000-0000-4000-8000-000000000002",
        schema,
      ),
    ).rejects.toBeInstanceOf(ApiClientError);
    expect(readLastApiFailure()).toMatchObject({
      kind: "network",
      stage,
      errorName: "TypeError",
    });
    expect(JSON.stringify(readLastApiFailure())).not.toContain("PRIVATE_EXCEPTION");
  }
});


it.each([
  ["GET", "/v2/import-batches/10000000-0000-4000-8000-000000000001/interpretations/intake/capability?tripId=synthetic", true],
  ["POST", "/v2/import-batches/10000000-0000-4000-8000-000000000001/interpretations/intake/capability", false],
  ["GET", "/v2/import-batches/10000000-0000-4000-8000-000000000001/interpretations/intake/capability/other", false],
  ["GET", "/v2/trips/10000000-0000-4000-8000-000000000001/core", false],
])("exposes missing-endpoint provenance only for capability GET (%s %s)", async (method, path, visible) => {
  const client = createApiClient({baseUrl: "https://api.example.com", maxResponseBytes: 4096,
    fetchImplementation: async () => Response.json({error: {code: "NOT_FOUND"}}, {status: 404}),
  });
  const request = method === "GET" ? client.get(path, responseSchema) : client.post(path, {}, responseSchema);
  await expect(request).rejects.toMatchObject({status: 404, code: visible ? "NOT_FOUND" : undefined});
});

describe("directed invitation account mismatch", () => {
  const invitation = "/v1/account/directed-invitations/0e683b9d-9864-4edf-b145-8708b149e821";
  it.each([
    [invitation, 404, "DIRECTED_INVITE_NOT_VISIBLE"],
    [invitation, 503, undefined],
    ["/v1/account/directed-invitations", 404, undefined],
  ])("preserves only an authoritative detail absence from %s (%i)", async (path, status, code) => {
    const client = createApiClient({
      baseUrl: "https://api.example.com",
      maxResponseBytes: 4096,
      fetchImplementation: (async () => Response.json({
        error: { code: "DIRECTED_INVITE_NOT_VISIBLE", message: "PRIVATE_BODY" },
      }, { status })) as typeof fetch,
    });
    await expect(client.get(path, responseSchema)).rejects.toMatchObject({ status, code });
  });
});
