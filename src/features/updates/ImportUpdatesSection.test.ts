import { createElement } from "react";
import { createRequire } from "node:module";
import { expect, it, vi } from "vitest";
import { ImportUpdatesSection } from "./ImportUpdatesSection";
const { renderToStaticMarkup } = createRequire(import.meta.url)("react-dom/server") as {
  renderToStaticMarkup(element: ReturnType<typeof createElement>): string;
};
const fixture = vi.hoisted(() => ({
  cards: [] as Record<string, unknown>[],
  localJobs: [] as Record<string, unknown>[],
  loading: false,
  stateSlot: 0,
  focus: undefined as (() => () => void) | undefined,
  read: vi.fn(),
  observations: [] as unknown[],
  observeControls: undefined as (() => void) | undefined,
  markRead: vi.fn(),

}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useLayoutEffect: (effect: () => void, dependencies?: readonly unknown[]) => {
    if (!dependencies) fixture.observeControls = effect;
  },
  useState: (initial: unknown) => {
    const slot = fixture.stateSlot++;
    return [
      initial === null
        ? {
            scope: "1:trip:ALL",
            cards: fixture.cards,
            localJobs: fixture.localJobs,
            context: {},
            ticket: 1,
            settled: true,
          }
        : slot === 2
          ? fixture.loading
          : initial,
      slot === 1 ? (value: unknown) => fixture.observations.push(value) : vi.fn(),
    ];
  },
}));
vi.mock("expo-router", () => ({ useFocusEffect: (callback: () => () => void) => { fixture.focus = callback; } }));
vi.mock("react-native", () => ({
  View: "div",
  Pressable: ({ children, disabled, onPress }: any) =>
    createElement("button", { disabled, onClick: onPress }, children),
  StyleSheet: { create: (v: unknown) => v, hairlineWidth: 1 },
}));
vi.mock("@/components/AppIcon", () => ({ AppIcon: () => null }));
vi.mock("@/ui/theme", () => ({ useThemedStyles: () => ({}), useUiTheme: () => ({}) }));
vi.mock("@/ui/controls", () => ({
  UiSection: "section",
  UiText: "span",
  UiButton: ({ label, disabled }: { label: string; disabled?: boolean }) =>
    createElement("button", { disabled }, label),
}));
vi.mock("@/ui/locale", () => ({
  t: (key: string) => key,
  formatUiDate: (date: Date) => date.toISOString(),
}));
vi.mock("@/data/auth/accountGeneration", () => ({
  getAccountGeneration: () => 1,
}));
vi.mock("@/data/operations/universalImportUpdates", () => ({
  readDefaultUniversalImportUpdates: (...args: unknown[]) => fixture.read(...args),
  importUpdateReadVersion: (card: any) => JSON.stringify([card.state, card.updatedAt]),
  markDefaultUniversalImportUpdateRead: (...args: unknown[]) => fixture.markRead(...args),
  reopenDefaultUniversalImportUpdate: () => {
    throw Error("UNEXPECTED_IO");
  },
}));
function render(
  query = "",
  otherRows: {
    batchId: string;
    at: string;
    content: ReturnType<typeof createElement>;
  }[] = [],
  onReadControls?: (count: number, mark: (isCurrent: () => boolean) => Promise<void>) => void,
) {
  fixture.stateSlot = 0;
  return renderToStaticMarkup(
    createElement(ImportUpdatesSection, {
      generation: 1,
      otherRows,
      filter: {
        category: "ALL",
        unreadOnly: false,
        currentTripId: "trip",
        query,
      } as never,
      onOpen: vi.fn(),
      onReadControls,
    }),
  );
}
it("shows one original notification time in compact rows and searches existing display names", () => {
  fixture.cards = [
    {
      id: "batch",
      state: "RESULTS_READY",
      sourceDisplayName: "photo.png",
      submittedAt: "2026-11-01T19:26:26Z",
      updatedAt: "2026-11-01T19:38:42Z",
    },
  ];
  const html = render("photo.png");
  expect(html).toContain("photo.png");
  expect(html.match(/2026-11-01T19:26:26.000Z/g)).toHaveLength(1);
  expect(html).toContain("2026-11-01T19:26:26.000Z");
  expect(html).not.toContain("2026-11-01T19:38:42.000Z");
  expect(render("missing.pdf")).not.toContain("photo.png");
  fixture.cards = [
    {
      id: "text",
      state: "RESULTS_READY",
      submittedText: true,
      updatedAt: "2026-11-01T19:38:42Z",
    },
  ];
  expect(render("updates.textImport")).toContain("updates.textImport");
  fixture.cards = [
    { id: "legacy", state: "RESULTS_READY", updatedAt: "2026-11-01T19:38:42Z" },
  ];
  expect(render()).not.toContain("capture.progress.registered");
  expect(render()).toContain("2026-11-01T19:38:42.000Z");
});

