import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { TripInvitationUpdates } from "./TripInvitationUpdates";
import { TripInvitationsNotice } from "./TripInvitationsNotice";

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
  Pressable: "Pressable", StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock("@/components/AppIcon", () => ({ AppIcon: "Icon" }));
vi.mock("@/ui/controls", () => ({ UiText: "Text" }));
vi.mock("@/ui/forms", () => ({ UiFormRow: "Row" }));
vi.mock("@/ui/locale", () => ({ t: (key: string) => key }));
vi.mock("@/ui/theme", () => ({ useThemedStyles: () => ({}), useUiTheme: () => ({}) }));
vi.mock("@/data/auth/accountGeneration", () => ({ getAccountGeneration: () => run.generation }));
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
const nodes = (v: any): any[] => Array.isArray(v) ? v.flatMap(nodes) : v?.props ? [v, ...nodes(v.props.children)] : [];

it("shows no My Trips notice for an empty list and routes a positive count to the sheet", () => {
  expect(TripInvitationsNotice({})).toBeNull();
  run.incoming = [{ tripId: randomUUID(), inviteId: randomUUID() }];
  const node = nodes(TripInvitationsNotice({})).find((item) => item.type === "Pressable");
  expect(nodes(node).some((item) => item.props.children === 1)).toBe(true);
  node.props.onPress();
  expect(run.push).toHaveBeenLastCalledWith({ pathname: "/trip-invitations", params: {} });
  run.incoming = [];
});

it("recovers an exact original even with no pending invitation and shows verified outcomes", async () => {
  const tripId = randomUUID(), inviteId = randomUUID(), requestId = randomUUID(), history = randomUUID();
  run.discovery.mockRejectedValue(new Error("local discovery unavailable"));
  run.ports.mockResolvedValue({
    selection: { read: async () => ({ tripId, inviteId }) },
    attempts: {
      readRecipientHistoryTrips: async () => [],
      readResolutionHistory: async () => [history],
      readResolution: async () => ({ original: { kind: "SUBMIT_PENDING_CLAIM", inviteId, requestId } }),
    },
    resolutionReader: {
      pending: async () => ({ entries: [], nextRequestId: null }),
      readView: async () => ({ snapshot: { state: "REJECTED" }, eligibleActions: [] }),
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
  await vi.waitFor(() => expect(render().filter((node) => node.type === "Row")).toHaveLength(2));
  const list = render();
  list.find((node) => node.props.value === "people.claimResolution.unknown").props.onPress();
  expect(run.push).toHaveBeenLastCalledWith({ pathname: "/trip-invitations/request", params: { tripId, inviteId } });
  list.find((node) => node.props.value === "people.claimResolution.rejected").props.onPress();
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
  await vi.waitFor(() => expect(render().filter((node) => node.type === "Row")).toHaveLength(1));
  expect(readView).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ tripId: oldTrip }), requestId);
  render().find((node) => node.type === "Row").props.onPress();
  expect(run.push).toHaveBeenLastCalledWith({ pathname: "/trip-invitations/resolve", params: { tripId: oldTrip, requestId } });
  cleanup?.();
});
