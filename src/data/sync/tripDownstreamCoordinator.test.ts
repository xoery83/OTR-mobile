import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import {
  advanceAccountGeneration,
  getAccountGeneration,
} from "../auth/accountGeneration";
import { createTripDownstreamCoordinator } from "./tripDownstreamCoordinator";
import { ApiClientError } from "../api/client";
import type { AccountScope } from "../auth/accountRequestContext";
vi.mock("react-native", () => ({ AppState: { currentState: "active" } }));

function fixture() {
  let account = randomUUID(),
    now = 0;
  const first = randomUUID(),
    second = randomUUID();
  const deps = {
    account: async () => account,
    scope: vi.fn(async () => ({
      accountId: account,
      generation: getAccountGeneration(),
    })),
    discover: vi.fn(async () => [first, second]),
    pull: vi.fn(async (_scope: AccountScope, _tripId: string) => true),
    notify: vi.fn(),
    observeDiscovery: vi.fn(),
    now: () => now,
    random: () => 0.5,
  };
  const qualifiedDeps = {
    ...deps,
    pullAfterClaim: vi.fn(
      async (context: import("../auth/accountRequestContext").AccountRequestContext) => {
        await deps.pull(context, context.tripId);
        return 17;
      },
    ),
  };
  return {
    deps: qualifiedDeps,
    first,
    second,
    read: createTripDownstreamCoordinator(qualifiedDeps),
    tick(ms: number) {
      now += ms;
    },
    switchAccount() {
      account = randomUUID();
      advanceAccountGeneration();
    },
  };
}

it("checks the focused Trip without Discovery or the ordinary success cooldown, and keeps failure backoff", async () => {
  const f = fixture();
  const context = { ...(await f.deps.scope()), tripId: f.first };
  const current = () => true;
  await f.read.trip(f.first);
  f.tick(7_000);
  await f.read.focusedTrip(context, current);
  expect(f.deps.pull).toHaveBeenCalledTimes(2);
  expect(f.deps.pull).toHaveBeenLastCalledWith(await f.deps.scope(), f.first);
  expect(f.deps.discover).not.toHaveBeenCalled();
  f.deps.pull.mockRejectedValueOnce(Error("OFFLINE"));
  await expect(f.read.focusedTrip(context, current)).rejects.toThrow("OFFLINE");
  await f.read.focusedTrip(context, current);
  expect(f.deps.pull).toHaveBeenCalledTimes(3);
});

it("joins an existing focused pull even when the next fast tick arrives", async () => {
  const f = fixture();
  const context = { ...(await f.deps.scope()), tripId: f.first };
  let finish!: (changed: boolean) => void;
  f.deps.pull.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const first = f.read.focusedTrip(context, () => true);
  await vi.waitFor(() => expect(f.deps.pull).toHaveBeenCalledOnce());
  f.tick(7_000);
  const second = f.read.focusedTrip(context, () => true);
  finish(false);
  await Promise.all([first, second]);
  expect(f.deps.pull).toHaveBeenCalledOnce();
});

it("drops a focused check when the view or Account changes during scope lookup", async () => {
  const f = fixture();
  const context = { ...(await f.deps.scope()), tripId: f.first };
  let focused = true;
  const check = f.read.focusedTrip(context, () => focused);
  focused = false;
  await check;
  f.switchAccount();
  await f.read.focusedTrip(context, () => true);
  expect(f.deps.pull).not.toHaveBeenCalled();
  expect(f.deps.discover).not.toHaveBeenCalled();
});

it("does not dispatch a Collection when a focused view goes inactive during a version check", async () => {
  const f = fixture();
  const context = { ...(await f.deps.scope()), tripId: f.first };
  let finish!: (token: string) => void;
  const version = vi.fn(async () => new Promise<string>(resolve => { finish = resolve; }));
  const read = createTripDownstreamCoordinator({ ...f.deps, version });
  let active = true;
  const check = read.focusedTrip(context, () => active);
  await vi.waitFor(() => expect(version).toHaveBeenCalledOnce());
  active = false;
  finish("version");
  await check;
  expect(f.deps.pull).not.toHaveBeenCalled();
});

