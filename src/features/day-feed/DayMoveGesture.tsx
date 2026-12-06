import { useCallback, useLayoutEffect, useMemo, useRef } from "react";
import { useLongPressGesture } from "react-native-gesture-handler";
import type { PrepareDayMove } from "./P1Row";

type MovePoint = { x: number; y: number };

type MoveHandlers = {
  start(id: string, point: MovePoint): void;
  change(point: MovePoint): void;
  release(point: MovePoint): void;
  cancel(): void;
};

export function useDayMoveGesture(handlers: MoveHandlers, enabled: boolean) {
  const current = useRef(handlers);
  const candidate = useRef<{ id: string; point: MovePoint; onPickup?: () => void } | null>(null);
  const held = useRef<MovePoint | null>(null);
  useLayoutEffect(() => {
    current.current = handlers;
  }, [handlers]);
  useLayoutEffect(() => () => {
    candidate.current = null;
    if (held.current) {
      held.current = null;
      current.current.cancel();
    }
  }, [enabled]);
  const prepare = useCallback<PrepareDayMove>((id, point, onPickup) => {
    if (!held.current) candidate.current = { id, point, onPickup };
  }, []);
  // The viewport owns the whole gesture because the source row can be recycled.
  const config = useMemo<Parameters<typeof useLongPressGesture>[0]>(() => ({
    enabled,
    minDuration: 450,
    numberOfPointers: 1,
    shouldCancelWhenOutside: false,
    runOnJS: true,
    onActivate: ({ absoluteX, absoluteY }) => {
      const target = candidate.current;
      candidate.current = null;
      if (!target || Math.hypot(target.point.x - absoluteX, target.point.y - absoluteY) > 24)
        return;
      const point = { x: absoluteX, y: absoluteY };
      held.current = point;
      target.onPickup?.();
      current.current.start(target.id, point);
    },
    onTouchesMove: ({ changedTouches, numberOfTouches }) => {
      if (!held.current) return;
      if (numberOfTouches !== 1) {
        held.current = null;
        current.current.cancel();
        return;
      }
      const touch = changedTouches[0];
      if (!touch) return;
      const point = { x: touch.absoluteX, y: touch.absoluteY };
      held.current = point;
      current.current.change(point);
    },
    onDeactivate: ({ canceled }) => {
      const point = held.current;
      held.current = null;
      if (!point) return;
      if (canceled) current.current.cancel();
      else current.current.release(point);
    },
    onFinalize: () => { candidate.current = null; },
  }), [enabled]);
  return { gesture: useLongPressGesture(config), prepare };
}
