import { type ReactNode } from "react";
import { createRequire } from "node:module";
import { expect, it, vi } from "vitest";

import { SheetActionOverlay } from "./SheetActionOverlay";

const host = vi.hoisted(() => vi.fn());
const { renderToStaticMarkup } = createRequire(import.meta.url)("react-dom/server") as {
  renderToStaticMarkup(element: ReactNode): string;
};

vi.mock("react-native", () => ({
  Modal: ({ children }: { children: ReactNode }) => children,
  useWindowDimensions: () => ({ height: 800 }),
}));
vi.mock("react-native-safe-area-context", () => ({ SafeAreaProvider: "div" }));
vi.mock("./SheetHeader", () => ({ SheetHeader: "div", sheetIndicatorHeight: 22 }));
vi.mock("./SheetScrollView", () => ({ SheetScrollView: "div" }));
vi.mock("./SheetHost", () => ({
  SheetHost: (props: unknown) => {
    host(props);
    return null;
  },
}));

it.each([
  { fitContent: true, busy: false, compact: false, headerHeight: 22 },
  { fitContent: true, busy: true, compact: false, headerHeight: 0 },
  { fitContent: false, busy: false, compact: true, headerHeight: 0 },
  { fitContent: false, busy: false, compact: false, headerHeight: 0 },
])("uses the host drag target for a dismissible fitted action sheet ($headerHeight pt)", ({
  fitContent, busy, compact, headerHeight,
}) => {
  renderToStaticMarkup(
    <SheetActionOverlay title="Actions" fitContent={fitContent} compact={compact} busy={busy} onClose={vi.fn()}>
      {null}
    </SheetActionOverlay>,
  );
  expect(host).toHaveBeenLastCalledWith(expect.objectContaining({ headerHeight }));
  expect(host.mock.lastCall?.[0].confirmClose()).toBe(!busy);
});
