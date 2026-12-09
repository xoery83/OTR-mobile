import { beforeEach, expect, it, vi } from "vitest";
import { SheetRouteLayout } from "./SheetRouteLayout";
import type { ComponentProps, ReactElement } from "react";
import type { SheetHost } from "./SheetHost";

const navigation = vi.hoisted(() => ({
  getState: vi.fn<() => { key: string; index: number; routes: { key: string }[] }>(),
  dispatch: vi.fn(),
  requestClose: vi.fn(),
  preventRemove: vi.fn(),
  fullEditor: false,
}));

vi.mock("expo-router", () => ({ Stack: "Stack", router: {}, useNavigation: () => navigation }));
vi.mock("expo-router/react-navigation", () => ({
  useRoute: () => ({ key: "sheet" }),
  usePreventRemove: navigation.preventRemove,
}));
vi.mock("react", async (original) => ({
  ...await original<typeof import("react")>(),
  useCallback: (callback: unknown) => callback,
  useRef: (current: unknown) => ({ current }),
  useState: (value: unknown) => [value === false ? navigation.fullEditor : value, vi.fn()],
}));
vi.mock("./SheetHost", () => ({
  SheetHost: "SheetHost",
  useSheetMotion: () => ({ requestClose: navigation.requestClose }),
}));
vi.mock("@/ui/theme", () => ({ useUiTheme: () => ({ surface: "surface" }) }));

const initial = { key: "root", index: 1, routes: [{ key: "day" }, { key: "sheet" }] };
const returned = { key: "root", index: 0, routes: [{ key: "day" }] };

beforeEach(() => {
  navigation.getState.mockReset().mockReturnValue(initial);
  navigation.fullEditor = false;
  navigation.dispatch.mockReset();
  navigation.requestClose.mockReset();
  navigation.preventRemove.mockReset();
});

it("registers cancellation after pop and before the owner’s queued reload", async () => {
  const calls: string[] = [];
  navigation.dispatch.mockImplementation(() => {
    navigation.getState.mockReturnValue(returned);
    queueMicrotask(() => calls.push("reload"));
  });
  const panel = SheetRouteLayout({ onDismiss: () => { calls.push("cancel"); } });
  const host = panel.props.children as ReactElement<ComponentProps<typeof SheetHost>>;
  expect(host.props.onClose()).toBe(true);
  await Promise.resolve();
  expect(calls).toEqual(["cancel", "reload"]);
});

it("pops before applying a selected action and skips cancellation", () => {
  const calls: string[] = [];
  navigation.dispatch.mockImplementation(() => {
    calls.push("focus");
    navigation.getState.mockReturnValue(returned);
  });
  const panel = SheetRouteLayout({ onDismiss: () => { calls.push("cancel"); } });
  const host = panel.props.children as ReactElement<ComponentProps<typeof SheetHost>>;
  expect(host.props.onClose(() => { calls.push("select"); })).toBe(true);
  expect(calls).toEqual(["focus", "select"]);
});

it("declines dismissal and its action when another root route covers the sheet", () => {
  navigation.getState.mockReturnValueOnce({
    key: "root", index: 2, routes: [{ key: "day" }, { key: "sheet" }, { key: "overlay" }],
  });
  navigation.dispatch.mockClear();
  const onDismiss = vi.fn();
  const action = vi.fn();
  const panel = SheetRouteLayout({ onDismiss });
  const host = panel.props.children as ReactElement<ComponentProps<typeof SheetHost>>;
  expect(host.props.onClose(action)).toBe(false);
  expect(navigation.dispatch).not.toHaveBeenCalled();
  expect(onDismiss).not.toHaveBeenCalled();
  expect(action).not.toHaveBeenCalled();
});

