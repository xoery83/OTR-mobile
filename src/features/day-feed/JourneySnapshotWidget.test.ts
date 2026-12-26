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
  fontScale: 1,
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
    useWindowDimensions: () => ({ fontScale: state.fontScale, width: 402, height: 874 }),
  };
});
vi.mock("@/components/AppIcon", () => ({
  AppIcon: ({ name }: { name: string }) => createElement("i", null, name),
}));
vi.mock("@/ui/controls", async () => {
  const { createElement } = await import("react");
  return {
    UiText: ({ children }: { children: ReactNode }) =>
      createElement("span", null, children),
    UiButton: ({
      label,
      onPress,
      icon,
    }: {
      label: string;
      onPress: () => void;
      icon?: ReactNode;
    }) => {
      state.buttons.set(label, onPress);
      return createElement("button", null, icon, label);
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
const props: Parameters<typeof JourneySnapshotWidget>[0] = { scope: recap.scope, recap, readCurrentSource };
const render = (
  overrides: Partial<typeof props> & {
    availableHeight?: number;
    onReviewItinerary?: () => Promise<void>;
  } = {},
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
  state.fontScale = 1;
  state.read.mockReset().mockResolvedValue(null);
  state.generate.mockReset();
  readCurrentSource.mockReset();
});
it("first open makes one cache read and generates only in response to a tap", async () => {
  const onReviewItinerary = vi.fn().mockResolvedValue(undefined);
  expect(render({ onReviewItinerary })).toContain("Review Full Itinerary");
  state.effects[0]();
  await flush();
  expect(state.read).toHaveBeenCalledExactlyOnceWith(recap.scope);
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
  expect(render({ recap: { ...recap, sourceStamp: "changed" } })).toContain("Synthetic destination");
  expect(render({ recap: null })).toContain("Synthetic destination");
  expect(render({ scope: { ...recap.scope, accountId: "other" }, recap: null }))
    .not.toContain("Synthetic destination");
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

it.each([1, 1.6])(
  "keeps all five categories, distinct destinations and the return stage at scale %s",
  async (fontScale) => {
    state.fontScale = fontScale;
    state.read.mockResolvedValue({
      ...saved,
      facts: {
        ...saved.facts,
        footprint: {
          mode: "stages",
          total: 3,
          destinationCount: 2,
          partial: true,
          stages: [
            { name: "Port A", start: "2026-12-14", end: "2026-12-15" },
            { name: "Lake B", start: "2026-12-16", end: "2026-12-19" },
            { name: "Port A", start: "2026-12-20", end: "2026-12-22" },
          ],
        },
      },
    });
    render();
    state.effects[0]();
    await flush();
    const html = render({ availableHeight: 380, onReviewItinerary: vi.fn() });
    for (const name of [
      "airplane",
      "bed.double",
      "car",
      "ferry",
      "figure.walk",
      "mappin.circle",
      "book",
      "checkmark.circle",
    ])
      expect(html).toContain("<i>" + name + "</i>");
    expect(html).toContain("Partial trip footprint");
    expect(html).toContain("Destinations");
    expect(html).not.toContain("Other");
    expect(html).toMatch(/Port A.*Lake B.*Port A/);
    expect(html.indexOf("Port A")).toBeLessThan(html.indexOf("Dec 14"));
    expect(state.generate).not.toHaveBeenCalled();
  },
);
it("does not manufacture a destination count or trail when the snapshot has none", async () => {
  state.read.mockResolvedValue({
    ...saved,
    facts: { ...saved.facts, footprint: { mode: "none" } },
  });
  render();
  state.effects[0]();
  await flush();
  const html = render({ availableHeight: 320 });
  expect(html).not.toMatch(/mappin.circle|footprint|Destinations|Other/);
  expect(html).toContain("Flights");
  expect(html).toContain("Transport");
});

it("keeps the saved card while manual regeneration runs and if it fails", async () => {
  state.read.mockResolvedValue(saved);
  render();
  state.effects[0]();
  await flush();
  render();
  state.buttons.get("More")!();
  render();
  let fail!: (error: Error) => void;
  state.generate.mockReturnValue(new Promise((_, reject) => { fail = reject; }));
  state.buttons.get("Regenerate")!();
  expect(render({ recap: { ...recap, sourceStamp: "new-source" } })).toContain("Synthetic destination");
  fail(Error("RECAP_SOURCE_CHANGED"));
  await flush();
  const html = render();
  expect(html).toContain("Synthetic destination");
  expect(html).toContain("Your last recap is still available.");
});

it("shows immediate feedback and sends only one request to open the full itinerary", async () => {
  let complete!: () => void;
  const open = vi.fn(() => new Promise<void>((resolve) => { complete = resolve; }));
  render({ onReviewItinerary: open });
  const press = state.buttons.get("Review Full Itinerary")!;
  press();
  press();
  expect(open).toHaveBeenCalledOnce();
  expect(render({ onReviewItinerary: open })).toContain("Loading");
  complete();
  await flush();
  expect(render({ onReviewItinerary: open })).toContain("Review Full Itinerary");
});
