import { createElement, type ReactNode } from "react";
import { createRequire } from "node:module";
import { beforeEach, expect, it, vi } from "vitest";
import { advanceAccountGeneration } from "@/data/auth/accountGeneration";
import { ManualFlightForm, ManualFlightEditor } from "./ManualFlightForm";
import { HostedManualEditorIntent } from "./ManualEditorHeader";
vi.mock("@/components/SheetScrollView", () => ({ SheetScrollView: ({ children }: { children: ReactNode }) => createElement("main", null, children) }));
vi.mock("./FlightEnrichmentAction", () => ({
  FlightEnrichmentAction: (p: any) => {
    state.nodes.push({ ...p, label: "LOOKUP" });
    return createElement("span", null, "flight-lookup");
  },
}));
vi.mock("./AiFormAction", () => ({
  get aiFormEnabled() { return state.aiFormEnabled; },
  AiDraftReferences: () => null,
  AiFormAction: (props: { onAdviceUsed?: (canOpenReview: boolean) => void; presenting?: boolean }) => {
    if (props.presenting) state.nodes.push({ ...props, label: "FLIGHT_IMPORT_ACTION" });
    return createElement("span", null, "flight-ai-form");
  },
}));
vi.mock("react-native-safe-area-context", () => ({ SafeAreaProvider: "div" }));
vi.mock("@/components/SheetHeader", () => ({
  SheetHeader: (p: any) => {
    state.nodes.push({ label: p.leftLabel, onPress: p.onLeft });
    if (p.onRight)
      state.nodes.push({
        label: p.rightLabel,
        disabled: p.rightDisabled,
        onPress: p.onRight,
        headerAction: true,
      });
    return null;
  },
}));
vi.mock("./ManualEditorPresentation", () => ({
  ManualEditorPresentation: (p: any) => {
    state.presentationClose = p.onClose;
    return createElement("div", null, p.children);
  },
}));
vi.mock("@/ui/theme", () => ({ useThemedStyles: (make: any) => make({}), useUiTheme: () => ({}) }));
vi.mock("@/components/AppIcon", () => ({ AppIcon: () => null }));
const state = vi.hoisted(() => ({
  aiFormEnabled: false,
  values: [] as any[],
  refs: [] as any[],
  cursor: 0,
  refCursor: 0,
  mount: true,
  effects: [] as (() => void | (() => void))[],
  cleanup: [] as (() => void)[],
  nodes: [] as any[],
  factory: vi.fn(),
  presentationClose: null as null | (() => void),
  alert: vi.fn(),
}));
const { renderToStaticMarkup } = createRequire(import.meta.url)("react-dom/server") as {
  renderToStaticMarkup(node: ReactNode): string;
};
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => {
    const i = state.cursor++;
    if (!(i in state.values))
      state.values[i] =
        typeof initial === "function" ? (initial as () => unknown)() : initial;
    return [
      state.values[i],
      (next: unknown) => {
        state.values[i] =
          typeof next === "function"
            ? (next as (value: unknown) => unknown)(state.values[i])
            : next;
      },
    ];
  },
  useRef: (initial: unknown) => (state.refs[state.refCursor++] ??= { current: initial }),
  useLayoutEffect: (f: () => void | (() => void)) => {
    if (state.mount) {
      const cleanup = f();
      if (cleanup) state.cleanup.push(cleanup);
    }
  },
  useEffect: (f: () => void | (() => void)) => {
    if (state.mount) state.effects.push(f);
  },
}));
vi.mock("react-native", () => ({
  View: (p: any) => p.style?.display === "none" || p.style?.[1]?.display === "none" ? null : createElement("div", null, p.children),
  ScrollView: (p: any) => createElement("div", null, p.children),
  StyleSheet: { create: (value: unknown) => value },
  Pressable: (p: any) => {
    state.nodes.push(p);
    return p.children;
  },
  Alert: { alert: (...args: any[]) => state.alert(...args) },
}));
vi.mock("@/ui/controls", () => ({
  UiButton: (p: any) => {
    state.nodes.push(p);
    return createElement("button", { disabled: p.disabled }, p.label);
  },
  UiText: (p: any) => createElement("span", null, p.children),
}));
vi.mock("@/ui/forms", () => ({
  UiChoiceChip: (p: any) => { state.nodes.push(p); return null; },
  UiFormRow: (p: any) => {
    state.nodes.push(p);
    return createElement("span", null, p.label, p.value);
  },
  UiTextInput: (p: any) => {
    state.nodes.push(p);
    return createElement("input", { value: p.value, readOnly: true });
  },
}));
vi.mock("./TripCalendarField", () => ({
  CalendarField: (p: any) => {
    state.nodes.push(p);
    return createElement("span", null, p.value);
  },
}));
vi.mock("./FlightSegmentFields", () => ({
  FlightSegmentFields: (p: any) => {
    state.nodes.push({ ...p, label: "SEGMENT_FIELDS" });
    state.nodes.push({
      accessibilityLabel: "manualFlight.number",
      value: p.value.flightNumberLiteral,
      editable: !p.disabled,
      onChangeText: (flightNumberLiteral: string) => p.onChange({ flightNumberLiteral }),
    });
    state.nodes.push({
      label: "manualFlight.departureDate",
      value: p.value.departureDate,
      disabled: p.disabled,
      initialNavigationDate: p.initialNavigationDate,
      onChange: (departureDate: string) => p.onChange({ departureDate }),
    });
    return createElement("div", null, p.value.flightNumberLiteral, p.lookupAction);
  },
}));
vi.mock("@/data/repositories/tripPreparationSetupRepository", () => ({
  readTripPreparationSetupRepository: async () => ({
    read: async () => ({
      members: {
        state: "AVAILABLE",
        people: [
          { personId: "person-a", displayName: "Case A" },
          { personId: "unnamed-actor", displayName: "  ", isCurrentActor: true },
        ],
      },
    }),
  }),
}));
vi.mock("@/ui/locale", () => ({
  t: (key: string, args?: { flight?: string; number?: string }) =>
    key === "manualFlight.segmentNumber" ? args?.number :
    args?.flight ? `${key}:${args.flight}` : key,
  formatUiDate: (value: Date) => value.toISOString().slice(0, 10),
}));
vi.mock("./ItineraryItemDelete", () => ({ ItineraryItemDeleteFooter: () => null }));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: () => "en" }));
vi.mock("@/data/repositories/localManualFlightRepository", () => ({
  readLocalManualFlightRepository: async () => ({
    acceptedParticipantOptions: async () => null,
    ...await state.factory(),
  }),
}));
const props = {
  tripId: "trip-a",
  journeyMode: undefined as "CREATE" | "EDIT" | undefined,
  itemId: undefined as string | undefined,
  expectedJourney: undefined as { id: string; revision: number } | undefined,
  initialDate: null as string | null,
  tripStartDate: null as string | null,
  onDirtyChange: vi.fn(),
  onSavingChange: vi.fn(),
  onSaved: vi.fn(async () => {}),
  onClose: vi.fn(),
};
const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
let editorMode = false;
let hostedIntent: (() => boolean) | null = null;
function render() {
  state.cursor = 0;
  state.refCursor = 0;
  state.nodes = [];
  const form = editorMode
    ? createElement(ManualFlightEditor, props)
    : createElement(ManualFlightForm, props);
  const html = renderToStaticMarkup(
    createElement(HostedManualEditorIntent.Provider, { value: hostedIntent }, form),
  );
  for (const f of state.effects.splice(0)) {
    const cleanup = f();
    if (cleanup) state.cleanup.push(cleanup);
  }
  state.mount = false;
  return html;
}
const node = (label: string) =>
  state.nodes.find((p) => p.label === label || p.accessibilityLabel === label)!;