it("a qualified invalidation bypasses successful read cooldown but preserves failure backoff", async () => {
  const f = fixture();
  const context = { ...(await f.deps.scope()), tripId: f.first };
  await f.read.trip(f.first);
  await f.read.invalidate(context);
  expect(f.deps.pull).toHaveBeenCalledTimes(2);
  f.deps.pull.mockRejectedValueOnce(Error("OFFLINE"));
  await expect(f.read.invalidate(context)).rejects.toThrow("OFFLINE");
  await f.read.invalidate(context);
  expect(f.deps.pull).toHaveBeenCalledTimes(3);
});

it("invalidation during a normal Pull performs a trailing read", async () => {
  const f = fixture();
  const context = { ...(await f.deps.scope()), tripId: f.first };
  let release!: (changed: boolean) => void;
  f.deps.pull.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  const prior = f.read.trip(f.first);
  await vi.waitFor(() => expect(f.deps.pull).toHaveBeenCalledOnce());
  const invalidated = f.read.invalidate(context);
  release(false);
  await Promise.all([prior, invalidated]);
  expect(f.deps.pull).toHaveBeenCalledTimes(2);
});

it("never rebinds an old invalidation to the next Account", async () => {
  const f = fixture();
  const context = { ...(await f.deps.scope()), tripId: f.first };
  f.switchAccount();
  await expect(f.read.invalidate(context)).rejects.toThrow();
  expect(f.deps.pull).not.toHaveBeenCalled();
});

it("skips complete collections only for the same Actor-visible version", async () => {
  const f = fixture();
  const version = vi
    .fn()
    .mockResolvedValueOnce("visible-v1")
    .mockResolvedValueOnce("visible-v1")
    .mockResolvedValueOnce("visible-v2");
  const pull = vi
    .fn()
    .mockResolvedValueOnce({ changed: true, version: "visible-v1" })
    .mockResolvedValueOnce({ changed: true, version: "visible-v2" });
  const read = createTripDownstreamCoordinator({ ...f.deps, version, pull });
  await read.trip(f.first);
  f.tick(15_001);
  await read.trip(f.first);
  f.tick(15_001);
  await read.trip(f.first);
  expect(version).toHaveBeenCalledTimes(3);
  expect(pull).toHaveBeenCalledTimes(2);
  expect(f.deps.notify).toHaveBeenCalledTimes(2);
});

it("does not advance a checked version before the collection applies", async () => {
  const f = fixture();
  const version = vi.fn(async () => "visible-v1");
  const pull = vi.fn(async () => ({ changed: true, version: "visible-v1" }));
  const read = createTripDownstreamCoordinator({ ...f.deps, version, pull });
  pull.mockRejectedValueOnce(Error("APPLY_UNAVAILABLE"));
  await expect(read.trip(f.first)).rejects.toThrow("APPLY_UNAVAILABLE");
  f.tick(15_001);
  await read.trip(f.first);
  f.tick(15_001);
  await read.trip(f.first);
  expect(version).toHaveBeenCalledTimes(3);
  expect(pull).toHaveBeenCalledTimes(2);
  expect(f.deps.notify).toHaveBeenCalledOnce();
});

it("never pulls after a denied version check or an old Account response", async () => {
  const f = fixture();
  const version = vi.fn(async (_scope: AccountScope, _tripId: string) => "visible-v1");
  const read = createTripDownstreamCoordinator({ ...f.deps, version });
  version.mockRejectedValueOnce(Error("NOT_VISIBLE"));
  await expect(read.trip(f.first)).rejects.toThrow("NOT_VISIBLE");
  expect(f.deps.pull).not.toHaveBeenCalled();
  f.tick(15_001);
  let release!: (value: string) => void;
  version.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  const pending = read.trip(f.first);
  const checked = expect(pending).rejects.toThrow();
  await vi.waitFor(() => expect(version).toHaveBeenCalledTimes(2));
  f.switchAccount();
  release("old-account-version");
  await checked;
  expect(f.deps.pull).not.toHaveBeenCalled();
  await read.trip(f.first);
  expect(f.deps.pull).toHaveBeenCalledOnce();
  expect(version.mock.calls[2][0].accountId).not.toEqual(
    version.mock.calls[1][0].accountId,
  );
});

