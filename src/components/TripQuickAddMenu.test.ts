import { readManualItinerary, releaseManualItinerary } from "@/features/day-feed/hostedManualItinerary";
import { readCaptureTripPrior } from "@/features/capture/captureTripPrior";
import { getDefaultLedgerReportingRepository } from "@/data/repositories/defaultLedgerReportingRepository";
import { router } from "expo-router";
import { readHostedQuickAdd, releaseHostedQuickAdd } from "@/features/sheet-navigation/quickAddHandoff";
import { createElement } from "react";
import { createRequire } from "node:module";
import { beforeEach, expect, it, vi } from "vitest";
import {
  TripQuickAddMenu,
  TripQuickAddPanel,
  shiftSuggestedDate,
  validSuggestedDate,
} from "./TripQuickAddMenu";

vi.mock("@/features/day-feed/ManualItineraryContent", () => ({
  ManualItineraryContent: (props: any) => {
    state.manualProps = props;
    return null;
  },
}));
vi.mock("@/data/auth/accountGeneration", () => ({
  getAccountGeneration: () => state.generation,
  subscribeAccountGeneration: () => () => {},
}));

const { renderToStaticMarkup } = createRequire(import.meta.url)("react-dom/server");
const state = vi.hoisted(() => ({
  guest: false,
  localTrip: vi.fn(),
  runHostedEffect: false,
  hooks: [] as unknown[],
  cursor: 0,
  nodes: [] as any[],
  actor: vi.fn(),
  refs: [] as { current: any }[],
  refCursor: 0,
  generation: 1,
  manualProps: null as any,
  modalProps: null as any,
  hostedHeader: null as any,
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useLayoutEffect: () => {},
  useEffectEvent: (callback: () => void) => callback,
  useEffect: (setup: () => unknown) => { if (state.runHostedEffect) setup(); },
  useSyncExternalStore: (_: unknown, get: () => unknown) => get(),
  useRef: (initial: unknown) => (state.refs[state.refCursor++] ??= { current: initial }),
  useState: (initial: unknown) => {
    const i = state.cursor++;
    if (!(i in state.hooks)) state.hooks[i] = initial;
    return [
      state.hooks[i],
      (value: unknown) => {
        state.hooks[i] = typeof value === "function" ? value(state.hooks[i]) : value;
      },
    ];
  },
}));
vi.mock("react-native", () => ({
  useWindowDimensions: () => ({ fontScale: 1 }),
  Modal: (p: any) => {
    state.modalProps = p;
    return p.visible ? createElement("div", null, p.children) : null;
  },
  Pressable: (p: any) => {
    state.nodes.push(p);
    return createElement("button", null, p.children);
  },
  View: (p: any) => createElement("div", null, p.children),
  ScrollView: (p: any) => createElement("div", null, p.children),
  StyleSheet: { create: (x: unknown) => x },
}));
vi.mock("./AppIcon", () => ({ AppIcon: () => null }));
vi.mock("./SheetHeader", () => ({
  SheetHeader: (p: any) => {
    state.nodes.push({ label: p.leftLabel, onPress: p.onLeft });
    return null;
  },
}));
vi.mock("@/ui/controls", () => ({
  UiText: (p: any) => createElement("span", null, p.children),
  UiButton: (p: any) => {
    state.nodes.push(p);
    return createElement("button", { disabled: p.disabled }, p.label);
  },
}));
vi.mock("@/ui/forms", () => ({
  UiDatePicker: (p: any) => {
    state.nodes.push(p);
    return null;
  },
  UiFormRow: (p: any) => {
    state.nodes.push(p);
    return createElement("button", { disabled: p.disabled }, p.label);
  },
  UiTextInput: (p: any) => {
    state.nodes.push(p);
    return createElement("input", { value: p.value, readOnly: true });
  },
}));
vi.mock("@/ui/locale", () => ({
  t: (k: string) => k,
  formatUiDate: (date: Date) => date.toISOString().slice(0, 10),
}));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: () => "en" }));
vi.mock("@/ui/theme", () => ({ useUiTheme: () => ({}), useThemedStyles: (create: (colors: object) => unknown) => create({}) }));
vi.mock("@/data/auth/authRepository", () => ({ requireActiveUserId: vi.fn() }));
vi.mock("@/data/auth/accountRequestContext", () => ({
  captureAccountScope: async () => ({ generation: 1 }),
  assertAccountRequestGeneration: vi.fn(),
}));
vi.mock("@/data/repositories/defaultLedgerReportingRepository", () => ({
  getDefaultLedgerReportingRepository: vi.fn(async () => ({
    listJourneys: async () => [{ journeyId: "a" }],
    getActorContext: () => state.actor(),
  })),
}));
const itinerary = vi.fn(),
  expense = vi.fn(),
  photos = vi.fn(),
  capture = vi.fn();