const deferred = <T>() => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};
beforeEach(() => {
  state.aiFormEnabled = false;
  state.cleanup.forEach((f) => f());
  state.cleanup = [];
  state.values = [];
  state.refs = [];
  state.effects = [];
  state.nodes = [];
  state.mount = true;
  advanceAccountGeneration();
  vi.clearAllMocks();
  editorMode = false;
  hostedIntent = null;
  props.initialDate = null;
  props.tripStartDate = null;
  props.journeyMode = undefined;
  props.itemId = undefined;
  props.expectedJourney = undefined;
});
async function ready(
  save: (...args: any[]) => Promise<any> = vi.fn(async () => ({
    status: "LOCAL_COMMITTED",
    itemId: "item-a",
  })),
  formal = false,
) {
  const draft = { itemId: "item-a", ...(formal ? { persistence: "FORMAL_MANUAL" } : {}) };
  const repo = { createDraft: vi.fn(async () => draft), save };
  state.factory.mockResolvedValue(repo);
  render();
  await flush();
  render();
  if (editorMode) {
    node("manualFlight.manual").onPress();
    render();
  }
  node("manualFlight.number").onChangeText("NZ5069");
  render();
  node("manualFlight.departureDate").onChange("2027-02-06");
  render();
  return { repo, draft };
}
it("keeps lookup available for an unsaved flight opened directly", async () => {
  await ready();
  expect(render()).toContain("flight-lookup");
});

