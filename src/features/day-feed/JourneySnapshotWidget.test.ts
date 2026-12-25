import { createElement, type ReactNode } from "react";
import { createRequire } from "node:module";
import { beforeEach, expect, it, vi } from "vitest";
import { JourneySnapshotWidget } from "./JourneySnapshotWidget";

const { renderToStaticMarkup } = createRequire(import.meta.url)("react-dom/server") as {
  renderToStaticMarkup: (node: ReactNode) => string;
};
const state = vi.hoisted(() => ({
  hooks: [] as unknown[],
  cursor: 0,
  effects: [] as (() => void)[],
  buttons: new Map<string, () => void>(),
  read: vi.fn(),
  generate: vi.fn(),
  generation: 1,
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => {
    const index = state.cursor++;
    if (state.hooks[index] === undefined) state.hooks[index] = initial;
    return [
      state.hooks[index],
      (value: unknown) => {
        state.hooks[index] = value;
      },
    ];
  },
  useRef: (initial: unknown) => {
    const index = state.cursor++;
    state.hooks[index] ??= { current: initial };
    return state.hooks[index];
  },
  useLayoutEffect: (effect: () => void) => {
    effect();
  },
  useEffect: (effect: () => void) => {
    state.effects.push(effect);
  },
}));
vi.mock("react-native", async () => {
  const { createElement } = await import("react");
  return {
    View: ({ children }: { children: ReactNode }) => createElement("div", null, children),
    StyleSheet: { create: (value: unknown) => value },
    useColorScheme: () => "light",
    useWindowDimensions: () => ({ fontScale: 1, width: 402, height: 874 }),
  };
});
vi.mock("@/components/AppIcon", () => ({ AppIcon: () => null }));
vi.mock("@/ui/controls", async () => {
  const { createElement } = await import("react");
  return {
    UiText: ({ children }: { children: ReactNode }) =>
      createElement("span", null, children),
    UiButton: ({ label, onPress }: { label: string; onPress: () => void }) => {
      state.buttons.set(label, onPress);
      return createElement("button", null, label);
    },
  };
});
vi.mock("@/data/auth/accountGeneration", () => ({
  getAccountGeneration: () => state.generation,
}));
vi.mock("@/data/repositories/journeyRecapRepository", () => ({
  readJourneyRecapStore: async () => ({ read: state.read }),
  materializeJourneyRecap: state.generate,
}));

const recap = {
  scope: { accountId: "account", tripId: "trip", generation: 1 },
  sourceStamp: "version",
};
const root = {
  id: "trip",
  name: "Synthetic trip",
  startDate: "2026-12-13",
  endDate: "2026-12-22",
};
const readCurrentSource = vi.fn();
const saved = {
  schema: 1,
  rules: 1,
  generatedAt: "2026-12-23T00:00:00Z",
  facts: {
    calendar: { start: root.startDate, end: root.endDate, days: 10 },
    participantCount: 7,
    counts: { activity: 8, flight: 2, stay: 3, car: 1, transport: 2 },
    itemCount: 16,
    footprint: { mode: "single", name: "Synthetic destination" },
  },
};
const props = { recap, readCurrentSource };
const render = (
  overrides: Partial<typeof props> & { onReviewItinerary?: () => Promise<void> } = {},
) => {
  state.cursor = 0;
  state.effects = [];
  state.buttons.clear();
  return renderToStaticMarkup(
    createElement(JourneySnapshotWidget, { ...props, ...overrides }),
  );
};
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
beforeEach(() => {
  state.hooks = [];
  state.generation = 1;
  state.read.mockReset().mockResolvedValue(null);
  state.generate.mockReset();
  readCurrentSource.mockReset();
});
it("first open makes one cache read and generates only in response to a tap", async () => {
  const onReviewItinerary = vi.fn().mockResolvedValue(undefined);
  expect(render({ onReviewItinerary })).toContain("Review Full Itinerary");
  state.effects[0]();
  await flush();
  expect(state.read).toHaveBeenCalledExactlyOnceWith(recap);
  expect(state.generate).not.toHaveBeenCalled();
  expect(readCurrentSource).not.toHaveBeenCalled();
  expect(render({ onReviewItinerary })).toContain("Create Journey Recap");
  state.generate.mockResolvedValue(saved);
  const generate = state.buttons.get("Create Journey Recap")!;
  generate();
  generate();
  expect(state.generate).toHaveBeenCalledExactlyOnceWith(
    recap,
    readCurrentSource,
    undefined,
  );
  state.buttons.get("Review Full Itinerary")!();
  expect(onReviewItinerary).toHaveBeenCalledOnce();
  await flush();
  expect(render()).toContain("Synthetic destination");
});
it("restores facts without invoking a generator and hides them immediately on scope change", async () => {
  state.read.mockResolvedValue(saved);
  render();
  state.effects[0]();
  await flush();
  expect(render()).toContain("Synthetic destination");
  expect(state.generate).not.toHaveBeenCalled();
  expect(render({ recap: { ...recap, sourceStamp: "changed" } })).not.toContain(
    "Synthetic destination",
  );
  expect(
    render({ recap: { ...recap, scope: { ...recap.scope, accountId: "other" } } }),
  ).not.toContain("Synthetic destination");
});
it("shows the confirmed empty result without a generate prompt", async () => {
  state.read.mockResolvedValue({ ...saved, facts: { ...saved.facts, itemCount: 0 } });
  render();
  state.effects[0]();
  await flush();
  const html = render();
  expect(html).toContain("There are no itinerary items to review.");
  expect(html).not.toContain("Create Journey Recap");
});
