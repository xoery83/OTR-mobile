import { createElement, type ReactNode } from "react";
import { createRequire } from "node:module";
import { beforeEach, expect, it, vi } from "vitest";
import { P2Detail } from "./P2Detail";
import { lightPalette } from "@/ui/palette";
import type { useHostedDetailItineraryEdit } from "./useHostedDetailItineraryEdit";
vi.mock("@/data/repositories/tripPreparationSetupRepository", () => ({ readTripPreparationSetupRepository: vi.fn() }));
vi.mock("./ItineraryItemDelete", () => ({
  ItineraryDetailActions: (props: {
    onEdit?: () => void;
    editLabel: string;
    enabled?: boolean;
  }) => {
    if (props.onEdit) state.nodes.push({
      icon: "square.and.pencil", accessibilityLabel: props.editLabel, onPress: props.onEdit,
    });
    state.nodes.push({ scalarFlightDeleteEnabled: props.enabled });
    return null;
  },
  useFinishItineraryItemDelete: () => vi.fn(),
}));
vi.mock("./DirectParticipantsEditor", () => ({ DirectParticipantsEditor: () => null }));
vi.mock("./useHostedDetailItineraryEdit", () => ({ useHostedDetailItineraryEdit: () => state.openHostedEdit }));
vi.mock("./LinkedItemExpenses", () => ({
  LinkedItemExpenses: (props: any) => {
    state.nodes.push({ ...props, expenseSection: true });
    return null;
  },
}));
vi.mock("./LocalItemImportOriginals", () => ({
  LocalItemImportOriginals: (props: any) => {
    state.nodes.push({ ...props, attachmentSection: true });
    return null;
  },
}));
vi.mock("./P1DocumentLinkPicker", () => ({
  useItemDocumentLinks: (...args: Parameters<
    typeof import("./P1DocumentLinkPicker").useItemDocumentLinks
  >) => {
    state.attachmentPickerEnabled(args[5]);
    return { open: args[5] && state.attachmentEligible ? state.openAttachment : undefined };
  },
}));
vi.mock("./useDetailCloudRefresh", () => ({ useDetailCloudRefresh: vi.fn() }));
const state = vi.hoisted(() => ({
  hooks: [] as any[],
  cursor: 0,
  segmentOpening: { current: true },
  effects: [] as any[],
  nodes: [] as any[],
  generation: 1,
  read: vi.fn(),
  draft: vi.fn(),
  journey: vi.fn(),
  principal: vi.fn(),
  flightOnly: undefined as string | undefined,
  outcome: vi.fn(),
  push: vi.fn(),
  setParams: vi.fn(),
  attachmentEligible: false,
  attachmentPickerEnabled: vi.fn(),
  openAttachment: vi.fn(),
  openHostedEdit: vi.fn<ReturnType<typeof useHostedDetailItineraryEdit>>(),
}));
vi.mock("./useMinuteClock", () => ({
  useMinuteClock: () => ({
    instant: "2026-10-27T00:00:00Z",
    deviceZone: "Pacific/Auckland",
  }),
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useCallback: (fn: any) => fn,
  useRef: () => state.segmentOpening,
  useSyncExternalStore: (_: any, read: any) => read(),
  useState: (initial: any) => {
    const i = state.cursor++;
    if (!(i in state.hooks)) state.hooks[i] = initial;
    return [
      state.hooks[i],
      (v: any) => (state.hooks[i] = typeof v === "function" ? v(state.hooks[i]) : v),
    ];
  },
}));
vi.mock("react-native", () => ({
  View: (p: any) => p.children,
  Pressable: (p: any) => p.children,
  ScrollView: (p: any) => p.children,
  StyleSheet: { create: (s: any) => s },
}));
vi.mock("expo-router", () => {
  const Screen = () => null;
  const Toolbar = (p: any) => p.children;
  Toolbar.Button = function ToolbarButton(p: any) {
    state.nodes.push(p);
    return null;
  };
  return {
    router: { push: state.push },
    useNavigation: () => ({ setParams: state.setParams, isFocused: () => true }),
    Stack: { Screen, Toolbar },
    useLocalSearchParams: () => ({ tripId: "trip", itemId: "flight", flightOnly: state.flightOnly }),
    useFocusEffect: (fn: any) => state.effects.push(fn),
  };
});
vi.mock("@/components/AppIcon", () => ({ AppIcon: () => null }));
vi.mock("@/components/navigationChrome", () => ({
  NavigationContentFrame: (p: any) => p.children,
}));
vi.mock("@/ui/controls", () => ({
  UiSection: (p: any) => p.children,
  UiText: (p: any) => createElement("span", null, p.children),
  UiButton: (p: any) => {
    state.nodes.push({ ...p, action: true });
    return null;
  },
}));
vi.mock("@/ui/forms", () => ({
  UiFormRow: (p: any) => {
    state.nodes.push(p);
    return createElement("span", null, p.label, p.value);
  },
}));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: () => "en" }));
vi.mock("@/ui/theme", () => ({
  useThemedStyles: (fn: any) => fn(lightPalette),
  useUiTheme: () => lightPalette,
}));
vi.mock("@/data/auth/accountGeneration", () => ({
  getAccountGeneration: () => state.generation,
  subscribeAccountGeneration: () => () => {},
}));
vi.mock("@/data/auth/localTripAccess", () => ({
  readLocalTripPrincipal: () => state.principal(),
}));
vi.mock("@/data/repositories/localManualFlightRepository", () => ({
  readLocalManualFlightRepository: async () => ({
    readForForm: state.read,
    createDraft: state.draft,
    readJourney: state.journey,
  }),
}));
vi.mock("./P1Row", () => ({
  ReadFactTag: (p: any) => createElement("span", null, p.label),
}));
vi.mock("./TripViewContext", () => ({
  useTripView: () => ({ reportManualOutcome: state.outcome }),
}));
vi.mock("./FlightFidelityGrid", () => ({
  FlightFidelityGrid: (p: any) =>
    createElement("span", null, p.flight.authored.flightNumberLiteral, p.pending && "●"),
}));
vi.mock("./ManualFlightForm", () => ({
  ManualFlightEditor: (p: any) => {
    state.nodes.push({ ...p, editor: true });
    return null;
  },
}));
const { renderToStaticMarkup } = createRequire(import.meta.url)("react-dom/server") as {
  renderToStaticMarkup(node: ReactNode): string;
};
const render = () => {
  state.cursor = 0;
  state.nodes = [];
  return renderToStaticMarkup(createElement(P2Detail));
};
const renderHostedEditor = (journey: boolean) => {
  const [renderEditor, onSaved, retarget] = state.openHostedEdit.mock.lastCall!;
  expect(retarget).toBe(journey);
  renderToStaticMarkup(renderEditor({ embedded: true, onClose: vi.fn(), onSaved }));
  return state.nodes.find((node) => node.editor);
};
const settle = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve();
};
const item = () => ({
  tripId: "trip",
  itemId: "flight",
  itemRevision: 2,
  family: "P2",
  title: "NZ99",
  localState: "PENDING",
  details: { flightNumberLiteral: "NZ99" },
  schedule: { start: { localDate: "2026-10-26" } },
  participation: { mode: "WHOLE_GROUP", personIds: [] },
});
beforeEach(() => {
  state.hooks = [];
  state.effects = [];
  state.generation = 1;
  state.flightOnly = undefined;
  state.attachmentEligible = false;
  state.segmentOpening.current = true;
  vi.clearAllMocks();
  state.read.mockResolvedValue(item());
  state.draft.mockResolvedValue({});
  state.journey.mockResolvedValue(null);
  state.principal.mockResolvedValue({ kind: "ACCOUNT", accountId: "account" });
});
it("keeps the saved Guest flight visible without an Account sync marker", async () => {
  state.principal.mockResolvedValue({ kind: "GUEST", localId: "guest" });
  render();
  state.effects.shift()();
  await settle();
  expect(render()).toContain("NZ99");
  expect(render()).not.toContain("●");
});
it("retains the sync marker for an Account flight pending publication", async () => {
  render();
  state.effects.shift()();
  await settle();
  expect(render()).toContain("●");
});
it("loads the same Item, gates native Edit through the Repository, then rereads after Save", async () => {
  render();
  state.effects.shift()();
  await settle();
  expect(render()).toContain("NZ99");
  expect(state.read).toHaveBeenCalledWith("trip", "flight");
  expect(state.draft).toHaveBeenCalledWith("trip", "flight", 2);
  state.nodes[0].onPress();
  const editor = renderHostedEditor(false);
  expect(editor.expectedRevision).toBe(2);
  expect(editor.embedded).toBe(true);
  editor.onSaved("flight");
  render();
  state.effects.at(-1)();
  await settle();
  expect(state.read).toHaveBeenCalledTimes(2);
  expect(state.outcome).toHaveBeenCalledWith("trip", 1, "flight");
});
it("readable flight stays readonly when its owning edit capability is denied", async () => {
  state.draft.mockRejectedValue(Error("closed"));
  render();
  state.effects.shift()();
  await settle();
  expect(render()).toContain("NZ99");
  expect(state.nodes.find((node) => node.icon === "square.and.pencil")).toBeUndefined();
});
it("does not publish a late read from a previous account or cancelled screen", async () => {
  let resolve: any;
  state.read.mockImplementation(() => new Promise((r) => (resolve = r)));
  render();
  const cancel = state.effects.shift()();
  await settle();
  cancel();
  state.generation = 2;
  resolve(item());
  await settle();
  expect(render()).not.toContain("NZ99");
  expect(state.nodes.find((node) => node.icon === "square.and.pencil")).toBeUndefined();
});

