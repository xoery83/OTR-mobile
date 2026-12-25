import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { lightPalette } from "@/ui/palette";
import { TripCoverVisual } from "./TripCoverVisual";

const state = vi.hoisted(() => ({
  failed: null as unknown,
  loaded: null as unknown,
  cursor: 0,
  personal: false,
  settled: true,
  photo: null as any,
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useMemo: (fn: () => unknown) => fn(),
  useEffect: (effect: () => void) => effect(),
  useState: () => {
    const key = state.cursor++ === 0 ? "failed" : "loaded";
    return [state[key], (source: unknown) => { state[key] = source; }];
  },
}));
vi.mock("./useTripCoverPhoto", () => ({
  useTripCoverPhoto: () => ({ requested: state.personal, settled: state.settled, photo: state.photo }),
}));
vi.mock("react-native", () => ({
  Image: "Image",
  View: "View",
  StyleSheet: {
    absoluteFill: {},
    create: (styles: unknown) => styles,
  },
}));
vi.mock("@/components/AppIcon", () => ({ AppIcon: "AppIcon" }));
vi.mock("@/ui/theme", () => ({
  useUiTheme: () => lightPalette,
  useThemedStyles: (create: (colors: typeof lightPalette) => unknown) =>
    create(lightPalette),
}));
type Node = ReactElement<{ children?: ReactNode; onError?(): void; onLoad?(): void; source?: unknown }>;
function descendants(node: ReactNode): Node[] {
  if (!isValidElement(node)) return [];
  const element = node as Node;
  return [element, ...Children.toArray(element.props.children).flatMap(descendants)];
}
function renderCover(props: Parameters<typeof TripCoverVisual>[0]) {
  state.cursor = 0;
  return TripCoverVisual(props);
}
beforeEach(() => {
  state.failed = null;
  state.loaded = null;
  state.personal = false;
  state.settled = true;
  state.photo = null;
});
it("retains overlay content after image failure and allows another selected cover to render", () => {
  const props = { source: 1, style: {}, children: "trip-title" };
  const image = descendants(renderCover(props)).find(
    (node) => node.type === "Image",
  )!;
  image.props.onError!();
  const fallback = descendants(renderCover(props));
  expect(fallback.some((node) => node.type === "Image")).toBe(false);
  expect(fallback.some((node) => node.type === "AppIcon")).toBe(true);
  expect(fallback.some((node) => node.props.children === "trip-title")).toBe(true);
  expect(
    descendants(renderCover({ ...props, source: 2 })).some(
      (node) => node.type === "Image",
    ),
  ).toBe(true);
});

it("keeps the frozen wide iceberg uncropped while other registered covers retain cover fit", () => {
  const image = (assetId: "owner-photo-593487a64e45" | "city") =>
    descendants(renderCover({ source: 2, assetId, style: {} })).find(
      (node) => node.type === "Image",
    )!;
  expect(
    (image("owner-photo-593487a64e45").props as { resizeMode?: string }).resizeMode,
  ).toBe("contain");
  expect((image("city").props as { resizeMode?: string }).resizeMode).toBe("cover");
});

it("renders a legitimate retained photo and never substitutes AUTO for an unavailable personal selection", () => {
  state.personal = true;
  expect(
    descendants(renderCover({ source: 2, style: {} })).some(
      (n) => n.type === "Image",
    ),
  ).toBe(false);
  state.photo = { localUri: "file://retained/photo" };
  const image = descendants(renderCover({ source: 2, style: {} })).find(
    (n) => n.type === "Image",
  )!;
  expect((image.props as any).source).toEqual({ uri: "file://retained/photo" });
});

it("treats a personal file lookup as unfinished until the native image loads or the file is known missing", () => {
  const onReady = vi.fn();
  state.personal = true;
  state.settled = false;
  const props = { source: 2, hidden: true, style: {}, onReady };
  const loading = descendants(renderCover(props));
  expect(loading.some(node => node.type === "AppIcon")).toBe(true);
  expect(onReady).not.toHaveBeenCalled();
  state.settled = true;
  state.photo = { localUri: "file://retained/photo" };
  const image = descendants(renderCover(props)).find(node => node.type === "Image")!;
  expect(onReady).not.toHaveBeenCalled();
  image.props.onLoad?.();
  expect(onReady).toHaveBeenCalledOnce();

  onReady.mockClear();
  state.photo = null;
  expect(descendants(renderCover(props)).some(node => node.type === "AppIcon")).toBe(true);
  expect(onReady).toHaveBeenCalledOnce();
});

it("renders the verified URI supplied by Trip Home directly", () => {
  const rawSelection = "photo-00000000-0000-4000-8000-000000000001";
  const props = { source: 2, rawSelection, style: {} };
  const cover = descendants(renderCover({ ...props, personalPhotoUri: "file://retained/hero" }));
  expect(cover.find(node => node.type === "Image")?.props.source).toEqual({ uri: "file://retained/hero" });
  expect(descendants(renderCover({ ...props, personalPhotoUri: null }))
    .some(node => node.type === "Image")).toBe(false);
});

it("replaces a neutral placeholder as soon as its own embedded cover is decoded", () => {
  const props = { source: 2, style: {} };
  const ready = descendants(renderCover(props));
  expect(ready.some(node => node.type === "AppIcon")).toBe(true);
  ready.find(node => node.type === "Image")!.props.onLoad?.();
  expect(descendants(renderCover(props)).some(node => node.type === "AppIcon")).toBe(false);
});