let initialDate: string | undefined;
let useManual = false;
let useCapture = false;
let showDate = true;
let addTraveler: { available(): boolean; open(): void } | undefined;
let closeHosted: ((open: () => void) => void) | undefined;
const manualSaved = vi.fn();
function render(
  mode: "fallback" | "hosted" | "entry" = "fallback",
  getSuggestedDate?: () => string | undefined,
) {
  state.cursor = 0;
  state.refCursor = 0;
  state.nodes = [];
  const props = {
    tripId: "a",
    date: initialDate,
    showDate,
    itinerary,
    addTraveler,
    onManualSaved: useManual ? manualSaved : undefined,
    expense,
    photos,
    capture: useCapture ? capture : undefined,
    triggerStyle: {},
  };
  return renderToStaticMarkup(mode === "entry"
    ? createElement(TripQuickAddMenu, { ...props, getSuggestedDate })
    : createElement(TripQuickAddPanel, { ...props, hosted: mode === "hosted", closeHosted }),
  );
}
const button = (label: string) =>
  state.nodes.find((n) => (n.label ?? n.accessibilityLabel) === label)!;
const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};
beforeEach(() => {
  state.guest = false;
  state.actor.mockClear();
  vi.mocked(readCaptureTripPrior).mockClear();
  vi.mocked(getDefaultLedgerReportingRepository).mockClear();
  state.hooks = [];
  state.refs = [];
  state.generation = 1;
  useManual = false;
  useCapture = false;
  showDate = true;
  addTraveler = undefined;
  closeHosted = undefined;
  state.localTrip.mockReset();
  capture.mockReset();
  state.manualProps = null;
  manualSaved.mockReset();
  state.actor.mockResolvedValue({ memberId: "m", role: "owner" });
  initialDate = "2026-12-31";
  itinerary.mockReset();
  expense.mockReset();
  photos.mockReset();
});
it("arrows change only weak menu date and pass it into the existing create callback", async () => {
  render();
  state.nodes[0].onPress();
  await flush();
  render();
  button("actionIsland.nextDate").onPress();
  render();
  expect(button("quickAdd.selectedDay").accessibilityValue.text).toBe("2027-01-01");
  expect(render()).not.toContain("actionIsland.weakDate");
  expect(render()).not.toContain("quickAdd.selectedDay");
  for (const label of [
    "actionIsland.importPlans",
    "quickAdd.itinerary",
    "quickAdd.expense",
    "quickAdd.member",
    "quickAdd.photos",
  ]) {
    expect(button(label).compact).toBe(true);
  }
  button("quickAdd.itinerary").onPress();
  expect(itinerary).toHaveBeenCalledWith("2027-01-01");
  expect(expense).not.toHaveBeenCalled();
  expect(photos).not.toHaveBeenCalled();
});
it("missing anchored date stays unknown and blocks dated flows until explicit selection", async () => {
  initialDate = undefined;
  render();
  state.nodes[0].onPress();
  await flush();
  const html = render();
  expect(html).toContain("actionIsland.selectDate");
  expect(button("actionIsland.previousDate").disabled).toBe(true);
  expect(button("quickAdd.itinerary").disabled).toBe(true);
  expect(button("actionIsland.importPlans").disabled).toBe(true);
  expect(button("quickAdd.member").disabled).toBe(true);
  initialDate = "2026-02-30";
  button("common.cancel").onPress();
  render();
  state.nodes[0].onPress();
  await flush();
  render();
  expect(button("quickAdd.itinerary").disabled).toBe(true);
});
it("current denied Expense access remains disabled", async () => {
  state.actor.mockResolvedValue({ memberId: "m", role: "denied" });
  render();
  state.nodes[0].onPress();
  await flush();
  render();
  expect(button("quickAdd.expense").disabled).toBe(true);
});
it("civil arrows preserve explicit dates across leap boundaries without inferring today", () => {
  expect(shiftSuggestedDate("2028-02-28", 1)).toBe("2028-02-29");
  expect(shiftSuggestedDate("2028-03-01", -1)).toBe("2028-02-29");
  expect(validSuggestedDate("unknown")).toBeNull();
  expect(shiftSuggestedDate("", 1)).toBeNull();
});

