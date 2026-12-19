import { Children, createElement, isValidElement, type ReactNode } from "react";
import { createRequire } from "node:module";
import { beforeEach, expect, it, vi } from "vitest";
import {
  invalidateTripInvitationReview,
  publishTripInvitationReviews,
  readTripInvitationReviews,
  tripInvitationReviewVersion,
} from "@/features/people/tripInvitationReviewProjection";
import { publishObservedOutgoingPersonInvitations, readObservedOutgoingPersonInvitations } from "@/features/people/outgoingPersonInvitationProjection";
import { useTripHomeMembersWidget } from "./TripHomeMembersWidget";
import TripMembersSheetIndex from "../../../app/trip-members-sheet/index";
import TripMembersDirectedInviteRoute from "../../../app/trip-members-sheet/direct-invite";
import TripMemberActionsRoute from "../../../app/trip-members-sheet/person-actions";
import { tripMembersInvocations } from "@/features/day-feed/hostedTripMembers";

const { renderToStaticMarkup } = createRequire(import.meta.url)("react-dom/server") as {
  renderToStaticMarkup(node: ReactNode): string;
};
const state = vi.hoisted(() => ({
  generation: 4, focused: true, cached: false, hooks: [] as unknown[], cursor: 0,
  generationChanged: () => {}, push: vi.fn(), buttons: new Map<string, () => void>(),
  section: undefined as string | undefined,
  invocation: undefined as string | undefined, exit: false,
  directRoute: false,
  rosterKey: "people-route-key",
  dispatch: vi.fn(),
  predecessor: "people-route-key",
  focusEffects: [] as (() => (() => void) | undefined)[],
  outgoing: vi.fn(),
  profileNames: vi.fn(),
  issuedAt: undefined as number | undefined,
  executeInvite: vi.fn(async () => {}),
}));
vi.mock("react", async importOriginal => ({
  ...(await importOriginal<typeof import("react")>()),
  useRef: (value: unknown) => state.hooks[state.cursor++] ??= { current: value },
  useCallback: (fn: unknown) => fn,
  useMemo: (make: () => unknown) => make(),
  useState: (value: unknown) => {
    const i = state.cursor++;
    if (!(i in state.hooks)) state.hooks[i] = value;
    return [state.hooks[i], (next: unknown) => { state.hooks[i] = next; }];
  },
  useLayoutEffect: (fn: () => void) => fn(),
  useEffect: () => {},
  useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
}));
vi.mock("expo-router", () => ({
  router: { push: state.push, replace: state.push }, useNavigation: () => ({
    isFocused: () => state.focused,
    getState: () => ({ index: 1, key: "people-stack", routes: [{ key: state.predecessor }, { key: "direct-invite-key" }] }),
    dispatch: state.dispatch,
  }),
  useLocalSearchParams: () => state.directRoute
    ? { invocation: state.invocation, rosterKey: state.rosterKey, personId: "unlinked0", tripId: "injected" }
    : { invocation: state.invocation },
  useFocusEffect: (fn: () => (() => void) | undefined) => { state.focusEffects.push(fn); },
}));
vi.mock("expo-router/react-navigation", () => ({
  useRoute: () => ({ key: state.directRoute ? "direct-invite-key" : "people-route-key" }),
  useIsFocused: () => state.focused,
  usePreventRemove: vi.fn(),
}));
vi.mock("react-native", () => ({
  View: ({ children, accessibilityLabel }: { children: ReactNode; accessibilityLabel?: string }) =>
    createElement("div", { "aria-label": accessibilityLabel }, children),
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ fontScale: 1 }),
}));
vi.mock("@/components/AppIcon", () => ({ AppIcon: "span" }));
vi.mock("@/components/SheetHost", () => ({ useSheetMotion: () => ({ exitPending: state.exit, isExitPending: () => state.exit }) }));
vi.mock("@/components/SheetRoutePanel", () => ({ SheetRoutePanel: "SheetRoutePanel" }));
vi.mock("@/features/people/DirectedInviteFlow", () => ({ DirectedInviteFlow: "DirectedInviteFlow" }));
vi.mock("@/features/people/useOutgoingPersonInvitations", () => ({
  useOutgoingPersonInvitations: () => ({ invites: undefined, cancellation: undefined, refresh: vi.fn() }),
  executeOutgoingPersonInvitation: state.executeInvite,
}));
vi.mock("@/features/people/TripMemberManagement", () => ({ TripMemberManagement: "TripMemberManagement" }));
vi.mock("@/ui/forms", () => ({ UiFormRow: "UiFormRow" }));
vi.mock("@/data/auth/authRepository", () => ({
  requireAdoptedUserId: async () => "a",
  readNativeDirectedInvitePorts: async () => ({ reader: { outgoing: state.outgoing } }),
}));
vi.mock("@/data/auth/accountGeneration", () => ({
  getAccountGeneration: () => state.generation,
  subscribeAccountGeneration: (fn: () => void) => { state.generationChanged = fn; },
}));
vi.mock("@/data/repositories/tripMemberProfileDisplayNameRepository", () => ({
  readTripMemberProfileDisplayNames: state.profileNames,
}));
vi.mock("@/features/day-feed/TripMembersSheet", () => ({
  TripMembersRoster: "TripMembersRoster",
  TripMembersSheet: (props: { visible: boolean; initialSection?: string }) => {
    state.section = props.visible ? props.initialSection ?? "members" : undefined;
    return null;
  },
}));
vi.mock("@/features/people/useCachedTripInvitation", () => ({
  useCachedTripInvitation: () => state.cached,
  useCachedTripInvitationState: () => state.cached ? { issuedAt: state.issuedAt } : null,
}));
vi.mock("@/ui/theme", () => ({ useThemedStyles: (fn: (x: object) => unknown) => fn({}), useUiTheme: () => ({}) }));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: () => "en" }));
vi.mock("@/ui/controls", () => ({
  UiText: ({ children }: { children: ReactNode }) => createElement("span", null, children),
  UiSection: ({ title, children }: { title: string; children: ReactNode }) => createElement("div", null, title, children),
  UiButton: ({ label, accessibilityLabel, onPress }: { label: string; accessibilityLabel?: string; onPress(): void }) => {
    state.buttons.set(accessibilityLabel ?? label, onPress);
    return createElement("button", null, label);
  },
}));

