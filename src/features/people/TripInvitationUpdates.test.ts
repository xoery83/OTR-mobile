import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { TripInvitationUpdates } from "./TripInvitationUpdates";
import { TripInvitationsNotice } from "./TripInvitationsNotice";
import { readTripInvitationReviews } from "./tripInvitationReviewProjection";

const run = vi.hoisted(() => ({
  generation: 3, slot: 0, hooks: [] as unknown[],
  focus: null as null | (() => void | (() => void)),
  incoming: [] as { tripId: string; inviteId: string }[],
  ports: vi.fn(), push: vi.fn(), discovery: vi.fn(),
}));
vi.mock("react", () => ({
  useCallback: (fn: unknown) => fn,
  useEffect: (fn: () => void) => fn(),
  useRef(value: unknown) {
    const slot = run.slot++;
    return (run.hooks[slot] ??= { current: value });
  },
  useState(value: unknown) {
    const slot = run.slot++;
    if (!(slot in run.hooks)) run.hooks[slot] = value;
    return [run.hooks[slot], (next: unknown) => { run.hooks[slot] = next; }];
  },
}));
vi.mock("expo-router", () => ({
  router: { push: run.push },
  useFocusEffect: (fn: typeof run.focus) => { run.focus = fn; },
}));
vi.mock("react-native", () => ({
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  Pressable: "Pressable", View: "View", StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock("@/components/AppIcon", () => ({ AppIcon: "Icon" }));
vi.mock("@/ui/controls", () => ({ UiButton: "Button", UiText: "Text" }));
vi.mock("@/ui/locale", () => ({
  t: (key: string, params?: { count?: number }) => params?.count == null ? key : `${key}:${params.count}`,
  formatUiDate: () => "7 Dec 2026",
}));
vi.mock("@/ui/theme", () => ({ useThemedStyles: () => ({}), useUiTheme: () => ({}) }));
vi.mock("@/data/auth/accountGeneration", () => ({ getAccountGeneration: () => run.generation, subscribeAccountGeneration: () => () => {} }));
vi.mock("@/data/auth/accountRequestContext", () => ({
  captureAccountScope: async () => ({ generation: run.generation, accountId: "qa-account" }),
  assertAccountRequestContext: async () => {},
}));
vi.mock("@/data/auth/authRepository", () => ({
  readNativeDirectedInvitePorts: run.ports,
  requireAdoptedUserId: async () => "qa-account",
}));
vi.mock("@/data/repositories/tripDiscoveryRepository", () => ({
  readLocalTripDiscoveryRepository: run.discovery,
}));
vi.mock("./useTripInvitations", () => ({ useTripInvitations: () => ({ pending: run.incoming }) }));
vi.mock("./tripInvitationReviewProjection", async importOriginal => {
  const projection = await importOriginal<typeof import("./tripInvitationReviewProjection")>();
  return {
    ...projection,
    replaceTripInvitationReviews: async (...args: Parameters<typeof projection.replaceTripInvitationReviews>) => {
      const [context, version, rows, current] = args;
      if (current()) projection.publishTripInvitationReviews(context, version, rows);
    },
  };
});

const nodes = (v: any): any[] => Array.isArray(v) ? v.flatMap(nodes) : v?.props ? [v, ...nodes(v.props.children)] : [];

it("shows no My Trips notice for an empty list and routes a positive count to the sheet", () => {
  expect(TripInvitationsNotice({})).toBeNull();
  run.incoming = [{ tripId: randomUUID(), inviteId: randomUUID() }];
  const node = nodes(TripInvitationsNotice({})).find((item) => item.type === "Pressable");
  expect(node.props.accessibilityLabel).toBe("people.directedInvite.pendingCount:1");
  expect(nodes(node).filter((item) => item.type === "Text").map((item) => item.props.children)).toEqual([
    "people.directedInvite.tripInvitations", "people.directedInvite.pendingCountShort:1",
  ]);
  node.props.onPress();
  expect(run.push).toHaveBeenLastCalledWith({ pathname: "/trip-invitations", params: {} });
  run.incoming = [];
});

it("recovers an exact original even with no pending invitation and shows verified outcomes", async () => {
  const tripId = randomUUID(), inviteId = randomUUID(), requestId = randomUUID(), history = randomUUID();
  run.discovery.mockResolvedValue({ readMerged: async () => ({ trips: [{ id: tripId, name: "Qa1206googleonly" }] }) });
  run.ports.mockResolvedValue({
    selection: { read: async () => ({ tripId, inviteId }) },
    attempts: {
      readRecipientHistoryTrips: async () => [],
      readResolutionHistory: async () => [history],
      readResolution: async () => ({ original: { kind: "SUBMIT_PENDING_CLAIM", inviteId, requestId } }),
    },
    resolutionReader: {
      pending: async () => ({ entries: [], nextRequestId: null }),
      readView: async () => ({ snapshot: { state: "REJECTED" }, proposalPreview: { displayName: "QA895Review" }, eligibleActions: [] }),
    },
  });
  const render = () => {
    run.slot = 0;
    return nodes(TripInvitationUpdates({
      generation: 3, refreshKey: 0, onVisible: vi.fn(),
      filter: { category: "ALL", unreadOnly: false, currentTripId: null, query: "" },
    }));
  };
  render();
  const cleanup = run.focus?.();
  await vi.waitFor(() => expect(render().filter((node) => node.type === "Pressable")).toHaveLength(2));
  const list = render();
  list.find((node) => node.type === "Pressable" &&
    nodes(node).some((child) => child.props.children === "people.joinRequestUpdate.unknown")).props.onPress();
  expect(run.push).toHaveBeenLastCalledWith({ pathname: "/trip-invitations/request", params: { tripId, inviteId } });
  const rejected = list.find((node) => node.type === "Pressable" &&
    nodes(node).some((child) => child.props.children === "people.joinRequestUpdate.rejected"));
  expect(nodes(rejected).filter((node) => node.type === "Text").map((node) => node.props.children)).toEqual([
    "people.joinRequestUpdate.title", "Qa1206googleonly", "QA895Review", "people.joinRequestUpdate.rejected",
  ]);
  rejected.props.onPress();
  expect(run.push).toHaveBeenLastCalledWith({ pathname: "/trip-invitations/resolve", params: { tripId, requestId: history } });
  cleanup?.();
});

it("opens authorized recipient history for a Trip not in discovery or the current selection", async () => {
  const oldTrip = randomUUID(), requestId = randomUUID();
  const newTrip = randomUUID(), newInvite = randomUUID();
  run.discovery.mockResolvedValue({ readMerged: async () => ({ trips: [] }) });
  const readView = vi.fn(async () => ({ snapshot: { state: "REJECTED" }, eligibleActions: [] }));
  run.ports.mockResolvedValue({
    selection: { read: async () => ({ tripId: newTrip, inviteId: newInvite }) },
    attempts: {
      readRecipientHistoryTrips: async () => [oldTrip],
      readResolutionHistory: async ({ tripId }: { tripId: string }) => tripId === oldTrip ? [requestId] : [],
      readResolution: async () => null,
    },
    resolutionReader: { pending: async () => ({ entries: [], nextRequestId: null }), readView },
  });
  run.hooks = [];
  const render = () => {
    run.slot = 0;
    return nodes(TripInvitationUpdates({
      generation: 3, refreshKey: 0, onVisible: vi.fn(),
      filter: { category: "ALL", unreadOnly: false, currentTripId: null, query: "" },
    }));
  };
  render();
  const cleanup = run.focus?.();
  await vi.waitFor(() => expect(render().filter((node) => node.type === "Pressable")).toHaveLength(1));
  expect(readView).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ tripId: oldTrip }), requestId);
  render().find((node) => node.type === "Pressable").props.onPress();
  expect(run.push).toHaveBeenLastCalledWith({ pathname: "/trip-invitations/resolve", params: { tripId: oldTrip, requestId } });
  cleanup?.();
});

