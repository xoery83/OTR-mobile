import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { projectCoreDay } from "./tripCoreV2Day";
import { ticketedActivityContribution } from "@/features/day-feed-lab/ticketedActivityContribution";
vi.mock("./tripCoreV2Day", { spy: true });
// This suite exercises projection facts, not the native renderer dependency tree.
vi.mock("@/features/day-feed/TicketedActivityRow", () => ({
  TicketedActivityRow: () => null,
}));

vi.mock("react-native", async () => {
  const { createElement } = await import("react");
  const primitive = ({ children }: { children?: ReactNode }) =>
    createElement("div", null, children);
  return {
    Image: primitive,
    Pressable: primitive,
    Text: primitive,
    View: primitive,
    Linking: { openURL: vi.fn() },
    StyleSheet: { create: (value: unknown) => value, hairlineWidth: 0.5 },
    useWindowDimensions: () => ({ width: 375, height: 812, fontScale: 1 }),
    useColorScheme: () => "light",
  };
});

it("projects the actor-visible day once for all experience families", () => {
  const fixture = ticketedActivityContribution("FUTURE");
  const project = vi.mocked(projectCoreDay);
  project.mockClear();
  const query = fixture.query!(fixture.selectedDate, fixture.zone);
  expect(project).toHaveBeenCalledTimes(1);
  expect(query.coreRows?.some((row) => row.family === "P6")).toBe(true);

  fixture.query!("2026-10-17", fixture.zone);
  expect(project).toHaveBeenCalledTimes(2);
});

it("keeps qualified P6 start in Timeline and unresolved planned clock in Core TNS", () => {
  const future = ticketedActivityContribution("FUTURE");
  const qualified = future.query!(future.selectedDate, future.zone);
  expect(qualified.coreRows?.filter((row) => row.family === "P6")).toMatchObject([
    { position: "TIMELINE", rowKey: { projectionRole: "ENTRY" } },
  ]);
  expect(
    qualified.timed.filter((row) => row.event.id.startsWith("e1000000-")),
  ).toHaveLength(1);

  const unresolved = ticketedActivityContribution("TNS");
  const tns = unresolved.query!(unresolved.selectedDate, unresolved.zone);
  expect(tns.coreRows?.filter((row) => row.family === "P6")).toMatchObject([
    {
      position: "TNS",
      displayTime: { localTime: "09:00:00", comparable: false },
    },
  ]);
  expect(
    tns.nonComparable.filter((row) => row.event.id.startsWith("e1000000-")),
  ).toHaveLength(1);
  expect(tns.unresolved.filter((row) => row.id.startsWith("e1000000-"))).toEqual([]);
});

it("accepted endpoint facts remain intact in a date-only Day without precise NOW", async () => {
  const { composeDayStream } = await import("@/features/day-feed/composition");
  const fixture = ticketedActivityContribution("FUTURE");
  const zoned = fixture.query!(fixture.selectedDate, fixture.zone);
  // Lab entry remains named-only; exercise its underlying production query context.
  const civil = Reflect.apply(fixture.query!, undefined, [
    fixture.selectedDate,
    {
      zone: null,
      viewMode: "FLOATING",
    },
  ]);
  expect(civil.coreRows).toEqual(zoned.coreRows);
  expect(civil.timed).toEqual(zoned.timed);
  const stream = composeDayStream(civil, "2026-10-16T10:00:00Z");
  expect(stream.context).toBe("UNKNOWN");
  expect(stream.now.mode).toBe("HIDDEN");
  expect(stream.rows.length).toBeGreaterThan(0);
});
