import type { ReactElement, ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { UiButton, UiText } from "@/ui/controls";
import { ImmersiveSectionCard, ImmersiveSectionRow } from "./ImmersiveSectionCard";
import { LocalItemImportOriginals } from "./LocalItemImportOriginals";

const harness = vi.hoisted(() => ({
  hooks: [] as unknown[],
  cursor: 0,
  focus: [] as (() => () => void)[],
  list: vi.fn(),
  metadata: vi.fn(),
  actions: vi.fn(),
  push: vi.fn(),
  original: vi.fn(),
  preview: vi.fn(),
  generation: 3,
}));

vi.mock("react", async (load) => ({
  ...(await load<typeof import("react")>()),
  useCallback: (callback: unknown) => callback,
  useRef(initial: unknown) {
    const index = harness.cursor++;
    return (harness.hooks[index] ??= { current: initial });
  },
  useState(initial: unknown) {
    const index = harness.cursor++;
    if (!(index in harness.hooks)) harness.hooks[index] = initial;
    return [
      harness.hooks[index],
      (next: unknown) => {
        harness.hooks[index] =
          typeof next === "function" ? next(harness.hooks[index]) : next;
      },
    ];
  },
}));
vi.mock("@/components/SheetActionOverlay", () => ({ SheetActionOverlay: () => null }));
vi.mock("./ImmersiveSectionCard", () => ({ ImmersiveSectionCard: () => null, ImmersiveSectionRow: () => null }));
vi.mock("expo-router", () => ({
  router: { push: harness.push },
  useFocusEffect: (callback: () => () => void) => { harness.focus.push(callback); },
}));
vi.mock("@/ui/controls", () => ({
  UiButton: () => null,
  UiSection: () => null,
  UiText: () => null,
}));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: () => "en" }));
vi.mock("@/data/auth/accountGeneration", () => ({
  getAccountGeneration: () => harness.generation,
}));
vi.mock("@/data/operations/localItemImportOriginals", () => ({
  localItemImportOriginals: async () => ({ list: harness.list, metadata: harness.metadata, documentActions: harness.actions, original: harness.original }),
}));
vi.mock("@/native/importOriginalPreview", () => ({
  isImportOriginalPreviewAvailable: () => true,
  previewImportOriginal: harness.preview,
}));

const document = {
  id: "synthetic-original",
  title: "Example PDF",
  originalFilename: "example.pdf",
  mediaType: "application/pdf",
  byteCount: 1024,
};
type Node = ReactElement<{ children?: ReactNode; accessibilityRole?: string; onPress?: () => void }>;
const wrapper = LocalItemImportOriginals({ tripId: "trip", itemId: "item", generation: 3 });
function nodes(value: unknown): Node[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (!value || typeof value !== "object" || !("props" in value)) return [];
  const element = value as Node;
  return [element, ...nodes(element.props.children)];
}
function render(section?: Parameters<typeof LocalItemImportOriginals>[0]["section"]) {
  harness.cursor = 0;
  harness.focus = [];
  const ItemOriginals = wrapper.type as (props: typeof wrapper.props) => ReactNode;
  return nodes(ItemOriginals({ ...wrapper.props, section }));
}
const attachment = () => render().find(({ type }) => type === UiButton);
const alert = () => render().find(({ type, props }) => type === UiText && props.accessibilityRole === "alert");

beforeEach(async () => {
  harness.hooks = [];
  harness.generation = 3;
  harness.list.mockReset().mockResolvedValue([document]);
  harness.original.mockReset().mockResolvedValue({ document, bytes: new Uint8Array([1]) });
  harness.preview.mockReset().mockResolvedValue(undefined);
  render();
  expect(harness.focus).toHaveLength(2);
  harness.focus.forEach(effect => effect());
  await vi.waitFor(() => expect(attachment()).toBeDefined());
});

it("lets the user retry a verified attachment after a transient native preview failure", async () => {
  harness.preview.mockRejectedValueOnce(Error("PRESENTATION_BUSY"));
  attachment()?.props.onPress?.();

  await vi.waitFor(() => expect(alert()).toBeDefined());
  const retry = attachment();
  expect(retry).toBeDefined();
  retry?.props.onPress?.();

  await vi.waitFor(() => expect(harness.preview).toHaveBeenCalledTimes(2));
  expect(harness.original.mock.calls).toEqual([[document.id], [document.id]]);
  expect(alert()).toBeUndefined();
});