it("caches applied collection V3 rather than an earlier version GET V2", async () => {
  const f = fixture();
  const version = vi
    .fn()
    .mockResolvedValueOnce("visible-v2")
    .mockResolvedValueOnce("visible-v3");
  const pull = vi.fn(async () => ({ changed: true, version: "visible-v3" }));
  const read = createTripDownstreamCoordinator({ ...f.deps, version, pull });
  await read.trip(f.first);
  f.tick(15_001);
  await read.trip(f.first);
  expect(version).toHaveBeenCalledTimes(2);
  expect(pull).toHaveBeenCalledOnce();
});

it("does not invent an applied token for a legacy boolean Pull result", async () => {
  const f = fixture();
  const version = vi.fn(async () => "visible-v1");
  const read = createTripDownstreamCoordinator({ ...f.deps, version });
  await read.trip(f.first);
  f.tick(15_001);
  await read.trip(f.first);
  expect(f.deps.pull).toHaveBeenCalledTimes(2);
});

it("summary discovery does not download every historical Trip", async () => {
  const f = fixture();
  await f.read.discovery();
  expect(f.deps.discover).toHaveBeenCalledOnce();
  expect(f.deps.pull).not.toHaveBeenCalled();
});

it("coalesces a periodic catalog read with the cold-start cache window", async () => {
  const f = fixture();
  const scope = await f.deps.scope();
  await f.read.discovery();
  f.tick(10_000);
  await f.read.discovery(undefined, undefined, () => true);
  expect(f.deps.discover).toHaveBeenCalledOnce();

  f.tick(35_000);
  await f.read.discovery(undefined, undefined, () => true);
  expect(f.deps.discover).toHaveBeenCalledTimes(2);
  expect(f.deps.notify).toHaveBeenLastCalledWith(scope, [], true);
  expect(f.deps.pull).not.toHaveBeenCalled();
});

it("honors Retry-After and does not start a queued periodic read after suspension", async () => {
  const f = fixture();
  const active = () => foreground;
  let foreground = true;
  f.deps.discover.mockRejectedValueOnce(
    new ApiClientError("Unavailable", "http", 503, undefined, undefined, undefined, 90_000),
  );
  await expect(f.read.discovery(undefined, undefined, active)).rejects.toThrow("Unavailable");
  f.tick(45_000);
  await f.read.discovery(undefined, undefined, active);
  f.tick(45_000);
  let resolveScope!: () => void;
  const scope = await f.deps.scope();
  f.deps.scope.mockImplementationOnce(async () => {
    await new Promise<void>((resolve) => { resolveScope = resolve; });
    return scope;
  });
  const staleRead = f.read.discovery(undefined, undefined, active);
  foreground = false;
  resolveScope();
  await staleRead;
  expect(f.deps.discover).toHaveBeenCalledOnce();

  foreground = true;
  await f.read.discovery(undefined, undefined, active);
  expect(f.deps.discover).toHaveBeenCalledTimes(2);
  expect(f.deps.notify).toHaveBeenCalledOnce();
});

it("a foreground target cannot be rebound to a new Account", async () => {
  const f = fixture();
  const expected = await f.deps.scope();
  f.switchAccount();
  await expect(f.read.trip(f.first, expected)).rejects.toThrow();
  expect(f.deps.pull).not.toHaveBeenCalled();
});