const now = Date.parse("2026-12-04T00:00:00Z");
function props() {
  const context = { accountId: "a", tripId: "t", generation: state.generation };
  return {
    ...context, eligible: true, showInvitation: true, setupReady: true, now,
    setup: {
      context, currency: { state: "UNKNOWN" } as const,
      invitations: "UNKNOWN" as const, connections: "UNKNOWN" as const,
      members: { state: "AVAILABLE" as const, canManageTravelers: true as const, canManageLinkedMembers: true as const, people: [
        ...Array.from({ length: 6 }, (_, i) => ({ personId: `joined${i}`, displayName: `Joined${i}`, connection: "CONNECTED" as const, isCurrentActor: i === 5 })),
        ...Array.from({ length: 4 }, (_, i) => ({ personId: `unlinked${i}`, displayName: `Other${i}`, connection: "NOT_CONNECTED" as const, isCurrentActor: false })),
        { personId: "unobserved", displayName: "Unobserved", isCurrentActor: false },
      ] },
    },
  };
}

function render(input: Parameters<typeof useTripHomeMembersWidget>[0]) {
  let widget: ReturnType<typeof useTripHomeMembersWidget>;
  const Probe = () => { widget = useTripHomeMembersWidget(input); return widget?.content; };
  state.cursor = 0;
  state.buttons.clear();
  state.focusEffects = [];
  const html = renderToStaticMarkup(createElement(Probe));
  return { widget, html };
}

beforeEach(() => {
  state.generation += 1;
  state.generationChanged();
  state.hooks = [];
  state.focused = true;
  state.cached = false;
  state.issuedAt = undefined;
  state.exit = false;
  state.directRoute = false;
  state.rosterKey = "people-route-key";
  state.predecessor = "people-route-key";
  state.dispatch.mockClear();
  state.push.mockClear();
  state.executeInvite.mockClear();
  state.outgoing.mockReset();
  state.outgoing.mockResolvedValue({ invitations: [] });
  state.profileNames.mockReset();
  state.profileNames.mockResolvedValue(new Map());
});