it("opens an existing flight with full manual fields and booking import, without in-editor lookup", async () => {
  state.aiFormEnabled = true;
  props.itemId = "item-a";
  const repo = {
    readForForm: vi.fn(async () => ({
      itemId: props.itemId,
      itemRevision: 4,
      details: { flightNumberLiteral: "NZ405" },
      schedule: { start: { localDate: "2026-12-06" } },
      participation: { mode: "WHOLE_GROUP", personIds: [] },
    })),
    createDraft: vi.fn(async () => ({ persistence: "FORMAL_MANUAL", itemId: props.itemId, expectedRevision: 4 })),
    acceptedParticipantOptions: vi.fn(async () => []),
  };
  state.factory.mockResolvedValue(repo);
  render();
  await flush();
  const html = render();

  expect(node("SEGMENT_FIELDS")).toMatchObject({ full: true, participantsLast: true });
  expect(node("LOOKUP")).toBeUndefined();
  expect(node("manualFlight.manualDetails")).toBeUndefined();
  expect(html.indexOf("flight-ai-form")).toBeLessThan(html.indexOf("NZ405"));
  expect(node("FLIGHT_IMPORT_ACTION")).toMatchObject({
    dedicatedFlightImport: false,
    binding: { mode: "EDIT", targetItemId: "item-a", targetRevision: 4 },
  });
});

it("requires explicit number/date and reports save only after the repository's committed outcome", async () => {
  const pending = deferred<any>(),
    save = vi.fn(
      (_draft: unknown, _fields: unknown, _current: () => boolean) => pending.promise,
    );
  const { repo, draft } = await ready(save);
  expect(node(editorMode ? "ui.save" : "tripCreate.saveItem").disabled).toBe(false);
  node(editorMode ? "ui.save" : "tripCreate.saveItem").onPress();
  render();
  expect(node(editorMode ? "ui.save" : "tripCreate.saveItem").disabled).toBe(true);
  expect(props.onSaved).not.toHaveBeenCalled();
  expect(repo.save).toHaveBeenCalledWith(
    draft,
    {
      flightNumberLiteral: "NZ5069",
      departureDate: "2027-02-06",
      participation: { mode: "WHOLE_GROUP", people: [], selfPersonId: null },
    },
    expect.any(Function),
  );
  pending.resolve({ status: "LOCAL_COMMITTED", itemId: "item-a" });
  await flush();
  expect(props.onSaved).toHaveBeenCalledWith("item-a");
  expect(props.onSavingChange.mock.calls).toEqual([[true], [false]]);
});
it("preserves fields on a real claim-coverage failure and reuses the same draft on retry", async () => {
  const save = vi
    .fn()
    .mockRejectedValueOnce(new Error("LOCAL_CLAIM_COVERAGE_UNKNOWN"))
    .mockResolvedValue({ status: "LOCAL_COMMITTED", itemId: "item-a" });
  const { draft } = await ready(save);
  node(editorMode ? "ui.save" : "tripCreate.saveItem").onPress();
  await flush();
  expect(render()).toContain("manualFlight.claimUnavailable");
  expect(node("manualFlight.number").value).toBe("NZ5069");
  expect(node("manualFlight.number").editable).toBe(false);
  expect(node("manualFlight.departureDate").disabled).toBe(true);
  node("manualFlight.number").onChangeText("NZ9999");
  node("manualFlight.departureDate").onChange("2027-02-07");
  render();
  expect(node("manualFlight.number").value).toBe("NZ5069");
  expect(node("manualFlight.departureDate").value).toBe("2027-02-06");
  expect(props.onSaved).not.toHaveBeenCalled();
  node(editorMode ? "ui.save" : "tripCreate.saveItem").onPress();
  await flush();
  expect(save.mock.calls[1][0]).toBe(draft);
});
it("closes its intent on unmount or Account ABA and never publishes a delayed saved state", async () => {
  const pending = deferred<any>(),
    save = vi.fn(
      (_draft: unknown, _fields: unknown, _current: () => boolean) => pending.promise,
    );
  await ready(save);
  node(editorMode ? "ui.save" : "tripCreate.saveItem").onPress();
  const current = save.mock.calls[0][2];
  expect(current()).toBe(true);
  advanceAccountGeneration();
  advanceAccountGeneration();
  expect(current()).toBe(false);
  state.cleanup.forEach((f) => f());
  pending.resolve({ status: "LOCAL_COMMITTED", itemId: "item-a" });
  await flush();
  expect(props.onSaved).not.toHaveBeenCalled();
  expect(props.onSavingChange.mock.calls).toEqual([[true]]);
});
it("a deferred repository factory cannot allocate a draft after the form closes", async () => {
  const pending = deferred<any>(),
    createDraft = vi.fn();
  state.factory.mockReturnValue(pending.promise);
  render();
  state.cleanup.forEach((f) => f());
  pending.resolve({ createDraft });
  await flush();
  expect(createDraft).not.toHaveBeenCalled();
});

