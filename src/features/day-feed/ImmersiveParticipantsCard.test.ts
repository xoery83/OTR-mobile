import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { ImmersiveParticipantsCard } from "./ImmersiveParticipantsCard";
import type { ReadParticipation } from "./bookingReadPresentation";

const state = vi.hoisted(() => ({
  value: null as unknown,
  effect: undefined as undefined | (() => void | (() => void)),
  generation: 1,
  read: vi.fn(),
}));

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useState: () => [
    state.value,
    (value: unknown) => {
      state.value = value;
    },
  ],
  useEffect: (effect: typeof state.effect) => {
    state.effect = effect;
  },
}));
vi.mock("react-native", () => ({
  View: ({ children }: { children: ReactNode }) => createElement("div", null, children),
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock("./ImmersiveSectionCard", () => ({
  ImmersiveSectionCard: ({
    accessibilityValue,
    children,
  }: {
    accessibilityValue: string;
    children: ReactNode;
  }) => createElement("section", { "aria-label": accessibilityValue }, children),
  ImmersiveSectionBody: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("./ReadFactTag", () => ({
  ReadFactTag: ({ label }: { label: string }) => createElement("span", null, label),
}));
vi.mock("@/data/auth/accountGeneration", () => ({
  subscribeAccountGeneration: vi.fn(),
  getAccountGeneration: () => state.generation,
}));
vi.mock("@/data/repositories/tripPreparationSetupRepository", () => ({
  readTripPreparationSetupRepository: async () => ({ read: state.read }),
}));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: () => "en" }));
vi.mock("@/ui/locale", () => ({
  t: (key: string, values?: { count: number | string }) =>
    values ? `${key}:${values.count}` : key,
  formatUiNumber: String,
}));

const selected: ReadParticipation = {
  mode: "SELECTED_MEMBERS",
  tripId: "trip-a",
  personIds: ["b", "a", "b", "unknown"],
};
const read = (tripId: string, generation: number) => ({
  context: { tripId, generation },
  members: {
    state: "AVAILABLE",
    people: [
      { personId: "a", displayName: "Ana" },
      { personId: "b", displayName: "Bo" },
      { personId: "other", displayName: "Unselected person" },
    ],
  },
});
const render = (participation: ReadParticipation = selected) =>
  renderToStaticMarkup(createElement(ImmersiveParticipantsCard, { participation }));

beforeEach(() => {
  state.value = null;
  state.generation = 1;
  state.effect = undefined;
  state.read.mockReset();
});

it("shows only selected readable names, once each, with a count for unresolved names", async () => {
  state.read.mockResolvedValueOnce(read("trip-a", 1));
  expect(render()).toContain("fidelity.people:3");
  state.effect?.();
  await vi.waitFor(() => expect(render()).toContain("<span>Bo</span><span>Ana</span>"));
  const html = render();
  expect(html).toContain("fidelity.moreParticipants.one:1");
  expect(html).not.toContain("Unselected person");
  expect(html).not.toContain("<span>unknown</span>");
  expect(state.read).toHaveBeenCalledExactlyOnceWith("trip-a");
  expect(render({ ...selected, tripId: "trip-b" })).not.toContain("<span>Ana</span>");
  state.generation = 2;
  expect(render()).not.toContain("<span>Ana</span>");
});

it("keeps Everyone and a neutral SELF count without fetching the roster", () => {
  expect(render({ mode: "WHOLE_GROUP", tripId: "trip-a" })).toContain(
    "tripCreate.planEveryone",
  );
  state.effect?.();
  expect(render({ mode: "SELF", tripId: "trip-a" })).toContain("fidelity.people.one:1");
  state.effect?.();
  expect(state.read).not.toHaveBeenCalled();
});

it("uses the assigned person for SELF, with a neutral count before a scoped name is available", async () => {
  const self: ReadParticipation = { mode: "SELF", selfPersonId: "a", tripId: "trip-a" };
  state.read.mockResolvedValueOnce(read("trip-a", 1));
  expect(render(self)).toContain("fidelity.people.one:1");
  expect(render(self)).not.toContain("tripCreate.planOnlyMe");
  state.effect?.();
  await vi.waitFor(() => expect(render(self)).toContain("<span>Ana</span>"));
});

it("does not imply the viewer participates in another person's SELF item", async () => {
  const self: ReadParticipation = { mode: "SELF", selfPersonId: "owner", tripId: "trip-a" };
  state.read.mockResolvedValueOnce(read("trip-a", 1));
  render(self);
  state.effect?.();
  await vi.waitFor(() => expect(state.value).not.toBeNull());
  const html = render(self);
  expect(html).toContain("fidelity.people.one:1");
  expect(html).not.toContain("tripCreate.planOnlyMe");
  expect(html).not.toContain("Unselected person");
});