it("can refresh a failed result read without labelling it an unknown save", () => {
  fixture.cards = [{
    id: "original",
    batchId: "original",
    state: "WAITING",
    sourceDisplayName: "same-name.pdf",
    updatedAt: "2026-12-21T12:42:39Z",
    activity: { state: "uncertain", saved: 0, unavailable: true },
  }];
  fixture.localJobs = [];
  const unavailable = render();
  expect(unavailable.match(/same-name.pdf/g)).toHaveLength(1);
  expect(unavailable).toContain("capture.history.resultsUnavailable");
  expect(unavailable).toContain("updates.refresh");
  expect(unavailable).not.toContain("capture.activityStatus.uncertain");
  expect(unavailable).not.toContain("updates.importOutcome");

  fixture.cards = [{
    ...fixture.cards[0],
    state: "UNKNOWN",
    activity: { state: "uncertain", saved: 0, saveOutcomeUnknown: true },
  }];
  const unknown = render();
  expect(unknown).toContain("capture.activityStatus.uncertain");
  expect(unknown).not.toContain("capture.history.resultsUnavailable");
  expect(unknown).not.toContain("updates.refresh");
});

it("renders a reopenable local record without fabricating Task state and replaces it with the same Batch observation", () => {
  fixture.cards = [];
  fixture.loading = true;
  const namedJob = {
      batch: {
        accountId: "account",
        createdAt: "2026-11-01T19:26:26Z",
        batchId: "local",
        jobId: "job",
        context: { tripPrior: { id: "trip" } },
        inputs: [{ originalFilename: "lantern.txt" }],
      },
      counts: { selected: 1 },
      allInputsAccepted: true,
      availableActions: { canReopen: true },
  };
  fixture.localJobs = [namedJob];
  const local = render("lantern.txt");
  expect(local).toContain("lantern.txt");
  expect(local).toContain("<button");
  expect(local).toContain("capture.progress.registered");
  expect(local).not.toContain("capture.ai.task.");
  expect(local).not.toContain("common.loading");
  expect(local).toContain("2026-11-01T19:26:26.000Z");
  expect(local).not.toContain("updates.refresh");
  expect(render("other.pdf")).not.toContain("lantern.txt");
  const untitled = { ...namedJob, batch: { ...namedJob.batch, inputs: [] } };
  fixture.localJobs = [untitled];
  expect(render()).toContain("capture.progress.singleMaterialBatchTitle");
  fixture.localJobs = [{ ...untitled, counts: { selected: 2 } }];
  expect(render()).toContain("capture.progress.batchTitle");
  fixture.cards = [
    {
      id: "batch",
      batchId: "local",
      state: "RESULTS_READY",
      sourceDisplayName: "lantern.txt",
      updatedAt: "2026-11-01T19:38:42Z",
    },
  ];
  const remote = render();
  expect(remote).toContain("capture.ai.task.RESULTS_READY");
  expect(remote).not.toContain("capture.jobView");
  fixture.localJobs = [];
  fixture.loading = false;
});

it("keeps one compact chronological row per Batch across original Import and intake records", () => {
  fixture.cards = [
    {
      id: "import-old",
      batchId: "old",
      state: "RESULTS_READY",
      sourceDisplayName: "older-import.pdf",
      submittedAt: "2026-11-01T19:26:26Z",
      updatedAt: "2026-11-03T19:26:26Z",
    },
  ];
  fixture.localJobs = [];
  const html = render("", [
    {
      batchId: "new",
      at: "2026-11-02T19:26:26Z",
      content: createElement("span", {}, "newer-intake"),
    },
    {
      batchId: "old",
      at: "2026-11-01T19:26:26Z",
      content: createElement("span", {}, "duplicate-intake"),
    },
  ]);
  expect(html.indexOf("newer-intake")).toBeLessThan(html.indexOf("older-import.pdf"));
  expect(html).not.toContain("duplicate-intake");
  expect(html.match(/older-import.pdf/g)).toHaveLength(1);
  expect(html).not.toContain("updates.importCoverage");
  expect(html).not.toContain("updates.refresh");
});


it("keeps completed rows in place on same-scope focus and ignores callbacks after blur", async () => {
  const context = { accountId: "qa", generation: 1, tripId: "trip" };
  const cards = [{ id: "same", batchId: "same" }];
  fixture.observations = [];
  fixture.read.mockImplementationOnce(async (_trip, _current, observe) => {
    observe(cards, context);
  });
  render();
  const blur = fixture.focus!();
  await vi.waitFor(() =>
    expect(fixture.observations.at(-1)).toMatchObject({ cards, settled: true }),
  );
  const settled = fixture.observations.at(-1);
  blur();

  fixture.observations = [];
  let finish!: () => void;
  let late!: () => void;
  fixture.read.mockImplementationOnce(async (_trip, _current, observe, observeLocal) => {
    observeLocal([], context);
    observe([], context);
    late = () => observe([{ id: "late" }], context);
    await new Promise<void>((resolve) => { finish = resolve; });
    observe(cards, context);
  });
  const blurAgain = fixture.focus!();
  expect(fixture.observations).toHaveLength(1);
  const rebind = fixture.observations[0] as (state: unknown) => unknown;
  expect(rebind(settled)).toMatchObject({ cards, settled: true, ticket: 3 });
  expect(rebind({ scope: "another-trip", settled: true })).toBeNull();
  blurAgain();
  late();
  finish();
  await vi.waitFor(() => expect(fixture.observations).toHaveLength(1));
});

