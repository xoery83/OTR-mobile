import { router, type Href } from "expo-router";
import { isTripSectionPath } from "./tripShellNavigation";

export function openTripSection(currentPath: string, destination: Href) {
  const pathname = typeof destination === "string" ? destination : destination.pathname;
  if (currentPath === pathname) return;
  if (isTripSectionPath(currentPath)) router.replace(destination);
  else router.push(destination);
}