it("loads the directed invite only within the owning focused roster and derives Trip from that roster", () => {
  const invocation = tripMembersInvocations.stage({
    visible: true, tripId: "t", members: props().setup.members, onClose: vi.fn(),
    onInvitePerson: vi.fn(), memberManagement: true,
  });
  state.invocation = invocation;
  state.directRoute = true;
  const panel = () => TripMembersDirectedInviteRoute().props;
  const binding = () => panel().children.type === "DirectedInviteFlow" ? panel().children.props : null;
  try {
    expect(binding()).toMatchObject({ tripId: "t", personId: "unlinked0" });
    const back = panel().onBack;
    state.predecessor = "other-roster";
    back();
    expect(state.dispatch).not.toHaveBeenCalled();
    state.predecessor = "people-route-key";
    back();
    expect(state.dispatch).toHaveBeenCalledExactlyOnceWith({ type: "GO_BACK", target: "people-stack", source: "direct-invite-key" });
    state.rosterKey = "other-roster";
    expect(binding()).toBeNull();
    state.rosterKey = "people-route-key";
    state.focused = false;
    expect(binding()).toBeNull();
    state.focused = true;
    expect(binding()).toMatchObject({ tripId: "t", personId: "unlinked0" });
    state.exit = true;
    expect(binding()).toBeNull();
    state.exit = false;
    tripMembersInvocations.release(invocation);
    expect(binding()).toBeNull();
  } finally {
    tripMembersInvocations.release(invocation);
  }
});

it("opens the stable invitation shortcut once and records its focused roster predecessor", () => {
  state.invocation = tripMembersInvocations.stage({
    visible: true, tripId: "t", members: null, onClose: () => {}, initialSection: "invitation",
  });
  const draw = () => {
    state.cursor = 0;
    state.focusEffects = [];
    TripMembersSheetIndex();
    state.focusEffects.forEach(effect => effect());
  };
  draw();
  expect(state.push).not.toHaveBeenCalled();
  state.cached = true;
  state.exit = true;
  draw();
  expect(state.push).not.toHaveBeenCalled();
  state.exit = false;
  draw(); draw();
  expect(state.push).toHaveBeenCalledExactlyOnceWith({ pathname: "/trip-members-sheet/invitation",
    params: { invocation: state.invocation, rosterKey: "people-route-key", shortcut: "1" } });
  tripMembersInvocations.release(state.invocation);
});

it("waits for scoped local setup and shows at most three unjoined people and five joined avatars", () => {
  const input = props();
  expect(render({ ...input, setup: null, setupReady: false }).widget).toBeUndefined();
  expect(render({ ...input, tripId: "other" }).widget).toBeNull();
  expect(render(input).html).not.toContain("Not invited");
  publishObservedOutgoingPersonInvitations(input.setup.context, []);
  const { widget, html } = render(input);
  expect(widget?.id).toBe("members");
  expect(widget?.badge).toBeUndefined();
  expect(html).toContain("Other2");
  expect(html).not.toContain("Other3");
  expect(html).not.toContain("Unobserved");
  expect(html.match(/aria-label="Joined\d"/g)).toHaveLength(5);
  expect(html).toContain('aria-label="Joined5"');
  expect(html).toContain("+6");
  state.buttons.get("Invite Other0")?.();
  expect(state.push).toHaveBeenCalledWith({ pathname: "/directed-invite", params: { tripId: "t", personId: "unlinked0" } });
});

it("loads direct invitation rows from the first Home focus without opening the roster", async () => {
  const input = props();
  expect(render(input).html).not.toContain("Not invited");
  const stop = state.focusEffects[0]();
  await vi.waitFor(() =>
    expect(readObservedOutgoingPersonInvitations(input.setup.context)).toEqual([]),
  );
  expect(state.outgoing).toHaveBeenCalledExactlyOnceWith(input.setup.context);
  expect(render(input).html).toContain("Other0");
  expect(state.buttons.has("Invite Other0")).toBe(true);
  expect(state.push).not.toHaveBeenCalled();
  await state.focusEffects[0]();
  expect(state.outgoing).toHaveBeenCalledTimes(1);
  stop?.();
});

it("ignores a Home read superseded by the latest observed invitation state", async () => {
  const input = props();
  let finish!: (value: { invitations: [] }) => void;
  state.outgoing.mockReturnValue(new Promise(resolve => { finish = resolve; }));
  render(input);
  const stop = state.focusEffects[0]();
  await vi.waitFor(() => expect(state.outgoing).toHaveBeenCalledTimes(1));

  const pending = { personId: "unlinked0", inviteId: "i0", status: "PENDING" as const,
    expiresAt: "2040-12-07T00:00:00Z", canCancel: true };
  publishObservedOutgoingPersonInvitations(input.setup.context, [pending]);
  finish({ invitations: [] });
  await Promise.resolve();

  expect(readObservedOutgoingPersonInvitations(input.setup.context)).toEqual([pending]);
  stop?.();
});