it("clears rows on a failed read so they cannot be reopened", async () => {
  fixture.observations = [];
  fixture.read.mockRejectedValueOnce(new Error("Unavailable"));
  render();
  const blur = fixture.focus!();
  await vi.waitFor(() => expect(fixture.observations).toEqual([null, null]));
  blur();
});


it("does not let a mark control from the previous focus use a newer request ticket", async () => {
  fixture.cards = [{ id: "settled", state: "RESULTS_READY", updatedAt: "2026-11-01T19:38:42Z" }];
  fixture.localJobs = [];
  fixture.markRead.mockClear();
  fixture.read.mockImplementation(async () => {});
  let mark!: (isCurrent: () => boolean) => Promise<void>;
  render("", [], (_count, action) => { mark = action; });
  fixture.observeControls!();
  const blur = fixture.focus!();
  await mark(() => true);
  expect(fixture.markRead).toHaveBeenCalledTimes(1);
  blur();
  const done = fixture.focus!();
  await mark(() => true);
  expect(fixture.markRead).toHaveBeenCalledTimes(1);
  done();
  fixture.read.mockReset();
});


it("retires progressive row controls when their own read fails", async () => {
  const context = { accountId: "qa", generation: 1, tripId: "trip" };
  fixture.cards = [{ id: "partial", state: "RESULTS_READY", updatedAt: "2026-11-01T19:38:42Z" }];
  fixture.observations = [];
  fixture.markRead.mockClear();
  let failRead!: () => void;
  fixture.read.mockImplementationOnce(async (_trip, _current, observe) => {
    observe(fixture.cards, context);
    await new Promise<void>((_resolve, reject) => {
      failRead = () => reject(new Error("Unavailable"));
    });
  });
  let mark!: (isCurrent: () => boolean) => Promise<void>;
  render("", [], (_count, action) => { mark = action; });
  fixture.observeControls!();
  const blur = fixture.focus!();
  expect(fixture.observations.at(-1)).toMatchObject({ ticket: 1, settled: false });
  failRead();
  await vi.waitFor(() => expect(fixture.observations.at(-1)).toBeNull());
  await mark(() => true);
  expect(fixture.markRead).not.toHaveBeenCalled();
  blur();
});


it("stops an Import batch mark between notices when the parent search changes", async () => {
  fixture.cards = ["first", "second"].map((id) => ({
    id, state: "RESULTS_READY", updatedAt: "2026-11-01T19:38:42Z",
  }));
  fixture.localJobs = [];
  fixture.markRead.mockClear();
  fixture.read.mockImplementationOnce(async () => {});
  let active = true;
  fixture.markRead.mockImplementationOnce(async () => { active = false; });
  let mark!: (isCurrent: () => boolean) => Promise<void>;
  render("", [], (_count, action) => { mark = action; });
  fixture.observeControls!();
  const blur = fixture.focus!();
  await mark(() => active);
  expect(fixture.markRead).toHaveBeenCalledOnce();
  blur();
});

it("keeps a text import's title and submitted time when its Task status arrives", () => {
  const submittedAt = "2026-12-02T02:14:33Z";
  fixture.cards = [];
  fixture.localJobs = [{
    batch: {
      accountId: "account",
      batchId: "single-note",
      jobId: "job",
      createdAt: submittedAt,
      context: { tripPrior: { id: "trip" } },
      inputs: [{ kind: "TEXT" }],
    },
    allInputsAccepted: true,
    availableActions: { canReopen: true },
  }];
  const submitted = render("updates.textImport");
  fixture.cards = [{
    id: "universal-import:single-note",
    batchId: "single-note",
    submittedText: true,
    state: "RESULTS_READY",
    attention: "REVIEW",
    submittedAt,
    updatedAt: "2026-12-02T02:15:00Z",
  }];
  const recognized = render("updates.textImport");
  for (const html of [submitted, recognized]) {
    expect(html.match(/updates.textImport/g)).toHaveLength(1);
    expect(html).toContain("2026-12-02T02:14:33.000Z");
  }
  expect(submitted).toContain("capture.progress.registered");
  expect(recognized).not.toContain("capture.progress.registered");
  fixture.localJobs = [];
  fixture.cards = [];
});

it("leaves the retained import row enabled during a same-scope refresh", () => {
  fixture.cards = [{
    id: "same", batchId: "same", state: "RESULTS_READY", submittedText: true,
    updatedAt: "2026-12-02T02:14:33Z",
  }];
  fixture.loading = true;
  try {
    expect(render()).toMatch(/<button>(?:(?!<\/button>).)*updates.textImport/);
  } finally {
    fixture.loading = false;
  }
});