it("Trip exit cannot let an in-flight collection restore its cleared token", async () => {
  const f = fixture();
  const version = vi.fn(async () => "visible-v3");
  const pull = vi.fn(async () => ({ changed: true, version: "visible-v3" }));
  let release!: (result: { changed: boolean; version: string }) => void;
  pull.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  const read = createTripDownstreamCoordinator({ ...f.deps, version, pull });
  const pending = read.trip(f.first);
  await vi.waitFor(() => expect(pull).toHaveBeenCalledOnce());
  read.clearVersions();
  release({ changed: true, version: "visible-v3" });
  await pending;
  f.tick(15_001);
  await read.trip(f.first);
  f.tick(15_001);
  await read.trip(f.first);
  expect(pull).toHaveBeenCalledTimes(2);
});

it("Trip exit during a version check stops the old Trip collection request", async () => {
  const f = fixture();
  let release!: (version: string) => void;
  const version = vi.fn(
    () =>
      new Promise<string>((resolve) => {
        release = resolve;
      }),
  );
  const read = createTripDownstreamCoordinator({ ...f.deps, version });
  const pending = read.trip(f.first);
  await vi.waitFor(() => expect(version).toHaveBeenCalledOnce());
  read.clearVersions();
  release("old-trip-version");
  await pending;
  expect(f.deps.pull).not.toHaveBeenCalled();
});

it("coalesces duplicate Trip triggers and notifies only changed accepted content", async () => {
  const f = fixture();
  let release!: (changed: boolean) => void;
  f.deps.pull.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  const first = f.read.trip(f.first),
    second = f.read.trip(f.first);
  await vi.waitFor(() => expect(f.deps.pull).toHaveBeenCalledOnce());
  release(true);
  await Promise.all([first, second]);
  expect(f.deps.notify).toHaveBeenCalledTimes(1);
  await f.read.trip(f.first);
  expect(f.deps.pull).toHaveBeenCalledOnce();
  f.tick(15_001);
  f.deps.pull.mockResolvedValueOnce(false);
  await f.read.trip(f.first);
  expect(f.deps.pull).toHaveBeenCalledTimes(2);
  expect(f.deps.notify).toHaveBeenCalledTimes(1);
});

it("serializes Trip collections and continues after one Trip read fails", async () => {
  const f = fixture();
  f.deps.pull.mockRejectedValueOnce(Error("READ_UNAVAILABLE"));
  await f.read.account();
  expect(f.deps.pull.mock.calls.map((args) => args[1])).toEqual([f.first, f.second]);
  expect(f.deps.notify.mock.calls.map((args) => args[1])).toEqual([[], [f.second]]);
});

it("preserves failure backoff without marking failed reads applied", async () => {
  const f = fixture();
  f.deps.pull.mockRejectedValue(Error("OFFLINE"));
  await expect(f.read.trip(f.first)).rejects.toThrow("OFFLINE");
  await f.read.trip(f.first);
  expect(f.deps.pull).toHaveBeenCalledOnce();
  f.tick(15_001);
  await expect(f.read.trip(f.first)).rejects.toThrow("OFFLINE");
  f.tick(15_001);
  await f.read.trip(f.first);
  expect(f.deps.pull).toHaveBeenCalledTimes(2);
  expect(f.deps.notify).not.toHaveBeenCalled();
});

it("rejects a late old Account response and keeps the new Account independently readable", async () => {
  const f = fixture();
  let release!: (changed: boolean) => void;
  f.deps.pull.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  const first = f.read.trip(f.first);
  const checked = expect(first).rejects.toThrow();
  await vi.waitFor(() => expect(f.deps.pull).toHaveBeenCalledOnce());
  f.switchAccount();
  release(true);
  await checked;
  expect(f.deps.notify).not.toHaveBeenCalled();
  await f.read.trip(f.first);
  expect(f.deps.pull).toHaveBeenCalledTimes(2);
  expect(f.deps.notify).toHaveBeenCalledOnce();
});

it("does not pull a Guest, background, offline or closed scope", async () => {
  const f = fixture();
  f.deps.scope.mockResolvedValue(null as never);
  await f.read.account();
  await f.read.trip(f.first);
  expect(f.deps.discover).not.toHaveBeenCalled();
  expect(f.deps.pull).not.toHaveBeenCalled();
});

