import { beforeEach, expect, it, vi } from "vitest";
import { openTripHome } from "./openTripHome";

const calls = vi.hoisted(() => ({ push: vi.fn(), dismissTo: vi.fn() }));
vi.mock("expo-router", () => ({ router: calls }));
beforeEach(() => vi.clearAllMocks());

it("opens a selected Home from My Trips with one native push", () => {
  openTripHome("a", "/trip");
  expect(calls.push).toHaveBeenCalledExactlyOnceWith({
    pathname: "/trip-home",
    params: { tripId: "a", view: "home" },
  });
});

it.each(["/trip-day", "/expenses", "/updates", "/documents"])(
  "returns from %s to the existing Home without pushing another copy",
  (pathname) => {
    openTripHome("a", pathname);
    expect(calls.dismissTo).toHaveBeenCalledExactlyOnceWith({
      pathname: "/trip-home",
      params: { tripId: "a", view: "home" },
    });
    expect(calls.push).not.toHaveBeenCalled();
  },
);

it("keeps an already-selected Home mounted", () => {
  openTripHome("a", "/trip-home", "home");
  expect(calls.push).not.toHaveBeenCalled();
  expect(calls.dismissTo).not.toHaveBeenCalled();
});