it("keeps unconfirmed invitations hidden after a failed Home read", async () => {
  const input = props();
  state.outgoing.mockRejectedValue(new Error("OFFLINE"));
  render(input);
  const stop = state.focusEffects[0]();
  await vi.waitFor(() => expect(state.outgoing).toHaveBeenCalledTimes(1));
  expect(readObservedOutgoingPersonInvitations(input.setup.context)).toBeUndefined();
  expect(render(input).html).not.toContain("Not invited");
  stop?.();
});

it("starts existing stable invitation through People and closes stale exact person actions", () => {
  const input = props();
  publishObservedOutgoingPersonInvitations(input.setup.context, []);
  render(input);
  const inviteFormerPerson = state.buttons.get("Invite Other0");
  state.buttons.get("Invite people")?.();
  render(input);
  expect(state.section).toBe("invitation");
  render({ ...input, setup: { ...input.setup, members: { ...input.setup.members, canManageTravelers: undefined } } });
  inviteFormerPerson?.();
  expect(state.push).not.toHaveBeenCalled();
  expect(state.buttons.has("Invite people")).toBe(false);
  state.cached = true;
  render({ ...input, setup: { ...input.setup, members: { ...input.setup.members, canManageTravelers: undefined } } });
  expect(state.buttons.has("Invite people")).toBe(false);
});

it("shows an unnamed joined peer as a traveller and offers no invitation for that peer", () => {
  const input = props();
  const { html } = render({ ...input, setup: { ...input.setup, members: { ...input.setup.members, people: [
    { personId: "self", displayName: "", connection: "CONNECTED", isCurrentActor: true },
    { personId: "peer", displayName: "", connection: "CONNECTED", isCurrentActor: false },
  ] } } });
  expect(html).toContain('aria-label="You"');
  expect(html).toContain('aria-label="Traveller"');
  expect(state.buttons.has("Invite Traveller")).toBe(false);
});

it("promotes only exact previously verified reviews and drops expiry, resolution and account invalidation", () => {
  const input = props(), context = input.setup.context;
  const version = tripInvitationReviewVersion(context), expiresAt = now + 3000;
  publishTripInvitationReviews(context, version, [{ requestId: "r", expiresAt }]);
  const { widget, html } = render({ ...input, recentAddAt: now - 1000 });
  expect(html).toContain("1 join request");
  expect(widget?.badge).toBe(1);
  expect(widget?.signals).toEqual([
    { priority: 0, at: null, expiresAt }, { priority: 1, at: now - 1000, expiresAt: now + 1799000 },
  ]);
  expect(render({ ...input, now: expiresAt }).widget?.badge).toBeUndefined();
  const stale = tripInvitationReviewVersion(context);
  invalidateTripInvitationReview(context, "r");
  publishTripInvitationReviews(context, stale, [{ requestId: "r", expiresAt }]);
  expect(render(input).widget?.badge).toBeUndefined();
  expect(readTripInvitationReviews({ ...context, tripId: "other" })).toEqual([]);
  state.generation += 1;
  state.generationChanged();
  expect(readTripInvitationReviews(context)).toEqual([]);
  const retired = render({ ...input, setupReady: false });
  expect(retired.widget).toBeNull();
  expect(retired.html).not.toContain("Other0");
});


it("opens selected Person actions inside the roster's hosted stack", () => {
  const onClose = vi.fn();
  const input = props();
  const invocation = tripMembersInvocations.stage({
    visible: true, tripId: "t", members: input.setup.members, onClose,
    onInvitePerson: vi.fn(), memberManagement: true,
  });
  state.invocation = invocation;
  try {
    state.cursor = 0;
    const panel = TripMembersSheetIndex().props;
    expect(panel.overlay).toBeUndefined();
    const row = Children.toArray(panel.children).find(node => isValidElement(node) && node.type === "TripMembersRoster");
    if (!isValidElement<{ onSelect(person: (typeof input.setup.members.people)[number]): void }>(row))
      throw new Error("Missing roster");
    const person = input.setup.members.people.find(item => item.personId === "unlinked0")!;
    row.props.onSelect(person);
    expect(state.push).toHaveBeenCalledWith({
      pathname: "/trip-members-sheet/person-actions",
      params: { invocation, rosterKey: "people-route-key", personId: person.personId },
    });
    expect(onClose).not.toHaveBeenCalled();
  } finally {
    tripMembersInvocations.release(invocation);
  }
});

