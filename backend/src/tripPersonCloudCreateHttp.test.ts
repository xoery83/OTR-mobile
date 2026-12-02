import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import {
  tripPersonCloudCreateBoundary,
  PersonCloudCreateError,
} from "./tripPersonCloudCreateHttp";

function fixture() {
  const actor = randomUUID(),
    trip = randomUUID();
  const request = {
    version: 1 as const,
    operationId: randomUUID(),
    tripId: trip,
    personId: randomUUID(),
    tripCreateOperationId: randomUUID(),
    dataOwnership: "CLOUD_SHARED_AUTHORED" as const,
    displayName: "Traveler 中文",
  };
  const receipt = {
    receiptVersion: 1 as const,
    actorAccountId: actor,
    request,
    person: {
      personId: request.personId,
      tripId: trip,
      displayName: request.displayName,
      status: "unlinked" as const,
      userId: null,
      participationActive: true as const,
      participationRevision: 0 as const,
    },
    acceptedAt: "2026-10-24T00:00:00Z",
  };
  const port = {
    create: vi.fn(async () => receipt),
    receipt: vi.fn(async () => receipt),
  };
  const canRead = vi.fn(async () => true);
  const post = (body: unknown = request, key = request.operationId, suffix = "") =>
    new Request(`https://dev.invalid/v2/trips/${trip}/people${suffix}`, {
      method: "POST",
      headers: { "Idempotency-Key": key },
      body: JSON.stringify(body),
    });
  const get = () =>
    new Request(
      `https://dev.invalid/v2/trips/${trip}/person-create-operations/${request.operationId}`,
    );
  return { actor, trip, request, receipt, port, canRead, post, get };
}
it("keeps existing-Owner v2 closed without an explicitly qualified owning port", async () => {
  const f = fixture();
  const { tripCreateOperationId: _, ...common } = f.request;
  const request = {
    ...common,
    version: 2,
    expectedEpoch: randomUUID(),
    expectedAccessRevision: 1,
  };
  const response = await tripPersonCloudCreateBoundary(
    f.post(request),
    f.actor,
    f.canRead,
    f.port,
  );
  expect(response.status).toBe(503);
  expect(f.port.create).not.toHaveBeenCalled();
});

it("binds v2 to the authenticated actor and exact request while keeping its original GET readable", async () => {
  const f = fixture();
  const { tripCreateOperationId: _, ...common } = f.request;
  const request = {
    ...common,
    version: 2 as const,
    expectedEpoch: randomUUID(),
    expectedAccessRevision: 2,
  };
  const receipt = { ...f.receipt, receiptVersion: 2 as const, request };
  const port = {
    existingOwnerV2: true as const,
    create: vi.fn(async () => receipt),
    receipt: vi.fn(async () => receipt),
  };
  const created = await tripPersonCloudCreateBoundary(
    f.post(request),
    f.actor,
    f.canRead,
    port,
  );
  expect(created.status).toBe(201);
  expect(port.create).toHaveBeenCalledWith(f.actor, request);
  // Closing new writes does not close original-operation recovery.
  const read = await tripPersonCloudCreateBoundary(f.get(), f.actor, f.canRead, {
    ...port,
    existingOwnerV2: undefined,
  });
  expect(read.status).toBe(200);
  expect(await read.json()).toEqual(receipt);
  f.canRead.mockResolvedValue(false);
  expect(
    (await tripPersonCloudCreateBoundary(f.get(), f.actor, f.canRead, port)).status,
  ).toBe(403);
});

