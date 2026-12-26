import { isValidElement, type ReactElement } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import type { ItemDeletePreview } from "@/data/repositories/tripItemDeleteRepository";
import { setUiLocale, t } from "@/ui/locale";
import {
  ItineraryItemDeleteFooter,
  useFinishItineraryItemDelete,
} from "./ItineraryItemDelete";

const test = vi.hoisted(() => ({
  hooks: [] as unknown[],
  cursor: 0,
  focus: undefined as undefined | (() => () => void),
  generation: 3,
  preview: vi.fn(),
  commit: vi.fn(),
  alert: vi.fn(),
  dispatch: vi.fn(),
  nav: {
    key: "root",
    index: 2,
    routes: [
      { name: "trip-day", key: "day" },
      { name: "p2-detail", key: "journey", params: { tripId: "trip" } },
      { name: "p2-detail", key: "detail", params: { tripId: "trip", itemId: "flight", flightOnly: "1" } },
    ],
  },
}));

vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useCallback: (fn: unknown) => fn,
  useRef: (initial: unknown) => {
    const index = test.cursor++;
    test.hooks[index] ??= { current: initial };
    return test.hooks[index];
  },
  useState: (initial: unknown) => {
    const index = test.cursor++;
    if (!(index in test.hooks)) test.hooks[index] = initial;
    return [test.hooks[index], (value: unknown) => { test.hooks[index] = value; }];
  },
}));
vi.mock("react-native", () => ({ Alert: { alert: test.alert } }));
vi.mock("expo-router", () => ({
  Stack: {},
  useFocusEffect: (effect: typeof test.focus) => { test.focus = effect; },
  useNavigation: () => ({
    getState: () => test.nav,
    dispatch: test.dispatch,
    isFocused: () => true,
    canGoBack: () => true,
  }),
}));
vi.mock("expo-router/react-navigation", () => ({ useRoute: () => ({ key: "detail" }) }));
vi.mock("@/ui/controls", () => ({
  UiSection: () => null,
  UiButton: () => null,
}));
vi.mock("@/data/auth/accountGeneration", () => ({ getAccountGeneration: () => test.generation }));
vi.mock("@/data/repositories/tripItemDeleteRepository", () => ({
  readItemDeletePreview: test.preview,
  commitItemDelete: test.commit,
}));

const preview: ItemDeletePreview = {
  tripId: "trip", itemId: "flight", family: "P2", title: "QA 801",
  startDate: "2026-12-21", endDate: "2026-12-22",
  documentCount: 2, expenseCount: 1, bookingCount: 0,
  shared: true, inFlightJourney: false, blocked: null,
};
const onDeleted = vi.fn();
const render = () => {
  test.cursor = 0;
  return ItineraryItemDeleteFooter({ tripId: "trip", itemId: "flight", family: "P2", generation: 3, onDeleted });
};
const button = () => {
  const section = render() as ReactElement<{ children: ReactElement<{ onPress: () => void }> }>;
  return section.props.children.props;
};
const open = async () => {
  render();
  const blur = test.focus?.();
  await vi.waitFor(() => expect(isValidElement(render())).toBe(true));
  return blur;
};

beforeEach(() => {
  test.hooks = [];
  test.focus = undefined;
  test.generation = 3;
  vi.clearAllMocks();
  test.preview.mockReset().mockResolvedValue(preview);
  test.commit.mockReset().mockResolvedValue(undefined);
  setUiLocale("en");
});

it("suppresses delete without repository authority", async () => {
  test.preview.mockResolvedValue(null);
  expect(render()).toBeNull();
  const blur = test.focus?.();
  await vi.waitFor(() => expect(test.preview).toHaveBeenCalledWith("trip", "flight", "P2"));
  expect(render()).toBeNull();
  blur?.();
});

it("confirms fresh impact in the active locale and commits the exact flight once", async () => {
  setUiLocale("zh-Hans");
  const fresh = { ...preview, expenseCount: 4 };
  test.preview.mockResolvedValueOnce(preview).mockResolvedValueOnce(fresh);
  const blur = await open();
  button().onPress();
  await vi.waitFor(() => expect(test.alert).toHaveBeenCalledOnce());
  expect(test.commit).not.toHaveBeenCalled();
  const [title, message, choices] = test.alert.mock.calls[0];
  expect(title).toBe("删除航班");
  expect(message).toContain("QA 801");
  expect(message).toContain("12月21日");
  expect(message).toContain("12月22日");
  expect(message).toContain("共享行程");
  expect(message).toContain("4 笔支出");
  expect(message).toContain("原始文件");
  expect(message).toContain("不会取消供应商端的预订");
  expect(choices.map(({ style }: { style: string }) => style)).toEqual(["cancel", "destructive"]);
  choices[1].onPress();
  choices[1].onPress();
  await vi.waitFor(() => expect(onDeleted).toHaveBeenCalledExactlyOnceWith("flight"));
  expect(test.commit).toHaveBeenCalledExactlyOnceWith(fresh);
  blur?.();
});

it.each(["JOURNEY", "PENDING"] as const)("explains the %s blocker without offering confirmation", async (blocked) => {
  test.preview.mockResolvedValue({ ...preview, blocked });
  const blur = await open();
  button().onPress();
  await vi.waitFor(() => expect(test.alert).toHaveBeenCalledExactlyOnceWith(
    t("dayFeed.itemDeleteFlightOnly"),
    t(blocked === "JOURNEY" ? "dayFeed.itemDeleteJourneyBlocked" : "dayFeed.itemDeletePendingBlocked"),
  ));
  expect(test.commit).not.toHaveBeenCalled();
  blur?.();
});

it("discards a stale confirmation after the account changes", async () => {
  const blur = await open();
  button().onPress();
  await vi.waitFor(() => expect(test.alert).toHaveBeenCalledOnce());
  test.generation = 4;
  test.alert.mock.calls[0][2][1].onPress();
  expect(test.commit).not.toHaveBeenCalled();
  expect(onDeleted).not.toHaveBeenCalled();
  blur?.();
});

it("refreshes Day and leaves the flight journey only for its own exact child route", () => {
  const report = vi.fn();
  useFinishItineraryItemDelete("trip", "flight", 3, report)("flight");
  expect(report).toHaveBeenCalledExactlyOnceWith("trip", 3, "flight");
  expect(test.dispatch).toHaveBeenCalledExactlyOnceWith({
    type: "POP", target: "root", source: "detail", payload: { count: 2 },
  });
  test.dispatch.mockClear();
  useFinishItineraryItemDelete("trip", "another-flight", 3, report)("another-flight");
  expect(test.dispatch).not.toHaveBeenCalled();
});
