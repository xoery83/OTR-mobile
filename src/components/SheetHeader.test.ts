import { createElement, type ReactNode } from "react";
import { createRequire } from "node:module";
import { expect, it, vi } from "vitest";

import { SheetHeader } from "./SheetHeader";

const ui = vi.hoisted(() => ({ fontScale: 1, header: null as any }));

const { renderToStaticMarkup } = createRequire(import.meta.url)("react-dom/server") as {
  renderToStaticMarkup(element: ReactNode): string;
};

vi.mock("react-native", async () => {
  const { createElement } = await import("react");
  return {
    Pressable: ({
      accessibilityState,
      style,
      ...props
    }: {
      accessibilityState?: { disabled?: boolean };
      style?: Record<string, unknown> | (Record<string, unknown> | false)[];
    }) =>
      createElement("button", {
        ...props,
        "aria-disabled": accessibilityState?.disabled,
        style: Array.isArray(style) ? Object.assign({}, ...style.filter(Boolean)) : style,
      }),
    StyleSheet: { create: (styles: unknown) => styles },
    useColorScheme: () => "light",
    Text: ({ style, ...props }: any) =>
      createElement("span", {
        ...props,
        style: Array.isArray(style) ? Object.assign({}, ...style.filter(Boolean)) : style,
      }),
    View: ({
      style,
      ...props
    }: {
      style?: Record<string, unknown> | (Record<string, unknown> | false)[];
      [key: string]: any;
    }) => {
      if (props.onTouchStart) ui.header = props;
      return createElement("div", {
        ...props,
        style: Array.isArray(style) ? Object.assign({}, ...style.filter(Boolean)) : style,
      });
    },
    useWindowDimensions: () => ({ fontScale: ui.fontScale }),
  };
});
vi.mock("react-native-safe-area-context", () => ({ SafeAreaView: "div" }));
vi.mock("@/components/AppIcon", () => ({ AppIcon: "span" }));

it("renders one dismissal action unless a distinct right action is provided", () => {
  const close = renderToStaticMarkup(
    createElement(SheetHeader, { title: "Category", onLeft: () => undefined }),
  );
  expect(close.match(/<button/g)).toHaveLength(1);
  expect(close).not.toContain("Done");
  const apply = renderToStaticMarkup(
    createElement(SheetHeader, {
      title: "Filter Expenses",
      leftLabel: "Cancel",
      onLeft: () => undefined,
      rightLabel: "Apply",
      onRight: () => undefined,
    }),
  );
  expect(apply.match(/<button/g)).toHaveLength(2);
  expect(apply).toContain("Apply");
});

it("keeps ordinary titles centered, semibold and on one line", () => {
  const html = renderToStaticMarkup(
    createElement(SheetHeader, {
      title: "A very long category title for a narrow sheet",
      leftLabel: "Cancel",
      onLeft: () => undefined,
      rightLabel: "Confirm",
      onRight: () => undefined,
    }),
  );
  expect(html).toMatch(/font-size:17px;font-weight:600;text-align:center/);
  expect(html).toContain('numberOfLines="1"');
  expect(html).toContain("Confirm");
});

it("keeps disabled actions in place with the same text style", () => {
  const html = renderToStaticMarkup(
    createElement(SheetHeader, {
      title: "Filter Expenses",
      leftLabel: "Cancel",
      onLeft: () => undefined,
      rightLabel: "Apply",
      onRight: () => undefined,
      rightDisabled: true,
    }),
  );
  expect(html.match(/<button/g)).toHaveLength(2);
  expect(html).toMatch(/aria-disabled="true"/);
  expect(html).toMatch(/opacity:0\.45/);
  expect(html).toMatch(/font-size:16px;font-weight:600/);
});

it("gives large accessibility text a readable two-line title", () => {
  ui.fontScale = 2.1;
  try {
    const html = renderToStaticMarkup(
      createElement(SheetHeader, {
        title: "Choose currency",
        onLeft: () => undefined,
      }),
    );
    expect(html).toMatch(/font-size:18px;font-weight:600;text-align:center/);
    expect(html).toContain('numberOfLines="2"');
    expect(html.match(/<button/g)).toHaveLength(1);
  } finally {
    ui.fontScale = 1;
  }
});