it("coalesces Account discovery without blocking its individual Trip pulls", async () => {
  const f = fixture();
  await Promise.all([f.read.account(), f.read.account()]);
  expect(f.deps.discover).toHaveBeenCalledOnce();
  expect(f.deps.pull).toHaveBeenCalledTimes(2);
});

it("summary discovery does not download every historical Trip", async () => {
  const f = fixture();
  await f.read.discovery();
  expect(f.deps.discover).toHaveBeenCalledOnce();
  expect(f.deps.pull).not.toHaveBeenCalled();
});

it("a foreground target cannot be rebound to a new Account", async () => {
  const f = fixture();
  const expected = await f.deps.scope();
  f.switchAccount();
  await expect(f.read.trip(f.first, expected)).rejects.toThrow();
  expect(f.deps.pull).not.toHaveBeenCalled();
});

it.each(["blur", "another Trip"])(
  "does not begin an obsolete foreground pull after deferred scope: %s",
  async (reason) => {
    const f = fixture();
    const expected = await f.deps.scope();
    const target = {};
    let current: object | null = target;
    let release!: () => void;
    f.deps.scope.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return expected;
    });
    const pending = f.read.trip(f.first, expected, () => current === target);
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    current = reason === "blur" ? null : {};
    release();
    await pending;
    expect(f.deps.pull).not.toHaveBeenCalled();
    await f.read.trip(f.first, expected, () => true);
    expect(f.deps.pull).toHaveBeenCalledOnce();
  },
);

it.each(["blur", "another Trip"])(
  "rechecks the foreground lease at actual dequeue without cancelling a lawful in-flight read: %s",
  async (reason) => {
    const f = fixture();
    const expected = await f.deps.scope();
    let release!: () => void;
    f.deps.pull.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return true;
    });
    const inFlight = f.read.trip(f.first);
    await vi.waitFor(() => expect(f.deps.pull).toHaveBeenCalledOnce());
    const target = {};
    let current: object | null = target;
    const pending = f.read.trip(f.second, expected, () => current === target);
    await vi.waitFor(() =>
      expect(f.deps.scope.mock.calls.length).toBeGreaterThanOrEqual(3),
    );
    current = reason === "blur" ? null : {};
    release();
    await Promise.all([inFlight, pending]);
    expect(f.deps.pull).toHaveBeenCalledExactlyOnceWith(expected, f.first);
    await f.read.trip(f.second, expected, () => true);
    expect(f.deps.pull).toHaveBeenLastCalledWith(expected, f.second);
    expect(f.deps.pull).toHaveBeenCalledTimes(2);
  },
);

it("discovery observation confirms only a completed current discovery/cache apply, including truly empty results", async () => {
  const f = fixture(),
    scope = await f.deps.scope();
  let finish!: (ids: Awaited<ReturnType<typeof f.deps.discover>>) => void;
  f.deps.discover.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  expect(f.read.discoveryObservation(scope)).toBeNull();
  const pending = f.read.discovery();
  await vi.waitFor(() => expect(f.deps.discover).toHaveBeenCalledOnce());
  expect(f.read.discoveryObservation(scope)).toEqual({ scope, status: "RESTORING", hasConfirmedSnapshot: false });
  f.deps.notify(scope, [], true); // A bootstrap/cache-only notification is not discovery success.
  expect(f.read.discoveryObservation(scope)?.status).toBe("RESTORING");
  finish([]);
  await pending;
  expect(f.read.discoveryObservation(scope)).toEqual({ scope, status: "CONFIRMED", hasConfirmedSnapshot: true });
  expect(f.deps.observeDiscovery.mock.calls.map(([event]) => event.status)).toEqual([
    "RESTORING",
    "CONFIRMED",
  ]);
});
it("failed discovery stays unavailable without replacing cache and old-generation confirmation is inaccessible", async () => {
  const f = fixture(),
    scope = await f.deps.scope();
  await f.read.discovery();
  f.tick(15_001);
  f.deps.discover.mockRejectedValueOnce(Error("DISCOVERY_FAILED"));
  await expect(f.read.discovery()).rejects.toThrow("DISCOVERY_FAILED");
  expect(f.read.discoveryObservation(scope)).toEqual({ scope, status: "UNAVAILABLE", hasConfirmedSnapshot: true });
  expect(f.deps.observeDiscovery.mock.calls.map(([event]) => [event.status, event.hasConfirmedSnapshot])).toEqual([
    ["RESTORING", false],
    ["CONFIRMED", true],
    ["RESTORING", true],
    ["UNAVAILABLE", true],
  ]);
  expect(f.deps.notify).toHaveBeenCalledTimes(1);
  f.switchAccount();
  expect(f.read.discoveryObservation(scope)).toBeNull();
  expect(f.read.discoveryObservation(await f.deps.scope())).toBeNull();
});

