import { beforeEach, expect, it, vi } from "vitest";
import TripMemberNameSheetRoute from "../../../app/trip-member-name-sheet/index";

const state = vi.hoisted(() => ({
  opener: "roster",
  openerName: "trip-members-sheet",
  self: true,
  focused: true,
  closing: false,
  onPeopleChanged: vi.fn(),
}));
vi.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ invocation: "1", personId: "member", openerKey: "roster" }),
  useNavigation: () => ({
    isFocused: () => state.focused,
    getState: () => ({ index: 1, routes: [{ key: state.opener, name: state.openerName }, { key: "editor" }] }),
  }),
}));
vi.mock("react", async original => ({
  ...await original<typeof import("react")>(),
  useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
}));
vi.mock("@/features/day-feed/hostedTripMembers", () => ({
  tripMembersInvocations: {
    subscribe: vi.fn(),
    read: () => ({ tripId: "trip", onPeopleChanged: state.onPeopleChanged, members: { state: "AVAILABLE",
      people: [{ personId: "member", isCurrentActor: state.self, connection: "CONNECTED" }],
    } }),
  },
}));
vi.mock("@/features/people/OwnTripNameSheet", () => ({ OwnTripNameSheet: "OwnTripNameSheet" }));
vi.mock("@/components/SheetRoutePanel", () => ({ SheetRoutePanel: "SheetRoutePanel" }));
vi.mock("@/components/SheetHost", () => ({
  useSheetMotion: () => ({ isExitPending: () => state.closing, requestClose: vi.fn() }),
}));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: vi.fn() }));

beforeEach(() => {
  state.onPeopleChanged.mockClear();
  Object.assign(state, { opener: "roster", openerName: "trip-members-sheet", self: true, focused: true, closing: false });
});

it("binds edits to the current member of the retained roster and disables saving during dismissal", () => {
  const editor = TripMemberNameSheetRoute();
  expect(editor.type).toBe("OwnTripNameSheet");
  expect(editor.props.isCurrent()).toBe(true);
  editor.props.onPeopleChanged();
  expect(state.onPeopleChanged).toHaveBeenCalledExactlyOnceWith(true);
  state.closing = true;
  expect(editor.props.isCurrent()).toBe(false);
  state.closing = false;
  state.focused = false;
  expect(editor.props.isCurrent()).toBe(false);
});

it("withholds the editor when opened without its original roster or for another member", () => {
  state.opener = "other";
  expect(TripMemberNameSheetRoute().type).toBe("SheetRoutePanel");
  state.opener = "roster";
  state.openerName = "other";
  expect(TripMemberNameSheetRoute().type).toBe("SheetRoutePanel");
  state.openerName = "trip-members-sheet";
  state.self = false;
  expect(TripMemberNameSheetRoute().type).toBe("SheetRoutePanel");
});
