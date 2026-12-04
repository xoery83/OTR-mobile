import { createElement, type ReactNode } from "react";
import { createRequire } from "node:module";
import { beforeEach, expect, it, vi } from "vitest";
import { DirectParticipantsEditor } from "./DirectParticipantsEditor";
import type { Participation } from "./participantPickerHandoff";

const ui = vi.hoisted(() => ({
  refs: [] as { current: unknown }[],
  values: [] as unknown[],
  refCursor: 0,
  stateCursor: 0,
  effects: [] as (() => unknown)[],
  generation: 1,
  intent: true,
  header: null as null | { onLeft(): void; onRight(): void },
  select: null as null | ((draft: Participation) => void),
}));
vi.mock("react", async original => ({
  ...(await original<typeof import("react")>()),
  useContext: () => () => ui.intent,
  useRef: (value: unknown) => ui.refs[ui.refCursor++] ??= { current: value },
  useState: (initial: unknown) => {
    const slot = ui.stateCursor++;
    if (!(slot in ui.values)) ui.values[slot] = typeof initial === "function" ? initial() : initial;
    return [ui.values[slot], (value: unknown) => { ui.values[slot] = value; }];
  },
  useLayoutEffect: (effect: () => unknown) => { ui.effects.push(effect); },
  useCallback: (fn: unknown) => fn,
}));
vi.mock("@/components/SheetScrollView", () => ({ SheetScrollView: (p: any) => p.children }));
vi.mock("@/data/auth/accountGeneration", () => ({ getAccountGeneration: () => ui.generation }));
vi.mock("@/ui/controls", () => ({ UiText: (p: any) => p.children }));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: () => "en" }));
vi.mock("./ManualEditorHeader", () => ({
  HostedManualEditorIntent: null,
  ManualEditorHeader: (p: any) => { ui.header = p; return null; },
}));
vi.mock("./ManualEditorPresentation", () => ({ ManualEditorPresentation: (p: any) => p.children }));
vi.mock("./PlanParticipantsField", () => ({
  PlanParticipantsPicker: (p: any) => {
    ui.select = p.onDone;
    return p.children({ label: "Done", disabled: p.disabled, onPress: () => {} }, null);
  },
}));
const { renderToStaticMarkup } = createRequire(import.meta.url)("react-dom/server") as {
  renderToStaticMarkup(node: ReactNode): string;
};
const everyone: Participation = { mode: "WHOLE_GROUP", people: [], selfPersonId: null };
const selected: Participation = { mode: "SELECTED_MEMBERS", people: ["one"], selfPersonId: null };
const save = vi.fn().mockResolvedValue({ itemId: "item" });
const onClose = vi.fn();
const onSaved = vi.fn();

function render() {
  ui.refCursor = 0;
  ui.stateCursor = 0;
  ui.effects = [];
  renderToStaticMarkup(createElement(DirectParticipantsEditor, {
    selection: { value: everyone, options: [] }, save, onClose, onSaved,
  }));
  for (const effect of ui.effects) effect();
}
beforeEach(() => {
  ui.refs = [];
  ui.values = [];
  ui.generation = 1;
  ui.intent = true;
  save.mockReset().mockResolvedValue({ itemId: "item" });
  onClose.mockClear();
  onSaved.mockClear();
});

it("cancel and unchanged Done close without creating an operation", () => {
  render();
  ui.header!.onLeft();
  ui.select!(everyone);
  expect(onClose).toHaveBeenCalledTimes(2);
  expect(save).not.toHaveBeenCalled();
});
it("Done saves once and discards a result after account generation changes", async () => {
  let finish!: (value: { itemId: string }) => void;
  save.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  render();
  ui.select!(selected);
  ui.select!(selected);
  ui.header!.onLeft();
  expect(save).toHaveBeenCalledOnce();
  expect(save).toHaveBeenCalledWith(selected, expect.any(Function));
  expect(onClose).not.toHaveBeenCalled();
  ui.generation++;
  finish({ itemId: "item" });
  await Promise.resolve();
  expect(onSaved).not.toHaveBeenCalled();
});
it("successful Done returns only the saved item", async () => {
  render();
  ui.select!(selected);
  await Promise.resolve();
  expect(onSaved).toHaveBeenCalledExactlyOnceWith("item");
});