it("shows the self-only setup, opens Add directly, and routes only the explicit Guest Invite to sign-in", () => {
  const input = props();
  input.setup.members.people = [input.setup.members.people[5]];
  const onAddTraveler = vi.fn(async () => {});
  const self = { ...input, onAddTraveler };
  expect(render(self).html).toContain("Travel together");
  expect(state.buttons.has("View all")).toBe(false);
  expect(render(self).html).not.toContain('aria-label="Joined5"');
  state.buttons.get("Add people")?.();
  render(self);
  expect(state.section).toBe("add");

  const guest = { ...self, showInvitation: false };
  expect(render(guest).html).toContain("this device");
  expect(state.push).not.toHaveBeenCalled();
  state.buttons.get("Invite people")?.();
  expect(state.push).toHaveBeenCalledExactlyOnceWith("/foundation");
});

it("opens the targeted page for a pending invitation, shows expiry, and prioritizes reviews", () => {
  const input = props(), context = input.setup.context;
  const pending = { personId: "unlinked0", inviteId: "i0", status: "PENDING" as const,
    expiresAt: "2040-12-07T00:00:00Z", canCancel: true };
  const expired = { personId: "unlinked1", inviteId: "i1", status: "EXPIRED" as const,
    expiresAt: "2026-12-01T00:00:00Z", canCancel: false };
  publishObservedOutgoingPersonInvitations(context, [pending, expired]);
  const { html } = render(input);
  expect(html).toContain("Invitation pending");
  expect(html).toContain("Invitation expired");
  state.buttons.get("View invitation for Other0")?.();
  expect(state.push).toHaveBeenLastCalledWith({ pathname: "/directed-invite", params: { tripId: "t", personId: "unlinked0" } });
  expect(state.executeInvite).not.toHaveBeenCalled();
  state.buttons.get("Invite Other1 again")?.();
  expect(state.push).toHaveBeenCalledWith({ pathname: "/directed-invite", params: { tripId: "t", personId: "unlinked1" } });
  publishTripInvitationReviews(context, tripInvitationReviewVersion(context), [{ requestId: "r", expiresAt: now + 1_000 }]);
  render(input);
  expect(state.buttons.has("Review requests")).toBe(true);
  expect(state.buttons.has("View invitation for Other0")).toBe(false);
});

it("shows legal Travelers and historical Trips without proactive management or invitation shortcuts", () => {
  const input = props();
  const traveler = { ...input, setup: { ...input.setup, members: {
    ...input.setup.members, canManageTravelers: undefined, canManageLinkedMembers: undefined, people: input.setup.members.people.map(person =>
      person.personId === "joined0" ? { ...person, role: "owner" as const } : person),
  } } };
  expect(render(traveler).html).toContain("Travel companions");
  expect(render(traveler).html).toContain("Owner");
  expect(state.buttons.has("View all")).toBe(true);
  expect(state.buttons.has("Invite people")).toBe(false);
  const past = { ...input, past: true, onAddTraveler: vi.fn(async () => {}) };
  expect(render(past).html).toContain("11 people");
  expect(state.buttons.has("View all")).toBe(true);
  expect(state.buttons.has("Invite people")).toBe(false);
  expect(state.buttons.has("Add people")).toBe(false);
});

it("uses joined Profile display names in the Traveler Members widget without replacing explicit or unlinked names", async () => {
  const input = props();
  const members = {
    ...input.setup.members,
    canManageTravelers: undefined,
    canManageLinkedMembers: undefined,
    people: [
      ...input.setup.members.people.filter(person => person.personId === "unlinked0"),
      ...input.setup.members.people.filter(person => person.personId !== "unlinked0"),
    ].map(person => {
      if (person.personId === "joined0") return { ...person, role: "owner" as const, displayName: " " };
      if (person.personId === "joined1") return { ...person, role: "organizer" as const };
      if (person.personId === "unlinked0") return { ...person, displayName: "" };
      return person;
    }),
  };
  const traveler = { ...input, setup: { ...input.setup, members } };
  state.profileNames.mockResolvedValue(new Map([
    ["joined0", "Owner profile"], ["joined1", "Do not override"], ["unlinked0", "Do not disclose"],
  ]));
  render(traveler);
  state.focusEffects.forEach(effect => effect());
  await vi.waitFor(() => expect(render(traveler).html).toContain("Owner profile"));
  expect(state.profileNames).toHaveBeenCalledExactlyOnceWith(input.setup.context);
  expect(render(traveler).html).toContain("Joined1");
  expect(render(traveler).html).not.toMatch(/Do not override|Do not disclose/);

  state.generation += 1;
  const next = { ...traveler, generation: state.generation,
    setup: { ...traveler.setup, context: { ...input.setup.context, generation: state.generation } } };
  expect(render(next).html).not.toContain("Owner profile");

  state.profileNames.mockClear();
  expect(render({ ...next, showInvitation: false }).html).not.toContain("Owner profile");
  state.focusEffects.forEach(effect => effect());
  expect(state.profileNames).not.toHaveBeenCalled();
});

