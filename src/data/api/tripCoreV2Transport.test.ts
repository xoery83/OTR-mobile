import { CoreCommandLockRolledBackError } from "../../../backend/src/tripCoreV2PgStorage";
import type { CoreHttpConnection } from "../../../backend/src/tripCoreV2Http";
import { createSustainedDevTripPorts } from "../../../backend/src/tripSustainedRuntime";
import { coreClosedCapabilities, coreCommandLockRolledBackCode } from "../../domain/trip/tripCoreV2Commands";
import { sourcePlanReadFixture } from "../repositories/__fixtures__/sourcePlanRead";
import { publicationFixture } from "../../../backend/src/__fixtures__/tripCoreV2CandidatePublication";
import { candidatePublicationRequestHash } from "../../domain/trip/tripCoreV2CandidatePublication";
import { createHash, randomUUID } from "node:crypto";
import { it, expect, vi } from "vitest";
import { ConfirmedRollbackError } from "./client";
import { createCoreV2Transport } from "./tripCoreV2Transport";
import {
  createDevBackendHandler,
  type DevBackendGateway,
} from "../../../backend/src/app";
import {
  captureAccountRequestContext,
  beginAccountTransition,
  endAccountTransition,
} from "../auth/accountRequestContext";
vi.mock("../auth/sessionAccessToken", () => ({ sessionAccessToken: vi.fn() }));
const actor = randomUUID(),
  trip = randomUUID();
