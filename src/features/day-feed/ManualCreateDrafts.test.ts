import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { ManualCreateDrafts, type ManualDraftSlot } from "./ManualCreateDrafts";

const runtime = vi.hoisted(() => ({
  state: [] as unknown[],
  refs: [] as { current: unknown }[],
  stateIndex: 0,
  refIndex: 0,
  buttons: new Map<string, () => void>(),
  header: null as null | { onRight(): void; rightDisabled: boolean },
}));

vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState(initial: unknown) {
    const index = runtime.stateIndex++;
    if (!(index in runtime.state))
      runtime.state[index] = typeof initial === "function" ? initial() : initial;
    return [
      runtime.state[index],
      (next: unknown) => {
        runtime.state[index] =
          typeof next === "function" ? next(runtime.state[index]) : next;
      },
    ];
  },
  useRef(initial: unknown) {
    return (runtime.refs[runtime.refIndex++] ??= { current: initial });
  },
  useLayoutEffect: () => undefined,
}));
vi.mock("react-native", () => ({
  View: ({ children }: { children: ReactNode }) => createElement("div", null, children),
  ScrollView: ({ children }: { children: ReactNode }) =>
    createElement("div", null, children),
  StyleSheet: { create: (value: unknown) => value },
  Keyboard: { dismiss() {} },
  Alert: { alert: vi.fn() },
}));
vi.mock("@/ui/locale", () => ({
  t: (key: string, params?: { number: number }) => (params ? key + params.number : key),
}));
vi.mock("@/ui/theme", () => ({
  useThemedStyles: (make: (colors: unknown) => unknown) => make({}),
}));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale() {} }));
vi.mock("@/components/SheetHeader", () => ({
  SheetHeader: (props: NonNullable<typeof runtime.header>) => {
    runtime.header = props;
    return null;
  },
}));
vi.mock("@/ui/controls", () => ({
  UiButton: ({ label, onPress, disabled }: { label: string; onPress(): void; disabled?: boolean }) => {
    if (!disabled) runtime.buttons.set(label, onPress);
    return null;
  },
  UiText: ({ children }: { children: ReactNode }) =>
    createElement("span", null, children),
}));
vi.mock("@/ui/forms", () => ({
  UiChoiceChip: ({ label, onPress }: { label: string; onPress(): void }) => {
    runtime.buttons.set(label, onPress);
    return null;
  },
}));
vi.mock("./ManualEditorPresentation", () => ({
  ManualEditorPresentation: ({ children }: { children: ReactNode }) =>
    createElement("div", null, children),
}));

it("keeps separate drafts mounted, skips invalid drafts and retries only failed saves", async () => {
  const onSaved = vi.fn();
  const slots = new Map<ManualDraftSlot, number>();
  const first = vi.fn(async () => "item-one");
  const second = vi
    .fn<() => Promise<string | undefined>>()
    .mockRejectedValueOnce(new Error("temporary failure"))
    .mockResolvedValueOnce("item-two");
  const invalid = vi.fn(async () => "should-never-save");
  const renderDraft = ({ draftSlot, draftFooter }: { draftSlot?: ManualDraftSlot; draftFooter?: ReactNode }) => {
    const slot = draftSlot!;
    if (!slots.has(slot)) {
      const index = slots.size;
      slots.set(slot, index);
      slot.register({ save: [first, second, invalid][index], dirty: () => false });
      slot.report(index < 2);
    }
    return draftFooter;
  };
  const render = () => {
    runtime.stateIndex = 0;
    runtime.refIndex = 0;
    runtime.buttons.clear();
    renderToStaticMarkup(
      createElement(ManualCreateDrafts, {
        title: "manual fixture",
        tripId: "trip",
        initialDate: null,
        tripStartDate: null,
        tripEndDate: null,
        embedded: true,
        generation: getAccountGeneration(),
        onSaved,
        onClose: vi.fn(),
        renderDraft,
      }),
    );
  };

  render();
  expect(runtime.buttons.has("tripCreate.addDraft")).toBe(false);
  render();
  runtime.buttons.get("tripCreate.addDraft")!();
  render();
  expect(runtime.buttons.has("tripCreate.addDraft")).toBe(false);
  render();
  runtime.buttons.get("tripCreate.addDraft")!();
  render();
  render();
  expect(slots.size).toBe(3);
  expect(runtime.header?.rightDisabled).toBe(false);
  runtime.header!.onRight();
  await new Promise(setImmediate);
  render();

  expect([...runtime.buttons.keys()]).toEqual(
    expect.arrayContaining([
      "tripCreate.draftSaved1",
      "tripCreate.draftFailed2",
      "tripCreate.draftEditing3",
    ]),
  );
  expect(onSaved).not.toHaveBeenCalled();
  expect(invalid).not.toHaveBeenCalled();
  runtime.buttons.get("tripCreate.draftEditing3")!();
  render();
  runtime.buttons.get("tripCreate.removeDraft")!();
  render();
  runtime.header!.onRight();
  await new Promise(setImmediate);

  expect(first).toHaveBeenCalledTimes(1);
  expect(second).toHaveBeenCalledTimes(2);
  expect(invalid).not.toHaveBeenCalled();
  expect(onSaved).toHaveBeenCalledWith("item-one");
});

it("keeps the selected Day on manual drafts but does not seed sourced sibling drafts", () => {
  runtime.state.length = 0;
  runtime.refs.length = 0;
  const ready = new Map<ManualDraftSlot, string | null>();
  const render = () => {
    runtime.stateIndex = 0;
    runtime.refIndex = 0;
    runtime.buttons.clear();
    renderToStaticMarkup(
      createElement(ManualCreateDrafts, {
        title: "manual fixture",
        tripId: "trip",
        initialDate: "2026-12-20",
        tripStartDate: null,
        tripEndDate: null,
        embedded: true,
        generation: getAccountGeneration(),
        onSaved: vi.fn(),
        onClose: vi.fn(),
        renderDraft: ({ draftSlot, initialDate }) => {
          ready.set(draftSlot!, initialDate);
          return null;
        },
      }),
    );
  };
  render();
  const [first] = ready.keys();
  first.addSuggestions!([{
    object: {
      ref: "second-booking",
      fields: { startDate: "2026-12-21", endDate: "2026-12-23" },
      sourceIds: ["fixture"],
      uncertainFields: [],
      observations: [],
    },
    originals: [],
  }]);
  render();
  expect([...ready.values()]).toEqual(["2026-12-20", null]);
});