it("accepts Day's valid date hint but Home only navigates to Trip Start without selecting it", async () => {
  props.tripStartDate = "2027-02-01";
  render();
  expect(node("manualFlight.departureDate")).toMatchObject({
    value: "",
    initialNavigationDate: "2027-02-01",
  });
  expect(node(editorMode ? "ui.save" : "tripCreate.saveItem").disabled).toBe(true);
});
it("prefills an explicit Day date without inventing a flight number", () => {
  props.initialDate = "2027-02-08";
  render();
  expect(node("manualFlight.departureDate").value).toBe("2027-02-08");
  expect(node("manualFlight.number").value).toBe("");
  expect(node(editorMode ? "ui.save" : "tripCreate.saveItem").disabled).toBe(true);
});

it("the embedded Flight wrapper protects dirty cancel and blocks dismissal during save", async () => {
  editorMode = true;
  const pending = deferred<any>();
  await ready(vi.fn(() => pending.promise));
  state.presentationClose!();
  expect(props.onClose).not.toHaveBeenCalled();
  expect(state.alert).toHaveBeenCalledOnce();
  const discard = state.alert.mock.calls[0][2][1].onPress;
  node("manualFlight.saveOne").onPress();
  render();
  state.presentationClose!();
  discard();
  expect(props.onClose).not.toHaveBeenCalled();
  pending.resolve({ status: "LOCAL_COMMITTED", itemId: "item-a" });
  await flush();
  expect(props.onSaved).toHaveBeenCalledWith("item-a");
});

it("can retry hosted Flight dismissal after interruption, while a stale owner cannot save", async () => {
  editorMode = true;
  const owner = vi.fn(() => true);
  hostedIntent = owner;
  const { repo } = await ready();
  state.presentationClose!();
  state.alert.mock.calls[0][2][1].onPress();
  expect(props.onClose).toHaveBeenCalledOnce();

  // The host refused the close and kept the same mounted, dirty form.
  render();
  state.presentationClose!();
  state.alert.mock.calls[1][2][1].onPress();
  expect(props.onClose).toHaveBeenCalledTimes(2);
  owner.mockReturnValue(false);
  node("manualFlight.saveOne").onPress();
  await flush();
  expect(repo.save).not.toHaveBeenCalled();
});