it("Claim readback performs discovery and an actual collection despite successful cooldown", async () => {
  const f = fixture();
  await f.read.trip(f.first);
  const context = { ...(await f.deps.scope()), tripId: f.first };
  expect(await f.read.readAfterClaim(context)).toEqual({
    status: "EXECUTED",
    context,
    refreshGeneration: 17,
  });
  expect(f.deps.discover).toHaveBeenCalledOnce();
  expect(f.deps.pull).toHaveBeenCalledTimes(2);
});
it("Claim readback trails in-flight Discovery that started before Claim", async () => {
  const f = fixture();
  const context = { ...(await f.deps.scope()), tripId: f.first };
  let finish!: () => void;
  f.deps.discover.mockReturnValueOnce(new Promise((resolve) => { finish = () => resolve([]); }));
  const ordinary = f.read.discovery();
  await vi.waitFor(() => expect(f.deps.discover).toHaveBeenCalledOnce());

  const claim = f.read.readAfterClaim(context);
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(f.deps.pullAfterClaim).not.toHaveBeenCalled();
  finish();
  await ordinary;
  expect(await claim).toEqual({ status: "EXECUTED", context, refreshGeneration: 17 });
  expect(f.deps.discover).toHaveBeenCalledTimes(2);
  expect(f.deps.pullAfterClaim).toHaveBeenCalledExactlyOnceWith(context);
});

it("concurrent Claim readbacks each receive a confirmed collection", async () => {
  const f = fixture();
  const scope = await f.deps.scope();
  const first = { ...scope, tripId: f.first };
  const second = { ...scope, tripId: f.second };

  let finish!: () => void;
  f.deps.discover.mockReturnValueOnce(new Promise((resolve) => { finish = () => resolve([]); }));
  const ordinary = f.read.discovery();
  await vi.waitFor(() => expect(f.deps.discover).toHaveBeenCalledOnce());
  const results = Promise.all([f.read.readAfterClaim(first), f.read.readAfterClaim(second)]);
  await new Promise<void>((resolve) => setImmediate(resolve));
  finish();
  await ordinary;

  expect(await results).toEqual([
    { status: "EXECUTED", context: first, refreshGeneration: 17 },
    { status: "EXECUTED", context: second, refreshGeneration: 17 },
  ]);
  expect(f.deps.pullAfterClaim.mock.calls).toEqual([[first], [second]]);
});

it("Claim readback reports failure backoff as skipped without another collection", async () => {
  const f = fixture();
  const context = { ...(await f.deps.scope()), tripId: f.first };
  f.deps.pull.mockRejectedValueOnce(Error("OFFLINE"));
  expect((await f.read.readAfterClaim(context)).status).toBe("UNKNOWN");
  expect((await f.read.readAfterClaim(context)).status).toBe("SKIPPED");
  expect(f.deps.pull).toHaveBeenCalledOnce();
});
it("Claim readback never confirms a prior account", async () => {
  const f = fixture();
  const context = { ...(await f.deps.scope()), tripId: f.first };
  f.switchAccount();
  expect((await f.read.readAfterClaim(context)).status).toBe("UNKNOWN");
  expect(f.deps.discover).not.toHaveBeenCalled();
  expect(f.deps.pull).not.toHaveBeenCalled();
});

