import { useEffect } from "react";
import { afterEach, expect, it, vi } from "vitest";
import DocumentsLayout from "../../../app/documents/_layout";
import DocumentsRoute from "../../../app/documents";
import DocumentsSheetSearch from "../../../app/documents/search";
import DocumentsSearchFiltersRoute from "../../../app/documents-search-filters";
import DocumentsTripPickerRoute from "../../../app/documents-trip-picker";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { openDocumentSearchFilters, releaseDocumentSearchFilters } from "./documentSearchFilterInvocation";
import { openDocumentsTripPicker, releaseDocumentsTripPicker } from "./documentsTripPicker";
import { DocumentsRootRouteKey } from "./documentFileInfoReadback";

const qa = vi.hoisted(() => ({
  close: vi.fn<(action: () => void) => void>(),
  requestClose: vi.fn(),
  back: vi.fn(),
  useState: vi.fn(),
  invocation: "",
  exitPending: false,
  exitAttempt: 0,
  readPrior: vi.fn(),
  listPriors: vi.fn(),
}));

vi.mock("react", async (original) => ({
  ...await original<typeof import("react")>(),
  useEffect: vi.fn(),
  useState: qa.useState,
  useSyncExternalStore: vi.fn(),
  useRef: (value: unknown) => ({ current: value }),
}));
vi.mock("expo-router", () => ({
  router: { back: qa.back },
  useLocalSearchParams: () => ({ invocation: qa.invocation }),
}));
vi.mock("expo-router/react-navigation", () => ({
  useRoute: () => ({ key: "documents-root" }),
}));
vi.mock("react-native", () => ({ StyleSheet: { create: (value: unknown) => value }, View: "View" }));
vi.mock("@/components/SheetHost", () => ({
  useSheetMotion: () => ({
    requestClose: qa.requestClose,
    exitPending: qa.exitPending,
    isExitPending: () => qa.exitPending,
    getExitAttempt: () => qa.exitAttempt,
    requestCloseWithAction: qa.close,
  }),
}));
vi.mock("@/components/SheetRoutePanel", () => ({ SheetRoutePanel: "SheetRoutePanel" }));
vi.mock("@/components/SheetRouteLayout", () => ({ SheetRouteLayout: "SheetRouteLayout" }));
vi.mock("./DocumentsScreen", () => ({ default: "DocumentsScreen" }));
vi.mock("@/components/SheetScrollView", () => ({ SheetScrollView: "SheetScrollView" }));
vi.mock("@/components/TripChoiceRow", () => ({
  TripChoiceRow: "TripChoiceRow",
  TripPickerSearch: "TripPickerSearch",
  TripPickerSectionTitle: "TripPickerSectionTitle",
  TripPickerStatus: "TripPickerStatus",
}));
vi.mock("@/features/documents/DocumentSearchFilterFields", () => ({ DocumentSearchFilterFields: "FilterFields" }));
vi.mock("@/features/capture/captureTripPrior", () => ({
  listCaptureTripPriors: qa.listPriors,
  readCaptureTripPrior: qa.readPrior,
}));
vi.mock("@/ui/controls", () => ({ UiEmptyMessage: "EmptyMessage", UiText: "Text" }));
vi.mock("@/ui/theme", () => ({ useThemedStyles: () => ({}) }));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: vi.fn() }));

afterEach(() => {
  releaseDocumentSearchFilters(qa.invocation);
  releaseDocumentsTripPicker(qa.invocation);
  qa.exitPending = false;
  qa.exitAttempt = 0;
  vi.resetAllMocks();
});

it("hosts the Documents directory in the immersive sheet and closes through the host", () => {
  const layout = DocumentsLayout();
  expect(layout.type).toBe(DocumentsRootRouteKey.Provider);
  expect(layout.props.value).toBe("documents-root");
  expect(layout.props.children).toMatchObject({
    type: "SheetRouteLayout", props: { immersive: true },
  });
  const screen = DocumentsRoute();
  expect(screen.type).toBe("DocumentsScreen");
  screen.props.onClose();
  expect(qa.requestClose).toHaveBeenCalledTimes(1);
});

it("takes Search back to the directory within the same sheet", () => {
  const screen = DocumentsSheetSearch();
  expect(screen.props.searchOnly).toBe(true);
  screen.props.onBack();
  expect(qa.back).toHaveBeenCalledTimes(1);
  expect(qa.requestClose).not.toHaveBeenCalled();
});

it("applies filters only through a successful Done close for the current search", () => {
  const apply = vi.fn();
  qa.invocation = openDocumentSearchFilters({
    generation: getAccountGeneration(),
    initial: {},
    isCurrent: () => true,
    apply,
  });
  const setFacets = vi.fn();
  qa.useState.mockReturnValue([{}, setFacets]);
  const first = DocumentsSearchFiltersRoute();
  first.props.children.props.children.props.setFacets({ storage: "LOCAL" });
  expect(setFacets).toHaveBeenCalledWith({ storage: "LOCAL" });
  expect(apply).not.toHaveBeenCalled();
  qa.useState.mockReturnValue([{ storage: "LOCAL" }, setFacets]);
  const changed = DocumentsSearchFiltersRoute();
  changed.props.action.onPress();
  expect(apply).not.toHaveBeenCalled();
  qa.close.mock.calls[0][0]();
  expect(apply).toHaveBeenCalledExactlyOnceWith({ storage: "LOCAL" });

  releaseDocumentSearchFilters(qa.invocation);
  qa.close.mock.calls[0][0]();
  expect(apply).toHaveBeenCalledTimes(1);
});