vi.mock("@/features/capture/captureTripPrior", () => ({
  readCaptureTripPrior: vi.fn(async () => ({ id: "a", name: "A" })),
}));

vi.mock("react-native-safe-area-context", () => ({
  SafeAreaProvider: (p: any) =>
    createElement("article", { "data-modal-inset-provider": true }, p.children),
  SafeAreaView: (p: any) =>
    createElement("section", { "data-safe-area": p.edges.join(",") }, p.children),
}));
it("the open Modal protects header and actions with viewport safe areas and Cancel still dismisses without creating", async () => {
  render();
  state.nodes[0].onPress();
  await flush();
  const html = render();
  expect(html).toContain('data-modal-inset-provider="true"');
  expect(html.indexOf("data-modal-inset-provider")).toBeLessThan(
    html.indexOf("data-safe-area"),
  );
  expect(html).toContain('data-safe-area="bottom,left,right"');
  expect(html).toContain("quickAdd.itinerary");
  button("common.cancel").onPress();
  const closed = render();
  expect(closed).not.toContain("quickAdd.itinerary");
  expect(closed).not.toContain("data-modal-inset-provider");
  expect(itinerary).not.toHaveBeenCalled();
  expect(expense).not.toHaveBeenCalled();
  expect(photos).not.toHaveBeenCalled();
});

it("an unknown menu date can be explicitly selected without invoking or moving any flow", async () => {
  initialDate = undefined;
  render();
  state.nodes[0].onPress();
  await flush();
  render();
  expect(button("quickAdd.itinerary").disabled).toBe(true);
  button("quickAdd.selectedDay").onPress();
  render();
  expect(state.nodes.find((node) => node.mode === "date")?.style).toMatchObject({ alignSelf: "center", maxWidth: "100%" });
  state.nodes
    .find((node) => node.mode === "date")
    .onChange(undefined, new Date(2027, 1, 9, 12));
  render();
  button("common.done").onPress();
  render();
  expect(button("quickAdd.selectedDay").accessibilityValue.text).toBe("2027-02-09");
  expect(itinerary).not.toHaveBeenCalled();
  expect(expense).not.toHaveBeenCalled();
  button("quickAdd.itinerary").onPress();
  expect(itinerary).toHaveBeenCalledWith("2027-02-09");
});