it("passes the shared expense section the original Trip and departure date without old action tiles", async () => {
  render();
  state.effects.shift()();
  await settle();
  render();
  expect(state.nodes.filter((n) => n.action)).toHaveLength(0);
  state.nodes.find((n) => n.expenseSection).onAdd();
  expect(state.push).toHaveBeenCalledWith({
    pathname: "/trip-item-expense",
    params: {
      journeyId: "trip",
      returnTo: "source",
      suggestedTitle: "NZ99",
      suggestedDate: "2026-10-26",
      mode: "manual",
      sourceItemId: "flight",
      sourceItemFamily: "P2",
      sourceItemGeneration: "1",
    },
  });
});

it("renders the approved flight container and common footer before a slow edit qualification finishes", async () => {
  state.read.mockResolvedValue({ ...item(), description: "Known note" });
  let qualify: any;
  state.draft.mockImplementation(
    () =>
      new Promise((resolve) => {
        qualify = resolve;
      }),
  );
  render();
  state.effects.shift()();
  await settle();
  const html = render();
  expect(html).toContain(">Flight<");
  expect(html).toContain("NZ99");
  expect(html).toContain("Participants");
  expect(html).toContain("Everyone");
  expect(html).toContain("Known note");
  expect(html).not.toContain("Reading local data");
  expect(state.nodes.find((node) => node.icon === "square.and.pencil")).toBeUndefined();
  qualify({});
  await settle();
  render();
  expect(state.nodes.find((node) => node.icon === "square.and.pencil")).toBeDefined();
});
it("keeps the validated detail visible during a focus refresh and clears it on denial", async () => {
  render();
  state.effects.shift()();
  await settle();
  render();
  let reject: any;
  state.read.mockImplementation(
    () =>
      new Promise((_resolve, fail) => {
        reject = fail;
      }),
  );
  state.effects.at(-1)();
  await settle();
  expect(render()).toContain("NZ99");
  reject(Error("READ_DENIED"));
  await settle();
  expect(render()).not.toContain("NZ99");
});