it("uses undecorated actions with adequate targets and equal title flanks", () => {
  const html = renderToStaticMarkup(
    createElement(SheetHeader, {
      title: "Filters",
      leftLabel: "Back",
      onLeft: () => undefined,
      rightLabel: "Applying…",
      onRight: () => undefined,
    }),
  );
  const actions = html.match(/<button[^>]*>/g)!;
  expect(actions).toHaveLength(2);
  for (const action of actions) {
    expect(action).toContain("min-height:44px");
    expect(action).toContain("min-width:72px");
    expect(action).not.toMatch(/background|border|shadow/);
  }
  expect(html.match(/width:112px/g)).toHaveLength(2);
});

it("keeps the left action enabled by default", () => {
  const html = renderToStaticMarkup(
    createElement(SheetHeader, { title: "Header", onLeft: () => undefined }),
  );
  expect(html.match(/<button[^>]*>/g)).toHaveLength(1);
  expect(html).toContain('aria-disabled="false"');
  expect(html).not.toContain('disabled=""');
});
it("disables the canonical left action without disabling the right", () => {
  const html = renderToStaticMarkup(
    createElement(SheetHeader, {
      title: "Header",
      onLeft: () => undefined,
      leftDisabled: true,
      onRight: () => undefined,
    }),
  );
  const actions = html.match(/<button[^>]*>/g)!;
  expect(actions[0]).toContain('aria-disabled="true"');
  expect(actions[0]).toContain('disabled=""');
  expect(actions[1]).toContain('aria-disabled="false"');
  expect(actions[1]).not.toContain('disabled=""');
});

it.each([false, true])(
  "honors leftDisabled=%s for the header dismissal gesture",
  (leftDisabled) => {
    const onLeft = vi.fn();
    renderToStaticMarkup(
      createElement(SheetHeader, { title: "Header", onLeft, leftDisabled }),
    );
    const start = () => ui.header.onTouchStart({ nativeEvent: { pageX: 10, pageY: 10, touches: [{}] } });
    start();
    ui.header.onTouchEnd({ nativeEvent: { pageX: 12, pageY: 100 } });
    expect(onLeft).not.toHaveBeenCalled();
    start();
    ui.header.onTouchEnd({ nativeEvent: { pageX: 14, pageY: 145 } });
    expect(onLeft).toHaveBeenCalledTimes(leftDisabled ? 0 : 1);
  },
);

it("uses a neutral close action, grabber and equal flanks for lightweight sheets", () => {
  const html = renderToStaticMarkup(
    createElement(SheetHeader, {
      title: "Add to this trip",
      category: "action",
      onLeft: () => undefined,
      safeTop: false,
    }),
  );
  expect(html.match(/<button/g)).toHaveLength(1);
  expect(html).toContain('accessibilityLabel="Close"');
  expect(html).not.toContain("Cancel");
  expect(html.match(/width:80px/g)).toHaveLength(2);
  expect(html).toContain("width:36px;height:5px");
  expect(html).toContain("padding-horizontal:20px");
});

it("defaults editing sheets to Cancel and keeps submission text only", () => {
  const html = renderToStaticMarkup(
    createElement(SheetHeader, {
      title: "Create Trip",
      category: "form",
      onLeft: () => undefined,
      rightLabel: "Create",
      onRight: () => undefined,
    }),
  );
  expect(html).toContain("Cancel");
  expect(html).toContain("Create");
  expect(html.match(/<button/g)).toHaveLength(2);
  for (const action of html.match(/<button[^>]*>/g)!)
    expect(action).not.toMatch(/background|border|shadow/);
});

it.each(["action", "composer"] as const)(
  "keeps %s close on the right at accessibility text sizes",
  (category) => {
    ui.fontScale = 2.1;
    try {
      const html = renderToStaticMarkup(
        createElement(SheetHeader, {
          title: "Import Travel Plans",
          category,
          onLeft: () => undefined,
        }),
      );
      expect(html.match(/<button/g)).toHaveLength(1);
      expect(html).toContain("justify-content:flex-end");
    } finally {
      ui.fontScale = 1;
    }
  },
);


it("retains the contextual identity and shared close in a large-text action sheet", () => {
  const previous = ui.fontScale;
  ui.fontScale = 2.5;
  try {
    const html = renderToStaticMarkup(createElement(SheetHeader, {
      title: "Fallback title",
      titleContent: createElement("span", null, "Person and status"),
      category: "action",
      onLeft: () => undefined,
      leftDisabled: true,
    }));
    expect(html).toContain("Person and status");
    expect(html).not.toContain("Fallback title");
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).toContain('aria-disabled="true"');
  } finally {
    ui.fontScale = previous;
  }
});