it("Claim readback never confirms a missing or invalid install generation", async () => {
  const f = fixture();
  const context = { ...(await f.deps.scope()), tripId: f.first };
  const missing = createTripDownstreamCoordinator({
    ...f.deps,
    pullAfterClaim: undefined,
  });
  expect((await missing.readAfterClaim(context)).status).toBe("UNKNOWN");
  f.deps.pullAfterClaim.mockResolvedValueOnce(0);
  expect((await f.read.readAfterClaim(context)).status).toBe("UNKNOWN");
});

it("refreshes both the affected Trip and My Trips after a confirmed access loss", async () => {
  const f = fixture();
  const scope = await f.deps.scope();
  const pull = vi.fn()
    .mockResolvedValueOnce({ changed: true, accessRevoked: true })
    .mockResolvedValueOnce({ changed: true, version: "ordinary" });
  const read = createTripDownstreamCoordinator({ ...f.deps, pull });
  await read.trip(f.first);
  await read.trip(f.second);
  expect(f.deps.notify.mock.calls).toEqual([
    [scope, [f.first], true, true],
    [scope, [f.second], false],
  ]);
});

it("rechecks only retained certified Trips missing from successful discovery", async () => {
  const f = fixture();
  const scope = await f.deps.scope();
  const missing = randomUUID();
  const accessLoss = {
    retainedTripIds: vi.fn(async () => [f.first, missing]),
    observe: vi.fn(async () => true),
  };
  const read = createTripDownstreamCoordinator({ ...f.deps, accessLoss });
  await read.account();
  expect(f.deps.pull.mock.invocationCallOrder.at(-1)!).toBeLessThan(
    accessLoss.observe.mock.invocationCallOrder[0],
  );
  expect(accessLoss.observe).toHaveBeenCalledExactlyOnceWith({ ...scope, tripId: missing });
  expect(f.deps.pull.mock.calls.map(([, tripId]) => tripId)).toEqual([f.first, f.second]);
  expect(f.deps.notify).toHaveBeenCalledWith(scope, [missing], true, true);
});

it("does not classify a failed discovery or unconfirmed access-loss read as revocation", async () => {
  const f = fixture();
  const missing = randomUUID();
  const accessLoss = {
    retainedTripIds: vi.fn(async () => [missing]),
    observe: vi.fn(async () => false),
  };
  const read = createTripDownstreamCoordinator({ ...f.deps, accessLoss });
  f.deps.discover.mockRejectedValueOnce(Error("OFFLINE"));
  await expect(read.discovery()).rejects.toThrow("OFFLINE");
  expect(accessLoss.retainedTripIds).not.toHaveBeenCalled();
  expect(accessLoss.observe).not.toHaveBeenCalled();
  f.tick(15_001);
  await read.discovery();
  expect(accessLoss.observe).toHaveBeenCalledOnce();
  expect(f.deps.notify.mock.calls.map(([, ids]) => ids)).toEqual([[]]);
});

it("uses the normal cooldown for a missing Trip observation, then can apply eventual proof", async () => {
  const f = fixture();
  const missing = randomUUID(), scope = await f.deps.scope();
  const accessLoss = {
    retainedTripIds: vi.fn(async () => [missing]),
    observe: vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true),
  };
  const read = createTripDownstreamCoordinator({ ...f.deps, accessLoss });
  await read.discovery();
  f.tick(10_000);
  await read.discovery(undefined, undefined, () => true);
  expect(f.deps.discover).toHaveBeenCalledOnce();
  expect(accessLoss.observe).toHaveBeenCalledOnce();
  f.tick(5_001);
  await read.discovery(undefined, undefined, () => true);
  expect(accessLoss.observe).toHaveBeenCalledTimes(2);
  expect(f.deps.notify).toHaveBeenCalledWith(scope, [missing], true, true);
});