it("expands the same native host into the shared type chooser without routing Home", async () => {
  useManual = true;
  render();
  state.nodes.find((p) => p.accessibilityLabel === "actionIsland.addToTrip").onPress();
  await flush();
  render();
  button("quickAdd.itinerary").onPress();
  render();
  expect(state.modalProps.visible).toBe(true);
  expect(state.manualProps).toMatchObject({
    tripId: "a",
    generation: 1,
    initialDate: "2026-12-31",
  });
  expect(button("quickAdd.itinerary")).toBeUndefined();
  expect(itinerary).not.toHaveBeenCalled();
  const guardedDismiss = vi.fn();
  state.manualProps.registerDismissHandler(guardedDismiss);
  state.modalProps.onRequestClose();
  expect(guardedDismiss).toHaveBeenCalledOnce();
  expect(manualSaved).not.toHaveBeenCalled();
  state.manualProps.onSaved("item-a");
  render();
  expect(manualSaved).toHaveBeenCalledWith("item-a");
  expect(state.modalProps.visible).toBe(false);
});
it("does not rebind an open manual chooser to the next account generation", async () => {
  useManual = true;
  render();
  state.nodes.find((p) => p.accessibilityLabel === "actionIsland.addToTrip").onPress();
  await flush();
  render();
  button("quickAdd.itinerary").onPress();
  render();
  const staleSave = state.manualProps.onSaved;
  state.generation = 2;
  render();
  expect(state.modalProps.visible).toBe(false);
  staleSave("late-item");
  expect(manualSaved).not.toHaveBeenCalled();
});

vi.mock("@/data/auth/localTripAccess", () => ({
  readLocalTripRepository: async () => ({ getTrip: state.localTrip }),
  readLocalTripPrincipal: async () =>
    state.guest
      ? { kind: "GUEST", localId: "guest" }
      : { kind: "ACCOUNT", accountId: "account" },
}));
it.each([false, true])("offers Guest Capture only for an owned local Trip (%s)", async (owned) => {
  state.guest = true;
  useCapture = true;
  state.localTrip.mockResolvedValue(owned ? { id: "a" } : null);
  render();
  state.nodes.find((node) => node.accessibilityLabel === "actionIsland.addToTrip").onPress();
  await flush();
  render();
  expect(state.localTrip).toHaveBeenCalledWith("a");
  const action = button("actionIsland.importPlans");
  expect(action.disabled).toBe(!owned);
  if (owned) action.onPress();
  expect(capture).toHaveBeenCalledTimes(owned ? 1 : 0);
  expect(readCaptureTripPrior).not.toHaveBeenCalled();
  expect(getDefaultLedgerReportingRepository).not.toHaveBeenCalled();
});
it("Guest Quick Add passes P1-only scope to the shared chooser without Account Capture or Ledger reads", async () => {
  state.guest = true;
  useManual = true;
  render();
  state.nodes
    .find((node) => node.accessibilityLabel === "actionIsland.addToTrip")
    .onPress();
  await flush();
  render();
  button("quickAdd.itinerary").onPress();
  render();
  expect(state.manualProps.localOnly).toBe(true);
  expect(readCaptureTripPrior).not.toHaveBeenCalled();
  expect(getDefaultLedgerReportingRepository).not.toHaveBeenCalled();
  expect(state.actor).not.toHaveBeenCalled();
});

vi.mock("@/components/SheetRoutePanel", () => ({
  SheetRoutePanel: (props: any) => {
    state.hostedHeader = props;
    return createElement("main", null, props.children);
  },
}));
vi.mock("@/components/SheetHost", () => ({ useSheetMotion: vi.fn() }));
vi.mock("expo-router", () => ({ router: { push: vi.fn(), navigate: vi.fn() }, useFocusEffect: vi.fn() }));

it.each([undefined, "2027-01-02"])("opens Quick Add with the date at the time of tapping (%s)", currentDate => {
  let visibleDate = "2027-01-01" as string | undefined;
  render("entry", () => visibleDate);
  visibleDate = currentDate;
  button("actionIsland.addToTrip").onPress();

  const open = vi.mocked(router.navigate).mock.lastCall?.[0];
  expect(open).toMatchObject({
    pathname: "/import-plans/quick-add",
    params: { invocation: expect.any(String) },
  });
  if (typeof open === "object" && typeof open.params?.invocation === "string") {
    const { invocation } = open.params;
    try {
      expect(readHostedQuickAdd(invocation)).toMatchObject({ tripId: "a", date: currentDate ?? initialDate });
    } finally {
      releaseHostedQuickAdd(invocation);
    }
  }
});

