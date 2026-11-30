import { beforeEach, expect, it, vi } from "vitest";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { readManualItinerary, releaseManualItinerary } from "./hostedManualItinerary";
import { useHostedDetailItineraryEdit } from "./useHostedDetailItineraryEdit";

const state = vi.hoisted(() => ({
  focused: true,
  itemId: "test-item",
  navigate: vi.fn(),
  cleanup: undefined as (() => void) | undefined,
}));
vi.mock("expo-router", () => ({
  useNavigation: () => ({
    isFocused: () => state.focused,
    getState: () => ({ routes: [{ key: "owning-detail-key", params: { tripId: "test-trip", itemId: state.itemId } }] }),
  }),
  router: { navigate: state.navigate },
}));
vi.mock("expo-router/react-navigation", () => ({ useRoute: () => ({ key: "owning-detail-key" }) }));
vi.mock("react", async original => ({
  ...await original<typeof import("react")>(),
  useRef: (current: unknown) => ({ current }),
  useLayoutEffect: (register: () => () => void) => { state.cleanup = register(); },
}));

beforeEach(() => {
  state.cleanup?.();
  state.focused = true;
  state.itemId = "test-item";
  state.navigate.mockClear();
});

it("opens exactly the already-qualified item and reuses a pending invocation", () => {
  const render = vi.fn(() => null);
  const onSaved = vi.fn();
  const open = useHostedDetailItineraryEdit("P6", "test-trip", "test-item", getAccountGeneration());
  open(render, onSaved);
  const route = state.navigate.mock.calls[0][0];
  expect(route).toMatchObject({
    pathname: "/import-plans/quick-add-edit",
    params: { family: "P6", detail: 1 },
  });
  const { invocation } = route.params;
  expect(readManualItinerary(invocation)).toMatchObject({
    tripId: "test-trip",
    onSaved,
    detailEdit: { itemId: "test-item", originKey: "owning-detail-key", render },
  });
  open(render, onSaved);
  expect(state.navigate.mock.calls[1][0].params.invocation).toBe(invocation);
  state.focused = false;
  const entry = readManualItinerary(invocation);
  expect(entry?.detailEdit?.originFocused()).toBe(false);
  state.focused = true;
  state.itemId = "changed-item";
  expect(readManualItinerary(invocation)).toBeUndefined();
  expect(entry?.detailEdit?.originFocused()).toBe(false);
  open(render, onSaved);
  expect(state.navigate).toHaveBeenCalledTimes(2);
  state.cleanup?.();
  expect(readManualItinerary(invocation)).toBeUndefined();
  releaseManualItinerary(invocation);
});

it("suppresses an editor request after the detail loses focus", () => {
  const open = useHostedDetailItineraryEdit("P1", "test-trip", "test-item", getAccountGeneration());
  state.focused = false;
  open(vi.fn(), vi.fn());
  expect(state.navigate).not.toHaveBeenCalled();
});