it("uses the authenticated Actor and exact authored request, without granting an Account connection", async () => {
  const f = fixture();
  const result = await tripPersonCloudCreateBoundary(
    f.post(),
    f.actor,
    f.canRead,
    f.port,
  );
  expect(result.status).toBe(201);
  expect(f.port.create).toHaveBeenCalledWith(f.actor, f.request);
  expect(await result.json()).toEqual(f.receipt);
  expect(result.headers.get("Cache-Control")).toBe("private, no-store");
  expect(result.headers.get("Vary")).toBe("Authorization");
  expect(f.canRead).toHaveBeenCalledTimes(2);
});
it("returns only the exact permission-qualified immutable operation result", async () => {
  const f = fixture();
  const result = await tripPersonCloudCreateBoundary(f.get(), f.actor, f.canRead, f.port);
  expect(result.status).toBe(200);
  expect(f.port.receipt).toHaveBeenCalledWith(f.actor, f.trip, f.request.operationId);
  f.port.receipt.mockResolvedValueOnce(null as never);
  const missing = await tripPersonCloudCreateBoundary(
    f.get(),
    f.actor,
    f.canRead,
    f.port,
  );
  expect(missing.status).toBe(404);
  expect(await missing.json()).toMatchObject({
    error: { code: "PERSON_CREATE_NOT_FOUND" },
  });
});
it.each([
  "extraActor",
  "differentTrip",
  "privateIntent",
  "identityClaim",
  "key",
  "query",
  "oversize",
])("rejects %s before the owning port", async (kind) => {
  const f = fixture();
  const body =
    kind === "extraActor"
      ? { ...f.request, actorAccountId: randomUUID() }
      : kind === "differentTrip"
        ? { ...f.request, tripId: randomUUID() }
        : kind === "privateIntent"
          ? { ...f.request, dataOwnership: "LOCAL_PRIVATE" }
          : kind === "identityClaim"
            ? { ...f.request, userId: randomUUID() }
            : kind === "oversize"
              ? { ...f.request, displayName: "x".repeat(8193) }
              : f.request;
  const result = await tripPersonCloudCreateBoundary(
    f.post(
      body,
      kind === "key" ? randomUUID() : f.request.operationId,
      kind === "query" ? "?actor=other" : "",
    ),
    f.actor,
    f.canRead,
    f.port,
  );
  expect(result.status).toBe(400);
  expect(f.port.create).not.toHaveBeenCalled();
});
it("fails closed for missing capability and revoked Trip access", async () => {
  const f = fixture();
  expect((await tripPersonCloudCreateBoundary(f.post(), f.actor, f.canRead)).status).toBe(
    503,
  );
  f.canRead.mockResolvedValue(false);
  expect(
    (await tripPersonCloudCreateBoundary(f.post(), f.actor, f.canRead, f.port)).status,
  ).toBe(403);
  expect(f.port.create).not.toHaveBeenCalled();
  f.canRead.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  expect(
    (await tripPersonCloudCreateBoundary(f.post(), f.actor, f.canRead, f.port)).status,
  ).toBe(403);
});
it.each(["actor", "operation", "person", "trip", "linkedAccount"])(
  "does not expose a mismatched %s receipt",
  async (kind) => {
    const f = fixture();
    const bad = {
      ...f.receipt,
      ...(kind === "actor" ? { actorAccountId: randomUUID() } : {}),
      request: {
        ...f.request,
        ...(kind === "operation" ? { operationId: randomUUID() } : {}),
        ...(kind === "trip" ? { tripId: randomUUID() } : {}),
      },
      person: {
        ...f.receipt.person,
        ...(kind === "person" ? { personId: randomUUID() } : {}),
        ...(kind === "linkedAccount" ? { userId: randomUUID() } : {}),
      },
    };
    f.port.receipt.mockResolvedValueOnce(bad as never);
    expect(
      (await tripPersonCloudCreateBoundary(f.get(), f.actor, f.canRead, f.port)).status,
    ).toBe(503);
  },
);
it("returns only safe classified errors and never private database diagnostics", async () => {
  const f = fixture();
  f.port.create.mockRejectedValueOnce(new Error("secret-database-detail"));
  const response = await tripPersonCloudCreateBoundary(
    f.post(),
    f.actor,
    f.canRead,
    f.port,
  );
  expect(response.status).toBe(503);
  expect(await response.text()).not.toContain("secret-database-detail");
  f.port.create.mockRejectedValueOnce(
    new PersonCloudCreateError(409, "PERSON_CREATE_CONFLICT"),
  );
  const conflict = await tripPersonCloudCreateBoundary(
    f.post(),
    f.actor,
    f.canRead,
    f.port,
  );
  expect(conflict.status).toBe(409);
});

it("requires explicit v3 negotiation and keeps v1 receipt parsing unchanged", async () => {
  const f = fixture();
  const { tripCreateOperationId: omitted, ...common } = f.request;
  const request = { ...common, version: 3 as const, expectedEpoch: randomUUID() };
  const receipt = { ...f.receipt, receiptVersion: 3 as const, request };
  const additive = {
    available: vi.fn(async () => true),
    create: vi.fn(async () => receipt),
    receipt: vi.fn(async (): Promise<typeof receipt | null> => receipt),
  };
  const port = { ...f.port, additive };
  const negotiate = (base: Request) => {
    base.headers.set("OTR-Person-Create-Version", "3");
    return base;
  };
  expect((await tripPersonCloudCreateBoundary(f.post(request), f.actor, f.canRead, port)).status).toBe(400);
  expect((await tripPersonCloudCreateBoundary(negotiate(f.post(request)), f.actor, f.canRead, f.port)).status).toBe(503);
  expect((await tripPersonCloudCreateBoundary(
    negotiate(f.post({ ...request, expectedAccessRevision: 1 })), f.actor, f.canRead, port,
  )).status).toBe(400);
  expect(additive.create).not.toHaveBeenCalled();
  expect((await tripPersonCloudCreateBoundary(negotiate(f.post(request)), f.actor, f.canRead, port)).status).toBe(201);
  expect(additive.create).toHaveBeenCalledExactlyOnceWith(f.actor, request);
  expect(await (await tripPersonCloudCreateBoundary(negotiate(f.get()), f.actor, f.canRead, port)).json()).toEqual(receipt);
  expect(await (await tripPersonCloudCreateBoundary(f.get(), f.actor, f.canRead, port)).json()).toEqual(f.receipt);
  f.canRead.mockResolvedValue(false);
  expect((await tripPersonCloudCreateBoundary(negotiate(f.get()), f.actor, f.canRead, port)).status).toBe(403);
  expect(additive.receipt).toHaveBeenCalledOnce();
  f.canRead.mockResolvedValue(true);
  additive.receipt.mockResolvedValue(null);
  const absent = await tripPersonCloudCreateBoundary(negotiate(f.get()), f.actor, f.canRead, port);
  expect(absent.status).toBe(404);
  expect(await absent.json()).toMatchObject({ error: { code: "PERSON_CREATE_V3_NOT_FOUND" } });
});
