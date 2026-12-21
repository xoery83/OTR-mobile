import { expect, it, vi } from "vitest";
import { createDevBackendHandler, type DevBackendGateway } from "./app";
import { createSupabaseDevGateway } from "./supabaseGateway";

const actor = "10000000-0000-4000-8000-000000000001";
const other = "10000000-0000-4000-8000-000000000002";
const ids = [
  "20000000-0000-4000-8000-000000000001",
  "20000000-0000-4000-8000-000000000002",
  "20000000-0000-4000-8000-000000000003",
  "20000000-0000-4000-8000-000000000004",
];
const summary = (id: string) => ({
  id,
  name: `Trip ${id.at(-1)}`,
  destination: null,
  startDate: null,
  endDate: null,
  createdAt: "2026-10-13T00:00:00Z",
});
const memberDestinations = [
  { destinationId: ids[3], displayLabel: "Nelson, New Zealand", source: "MANUAL" as const },
  { destinationId: ids[0], displayLabel: "Blenheim, New Zealand", source: "MANUAL" as const },
];

it("authenticates before listing, validates a bounded cursor and keeps a missing port closed", async () => {
  const gateway = {
    validateAccessToken: vi.fn(async (token: string) =>
      token === "valid" ? { id: actor, accountClass: "NORMAL_ACCOUNT" } : null,
    ),
    discoverTrips: vi.fn(async () => ({ trips: [summary(ids[0])], nextCursor: null })),
  } as unknown as DevBackendGateway;
  const handle = createDevBackendHandler({ gateway });
  const request = (path: string, token = "valid") =>
    new Request(`http://local${path}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
  expect((await handle(request("/v2/trips", "invalid"))).status).toBe(401);
  expect(gateway.discoverTrips).not.toHaveBeenCalled();
  expect((await handle(request("/v2/trips?limit=26"))).status).toBe(400);
  expect((await handle(request("/v2/trips?cursor=foreign"))).status).toBe(400);
  expect((await handle(request("/v2/trips?lifecycle=DELETED"))).status).toBe(400);
  expect((await handle(request("/v2/trips?lifecycle=ACTIVE&lifecycle=ALL"))).status).toBe(400);
  const response = await handle(request("/v2/trips?limit=2"));
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  expect(await response.json()).toEqual({ trips: [summary(ids[0])], nextCursor: null });
  expect(gateway.discoverTrips).toHaveBeenCalledWith(actor, null, 2, undefined, expect.any(AbortSignal));
  const archived = { ...summary(ids[0]), lifecycleState: "ARCHIVED", metadataRevision: 6 };
  gateway.discoverTrips = vi.fn(async () => ({ trips: [archived], nextCursor: null }));
  const filtered = await handle(request("/v2/trips?limit=2&lifecycle=ARCHIVED"));
  expect(filtered.status).toBe(200);
  expect(await filtered.json()).toEqual({ trips: [archived], nextCursor: null });
  expect(gateway.discoverTrips).toHaveBeenCalledWith(actor, null, 2, "ARCHIVED", expect.any(AbortSignal));
  expect((await handle(request("/v2/trips?lifecycle=ACTIVE"))).status).toBe(503);
  expect(await (await handle(request("/v2/trips"))).json()).toEqual({
    trips: [{ ...summary(ids[0]), metadataRevision: 6 }], nextCursor: null,
  });
  gateway.discoverTrips = vi.fn(async () => ({
    trips: [{ ...summary(ids[2]), destinations: memberDestinations, metadataRevision: 4 }],
    nextCursor: null,
  }));
  expect(await (await handle(request("/v2/trips"))).json()).toEqual({
    trips: [{ ...summary(ids[2]), destinations: memberDestinations, metadataRevision: 4 }],
    nextCursor: null,
  });
  gateway.discoverTrips = vi.fn(async () => {
    throw new Error("private database detail");
  });
  const unavailable = await handle(request("/v2/trips"));
  expect(unavailable.status).toBe(503);
  expect(await unavailable.json()).toEqual({
    error: { code: "TRIP_DISCOVERY_UNAVAILABLE" },
  });
  const closed = createDevBackendHandler({
    gateway: { validateAccessToken: gateway.validateAccessToken } as DevBackendGateway,
  });
  expect((await closed(request("/v2/trips"))).status).toBe(503);
});

it("enumerates only actor candidate sources, deduplicates and rechecks live admission", async () => {
  const seen: URL[] = [];
  const revokedTrips = new Set<string>();
  vi.stubGlobal("fetch", async (input: string) => {
    const url = new URL(input);
    seen.push(url);
    const table = url.pathname.split("/").at(-1);
    const filter = url.searchParams.get(table === "trips" ? "id" : "trip_id");
    const after = filter?.startsWith("gt.") ? filter.slice(3) : null;
    const selected = filter?.startsWith("in.(") ? filter.slice(4, -1).split(",") : null;
    if (table === "trips" && selected && !url.searchParams.has("created_by")) {
      const lifecycleFilter = url.searchParams.get("lifecycle_state");
      const states: Record<string, string> = {
        [ids[0]]: "ACTIVE",
        [ids[1]]: "ARCHIVED",
        [ids[2]]: "DELETED",
      };
      return Response.json(
        selected
          .filter((id) => !lifecycleFilter || lifecycleFilter.includes(states[id]))
          .map((id) => ({
            id,
            name: `Trip ${id.at(-1)}`,
            destination: null,
            ...(id === ids[2] && url.searchParams.get("select")?.split(",").includes("destinations")
              ? { destinations: memberDestinations, metadata_revision: 4 }
              : {}),
            start_date: null,
            end_date: null,
            created_at: "2026-10-13T00:00:00Z",
            ...(lifecycleFilter ? { lifecycle_state: states[id], metadata_revision: 6 } : {}),
          })),
      );
    }
    if (selected) {
      if (table === "journey_removed_users") {
        expect(url.searchParams.get("user_id")).toBe(`eq.${actor}`);
        return Response.json(selected.filter((id) => revokedTrips.has(id)).map((trip_id) => ({ trip_id })));
      }
      if (table === "trips")
        return Response.json(selected.includes(ids[0]) ? [{ id: ids[0] }] : []);
      const liveMember = table === "trip_members" ? ids[1] : ids[2];
      return Response.json(selected.includes(liveMember) ? [{ trip_id: liveMember }] : []);
    }
    if (table === "trips")
      return Response.json(
        [ids[0]].filter((id) => !after || id > after).map((id) => ({ id })),
      );
    if (table === "trip_members")
      return Response.json(
        [ids[0], ids[1], ids[3]]
          .filter((id) => !after || id > after)
          .map((trip_id) => ({ trip_id })),
      );
    if (table === "journey_members")
      return Response.json(
        [ids[2]].filter((id) => !after || id > after).map((trip_id) => ({ trip_id })),
      );
    throw new Error(`Unexpected table: ${table}`);
  });
  try {
    const gateway = createSupabaseDevGateway({
      url: "https://tuqigdxrvrerfewsxqgm.supabase.co",
      publishableKey: "synthetic-public",
      secretKey: "synthetic-secret",
    });
    const first = await gateway.discoverTrips!(actor, null, 2);
    expect(first.trips.map((trip) => trip.id)).toEqual(ids.slice(0, 2));
    expect(first.nextCursor).toBe(ids[1]);
    const second = await gateway.discoverTrips!(actor, first.nextCursor, 2);
    expect(second.trips).toEqual([
      { ...summary(ids[2]), destinations: memberDestinations, metadataRevision: 4 },
    ]);
    expect(second.nextCursor).toBeNull();
    const archivedEmpty = await gateway.discoverTrips!(actor, null, 1, "ARCHIVED");
    expect(archivedEmpty).toEqual({ trips: [], nextCursor: ids[0] });
    const archived = await gateway.discoverTrips!(actor, archivedEmpty.nextCursor, 2, "ARCHIVED");
    expect(archived.trips).toEqual([
      { ...summary(ids[1]), lifecycleState: "ARCHIVED", metadataRevision: 6 },
    ]);
    const active = await gateway.discoverTrips!(actor, null, 2, "ACTIVE");
    expect(active.trips).toEqual([
      { ...summary(ids[0]), lifecycleState: "ACTIVE", metadataRevision: 6 },
    ]);
    const all = await gateway.discoverTrips!(actor, null, 2, "ALL");
    expect(all.trips).toEqual([...active.trips, ...archived.trips]);
    expect(await gateway.discoverTrips!(actor, all.nextCursor, 2, "ALL"))
      .toEqual({ trips: [], nextCursor: null });
    expect(
      seen
        .filter((url) => url.searchParams.get("id")?.startsWith("in.") &&
          !url.searchParams.has("created_by"))
        .every((url) => !url.searchParams.get("id")!.includes(ids[3])),
    ).toBe(true);
    expect(
      seen
        .filter((url) => url.searchParams.get("trip_id")?.startsWith("gt."))
        .every((url) => [`gt.${ids[0]}`, `gt.${ids[1]}`].includes(url.searchParams.get("trip_id")!)),
    ).toBe(true);
    expect(
      seen
        .filter(
          (url) =>
            url.pathname.endsWith("/trips") &&
            !url.searchParams.has("id") &&
            url.searchParams.has("created_by"),
        )
        .every((url) => url.searchParams.get("created_by") === `eq.${actor}`),
    ).toBe(true);
    expect(
      seen
        .filter((url) => url.pathname.endsWith("/trip_members"))
        .every((url) => url.searchParams.get("user_id") === `eq.${actor}`),
    ).toBe(true);
    expect(
      seen
        .filter((url) => url.pathname.endsWith("/journey_members"))
        .every(
          (url) =>
            url.searchParams.get("user_id") === `eq.${actor}` &&
            url.searchParams.get("status") === "eq.linked",
        ),
    ).toBe(true);
    expect(
      seen.some(
        (url) =>
          url.searchParams.has("other") ||
          url.searchParams.get("user_id") === `eq.${other}`,
      ),
    ).toBe(false);
    revokedTrips.add(ids[2]);
    expect(await gateway.discoverTrips!(actor, first.nextCursor, 2))
      .toEqual({ trips: [], nextCursor: null });
    expect(await gateway.discoverTrips!(actor, null, 2)).toEqual(first);
    revokedTrips.add(ids[0]);
    expect(await gateway.discoverTrips!(actor, null, 2)).toEqual({
      trips: [summary(ids[1])],
      nextCursor: ids[1],
    });
  } finally {
    vi.unstubAllGlobals();
  }
});

it("aborts discovery upstream when the originating HTTP request closes", async () => {
  const controller = new AbortController();
  const signals: AbortSignal[] = [];
  const fetch = vi.fn((_input: string, init?: RequestInit) => {
    const signal = init?.signal;
    if (!signal) throw new Error("Discovery must provide a fetch signal.");
    signals.push(signal);
    return new Promise<Response>((_resolve, reject) => {
      if (signal.aborted) reject(signal.reason);
      else signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
  });
  vi.stubGlobal("fetch", fetch);
  try {
    const gateway = createSupabaseDevGateway({
      url: "https://tuqigdxrvrerfewsxqgm.supabase.co",
      publishableKey: "synthetic-public",
      secretKey: "synthetic-secret",
    });
    vi.spyOn(gateway, "validateAccessToken").mockResolvedValue({
      id: actor, accountClass: "NORMAL_ACCOUNT",
    });
    const handle = createDevBackendHandler({ gateway });
    const response = handle(new Request("http://local/v2/trips", {
      headers: { Authorization: "Bearer valid" },
      signal: controller.signal,
    }));
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
    controller.abort();
    expect((await response).status).toBe(503);
    expect(signals.every((signal) => signal.aborted)).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(3);
  } finally {
    controller.abort();
    vi.unstubAllGlobals();
  }
});

it.each([
  ["healthy", 8, 20],
  ["discovery unavailable", 3, null],
  ["authorization unavailable", 7, null],
])("bounds PostgREST GETs across a full page when %s", async (scenario, count, visible) => {
  const trips = Array.from({ length: 20 }, (_, index) => ({
    id: `20000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
    name: "Test Trip",
    destination: null,
    start_date: null,
    end_date: null,
    created_at: "2026-12-07T00:00:00Z",
  }));
  const fetch = vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    const table = url.pathname.split("/").at(-1);
    const filter = url.searchParams.get(table === "trips" ? "id" : "trip_id");
    const selectingDetails = table === "trips" &&
      url.searchParams.get("select")?.split(",").includes("destinations");
    const checkingAccess = filter?.startsWith("in.") && !selectingDetails;
    if (new Headers(init?.headers).has("x-retry-count"))
      throw new Error("Unexpected PostgREST retry.");
    if (scenario === "discovery unavailable" ||
        scenario === "authorization unavailable" && checkingAccess)
      return Response.json({ code: "PGRST002" }, { status: 503, headers: { "Retry-After": "0" } });
    return Response.json(table === "trips" ? trips : []);
  });
  vi.stubGlobal("fetch", fetch);
  try {
    const gateway = createSupabaseDevGateway({
      url: "https://tuqigdxrvrerfewsxqgm.supabase.co",
      publishableKey: "synthetic-public",
      secretKey: "synthetic-secret",
    });
    const result = gateway.discoverTrips!(actor, null, 20);
    if (visible !== null) expect((await result).trips).toHaveLength(visible);
    else await expect(result).rejects.toThrow("TRIP_DISCOVERY_UNAVAILABLE");
    expect(fetch).toHaveBeenCalledTimes(count);
  } finally {
    vi.unstubAllGlobals();
  }
});