it("re-reads the focused Members widget when a different joined Person needs a fallback", async () => {
  const input = props();
  const withUnnamedMembers = (...ids: string[]) => ({
    ...input,
    setup: { ...input.setup, members: { ...input.setup.members, people: input.setup.members.people.map(person =>
      ids.includes(person.personId) ? { ...person, displayName: "" } : person,
    ) } },
  });
  let completeFirst!: (names: Map<string, string>) => void;
  state.profileNames.mockReturnValueOnce(new Promise(resolve => { completeFirst = resolve; }));
  state.profileNames.mockResolvedValueOnce(new Map([["joined0", "First profile"], ["joined1", "Newly needed profile"]]));
  render(withUnnamedMembers("joined0"));
  const cleanup = state.focusEffects.map(effect => effect());
  expect(state.profileNames).toHaveBeenCalledTimes(1);

  const changed = withUnnamedMembers("joined0", "joined1");
  cleanup.forEach(stop => stop?.());
  render(changed);
  state.focusEffects.forEach(effect => effect());
  await vi.waitFor(() => expect(render(changed).html).toContain('aria-label="Newly needed profile"'));

  completeFirst(new Map([["joined0", "Stale earlier profile"]]));
  await Promise.resolve();
  const refreshed = render(changed).html;
  expect(refreshed).toContain('aria-label="First profile"');
  expect(refreshed).not.toContain("Stale earlier profile");
  expect(state.profileNames).toHaveBeenCalledTimes(2);
  expect(render(withUnnamedMembers("joined0", "joined1", "joined2")).html).not.toContain("First profile");
});

it("does not infer an uninvited Person from an Organizer's partial invitation read", () => {
  const input = props();
  publishObservedOutgoingPersonInvitations(input.setup.context, []);
  const organizer = { ...input, setup: { ...input.setup, members: {
    ...input.setup.members, canManageLinkedMembers: undefined,
  } } };
  expect(render(organizer).html).not.toContain("Not invited");
  expect(state.buttons.has("Invite Other0")).toBe(false);
  expect(state.buttons.has("Invite people")).toBe(true);
});


it("binds Person actions to the owning roster and uses the native sheet panel", () => {
  const onClose = vi.fn();
  const input = props();
  const invocation = tripMembersInvocations.stage({
    visible: true, tripId: "t", members: input.setup.members, onClose, onInvitePerson: vi.fn(),
  });
  state.invocation = invocation;
  state.directRoute = true;
  const draw = () => { state.cursor = 0; return TripMemberActionsRoute(); };
  try {
    const route = draw();
    const management = route.props.children;
    expect(management.type).toBe("TripMemberManagement");
    expect(management.props).toMatchObject({ tripId: "t", person: { personId: "unlinked0" } });
    expect(management.props.isCurrent()).toBe(true);
    expect(typeof management.props.Surface).toBe("function");
    management.props.onClose();
    expect(state.dispatch).toHaveBeenCalledWith({
      type: "GO_BACK", target: "people-stack", source: "direct-invite-key",
    });
    expect(onClose).not.toHaveBeenCalled();
    management.props.onInvite();
    expect(state.push).toHaveBeenCalledWith({
      pathname: "/trip-members-sheet/direct-invite",
      params: { invocation, rosterKey: "people-route-key", personId: "unlinked0" },
    });
    state.predecessor = "different";
    expect(management.props.isCurrent()).toBe(false);
    expect(draw().props.children).toBeNull();
  } finally {
    tripMembersInvocations.release(invocation);
  }
});
