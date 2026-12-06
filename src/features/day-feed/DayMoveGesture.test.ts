import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { PanGestureConfig } from "react-native-gesture-handler";
import { useDayMoveGesture } from "./DayMoveGesture";

const makeGesture = () => {
  const handlers = { start: vi.fn(), change: vi.fn(), release: vi.fn(), cancel: vi.fn() };
  const result: { move?: ReturnType<typeof useDayMoveGesture> } = {};
  renderToStaticMarkup(createElement(function Viewport() {
    result.move = useDayMoveGesture(handlers, true);
    return null;
  }));
  const { gesture, prepare } = result.move!;
  // The Node test setup returns the executable native configuration.
  const config = gesture as unknown as PanGestureConfig;
  return { handlers, config, prepare };
};

it("only picks up a prepared row and releases at its last dragged position", () => {
  const { handlers, config, prepare } = makeGesture();
  const start = { absoluteX: 120, absoluteY: 400 } as Parameters<NonNullable<PanGestureConfig["onActivate"]>>[0];
  const change = { ...start, absoluteY: 470 };
  const pickUp = vi.fn();
  config.onActivate?.(start);
  expect(handlers.start).not.toHaveBeenCalled();
  prepare("target", { x: 120, y: 400 }, pickUp);
  config.onActivate?.(start);
  if (typeof config.onUpdate === "function") config.onUpdate(change);
  expect(handlers.start).toHaveBeenCalledExactlyOnceWith("target", { x: 120, y: 400 });
  expect(handlers.change).toHaveBeenCalledExactlyOnceWith({ x: 120, y: 470 });
  expect(pickUp).toHaveBeenCalledOnce();
  expect(handlers.release).not.toHaveBeenCalled();
  config.onDeactivate?.({ ...change, canceled: false });
  expect(handlers.release).toHaveBeenCalledExactlyOnceWith({ x: 120, y: 470 });
});

it("cancels an interrupted move without forwarding a release", () => {
  const { handlers, config, prepare } = makeGesture();
  const start = { absoluteX: 120, absoluteY: 400 } as Parameters<NonNullable<PanGestureConfig["onActivate"]>>[0];
  prepare("target", { x: 120, y: 400 });
  config.onActivate?.(start);
  config.onDeactivate?.({ ...start, canceled: true });
  expect(handlers.cancel).toHaveBeenCalledOnce();
  expect(handlers.release).not.toHaveBeenCalled();
});
