import { randomUUID } from "node:crypto";
import { createDevBackendHandler, type DevBackendGateway } from "./app";
import type { CorePgConnection, CorePgLease } from "./tripCoreV2PgStorage";
import { describe, expect, it, vi } from "vitest";
import { devTripInvitationOrigin, shareTripInvitationUrl, compactDevTripInvitationUrl } from "../../src/domain/trip/tripInvitationLink";
import { composeTripInvitationPreview, createTripInvitationPreviewHandler, tripInvitationPreviewPath } from "./tripInvitationPreview";

const route = new URL(tripInvitationPreviewPath, devTripInvitationOrigin);
const invitation = { tripId: randomUUID(), inviteId: randomUUID(), token: "synthetic-bearer" };
const legacy = shareTripInvitationUrl(invitation, devTripInvitationOrigin, "dev");
const compact = compactDevTripInvitationUrl(legacy);
const request = (link: string, origin = devTripInvitationOrigin, method = "POST") =>
  new Request(route, { method, headers: { Origin: origin }, ...(method === "POST" ? { body: JSON.stringify({ link }) } : {}) });

describe("public invitation preview", () => {
  it.each([legacy, compact])("passes the exact invitation to the owning reader and returns only a validated summary", async link => {
    const reader = vi.fn(async () => ({ status: "VALID", issuerName: "Synthetic organizer", tripName: "QA itinerary" }));
    const response = await createTripInvitationPreviewHandler(reader)(request(link), route);
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
    const result = await response.json();
    expect(result).toEqual({ status: "VALID", issuerName: "Synthetic organizer", tripName: "QA itinerary" });
    expect(JSON.stringify(result)).not.toContain(invitation.token);
    expect(reader).toHaveBeenCalledExactlyOnceWith(invitation, expect.any(AbortSignal));
  });

  it.each([
    [null, 404, "UNAVAILABLE"],
    [{ status: "EXPIRED" }, 200, "EXPIRED"],
    [{ status: "VALID", tripName: "QA", privatePlans: [] }, 503, "TEMPORARY"],
    [{ status: "EXPIRED", tripName: "QA" }, 503, "TEMPORARY"],
  ])("fails closed or omits the summary for %j", async (value, code, status) => {
    const response = await createTripInvitationPreviewHandler(async () => value)(request(legacy), route);
    expect(response.status).toBe(code);
    expect(await response.json()).toEqual({ status });
  });

  it("denies query, cross-origin, invalid links and unsupported methods before calling the reader", async () => {
    const reader = vi.fn();
    const handler = createTripInvitationPreviewHandler(reader);
    expect((await handler(request(legacy, "https://foreign.example"), route)).status).toBe(404);
    expect((await handler(request(legacy), new URL("?token=hidden", route))).status).toBe(404);
    expect((await handler(request(legacy + "&token=duplicate"), route)).status).toBe(404);
    expect((await handler(request(legacy, devTripInvitationOrigin, "GET"), route)).status).toBe(405);
    expect(reader).not.toHaveBeenCalled();
  });

  it("returns a temporary answer when preview is closed or the read fails", async () => {
    expect((await createTripInvitationPreviewHandler()(request(legacy), route)).status).toBe(503);
    const fail = createTripInvitationPreviewHandler(async () => { throw Error("opaque"); });
    expect(await (await fail(request(legacy), route)).json()).toEqual({ status: "TEMPORARY" });
  });

  it("caps concurrent anonymous reads before leasing again", async () => {
    const release = Promise.withResolvers<null>();
    const reader = vi.fn(async () => release.promise);
    const handler = createTripInvitationPreviewHandler(reader);
    const first = handler(request(legacy), route);
    const second = handler(request(legacy), route);
    await vi.waitFor(() => expect(reader).toHaveBeenCalledTimes(2));
    expect((await handler(request(legacy), route)).status).toBe(503);
    release.resolve(null);
    await expect(first).resolves.toHaveProperty("status", 404);
    await expect(second).resolves.toHaveProperty("status", 404);
  });
});

it.each([false, true])("ends the read-only Core lease when the projection fails=%s", async failure => {
  const sql = "SELECT public.trip_invitation_public_preview($1::uuid,$2::uuid,$3::text) AS summary";
  const answer = { status: "VALID", tripName: "Synthetic trip" };
  const executionError = new Error("synthetic read failure");
  const lease: CorePgLease = {
    retire: vi.fn(),
    query: vi.fn(async statement => {
      if (statement !== sql) return { rows: [] };
      if (failure) throw executionError;
      return { rows: [{ summary: answer }] };
    }),
  };
  const connection: CorePgConnection = {
    async withLease(work) {
      try { return await work(lease); }
      finally {
        expect(vi.mocked(lease.query).mock.calls.map(([s]) => s)).toEqual([
          "BEGIN READ ONLY", sql, failure ? "ROLLBACK" : "COMMIT",
        ]);
      }
    },
  };
  const read = composeTripInvitationPreview(connection, () => {});
  const result = read(invitation, new AbortController().signal);
  if (failure) await expect(result).rejects.toBe(executionError);
  else await expect(result).resolves.toEqual(answer);
  expect(lease.query).toHaveBeenCalledWith(sql, [invitation.tripId, invitation.inviteId, invitation.token]);
});

it("routes the native capability through the normal Beta API host without a session or landing flag", async () => {
  const base = "https://beta-api.example.test";
  const endpoint = new URL(tripInvitationPreviewPath, "http://beta-api.example.test");
  const reader = vi.fn(async () => ({ status: "VALID", tripName: "Beta fixture" }));
  const validateAccessToken = vi.fn();
  const gateway = { validateAccessToken } as unknown as DevBackendGateway;
  const handle = createDevBackendHandler({ gateway, tripInvitationPreviewReader: reader });
  const send = (body: object, origin = base) => handle(new Request(endpoint, {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }));
  expect((await send(invitation, "https://foreign.example")).status).toBe(404);
  expect((await send({ link: legacy })).status).toBe(404);
  const response = await send(invitation);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: "VALID", tripName: "Beta fixture" });
  expect(reader).toHaveBeenCalledExactlyOnceWith(invitation, expect.any(AbortSignal));
  expect(validateAccessToken).not.toHaveBeenCalled();
});