it("never observes a retained Trip after discovery qualification switches Account", async () => {
  const f = fixture();
  let resolveRetained!: (tripIds: string[]) => void;
  const accessLoss = {
    retainedTripIds: vi.fn(() => new Promise<string[]>((resolve) => { resolveRetained = resolve; })),
    observe: vi.fn(async () => true),
  };
  const read = createTripDownstreamCoordinator({ ...f.deps, accessLoss });
  const refresh = read.discovery();
  const rejected = expect(refresh).rejects.toThrow("Account changed");
  await vi.waitFor(() => expect(accessLoss.retainedTripIds).toHaveBeenCalledOnce());
  f.switchAccount();
  resolveRetained([randomUUID()]);
  await rejected;
  expect(accessLoss.observe).not.toHaveBeenCalled();
});


it("verifies access loss for a different cached Trip even when the focused Trip fails", async () => {
  const f = fixture();
  const scope = await f.deps.scope();
  const cached = randomUUID();
  const failure = new ApiClientError("Focused Trip unavailable", "http", 503);
  const accessLoss = {
    retainedTripIds: vi.fn(async () => [cached]),
    observe: vi.fn(async () => true),
  };
  f.deps.pull.mockRejectedValueOnce(failure);
  const read = createTripDownstreamCoordinator({ ...f.deps, accessLoss });

  await expect(read.discovery({ ...scope, tripId: f.first }, () => true, () => true))
    .rejects.toBe(failure);
  expect(f.deps.discover).toHaveBeenCalledExactlyOnceWith(scope);
  expect(f.deps.pull).toHaveBeenCalledExactlyOnceWith(scope, f.first);
  expect(accessLoss.observe).toHaveBeenCalledExactlyOnceWith({ ...scope, tripId: cached });
  expect(f.deps.notify).toHaveBeenCalledWith(scope, [cached], true, true);
});

it.each(["background", "Account switch"])(
  "does not act on the old catalog when a failed focused pull crosses %s",
  async (transition) => {
    const f = fixture();
    const scope = await f.deps.scope();
    const failure = new ApiClientError("Focused Trip unavailable", "http", 503);
    const accessLoss = {
      retainedTripIds: vi.fn(async () => [randomUUID()]),
      observe: vi.fn(async () => true),
    };
    let active = true;
    f.deps.pull.mockImplementationOnce(async () => {
      if (transition === "background") active = false;
      else f.switchAccount();
      throw failure;
    });
    const read = createTripDownstreamCoordinator({ ...f.deps, accessLoss });

    await expect(read.discovery({ ...scope, tripId: f.first }, () => true, () => active))
      .rejects.toBe(failure);
    expect(f.deps.discover).toHaveBeenCalledExactlyOnceWith(scope);
    expect(accessLoss.retainedTripIds).not.toHaveBeenCalled();
    expect(accessLoss.observe).not.toHaveBeenCalled();
  },
);

it("checks one missing Trip per fresh Discovery without starving the others", async () => {
  const f = fixture();
  const earlier = randomUUID(), later = randomUUID();
  const accessLoss = {
    retainedTripIds: vi.fn(async () => [earlier, later]),
    observe: vi.fn(async () => false),
  };
  const read = createTripDownstreamCoordinator({ ...f.deps, accessLoss });
  const scope = await f.deps.scope();
  await read.discovery({ ...scope, tripId: f.first }, () => true);
  expect(f.deps.pull).toHaveBeenCalledExactlyOnceWith(scope, f.first);
  expect(f.deps.pull.mock.invocationCallOrder[0]).toBeLessThan(accessLoss.observe.mock.invocationCallOrder[0]);
  expect(accessLoss.observe).toHaveBeenCalledExactlyOnceWith({ ...scope, tripId: earlier });
  await read.discovery();
  expect(accessLoss.observe).toHaveBeenCalledOnce();
  f.tick(45_000);
  await read.discovery();
  expect(accessLoss.observe.mock.calls).toEqual([[{ ...scope, tripId: earlier }], [{ ...scope, tripId: later }]]);
});