const hash = async (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const token = async () => ({ token: "valid", userId: actor });
it("negotiates v2 CLOSED through the actual authenticated API and HTTP handler", async () => {
  const handler = createDevBackendHandler({
    gateway: {
      validateAccessToken: async (t: string) => (t === "valid" ? { id: actor, accountClass: "NORMAL_ACCOUNT" } : null),
      canReadTrip: async () => true,
    } as unknown as DevBackendGateway,
  });
  const transport = createCoreV2Transport(
    async () => actor,
    hash,
    {
      baseUrl: "http://core.local",
      fetchImplementation: async (input, init) => handler(new Request(input, init)),
    },
    token,
  );
  const context = await captureAccountRequestContext(trip, async () => actor);
  expect(await transport.capabilities(context)).toMatchObject({
    activationState: "CLOSED",
    contractVersion: 2,
    enabledCommands: [],
  });
});
it("does not reinterpret unavailable replay or another operation's status as absence", async () => {
  const operation = randomUUID(),
    context = await captureAccountRequestContext(trip, async () => actor);
  let code = 503;
  const transport = createCoreV2Transport(
    async () => actor,
    hash,
    {
      baseUrl: "http://core.local",
      fetchImplementation: async () =>
        new Response(JSON.stringify({ error: { code: "CORE_REPLAY_UNAVAILABLE" } }), {
          status: code,
        }),
    },
    token,
  );
  await expect(transport.receipt(context, operation)).rejects.toMatchObject({
    status: 503,
  });
  code = 404;
  expect(await transport.receipt(context, operation)).toBeNull();
  const wrong = createCoreV2Transport(
    async () => actor,
    hash,
    {
      baseUrl: "http://core.local",
      fetchImplementation: async () =>
        new Response(
          JSON.stringify({
            projection: "STATUS_ONLY",
            domainReceiptId: randomUUID(),
            receiptSha256: "a".repeat(64),
            operationId: randomUUID(),
            outcome: "APPLIED",
            targetRevision: null,
          }),
        ),
    },
    token,
  );
  await expect(wrong.receipt(context, operation)).rejects.toThrow(
    "CORE_RECEIPT_SCOPE_MISMATCH",
  );
});
it("fences a late capability response after A→B→A", async () => {
  const ctx = await captureAccountRequestContext(trip, async () => actor);
  const transport = createCoreV2Transport(
    async () => actor,
    hash,
    {
      baseUrl: "http://core.local",
      fetchImplementation: async () => {
        const lease = await beginAccountTransition();
        endAccountTransition(lease);
        return new Response("{}");
      },
    },
    token,
  );
  await expect(transport.capabilities(ctx)).rejects.toThrow();
});

it("validates publication request/response scope and rejects a late account-switched result", async () => {
  const { request: publication } = await publicationFixture();
  for (const candidate of publication.candidates) {
    candidate.accountId = actor;
    candidate.tripId = trip;
  }
  const result = {
    publicationVersion: 2 as const,
    publicationId: publication.publicationId,
    accountId: actor,
    tripId: trip,
    sourceId: publication.sourceId,
    sourceRevision: publication.sourceRevision,
    runId: publication.runId,
    inputCatalogSha256: publication.inputCatalogSha256,
    requestSha256: await candidatePublicationRequestHash(publication, hash),
    candidates: publication.candidates.map((c) => ({
      candidateId: c.candidateId,
      candidateSha256: "a".repeat(64),
      status: "QUALIFIED" as const,
      errorCode: null,
    })),
  };
  let current = actor,
    wrong = false,
    switchAccount = false;
  const transport = createCoreV2Transport(
    async () => current,
    hash,
    {
      baseUrl: "http://core.local",
      fetchImplementation: async (input, init) => {
        expect(String(input)).toContain("/source-candidates/publish");
        expect(JSON.parse(String(init?.body))).toEqual(publication);
        if (switchAccount) current = randomUUID();
        return new Response(
          JSON.stringify({ ...result, accountId: wrong ? randomUUID() : actor }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    },
    token,
  );
  const context = await captureAccountRequestContext(trip, async () => actor);
  expect(await transport.publishSourceCandidates(context, publication)).toEqual(result);
  wrong = true;
  await expect(transport.publishSourceCandidates(context, publication)).rejects.toThrow(
    "CORE_PUBLICATION_SCOPE_MISMATCH",
  );
  wrong = false;
  switchAccount = true;
  await expect(transport.publishSourceCandidates(context, publication)).rejects.toThrow();
});

it("allows a bounded normal Core receipt after the global fifteen-second default", async () => {
  vi.useFakeTimers();
  try {
    const operation = randomUUID();
    const context = await captureAccountRequestContext(trip, async () => actor);
    const transport = createCoreV2Transport(
      async () => actor,
      hash,
      {
        baseUrl: "http://core.local",
        timeoutMs: 60_000,
        fetchImplementation: async () =>
          new Promise<Response>((resolve) =>
            setTimeout(
              () =>
                resolve(
                  new Response(
                    JSON.stringify({
                      projection: "STATUS_ONLY",
                      domainReceiptId: randomUUID(),
                      receiptSha256: "a".repeat(64),
                      operationId: operation,
                      outcome: "APPLIED",
                      targetRevision: null,
                    }),
                  ),
                ),
              18_000,
            ),
          ),
      },
      token,
    );
    const result = transport.receipt(context, operation);
    await vi.advanceTimersByTimeAsync(18_000);
    expect(await result).toMatchObject({
      projection: "STATUS_ONLY",
      operationId: operation,
    });
  } finally {
    vi.useRealTimers();
  }
});

it("keeps the normal Core sixty-second deadline finite", async () => {
  vi.useFakeTimers();
  try {
    const context = await captureAccountRequestContext(trip, async () => actor);
    const transport = createCoreV2Transport(
      async () => actor,
      hash,
      {
        baseUrl: "http://core.local",
        timeoutMs: 60_000,
        fetchImplementation: async () => new Promise<Response>(() => {}),
      },
      token,
    );
    const assertion = expect(
      transport.receipt(context, randomUUID()),
    ).rejects.toMatchObject({ kind: "timeout", code: "REQUEST_TIMEOUT" });
    await vi.advanceTimersByTimeAsync(60_000);
    await assertion;
  } finally {
    vi.useRealTimers();
  }
});

it("fences a long normal Core receipt after an account generation change", async () => {
  vi.useFakeTimers();
  try {
    const operation = randomUUID();
    const context = await captureAccountRequestContext(trip, async () => actor);
    const transport = createCoreV2Transport(
      async () => actor,
      hash,
      {
        baseUrl: "http://core.local",
        timeoutMs: 60_000,
        fetchImplementation: async () =>
          new Promise<Response>((resolve) =>
            setTimeout(
              () =>
                resolve(
                  new Response(
                    JSON.stringify({
                      projection: "STATUS_ONLY",
                      domainReceiptId: randomUUID(),
                      receiptSha256: "a".repeat(64),
                      operationId: operation,
                      outcome: "APPLIED",
                      targetRevision: null,
                    }),
                  ),
                ),
              18_000,
            ),
          ),
      },
      token,
    );
    const assertion = expect(transport.receipt(context, operation)).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(16_000);
    const lease = await beginAccountTransition();
    endAccountTransition(lease);
    await vi.advanceTimersByTimeAsync(2_000);
    await assertion;
  } finally {
    vi.useRealTimers();
  }
});

it("reads the existing Source Plan endpoint with exact Actor/Trip/Plan and status bindings, without POST", async () => {
  const response = sourcePlanReadFixture(actor, trip),
    calls: Request[] = [];
  const context = await captureAccountRequestContext(trip, async () => actor);
  const transport = createCoreV2Transport(
    async () => actor,
    hash,
    {
      baseUrl: "http://core.local",
      fetchImplementation: async (input, init) => {
        calls.push(new Request(input, init));
        return new Response(JSON.stringify(response));
      },
    },
    token,
  );
  expect(await transport.sourcePlan(context, response.plan.planId)).toEqual(response);
  expect(calls).toHaveLength(1);
  expect(calls[0].method).toBe("GET");
  expect(calls[0].url).toBe(
    `http://core.local/v2/trips/${trip}/core/source-plans/${response.plan.planId}`,
  );
  const foreign = randomUUID();
  response.plan.accountId = foreign;
  const purpose = response.plan.slots[0].outputPurpose;
  if ("accountId" in purpose) purpose.accountId = foreign;
  await expect(transport.sourcePlan(context, response.plan.planId)).rejects.toThrow(
    "CORE_SOURCE_PLAN_SCOPE_MISMATCH",
  );
});
it("does not treat unavailable, forged target/status or foreign Plan as a completed Source association", async () => {
  let response = sourcePlanReadFixture(actor, trip),
    code = 200;
  const context = await captureAccountRequestContext(trip, async () => actor);
  const transport = createCoreV2Transport(
    async () => actor,
    hash,
    {
      baseUrl: "http://core.local",
      fetchImplementation: async () =>
        new Response(
          JSON.stringify(code === 200 ? response : { error: { code: "NOT_VISIBLE" } }),
          { status: code },
        ),
    },
    token,
  );
  const planId = response.plan.planId;
  response.status.slots[0].targetId = randomUUID();
  await expect(transport.sourcePlan(context, planId)).rejects.toThrow();
  response = sourcePlanReadFixture(actor, trip);
  await expect(transport.sourcePlan(context, planId)).rejects.toThrow(
    "CORE_SOURCE_PLAN_SCOPE_MISMATCH",
  );
  code = 503;
  await expect(transport.sourcePlan(context, planId)).rejects.toMatchObject({
    status: 503,
  });
  code = 404;
  await expect(transport.sourcePlan(context, planId)).resolves.toBeNull();
});

it("sends only the validated operation capability context; Manual URL is unchanged", async () => {
  const advertised: (string | null)[] = [];
  const urls: string[] = [],
    operation = randomUUID();
  const capabilities = vi.fn(async () => coreClosedCapabilities);
  const runtime = createSustainedDevTripPorts(
    {
      create: {} as never,
      metadata: {} as never,
      core: { hash, read: { capabilities } } as never,
    },
    true,
  )!;
  const handler = createDevBackendHandler({
    gateway: {
      validateAccessToken: async (value: string) =>
        value === "valid" ? { id: actor, accountClass: "NORMAL_ACCOUNT" } : null,
      canReadTrip: async () => true,
    } as unknown as DevBackendGateway,
    coreConnection: runtime.coreConnection,
  });
  const transport = createCoreV2Transport(
    async () => actor,
    hash,
    {
      baseUrl: "http://core.local",
      fetchImplementation: async (input, init) => {
        urls.push(String(input));
        advertised.push(new Headers(init?.headers).get("X-OTR-Core-Authored-Flight"));
        return handler(new Request(input, init));
      },
    },
    token,
  );
  const context = await captureAccountRequestContext(trip, async () => actor);
  await transport.capabilities(context);
  await transport.capabilities(context, operation);
  expect(urls.map((u) => new URL(u).search)).toEqual(["", "?operationId=" + operation]);
  await expect(transport.capabilities(context, "bad")).rejects.toThrow();
  expect(urls).toHaveLength(2);
  expect(advertised).toEqual(["1", "1"]);
  expect(capabilities.mock.calls).toEqual([
    [actor, trip],
    [actor, trip, operation],
  ]);
});


it.each(["confirmed", "generic", "mismatched request", "unreadable body"] as const)(
  "clears only the authenticated and matching command rollback: %s",
  async (scenario) => {
    const host = createDevBackendHandler({
      gateway: {
        validateAccessToken: async (value: string) =>
          value === "valid" ? { id: actor, accountClass: "NORMAL_ACCOUNT" } : null,
        canReadTrip: async () => true,
      } as unknown as DevBackendGateway,
      coreConnection: {
        hash,
        commands: {
          withLockedCommand: async () => {
            if (scenario === "generic") throw Object.assign(Error("lock timeout"), { code: "55P03" });
            throw new CoreCommandLockRolledBackError(Error("lock timeout"));
          },
        },
      } as unknown as CoreHttpConnection,
    });
    const transport = createCoreV2Transport(
      async () => actor, hash, {
        baseUrl: "http://core.local",
        fetchImplementation: async (input, init) => {
          const response = await host(new Request(input, init));
          if (scenario === "mismatched request") response.headers.set("X-Request-Id", randomUUID());
          if (scenario === "unreadable body") {
            const headers = new Headers(response.headers);
            headers.set("Retry-After", "Wed, 01 Jan 2031 00:00:00 GMT");
            return new Response("<html>Gateway unavailable</html>", { status: response.status, headers });
          }
          return response;
        },
      },
      token,
    );
    const context = await captureAccountRequestContext(trip, async () => actor);
    const target = randomUUID();
    const before = vi.fn();
    const rejected = vi.fn();
    const submit = transport.submit(context, {
      contractVersion: 2,
      intentVersion: 2,
      operationId: randomUUID(),
      tripId: trip,
      command: "SET_ITEM_TEXT",
      target: { kind: "ITEM", id: target },
      baseVector: [{ kind: "ITEM", id: target, revision: 1 }],
      admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
      payload: { description: "test" },
    }, before, rejected);
    await expect(submit).rejects.toMatchObject({
      status: 503,
      code: scenario === "confirmed" ? coreCommandLockRolledBackCode : undefined,
    });
    if (scenario === "confirmed")
      await expect(submit).rejects.toBeInstanceOf(ConfirmedRollbackError);
    else await expect(submit).rejects.not.toBeInstanceOf(ConfirmedRollbackError);
    if (scenario === "unreadable body") {
      await expect(submit).rejects.toMatchObject({ retryAfterAt: Date.parse("2031-01-01T00:00:00Z") });
    }
    expect(before).toHaveBeenCalledOnce();
    expect(rejected).toHaveBeenCalledTimes(scenario === "confirmed" ? 1 : 0);
  },
);