it("saves manually entered endpoint fields without truncating to the sparse writer", async () => {
  const { repo } = await ready();
  expect(node("SEGMENT_FIELDS").full).toBe(true);
  node("SEGMENT_FIELDS").onChange({ originCode: "AKL", departureTime: "09:00" });
  expect(render()).not.toContain("manualFlight.detailsPending");
  expect(node("SEGMENT_FIELDS").value).toMatchObject({
    originCode: "AKL",
    departureTime: "09:00",
  });
  expect(node("tripCreate.saveItem").disabled).toBe(false);
  node("tripCreate.saveItem").onPress();
  await flush();
  expect(vi.mocked(repo.save).mock.calls[0][1]).toMatchObject({
    origin: { airportCode: "AKL", time: { local_time: "09:00", instant: null } },
  });
});
it("adds independent expanded draft segments without persisting an inferred Journey", async () => {
  const { repo } = await ready();
  node("manualFlight.addFlight").onPress();
  render();
  const second = node("SEGMENT_FIELDS");
  expect(second.value.key).not.toBe("flight-1");
  second.onChange({ flightNumberLiteral: "NZ5070", departureDate: "2027-02-07" });
  render();
  node("NZ5069").onPress();
  render();
  expect(node("SEGMENT_FIELDS").value.key).toBe("flight-1");
  expect(render()).toContain("manualFlight.journeyPending");
  expect(node("tripCreate.saveItem").disabled).toBe(true);
  expect(repo.save).not.toHaveBeenCalled();
});

it("invalidates an old header Save synchronously after confirmed Discard", async () => {
  editorMode = true;
  const { repo } = await ready();
  const oldSave = node("manualFlight.saveOne").onPress;
  state.presentationClose!();
  const discard = state.alert.mock.calls[0][2][1].onPress;
  discard();
  expect(props.onClose).toHaveBeenCalledOnce();
  oldSave();
  await flush();
  expect(repo.save).not.toHaveBeenCalled();
});

it("does not submit old dates while a picker has an unconfirmed selection", async () => {
  const { repo } = await ready();
  const oldSave = node("tripCreate.saveItem").onPress;
  node("SEGMENT_FIELDS").onPickerChange("departureDate", true);
  render();
  expect(node("tripCreate.saveItem").disabled).toBe(true);
  oldSave();
  await flush();
  expect(repo.save).not.toHaveBeenCalled();
  node("SEGMENT_FIELDS").onPickerChange("departureDate", false);
  render();
  expect(node("tripCreate.saveItem").disabled).toBe(false);
});

it("keeps the unnamed Actor in the legacy People roster", async () => {
  await ready(vi.fn());
  render();
  expect(node("SEGMENT_FIELDS").participantOptions).toEqual([
    { personId: "person-a", displayName: "Case A" },
    { personId: "unnamed-actor", displayName: "  ", isCurrentActor: true },
  ]);
});

it.each([[[]], [[{ personId: "certified", displayName: "", isCurrentActor: true }]]])(
  "uses the certified roster without supplementing it with cached People (%j)",
  async (options) => {
    state.factory.mockResolvedValue({
      createDraft: vi.fn(async () => ({ itemId: "item-a" })),
      acceptedParticipantOptions: vi.fn(async () => options),
      save: vi.fn(),
    });
    render();
    await flush();
    render();
    expect(node("SEGMENT_FIELDS").participantOptions).toEqual(options);
  },
);

it("saves an explicit journey only after both original segments commit and retries only the failed leg", async () => {
  props.journeyMode = "CREATE";
  const group = { id: "journey", memberIds: [], revision: null };
  const first = { itemId: "one", persistence: "FORMAL_MANUAL" };
  const second = { itemId: "two", persistence: "FORMAL_MANUAL" };
  const repo = {
    journeyDraft: vi.fn(async () => group),
    createDraft: vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second),
    save: vi
      .fn()
      .mockResolvedValueOnce({ status: "LOCAL_COMMITTED", itemId: "one" })
      .mockRejectedValueOnce(new Error("temporary queue failure"))
      .mockResolvedValueOnce({ status: "LOCAL_COMMITTED", itemId: "two" }),
    saveJourney: vi.fn(async () => group.id),
  };
  state.factory.mockResolvedValue(repo);
  render();
  await flush();
  render();
  node("SEGMENT_FIELDS").onChange({
    flightNumberLiteral: "NZ100",
    departureDate: "2027-03-01",
  });
  render();
  node("manualFlight.addToJourney").onPress();
  render();
  node("SEGMENT_FIELDS").onChange({
      flightNumberLiteral: "NZ101",
      departureDate: "2027-03-02",
    });
  render();
  node("tripCreate.saveItem").onPress();
  await flush();
  expect(render()).toContain("manualFlight.legFailed");
  expect(repo.saveJourney).not.toHaveBeenCalled();
  expect(props.onSaved).not.toHaveBeenCalled();
  node("tripCreate.saveItem").onPress();
  await flush();
  expect(repo.save.mock.calls.map(([draft]) => draft)).toEqual([first, second, second]);
  expect(repo.saveJourney).toHaveBeenCalledExactlyOnceWith(
    group,
    ["one", "two"],
    expect.any(Function),
  );
  expect(props.onSaved).toHaveBeenCalledExactlyOnceWith("one");
});