it("uses one group edit entry and opens every member in its own existing flight route", async () => {
  const group = { id: "journey", revision: 3, editable: true, items: [
    item(),
    { ...item(), itemId: "flight-2", details: { flightNumberLiteral: "NZ101" } },
    { ...item(), itemId: "flight-3", details: { flightNumberLiteral: "NZ102" } },
  ] };
  state.attachmentEligible = true;
  state.journey.mockResolvedValue(group);
  render();
  let blur = state.effects.shift()();
  await settle();
  expect(render()).toContain("Flight journey");
  expect(state.attachmentPickerEnabled).toHaveBeenLastCalledWith(false);
  expect(state.nodes.find((node) => node.label === "Add attachment")).toBeUndefined();
  const [edit] = state.nodes.filter((node) => node.icon === "square.and.pencil");
  expect(edit.accessibilityLabel).toBe("Edit flight journey");
  expect(state.nodes).toContainEqual({ scalarFlightDeleteEnabled: false });
  const rows = state.nodes.filter((node) => node.label?.includes("NZ"));
  for (const node of rows) {
    node.onPress();
    node.onPress();
    blur();
    node.onPress();
    render();
    blur = state.effects.at(-1)();
    await settle();
  }
  expect(state.push.mock.calls.map(([entry]) => entry.params)).toEqual([
    { tripId: "trip", itemId: "flight", flightOnly: "1" },
    { tripId: "trip", itemId: "flight-2", flightOnly: "1" },
    { tripId: "trip", itemId: "flight-3", flightOnly: "1" },
  ]);
  edit.onPress();
  const editor = renderHostedEditor(true);
  expect(editor).toMatchObject({ journeyMode: "EDIT", expectedJourney: group });
  editor.onSaved("flight-2");
  expect(state.setParams).toHaveBeenCalledWith({ itemId: "flight-2" });
  const groupReads = state.journey.mock.calls.length;
  state.flightOnly = "1";
  render();
  state.effects.at(-1)();
  await settle();
  expect(render()).not.toContain("NZ102");
  expect(state.attachmentPickerEnabled).toHaveBeenLastCalledWith(true);
  expect(state.nodes.find((node) => node.icon === "square.and.pencil").accessibilityLabel).toBe("Edit flight");
  expect(state.nodes).toContainEqual({ scalarFlightDeleteEnabled: true });
  expect(state.journey).toHaveBeenCalledTimes(groupReads);
  state.nodes.find((node) => node.attachmentSection).section.onAdd();
  expect(state.openAttachment).toHaveBeenCalledOnce();
});
