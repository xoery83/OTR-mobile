import { router } from "expo-router";
import { expandTripHome } from "./tripHomeExpansion";
import { isTripSectionPath } from "./tripShellNavigation";

export function openTripHome(tripId: string, pathname: string, view?: unknown) {
  if (pathname === "/trip-home" && view !== "day") return;
  const home = { pathname: "/trip-home", params: { tripId, view: "home" } } as const;
  if (isTripSectionPath(pathname)) {
    expandTripHome(tripId);
    router.dismissTo(home);
  } else router.push(home);
}