it("opens just one segment editor, preserves the draft on collapse, and saves order and detach using existing member identities", async () => {
  props.journeyMode = "EDIT";
  props.itemId = "one";
  props.expectedJourney = { id: "journey", revision: 2 };
  const group = { ...props.expectedJourney, memberIds: ["one", "two", "three"] };
  const numbers = { one: "QA9622", two: "QA9623", three: "QA9624" };
  const repo = {
    journeyDraft: vi.fn(async () => group),
    readForForm: vi.fn(async (_trip: string, id: keyof typeof numbers) => ({
      itemId: id,
      itemRevision: 1,
      details: { flightNumberLiteral: numbers[id] },
      schedule: { start: { localDate: "2026-11-23" } },
      participation: { mode: "WHOLE_GROUP", personIds: [] },
    })),
    createDraft: vi.fn(async () => ({ persistence: "FORMAL_MANUAL" })),
    save: vi.fn(),
    saveJourney: vi.fn(async () => group.id),
  };
  state.factory.mockResolvedValue(repo);
  render();
  await flush();
  render();
  expect(node("SEGMENT_FIELDS")).toBeUndefined();
  node("QA9623").onPress();
  render();
  node("SEGMENT_FIELDS").onChange({ flightNumberLiteral: "CHANGED" });
  render();
  node("QA9622").onPress();
  render();
  expect(node("SEGMENT_FIELDS").value.flightNumberLiteral).toBe("QA9622");
  node("CHANGED").onPress();
  render();
  expect(node("SEGMENT_FIELDS").value.flightNumberLiteral).toBe("CHANGED");
  node("SEGMENT_FIELDS").onChange({ flightNumberLiteral: "QA9623" });
  node("SEGMENT_FIELDS").onPickerChange("departureDate", true);
  render();
  expect(node("manualFlight.moveSegment:QA9623").disabled).toBe(true);
  node("SEGMENT_FIELDS").onPickerChange("departureDate", false);
  render();
  node("manualFlight.moveSegment:QA9623").onPress();
  const moved = render();
  expect(moved.indexOf("QA9623")).toBeLessThan(moved.indexOf("QA9622"));
  node("manualFlight.detachSegment:QA9622").onPress();
  expect(state.alert).toHaveBeenLastCalledWith("manualFlight.detachTitle", "manualFlight.detachHint", expect.any(Array));
  expect(state.alert.mock.lastCall![2][1].text).toBe("manualFlight.detachFlight");
  state.alert.mock.lastCall![2][1].onPress();
  expect(render()).not.toContain("QA9622");
  node("tripCreate.saveItem").onPress();
  await flush();
  expect(repo.save).not.toHaveBeenCalled();
  expect(repo.saveJourney).toHaveBeenCalledExactlyOnceWith(group, ["two", "three"], expect.any(Function));
  expect(props.onSaved).toHaveBeenCalledExactlyOnceWith("two");
});

