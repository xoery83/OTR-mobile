import type { ReactElement, ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { UiButton, UiText } from "@/ui/controls";
import { LocalItemImportOriginals } from "./LocalItemImportOriginals";

const harness = vi.hoisted(() => ({
  hooks: [] as unknown[],
  cursor: 0,
  focus: undefined as (() => () => void) | undefined,
  list: vi.fn(),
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
vi.mock("expo-router", () => ({
  useFocusEffect: (callback: () => () => void) => { harness.focus = callback; },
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
  localItemImportOriginals: async () => ({ list: harness.list, original: harness.original }),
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
};
type Node = ReactElement<{ children?: ReactNode; accessibilityRole?: string; onPress?: () => void }>;
const wrapper = LocalItemImportOriginals({ tripId: "trip", itemId: "item", generation: 3 });
function nodes(value: unknown): Node[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (!value || typeof value !== "object" || !("props" in value)) return [];
  const element = value as Node;
  return [element, ...nodes(element.props.children)];
}
function render() {
  harness.cursor = 0;
  const ItemOriginals = wrapper.type as (props: typeof wrapper.props) => ReactNode;
  return nodes(ItemOriginals(wrapper.props));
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
  expect(harness.focus).toBeDefined();
  harness.focus?.();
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