it("keeps the sheet and discards its action when the navigator refuses the pop", () => {
  const action = vi.fn();
  const onDismiss = vi.fn();
  const panel = SheetRouteLayout({ onDismiss });
  const host = panel.props.children as ReactElement<ComponentProps<typeof SheetHost>>;
  expect(host.props.onClose(action)).toBe(false);
  expect(host.props.onClose()).toBe(false);
  expect(onDismiss).not.toHaveBeenCalled();
  expect(navigation.dispatch).toHaveBeenCalledWith({ type: "GO_BACK", target: "root", source: "sheet" });
  expect(action).not.toHaveBeenCalled();
});

it("refuses a selection when no originating root can be restored", () => {
  navigation.getState.mockReturnValue({ key: "root", index: 0, routes: [{ key: "sheet" }] });
  const action = vi.fn();
  const panel = SheetRouteLayout({});
  const host = panel.props.children as ReactElement<ComponentProps<typeof SheetHost>>;
  expect(host.props.onClose(action)).toBe(false);
  expect(navigation.dispatch).not.toHaveBeenCalled();
  expect(action).not.toHaveBeenCalled();
});

it("sends the native root Back through the host and only replays the guarded approved pop", () => {
  const onDismiss = vi.fn();
  const confirmClose = vi.fn(() => false);
  const panel = SheetRouteLayout({ guardNativeBack: true, confirmClose, onDismiss });
  const host = panel.props.children as ReactElement<ComponentProps<typeof SheetHost>>;
  type NativeBackElement = ReactElement<{ approvedRemoval: { current: boolean } },
    (props: { approvedRemoval: { current: boolean } }) => null>;
  const guard = (host.props.children as NativeBackElement[])[0];
  guard.type(guard.props);
  expect(navigation.preventRemove.mock.lastCall?.[0]).toBe(true);
  const prevent = navigation.preventRemove.mock.lastCall?.[1];
  const action = { type: "GO_BACK", source: "sheet", target: "root" };
  prevent({ data: { action } });
  expect(navigation.requestClose).toHaveBeenCalledTimes(1);
  expect(navigation.dispatch).not.toHaveBeenCalled();
  expect(host.props.confirmClose()).toBe(false);
  expect(onDismiss).not.toHaveBeenCalled();
  navigation.dispatch.mockImplementationOnce(action => prevent({ data: { action } }))
    .mockImplementationOnce(() => navigation.getState.mockReturnValue(returned));
  expect(host.props.onClose()).toBe(true);
  expect(onDismiss).toHaveBeenCalledTimes(1);
});


it("passes the editor dismissal policy to the shared sheet host", () => {
  const panel = SheetRouteLayout({ dismissOnBackdrop: false, dismissFromBody: false });
  const host = panel.props.children as ReactElement<ComponentProps<typeof SheetHost>>;
  expect(host.props).toMatchObject({ dismissOnBackdrop: false, dismissFromBody: false });
});

it("keeps a fit-to-content chooser compact and lets the full editor own keyboard insets", () => {
  const hostProps = () => (SheetRouteLayout({ fitToContent: true }).props.children as ReactElement<ComponentProps<typeof SheetHost>>).props;
  expect(hostProps()).toMatchObject({ height: { mode: "content", fitToContent: true }, keyboardAvoidingEnabled: true });
  navigation.fullEditor = true;
  expect(hostProps()).toMatchObject({ height: { mode: "immersive" }, keyboardAvoidingEnabled: false });
});

it("passes the sign-in sheet's keyboard-gap fill without disabling keyboard avoidance", () => {
  const panel = SheetRouteLayout({ fillKeyboardGap: true });
  const host = panel.props.children as ReactElement<ComponentProps<typeof SheetHost>>;
  expect(host.props).toMatchObject({ fillKeyboardGap: true, keyboardAvoidingEnabled: true });
});

it("lets an immersive text route own its keyboard insets", () => {
  const panel = SheetRouteLayout({ immersive: true, nativeKeyboardInsets: true, dismissFromBody: false });
  const host = panel.props.children as ReactElement<ComponentProps<typeof SheetHost>>;
  expect(host.props.height).toEqual({ mode: "immersive" });
  expect(host.props.keyboardAvoidingEnabled).toBe(false);
  expect(host.props.dismissFromBody).toBe(false);
});