it("clears Trip selection busy state during close so an interrupted close can be retried", async () => {
  const trip = { id: "t1", name: "Trip" };
  const picker = {
    accountId: "a1",
    generation: getAccountGeneration(),
    currentTripId: trip.id,
    isCurrent: () => true,
    select: vi.fn(),
  };
  qa.invocation = openDocumentsTripPicker(picker);
  const setSelecting = vi.fn();
  const render = (selecting: boolean, query = "") => {
    qa.useState.mockReturnValueOnce([[
      { ...trip, startDate: null, endDate: null, createdAt: null },
      { id: "past", name: "Past Test", startDate: "2000-01-01", endDate: "2000-01-03", createdAt: null },
    ], vi.fn()]);
    qa.useState.mockReturnValueOnce([false, vi.fn()]);
    qa.useState.mockReturnValueOnce([selecting, setSelecting]);
    qa.useState.mockReturnValueOnce([query, vi.fn()]);
    const choiceList = DocumentsTripPickerRoute().props.children;
    const content = choiceList.type(choiceList.props);
    const list = content.type(content.props).props.children.props.children.props.children[1];
    return list.props.children;
  };
  let resolvePrior: (value: typeof trip) => void = () => {};
  qa.readPrior.mockReturnValueOnce(new Promise<typeof trip>((resolve) => { resolvePrior = resolve; }));
  expect(render(false, "missing").props.children).toBe("No matching Trips.");
  const undated = render(false, "TRIP").filter(Boolean)[0];
  expect(undated.props.children[0].props.children).toBe("Dates to be decided");
  const matched = undated.props.children[1];
  const past = render(false, "Past Test").filter(Boolean)[0];
  expect(past.props.children[0].props.children).toBe("Past");
  expect(past.props.children[1].props.status.props.status).toBe("past");
  expect(past.props.children[1].props.children.props.children).toMatch(/2000/);
  const selectedRow = () => render(false, "Trip").filter(Boolean)[0].props.children[1];
  expect(matched.props.selected).toBe(true);
  matched.props.onPress();
  // A cancel starts and is interrupted while the prior read is outstanding.
  qa.exitAttempt += 1;
  resolvePrior(trip);
  await Promise.resolve();
  expect(setSelecting.mock.calls).toEqual([[true], [false]]);
  expect(qa.close).not.toHaveBeenCalled();
  setSelecting.mockClear();

  qa.readPrior.mockResolvedValue(trip);
  qa.close.mockImplementation(() => {
    qa.exitAttempt += 1;
    qa.exitPending = true;
  });
  selectedRow().props.onPress();
  await Promise.resolve();
  expect(setSelecting.mock.calls).toEqual([[true], [false]]);
  expect(selectedRow().props.disabled).toBe(true);
  expect(picker.select).not.toHaveBeenCalled();

  qa.exitPending = false;
  const retry = selectedRow();
  expect(retry.props.disabled).toBe(false);
  retry.props.onPress();
  await Promise.resolve();
  expect(qa.close).toHaveBeenCalledTimes(2);
  qa.close.mock.calls[1][0]();
  expect(picker.select).toHaveBeenCalledExactlyOnceWith(trip);
});

it.each([true, false])("requests cache-first chooser rows and only delivers to the original active owner: %s", async (ownerStillCurrent) => {
  let ownerCurrent = true;
  const generation = getAccountGeneration();
  qa.invocation = openDocumentsTripPicker({
    accountId: "a1",
    generation,
    isCurrent: () => ownerCurrent,
    select: vi.fn(),
  });
  const setTrips = vi.fn();
  qa.useState.mockReturnValueOnce([undefined, setTrips]).mockImplementation(
    (initial: unknown) => [initial, vi.fn()],
  );
  let finish!: (value: unknown) => void;
  qa.listPriors.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  const visible = DocumentsTripPickerRoute().props.children;
  visible.type(visible.props);
  const effect = vi.mocked(useEffect).mock.calls.at(-1)?.[0];
  expect(effect).toBeDefined();
  const dispose = effect?.();
  expect(qa.listPriors).toHaveBeenCalledExactlyOnceWith(
    { accountId: "a1", generation }, { refresh: "if-empty" },
  );

  ownerCurrent = ownerStillCurrent;
  const rows = [{ id: "t1", name: "Warm cached trip", startDate: null, endDate: null, createdAt: null }];
  finish(rows);
  await Promise.resolve();
  expect(setTrips.mock.calls).toEqual(ownerStillCurrent ? [[rows]] : []);
  dispose?.();
});