it("uses the query anchors in the same editor when the user continues manually", async () => {
  editorMode = true;
  state.factory.mockResolvedValue({
    createDraft: vi.fn(async () => ({ itemId: "item-a" })),
    save: vi.fn(),
  });
  render();
  await flush();
  render();
  expect(node("manualFlight.number")).toBeUndefined();
  node("manualFlight.find").onPress();
  render();
  expect(node("SEGMENT_FIELDS").lookupOnly).toBe(true);
  node("SEGMENT_FIELDS").onChange({ flightNumberLiteral: "NZ507", departureDate: "2027-02-06" });
  render();
  node("manualFlight.manualInstead").onPress();
  render();
  expect(node("SEGMENT_FIELDS")).toMatchObject({
    lookupOnly: false,
    full: true,
    value: { flightNumberLiteral: "NZ507", departureDate: "2027-02-06" },
  });
  expect(node("manualFlight.saveOne")).toMatchObject({ disabled: false, headerAction: true });
  expect(state.nodes.filter((entry) => entry.label === "manualFlight.saveOne")).toHaveLength(1);
  expect(node("manualFlight.find")).toBeUndefined();
  expect(node("manualFlight.import")).toBeUndefined();
});

it("opens the editable Flight form after applying an import suggestion", async () => {
  editorMode = true;
  state.aiFormEnabled = true;
  state.factory.mockResolvedValue({
    createDraft: vi.fn(async () => ({ itemId: "item-a", persistence: "FORMAL_MANUAL" })),
    save: vi.fn(),
  });
  render();
  await flush();
  render();
  expect(node("manualFlight.manual")).toBeDefined();
  node("manualFlight.import").onPress();
  render();
  expect(node("manualFlight.manualInstead")).toBeUndefined();
  expect(node("manualFlight.reviewDetails")).toBeUndefined();
  const importAction = node("FLIGHT_IMPORT_ACTION");
  importAction.onAdviceUsed(false);
  render();
  expect(node("manualFlight.reviewDetails")).toBeDefined();
  importAction.apply({ arrivalTime: "11:25" });
  importAction.onAdviceUsed(true);
  expect(render()).toContain("manualFlight.detailsExtracted");
  expect(node("manualFlight.reviewDetails")).toBeUndefined();
  expect(node("SEGMENT_FIELDS")).toMatchObject({
    lookupOnly: false, full: true, value: { arrivalTime: "11:25" },
  });
});

it("organizes independent drafts and retries the original failed Flight only", async () => {
  editorMode = true;
  const first = { itemId: "one", persistence: "FORMAL_MANUAL" };
  const second = { itemId: "two", persistence: "FORMAL_MANUAL" };
  const repo = {
    createDraft: vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second),
    save: vi.fn()
      .mockResolvedValueOnce({ status: "LOCAL_COMMITTED", itemId: first.itemId })
      .mockRejectedValueOnce(new Error("temporary failure"))
      .mockResolvedValueOnce({ status: "LOCAL_COMMITTED", itemId: second.itemId }),
    saveJourney: vi.fn(),
  };
  state.factory.mockResolvedValue(repo);
  render();
  await flush();
  render();
  node("manualFlight.manual").onPress();
  render();
  node("SEGMENT_FIELDS").onChange({ flightNumberLiteral: "NZ507", departureDate: "2027-02-06" });
  render();
  node("manualFlight.addAnother").onPress();
  render();
  expect(repo.save).not.toHaveBeenCalled();
  node("manualFlight.addAnother").onPress();
  render();
  node("manualFlight.find").onPress();
  render();
  node("SEGMENT_FIELDS").onChange({ flightNumberLiteral: "NZ580", departureDate: "2027-02-06" });
  render();
  node("manualFlight.manualInstead").onPress();
  render();
  node("common.done").onPress();
  render();
  node("manualFlight.saveMany").onPress();
  await flush();
  expect(props.onSaved).not.toHaveBeenCalled();
  expect(render()).toContain("manualFlight.legFailed");
  node("manualFlight.saveMany").onPress();
  await flush();
  expect(repo.save.mock.calls.map(([target]) => target)).toEqual([first, second, second]);
  expect(repo.createDraft).toHaveBeenCalledTimes(2);
  expect(repo.saveJourney).not.toHaveBeenCalled();
  expect(props.onSaved).toHaveBeenCalledExactlyOnceWith(first.itemId);
});


it("dismisses the untouched creation chooser even when Day prefilled the date", () => {
  editorMode = true;
  props.initialDate = "2027-02-08";
  render();
  expect(node("manualFlight.find")).toMatchObject({ compact: true });
  state.presentationClose!();
  expect(state.alert).not.toHaveBeenCalled();
  expect(props.onClose).toHaveBeenCalledOnce();
});