it("projects only indexed, authorized Pending Review requests from a complete Updates read", async () => {
  const tripId = randomUUID(), requestId = randomUUID(), ownConsent = randomUUID();
  const context = { tripId, generation: 3, accountId: "qa-account" };
  const expiresAt = new Date(Date.now() + 60000).toISOString();
  const pending = vi.fn(async () => ({ entries: [{ requestId }, { requestId: ownConsent }], nextRequestId: null }));
  run.ports.mockResolvedValue({
    selection: { read: async () => null },
    attempts: { readResolutionHistory: async () => [], readResolution: async () => null },
    resolutionReader: {
      pending,
      readView: async (_: unknown, id: string) => ({
        ...context, requestId: id, snapshot: { state: "PENDING_REVIEW", expiresAt },
        eligibleActions: id === requestId ? ["REJECT"] : [], canConsent: id === ownConsent,
      }),
    },
  });
  run.hooks = [];
  const render = () => {
    run.slot = 0;
    return TripInvitationUpdates({ generation: 3, refreshKey: 0, onVisible: vi.fn(),
      filter: { category: "ALL", unreadOnly: false, currentTripId: tripId, query: "" } });
  };
  render();
  const clean = run.focus?.();
  await vi.waitFor(() => expect(readTripInvitationReviews(context)).toEqual([{ requestId, expiresAt: Date.parse(expiresAt) }]));
  clean?.();
  pending.mockRejectedValueOnce(new Error("ordinary authorization no longer readable"));
  render();
  const cleanDenied = run.focus?.();
  await vi.waitFor(() => expect(readTripInvitationReviews(context)).toEqual([]));
  cleanDenied?.();
});

it("shows an organizer's verified directed join as activity without a review action", async () => {
  const tripId = randomUUID(), requestId = randomUUID();
  run.discovery.mockResolvedValue({ readMerged: async () => ({ trips: [{ id: tripId, name: "Nelson", remoteListed: true }] }) });
  run.ports.mockResolvedValue({
    selection: { read: async () => null },
    attempts: {
      readRecipientHistoryTrips: async () => [],
      readResolutionHistory: async () => [],
      readResolution: async () => null,
    },
    resolutionReader: {
      pending: async () => ({ entries: [], nextRequestId: null }),
      directedAccountJoins: async () => ({ requests: [{ requestId, personId: randomUUID(), travelerName: "Alex", joinedAt: "2026-12-07T06:00:00Z" }] }),
    },
  });
  const render = (category: "ACTIVITY" | "NEEDS_ATTENTION") => {
    run.slot = 0;
    return nodes(TripInvitationUpdates({
      generation: 3, refreshKey: 0, onVisible: vi.fn(),
      filter: { category, unreadOnly: false, currentTripId: tripId, query: "" },
    }));
  };
  render("ACTIVITY");
  const cleanup = run.focus?.();
  const activity = () => render("ACTIVITY").find(node => node.type === "Pressable");
  await vi.waitFor(() => expect(activity()).toBeDefined());
  expect(nodes(activity()).some(node => node.props.children === "people.joinRequestUpdate.joined")).toBe(true);
  expect(nodes(activity()).some(node => node.type === "Button")).toBe(false);
  expect(render("NEEDS_ATTENTION").some(node => node.props.children === "people.joinRequestUpdate.joined")).toBe(false);
  activity().props.onPress();
  expect(run.push).toHaveBeenLastCalledWith({ pathname: "/trip-home", params: { tripId, view: "home" } });
  cleanup?.();
});