it("passes the same manual multi-draft option to the hosted itinerary", async () => {
  useManual = true;
  state.runHostedEffect = true;
  try {
    render("hosted");
  } finally {
    state.runHostedEffect = false;
  }
  await flush();
  render("hosted");
  button("quickAdd.itinerary").onPress();
  const open = vi.mocked(router.push).mock.lastCall?.[0];
  expect(open).toMatchObject({
    pathname: "/import-plans/quick-add-itinerary",
    params: { invocation: expect.any(String) },
  });
  if (typeof open !== "object" || typeof open.params?.invocation !== "string")
    throw new Error("Missing hosted itinerary invocation");
  const { invocation } = open.params;
  try {
    expect(readManualItinerary(invocation)).toMatchObject({
      tripId: "a", initialDate, multiple: true, localOnly: false,
    });
  } finally {
    releaseManualItinerary(invocation);
  }
});

it("hosts date completion in the trailing toolbar and keeps Back non-committing", () => {
  render("hosted");
  button("quickAdd.selectedDay").onPress();
  render("hosted");
  expect(state.hostedHeader.action?.label).toBe("common.done");
  expect(button("common.done")).toBeUndefined();
  expect(state.nodes.find(node => node.mode === "date")?.style.alignSelf).toBe("center");
  state.nodes.find(node => node.mode === "date").onChange(undefined, new Date(2027, 1, 9, 12));
  render("hosted");
  state.hostedHeader.onBack();
  render("hosted");
  expect(button("quickAdd.selectedDay").accessibilityValue.text).toBe("actionIsland.selectDate");
  button("quickAdd.selectedDay").onPress();
  render("hosted");
  state.nodes.find(node => node.mode === "date").onChange(undefined, new Date(2027, 1, 9, 12));
  render("hosted");
  state.hostedHeader.action.onPress();
  render("hosted");
  expect(button("quickAdd.selectedDay").accessibilityValue.text).toBe("2027-02-09");
});

it("opens the same qualified Add traveler form after closing Quick Add", async () => {
  showDate = false;
  let afterClose: (() => void) | undefined;
  const open = vi.fn();
  closeHosted = action => { afterClose = action; };
  addTraveler = { available: () => true, open };
  state.runHostedEffect = true;
  try {
    render("hosted");
  } finally {
    state.runHostedEffect = false;
  }
  await flush();
  render("hosted");

  const member = button("quickAdd.member");
  expect(member.disabled).toBe(false);
  expect(member.value).toBe("");
  member.onPress();
  expect(open).not.toHaveBeenCalled();
  expect(afterClose).toBeTypeOf("function");
  afterClose?.();
  expect(open).toHaveBeenCalledOnce();
});

it("denies stale member actions when roster authority changes during close", async () => {
  showDate = false;
  let authorized = true;
  let afterClose: (() => void) | undefined;
  const open = vi.fn();
  closeHosted = action => { afterClose = action; };
  addTraveler = { available: () => authorized, open };
  state.runHostedEffect = true;
  try {
    render("hosted");
  } finally {
    state.runHostedEffect = false;
  }
  await flush();
  render("hosted");

  button("quickAdd.member").onPress();
  expect(afterClose).toBeTypeOf("function");
  authorized = false;
  afterClose?.();
  expect(open).not.toHaveBeenCalled();
  render("hosted");
  expect(button("quickAdd.member").disabled).toBe(true);
  expect(button("quickAdd.member").value).toBe("quickAdd.membersHint");
});