it("removes the row when its scoped original is no longer available", async () => {
  harness.original.mockResolvedValueOnce(null);
  attachment()?.props.onPress?.();

  await vi.waitFor(() => expect(alert()).toBeDefined());
  expect(attachment()).toBeUndefined();
  expect(harness.preview).not.toHaveBeenCalled();
});


it("keeps the accepted attachment visible and routes to its existing recovery page when bytes disappear", async () => {
  harness.hooks = [];
  harness.metadata.mockResolvedValue([{ ...document, localAvailable: true }]);
  harness.actions.mockResolvedValue(null);
  harness.original.mockResolvedValue(null);
  const section = { onAdd: vi.fn() };
  const rows = () => render(section).filter(node => node.type === ImmersiveSectionRow);
  rows();
  harness.focus.forEach(effect => effect());
  await vi.waitFor(() => expect(rows()).toHaveLength(2));
  rows()[0].props.onPress?.();
  await vi.waitFor(() => expect(render(section).find(node => node.props.accessibilityRole === "alert")).toBeDefined());
  expect(rows()).toHaveLength(2);
  expect(render(section).find(node => node.type === ImmersiveSectionCard)?.props).toHaveProperty("manage", undefined);
  rows()[0].props.onPress?.();
  expect(harness.push).toHaveBeenCalledWith({ pathname: "/document-detail", params: {
    origin: "CORE", tripId: "trip", documentId: document.id,
  } });
  expect(harness.preview).not.toHaveBeenCalled();
});

it("keeps the existing attachment mounted while a background read is in flight", async () => {
  harness.hooks = [];
  const oldRead = [{ ...document, localAvailable: true }];
  harness.metadata.mockResolvedValue(oldRead);
  harness.actions.mockResolvedValue(null);
  const section = { onAdd: vi.fn() };
  const rows = () => render(section).filter(node => node.type === ImmersiveSectionRow);
  rows();
  const [focus, refresh] = harness.focus;
  const stop = focus();
  const cancelRead = refresh();
  await vi.waitFor(() => expect(rows()).toHaveLength(2));
  const next = Promise.withResolvers<typeof oldRead>();
  harness.metadata.mockReturnValue(next.promise);
  cancelRead();
  const cancelNext = harness.focus[1]();
  expect(rows()).toHaveLength(2);
  next.resolve([]);
  await vi.waitFor(() => expect(rows()).toHaveLength(1));
  cancelNext();
  stop();
});

it("invalidates an in-flight preview when the attachment read revision changes", async () => {
  const pending = Promise.withResolvers<{ document: typeof document; bytes: Uint8Array }>();
  harness.original.mockReturnValueOnce(pending.promise);
  attachment()?.props.onPress?.();
  await vi.waitFor(() => expect(harness.original).toHaveBeenCalledWith(document.id));

  const refreshed = harness.focus[1]();
  pending.resolve({ document, bytes: new Uint8Array([1]) });
  await vi.waitFor(() => expect(harness.list).toHaveBeenCalledTimes(2));
  expect(harness.preview).not.toHaveBeenCalled();
  expect(attachment()).toBeDefined();
  refreshed();
});

it("loads a newly retained attachment when the detail regains focus after the picker", async () => {
  harness.hooks = [];
  harness.metadata.mockReset().mockResolvedValueOnce([]).mockResolvedValue([
    { ...document, localAvailable: true },
  ]);
  harness.actions.mockResolvedValue(null);
  const section = {};
  const rows = () => render(section).filter(node => node.type === ImmersiveSectionRow);
  rows();
  const cleanup = harness.focus.map(effect => effect());
  await vi.waitFor(() => expect(harness.metadata).toHaveBeenCalledOnce());
  cleanup.forEach(stop => stop());

  rows();
  // The navigation listeners can be re-registered independently.
  harness.focus.slice().reverse().forEach(effect => effect());
  await vi.waitFor(() => expect(rows()).toHaveLength(1));
  rows()[0].props.onPress?.();
  await vi.waitFor(() => expect(harness.preview).toHaveBeenCalledOnce());
});
