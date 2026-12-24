import { beforeEach, expect, it, vi } from "vitest";
import TripMemberActionsRoute from "../../../app/trip-members-sheet/person-actions";

const qa = vi.hoisted(() => ({
  rosterKey: "roster",
  focused: true,
  roleProofAvailable: true,
  canManageTravelers: true,
  dispatch: vi.fn(),
}));

vi.mock("expo-router", () => ({
  useFocusEffect: (effect: () => void) => { if (qa.focused) effect(); },
  useLocalSearchParams: () => ({ invocation: "1", rosterKey: "roster", personId: "elm" }),
  useNavigation: () => ({
    getState: () => ({ key: "people-stack", index: 1, routes: [{ key: qa.rosterKey }, { key: "actions" }] }),
    dispatch: qa.dispatch,
    isFocused: () => qa.focused,
  }),
}));
vi.mock("expo-router/react-navigation", () => ({
  useRoute: () => ({ key: "actions" }),
}));
vi.mock("react-native", () => ({ View: "View" }));
vi.mock("react", async (original) => ({
  ...await original<typeof import("react")>(),
  useCallback: (callback: unknown) => callback,
  useRef: (value: unknown) => ({ current: value }),
  useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
}));
vi.mock("@/components/SheetRoutePanel", () => ({ SheetRoutePanel: "SheetRoutePanel" }));
vi.mock("@/components/SheetHost", () => ({ useSheetMotion: () => ({ isExitPending: () => false }) }));
vi.mock("@/features/day-feed/hostedTripMembers", () => ({
  TripMembersExitContext: {},
  tripMembersInvocations: {
    read: () => ({
      tripId: "f23",
      members: qa.roleProofAvailable ? {
        state: "AVAILABLE",
        people: [{ personId: "elm", displayName: "Round Elm", connection: "NOT_CONNECTED" }],
      } : null,
      onInvitePerson: qa.canManageTravelers ? vi.fn() : undefined,
    }),
    subscribe: vi.fn(),
  },
}));
vi.mock("@/features/people/TripMemberManagement", () => ({ TripMemberManagement: "TripMemberManagement" }));
vi.mock("@/features/people/PersonRow", () => ({}));
vi.mock("@/features/people/useOutgoingPersonInvitations", () => ({ useOutgoingPersonInvitations: () => ({}) }));
vi.mock("@/ui/theme", () => ({ useUiTheme: vi.fn() }));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: vi.fn() }));

beforeEach(() => {
  qa.rosterKey = "roster";
  qa.focused = true;
  qa.roleProofAvailable = true;
  qa.canManageTravelers = true;
  qa.dispatch.mockClear();
});

it("drops the delegated editor and returns to its roster after observed demotion", () => {
  expect(TripMemberActionsRoute().props.children.type).toBe("TripMemberManagement");
  expect(qa.dispatch).not.toHaveBeenCalled();

  qa.canManageTravelers = false;
  expect(TripMemberActionsRoute().type).toBe("SheetRoutePanel");
  expect(qa.dispatch).toHaveBeenCalledExactlyOnceWith({
    type: "GO_BACK", target: "people-stack", source: "actions",
  });
});

it("waits for a loaded roster and never returns onto a replacement route", () => {
  qa.roleProofAvailable = false;
  qa.canManageTravelers = false;
  TripMemberActionsRoute();
  qa.roleProofAvailable = true;
  qa.rosterKey = "replacement";
  TripMemberActionsRoute();

  expect(qa.dispatch).not.toHaveBeenCalled();
});
