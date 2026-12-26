import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type ComponentProps,
  type Ref,
} from "react";
import {
  FlatList,
  View,
  type FlatListProps,
  type GestureResponderEvent,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import {
  dayFeedTripHeaderKey,
  dayListWindow,
  indexDayRows,
  previousDayOrigin,
  resolveDayAnchor,
  type DayScrollAnchor,
  type DayWindowRow,
} from "./dayFeedWindow";

export type DayListHandle = {
  scrollBy?(delta: number): boolean;
  jumpToDayHeader(date: string, includeTripHeader?: boolean): boolean;
  restoreAnchor(anchor: DayScrollAnchor): boolean;
  saveAnchor(): DayScrollAnchor | null;
  firstVisibleDayHeader(
    headingLayout: (date: string) => { y: number; height: number } | undefined,
  ): string | undefined;
};
type DayCellProps<T> = ComponentProps<
  NonNullable<FlatListProps<DayWindowRow<T>>["CellRendererComponent"]>
>;

// One flat native list; the existing owning stream/renderer remains the only business pipeline.
export function WindowedDayList<T>({
  rows,
  renderRow,
  listRef,
  scopeKey,
  initialAnchor,
  layoutRevision,
  topInset = 0,
  bottomInset = 0,
  coveredBottom = bottomInset,
  rowSpacing = 0,
  scrollEnabled = true,
  style,
  contentContainerStyle,
  header,
  footer,
  onAnchorChange,
  onVisibleDates,
  onOffsetChange,
  onReadingMotion,
  onReadingStopped,
  onViewportChange,
  onInteraction,
  onMountedRowsChange,
  onJumpResult,
}: {
  rows: readonly DayWindowRow<T>[];
  renderRow(row: DayWindowRow<T>): ReactNode;
  listRef?: Ref<DayListHandle>;
  scopeKey: string;
  initialAnchor?: DayScrollAnchor | null;
  layoutRevision?: string | number;
  topInset?: number;
  bottomInset?: number;
  coveredBottom?: number;
  rowSpacing?: number;
  scrollEnabled?: boolean;
  style?: StyleProp<ViewStyle>;
  contentContainerStyle?: StyleProp<ViewStyle>;
  header?: ReactNode;
  footer?: (date: string, bottomSpace: number) => ReactNode;
  onAnchorChange?(anchor: DayScrollAnchor): void;
  onVisibleDates?(dates: readonly string[]): void;
  onOffsetChange?(offset: number): void;
  onReadingMotion?(delta: number): void;
  onReadingStopped?(): void;
  onViewportChange?(viewport: {
    firstVisibleDate: string;
    lastVisibleDate: string;
    scrollOffset: number;
    originIndex: number;
  }): void;
  onInteraction?(): void;
  onMountedRowsChange?(count: number): void;
  onJumpResult?(result: "REACHED" | "UNMEASURED", date: string): void;
}) {
  const index = indexDayRows(rows);
  const listEpoch = useRef(0);
  const [windowStart, setWindowStart] = useState({
    scopeKey,
    key: "",
    date: "",
    revision: 0,
  });
  const renderedEpoch = windowStart.scopeKey === scopeKey ? windowStart.revision : -1;
  const origin =
    windowStart.scopeKey === scopeKey
      ? (index.keys.get(windowStart.key) ?? index.dates.get(windowStart.date) ?? 0)
      : 0;
  const list = useRef<FlatList<DayWindowRow<T>>>(null);
  const live = useRef({
    rows,
    origin,
    epoch: renderedEpoch,
    scopeKey,
    topInset,
    coveredBottom,
    hasTripHeader: header != null,
    scrollEnabled,
    onAnchorChange,
    onVisibleDates,
    onOffsetChange,
    onReadingMotion,
    onReadingStopped,
    onJumpResult,
    onMountedRowsChange,
    onViewportChange,
  });
  useLayoutEffect(() => {
    if (!scrollEnabled || live.current.scopeKey !== scopeKey)
      statusBarOrigin.current = null;
    live.current = {
      rows,
      origin,
      epoch: renderedEpoch,
      scopeKey,
      topInset,
      coveredBottom,
      hasTripHeader: header != null,
      scrollEnabled,
      onAnchorChange,
      onVisibleDates,
      onOffsetChange,
      onReadingMotion,
      onReadingStopped,
      onJumpResult,
      onMountedRowsChange,
      onViewportChange,
    };
  });
  const mounted = useRef(0);
  const visibleRows = useRef<DayWindowRow<T>[]>([]);
  const cells = useRef(
    new Map<string, { node: View; epoch: number; listEpoch: number; layout?: { y: number; height: number } }>(),
  );
  const cellEpoch = useRef(0);
  const [jumping, setJumping] = useState(false);
  const offset = useRef(0);
  const dragging = useRef(false);
  const readingTouch = useRef<{
    y: number;
    id: string;
    epoch: number;
    pendingDelta: number;
    ended: boolean;
  } | null>(null);
  const lastNativeOffset = useRef(0);
  const nativeReading = useRef(false);
  const nativeLayoutChanged = useRef(false);
  const prepending = useRef(false);
  const followPrependOrigin = useRef<number | null>(null);
  const statusBarOrigin = useRef<number | null>(null);
  const statusBarFrame = useRef<number | null>(null);
  const contentHeight = useRef(0);
  const viewportHeight = useRef(0);
  const saved = useRef<DayScrollAnchor | null>(null);
  const preserveReachedAnchor = useRef(false);
  // UIKit may apply a late visible-content adjustment as the calendar dismisses.
  // Only a newly reached first header may be rechecked, once, before any input.
  const firstHeaderCheck = useRef<{ offset: number; until: number } | null>(null);
  const pending = useRef<{
    anchor: DayScrollAnchor;
    attempts: number;
    epoch: number;
    serial: number;
    confirmed: boolean;
    tripHeader: boolean;
    checkFirstHeader: boolean;
    lastOffset: number | null;
  } | null>(null);
  const deadline = useRef<ReturnType<typeof setTimeout> | null>(null);
  const visibleKeys = useRef(new Set<string>());
  const diagnostic = useRef({ request: 0, count: 0, until: 0, targetKey: "" });
  const trace = useCallback(
    (phase: string, values: Record<string, number | boolean | string> = {}) => {
      const current = diagnostic.current;
      if (
        typeof __DEV__ !== "undefined" &&
        __DEV__ &&
        current.request &&
        current.count < 200 &&
        Date.now() < current.until
      ) {
        current.count++;
        console.info(
          JSON.stringify({
            event: "day_window_diagnostic",
            request: current.request,
            phase,
            ...values,
          }),
        );
      }
    },
    [],
  );
  const traceTouch = (phase: string, event: GestureResponderEvent | undefined) => {
    const native = event?.nativeEvent;
    trace(phase, {
      touches: native?.touches?.length ?? -1,
      identifier: native?.identifier ?? "UNAVAILABLE",
      pageY: native?.pageY ?? "UNAVAILABLE",
      dragging: dragging.current,
      epoch: renderedEpoch,
      currentEpoch: listEpoch.current,
    });
  };
  // FlatList also counts cells behind translucent navigation and the bottom shell.
  // Reuse the mounted cells’ layout in content coordinates, without native reads on scroll.
  const publishViewport = useCallback(() => {
    if (pending.current || !live.current.onViewportChange) return;
    const top = offset.current + live.current.topInset;
    const bottom = offset.current + viewportHeight.current - live.current.coveredBottom;
    let first: string | undefined;
    let last: string | undefined;
    for (const row of visibleRows.current) {
      const cell = cells.current.get(row.key);
      const layout = cell?.layout;
      if (layout && bottom > top) {
        const overlap = Math.min(bottom, layout.y + layout.height) - Math.max(top, layout.y);
        // Ignore a sliver of padding. A short row only needs half its height.
        if (overlap < Math.min(32, layout.height / 2)) continue;
      }
      first ??= row.date;
      last = row.date;
    }
    if (first && last) live.current.onViewportChange({
      firstVisibleDate: first,
      lastVisibleDate: last,
      scrollOffset: offset.current,
      originIndex: live.current.origin,
    });
  }, []);
  useLayoutEffect(() => { publishViewport(); }, [topInset, coveredBottom, publishViewport]);
  const scheduled = useRef<number | null>(null);
  const finish = useCallback(
    (result?: "REACHED" | "UNMEASURED") => {
      const request = pending.current;
      if (request)
        trace("FINISH", { result: result ?? "CANCELLED", attempts: request.attempts });
      pending.current = null;
      if (scheduled.current !== null) cancelAnimationFrame(scheduled.current);
      scheduled.current = null;
      if (deadline.current !== null) clearTimeout(deadline.current);
      deadline.current = null;
      setJumping(false);
      if (request && result) {
        if (result === "REACHED") {
          const anchor = request.tripHeader
            ? { key: dayFeedTripHeaderKey, date: request.anchor.date, within: 0 }
            : request.anchor;
          saved.current = anchor;
          if (request.checkFirstHeader && anchor.key === live.current.rows[0]?.key &&
              live.current.hasTripHeader && !request.tripHeader) {
            firstHeaderCheck.current = { offset: offset.current, until: Date.now() + 700 };
          }
          // Native can clamp a jump while two Day headers fit in the viewport.
          preserveReachedAnchor.current = true;
          live.current.onAnchorChange?.(anchor);
          if (visibleRows.current.length) {
            live.current.onVisibleDates?.([...new Set(visibleRows.current.map(row => row.date))]);
            publishViewport();
          }
        }
        live.current.onJumpResult?.(result, request.anchor.date);
      }
    },
    [trace, publishViewport],
  );
  const resolveRequest = useCallback(() => {
    const request = pending.current;
    if (!request) return null;
    const target = resolveDayAnchor(live.current.rows, request.anchor);
    if (!target) {
      finish("UNMEASURED");
      return null;
    }
    const row = live.current.rows[target.index];
    request.anchor = { key: row.key, date: row.date, within: target.within };
    return { request, target };
  }, [finish]);
  const attempt = useCallback(
    function measureTarget() {
      const resolved = resolveRequest();
      if (!resolved) return;
      const { request, target } = resolved;
      const cell = cells.current.get(request.anchor.key);
      const viewport = list.current?.getNativeScrollRef();
      if (
        !cell ||
        !viewport ||
        !("measureInWindow" in viewport) ||
        cell.listEpoch !== request.epoch ||
        live.current.epoch !== request.epoch ||
        listEpoch.current !== request.epoch
      )
        return;
      // Native window coordinates remain authoritative when virtual spacers replace prior rows.
      const serial = ++request.serial;
      const startOffset = offset.current;
      viewport.measureInWindow((_vx, viewportY, _vw, viewportHeight) => {
        cell.node.measureInWindow((_cx, cellY, _cw, cellHeight) => {
          if (
            pending.current !== request ||
            listEpoch.current !== request.epoch ||
            live.current.epoch !== request.epoch ||
            request.serial !== serial ||
            cells.current.get(request.anchor.key) !== cell ||
            offset.current !== startOffset
          )
            return;
          if (
            ![viewportY, viewportHeight, cellY, cellHeight].every(Number.isFinite) ||
            viewportHeight <= 0 ||
            cellHeight <= 0
          )
            return;
          request.anchor.within = Math.min(
            request.anchor.within,
            Math.max(0, cellHeight - 1),
          );
          const desired = request.tripHeader
            ? 0
            : Math.max(
                0,
                startOffset +
                  cellY -
                  viewportY +
                  request.anchor.within -
                  live.current.topInset,
              );
          const expected =
            contentHeight.current > 0
              ? Math.min(desired, Math.max(0, contentHeight.current - viewportHeight))
              : desired;
          const targetVisible =
            request.tripHeader ||
            (visibleKeys.current.has(request.anchor.key) &&
              cellY + cellHeight > viewportY + live.current.topInset &&
              cellY < viewportY + viewportHeight);
          trace("NATIVE_GEOMETRY", {
            index: target.index,
            localIndex: target.index - live.current.origin,
            origin: live.current.origin,
            listEpoch: request.epoch,
            epoch: cell.epoch,
            cellY,
            cellHeight,
            viewportY,
            viewportHeight,
            offset: startOffset,
            expected,
            targetVisible,
          });
          if (Math.abs(expected - startOffset) <= 2 && targetVisible) {
            if (request.confirmed) finish("REACHED");
            else {
              request.confirmed = true;
              scheduled.current = requestAnimationFrame(() => {
                scheduled.current = null;
                measureTarget();
              });
            }
            return;
          }
          request.confirmed = false;
          if (
            Math.abs(expected - startOffset) <= 2 ||
            (request.lastOffset !== null && Math.abs(request.lastOffset - expected) < 0.5)
          )
            return;
          if (request.attempts >= 8) {
            finish("UNMEASURED");
            return;
          }
          request.lastOffset = expected;
          request.attempts++;
          list.current?.scrollToOffset({ offset: expected, animated: false });
        });
      });
    },
    [resolveRequest, trace, finish],
  );
  const retry = useCallback(() => {
    if (!pending.current || scheduled.current !== null) return;
    scheduled.current = requestAnimationFrame(() => {
      scheduled.current = null;
      attempt();
    });
  }, [attempt]);
  const restore = useCallback(
    (anchor: DayScrollAnchor, preserveWindow = false, checkFirstHeader = false) => {
      firstHeaderCheck.current = null;
      statusBarOrigin.current = null;
      const firstRow = live.current.rows[0];
      const tripHeader = anchor.key === dayFeedTripHeaderKey && live.current.hasTripHeader;
      if (tripHeader && firstRow)
        anchor = { key: firstRow.key, date: firstRow.date, within: 0 };
      const target = resolveDayAnchor(live.current.rows, anchor);
      if (!target) return false;
      finish();
      diagnostic.current = {
        request: diagnostic.current.request + 1,
        count: 0,
        until: Date.now() + 10000,
        targetKey: live.current.rows[target.index].key,
      };
      trace("REQUEST", { index: target.index, within: target.within });
      // A local layout refresh can remeasure the mounted identity without replacing its list.
      const keepWindow =
        preserveWindow &&
        cells.current.get(live.current.rows[target.index].key)?.listEpoch ===
          listEpoch.current &&
        live.current.epoch === listEpoch.current;
      const epoch = keepWindow ? listEpoch.current : ++listEpoch.current;
      if (!keepWindow) {
        cells.current.clear();
        visibleKeys.current.clear();
        visibleRows.current = [];
        offset.current = 0;
        lastNativeOffset.current = 0;
        contentHeight.current = 0;
        dragging.current = false;
        prepending.current = false;
        followPrependOrigin.current = null;
        // Keep a full tail batch so a final-day jump can clamp naturally at the list end.
        const tailOrigin = Math.min(
          target.index,
          Math.max(0, live.current.rows.length - dayListWindow.initialNumToRender),
        );
        const firstDate = live.current.rows[tailOrigin].date;
        const row =
          live.current.rows[indexDayRows(live.current.rows).dates.get(firstDate)!];
        setWindowStart({
          scopeKey: live.current.scopeKey,
          key: row.key,
          date: row.date,
          revision: epoch,
        });
        trace("DATA_ORIGIN", { index: target.index, localIndex: 0, listEpoch: epoch });
      }
      const request = {
        anchor,
        attempts: 0,
        epoch,
        serial: 0,
        confirmed: false,
        tripHeader,
        checkFirstHeader,
        lastOffset: null,
      };
      pending.current = request;
      setJumping(true);
      deadline.current = setTimeout(() => {
        if (pending.current === request) finish("UNMEASURED");
      }, 5000);
      retry();
      return true;
    },
    [finish, trace, retry],
  );
  const rowSignature = JSON.stringify(rows.map(({ key, date }) => [key, date]));
  const Cell = useCallback(
    function Cell({
      item,
      cellKey: _cellKey,
      index: cellIndex,
      children,
      onLayout,
      ...props
    }: DayCellProps<T>) {
      const ownCell = useRef<{ node: View; epoch: number; listEpoch: number } | null>(
        null,
      );
      const attach = useCallback(
        (node: View | null) => {
          if (node) {
            const cell = {
              node,
              epoch: ++cellEpoch.current,
              listEpoch: listEpoch.current,
            };
            ownCell.current = cell;
            cells.current.set(item.key, cell);
            if (item.key === diagnostic.current.targetKey)
              trace("TARGET_MOUNT", {
                localIndex: cellIndex,
                origin: live.current.origin,
                epoch: cell.epoch,
                listEpoch: cell.listEpoch,
              });
            retry();
          } else {
            const cell = ownCell.current;
            if (cells.current.get(item.key) === cell) cells.current.delete(item.key);
            if (cell && item.key === diagnostic.current.targetKey)
              trace("TARGET_UNMOUNT", {
                localIndex: cellIndex,
                epoch: cell.epoch,
                listEpoch: cell.listEpoch,
              });
            ownCell.current = null;
          }
        },
        [item.key, cellIndex],
      );
      useEffect(() => {
        live.current.onMountedRowsChange?.(++mounted.current);
        return () => {
          live.current.onMountedRowsChange?.(--mounted.current);
        };
      }, []);
      return (
        <View
          {...props}
          style={[props.style, rowSpacing ? { paddingBottom: rowSpacing } : null]}
          ref={attach}
          collapsable={false}
          onLayout={(event) => {
            const cell = cells.current.get(item.key);
            if (cell && cell === ownCell.current) cell.layout = event.nativeEvent.layout;
            onLayout?.(event);
            if (visibleKeys.current.has(item.key)) publishViewport();
            retry();
          }}
        >
          {children}
        </View>
      );
    },
    [retry, trace, rowSpacing, publishViewport],
  );
  useImperativeHandle(listRef, () => ({
    jumpToDayHeader(date, includeTripHeader = false) {
      const target = index.dates.get(date);
      if (target === undefined) return false;
      const row = rows[target];
      return restore({
        key: includeTripHeader && header != null ? dayFeedTripHeaderKey : row.key,
        date: row.date,
        within: 0,
      }, true, target === 0 && !includeTripHeader);
    },
    scrollBy(delta) {
      if (!Number.isFinite(delta) || pending.current || !list.current) return false;
      const next = Math.max(
        0,
        Math.min(
          Math.max(0, contentHeight.current - viewportHeight.current),
          offset.current + delta,
        ),
      );
      if (delta < 0) prependPrevious(next, "follow");
      if (Math.abs(next - offset.current) < 0.1) return false;
      preserveReachedAnchor.current = false;
      offset.current = next;
      list.current.scrollToOffset({ offset: next, animated: false });
      return true;
    },
    restoreAnchor: restore,
    saveAnchor: () => saved.current,
    firstVisibleDayHeader(headingLayout) {
      const top = offset.current + live.current.topInset;
      const bottom = offset.current + viewportHeight.current - live.current.coveredBottom;
      if (pending.current || bottom <= top) return undefined;
      for (const row of visibleRows.current) {
        if (!row.isDayHeader) continue;
        const cell = cells.current.get(row.key);
        const heading = headingLayout(row.date);
        if (cell?.listEpoch !== listEpoch.current || !cell.layout || !heading) continue;
        // The same cell can also contain an empty-day card below the heading.
        const headingTop = cell.layout.y + heading.y;
        const overlap = Math.min(bottom, headingTop + heading.height) - Math.max(top, headingTop);
        // A clipped edge can contain only the heading's padding or border.
        if (heading.height > 0 && overlap >= Math.min(16, heading.height / 2)) return row.date;
      }
      return undefined;
    },
  }));
  useLayoutEffect(() => {
    trace("WINDOW_COMMITTED", {
      index: origin,
      revision: windowStart.revision,
    });
  }, [windowStart, origin, trace]);
  useLayoutEffect(() => {
    preserveReachedAnchor.current = false;
    saved.current = initialAnchor ?? null;
    if (initialAnchor) restore(initialAnchor);
    else if (windowStart.scopeKey !== scopeKey) {
      const epoch = ++listEpoch.current;
      cells.current.clear();
      visibleKeys.current.clear();
      visibleRows.current = [];
      offset.current = 0;
      contentHeight.current = 0;
      lastNativeOffset.current = 0;
      dragging.current = false;
      prepending.current = false;
      followPrependOrigin.current = null;
      setWindowStart({ scopeKey, key: "", date: "", revision: epoch });
    }
    return () => {
      if (scheduled.current !== null) cancelAnimationFrame(scheduled.current);
      scheduled.current = null;
      finish();
    };
    // The scope is account/Trip identity; sync and timezone revisions must not reset reading.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey]);
  useLayoutEffect(() => {
    // Re-resolve the stable identity; only mounted native geometry can describe this revision.
    if (saved.current && !pending.current) {
      restore(saved.current, true);
    }
    // Array/callback identity changes caused by reading updates are not layout changes.
  }, [rowSignature, layoutRevision, restore]);
  const recordAnchor = useCallback(() => {
    if (pending.current || preserveReachedAnchor.current) return;
    const firstRow = live.current.rows[0];
    if (live.current.hasTripHeader && live.current.origin === 0 && offset.current <= 1 && firstRow) {
      if (saved.current?.key !== dayFeedTripHeaderKey || saved.current.date !== firstRow.date) {
        const anchor = { key: dayFeedTripHeaderKey, date: firstRow.date, within: 0 };
        saved.current = anchor;
        live.current.onAnchorChange?.(anchor);
      }
      return;
    }
    const viewport = list.current?.getNativeScrollRef();
    if (!viewport || !("measureInWindow" in viewport)) return;
    const startOffset = offset.current,
      scope = live.current.scopeKey,
      epoch = listEpoch.current;
    viewport.measureInWindow((_x, viewportY) => {
      for (const key of visibleKeys.current) {
        const cell = cells.current.get(key);
        if (!cell) continue;
        cell.node.measureInWindow((_cx, cellY, _w, height) => {
          if (
            pending.current ||
            preserveReachedAnchor.current ||
            offset.current !== startOffset ||
            live.current.scopeKey !== scope ||
            listEpoch.current !== epoch ||
            cells.current.get(key) !== cell
          )
            return;
          const within = viewportY + live.current.topInset - cellY;
          const row = live.current.rows.find((row) => row.key === key);
          if (!row || !Number.isFinite(within) || within < 0 || within >= height) return;
          const anchor = { key, date: row.date, within };
          saved.current = anchor;
          live.current.onAnchorChange?.(anchor);
        });
      }
    });
  }, []);
  const prependPrevious = useCallback(
    (position: number, trigger: "drag-begin" | "scroll" | "follow" | "status-bar") => {
      const current = live.current;
      if (
        current.epoch !== listEpoch.current ||
        pending.current ||
        ((trigger === "drag-begin" || trigger === "scroll") && !dragging.current) ||
        prepending.current ||
        position > 200 ||
        current.origin <= 0
      )
        return;
      const previous = previousDayOrigin(
        current.rows,
        current.origin,
        dayListWindow.maxToRenderPerBatch,
      );
      const row = current.rows[previous];
      if (trigger === "status-bar") statusBarOrigin.current = previous;
      prepending.current = true;
      if (trigger === "follow") followPrependOrigin.current = current.origin;
      trace("PREPEND", {
        fromOrigin: current.origin,
        origin: previous,
        listEpoch: current.epoch,
        trigger,
      });
      setWindowStart((window) => ({ ...window, key: row.key, date: row.date }));
    },
    [trace],
  );
  const viewability = useCallback<
    NonNullable<FlatListProps<DayWindowRow<T>>["onViewableItemsChanged"]>
  >(
    ({ viewableItems }) => {
      if (renderedEpoch !== listEpoch.current) return;
      const visible = viewableItems
        .filter((token) => token.isViewable && token.index !== null)
        .sort((a, b) => a.index! - b.index!);
      trace("VISIBLE", {
        first: visible.length ? live.current.origin + visible[0].index! : -1,
        last: visible.length
          ? live.current.origin + visible[visible.length - 1].index!
          : -1,
        localFirst: visible[0]?.index ?? -1,
        origin: live.current.origin,
        listEpoch: renderedEpoch,
        targetPresent: visible.some(
          ({ item }) => item.key === diagnostic.current.targetKey,
        ),
        offset: offset.current,
      });
      visibleKeys.current = new Set(visible.map(({ item }) => item.key));
      visibleRows.current = visible.map(({ item }) => item);
      if (!pending.current) {
        live.current.onVisibleDates?.([...new Set(visibleRows.current.map(row => row.date))]);
        publishViewport();
      }
      resolveRequest();
      retry();
      recordAnchor();
    },
    [retry, resolveRequest, trace, recordAnchor, renderedEpoch, publishViewport],
  );
  const lastDate = rows.at(-1)?.date;
  const bottomSpace = Math.max(0, bottomInset - rowSpacing);
  const listFooter = lastDate ? footer?.(lastDate, bottomSpace) : null;
  return (
    <FlatList
      scrollEnabled={scrollEnabled}
      scrollsToTop={scrollEnabled}
      keyboardShouldPersistTaps="handled"
      key={`${scopeKey}:${windowStart.scopeKey === scopeKey ? windowStart.revision : 0}`}
      initialScrollIndex={0}
      ref={list}
      data={rows.slice(origin)}
      keyExtractor={(row) => row.key}
      renderItem={({ item }) => <>{renderRow(item)}</>}
      CellRendererComponent={Cell}
      ListHeaderComponent={
        origin === 0 ? (
          header ? (
            rowSpacing ? (
              <View style={{ paddingBottom: rowSpacing }}>{header}</View>
            ) : (
              <>{header}</>
            )
          ) : null
        ) : (
          <View style={{ height: topInset + rowSpacing }} />
        )
      }
      ListFooterComponent={listFooter ? <>{listFooter}</> : null}
      {...dayListWindow}
      updateCellsBatchingPeriod={statusBarOrigin.current !== null ? 0 : 50}
      removeClippedSubviews={false}
      maintainVisibleContentPosition={
        jumping || statusBarOrigin.current !== null
          ? undefined
          : { minIndexForVisible: 0 }
      }
      style={style}
      contentContainerStyle={[
        contentContainerStyle,
        { paddingBottom: listFooter ? 0 : bottomSpace },
      ]}
      scrollIndicatorInsets={{ top: topInset, bottom: bottomInset }}
      scrollEventThrottle={16}
      onTouchStart={(event) => {
        firstHeaderCheck.current = null;
        traceTouch("TOUCH_START", event);
        if (renderedEpoch !== listEpoch.current) return;
        dragging.current = false;
        const { touches, pageY, identifier } = event.nativeEvent;
        readingTouch.current =
          touches.length === 1 && Number.isFinite(pageY)
            ? {
                y: pageY,
                id: identifier,
                epoch: renderedEpoch,
                pendingDelta: 0,
                ended: false,
              }
            : null;
      }}
      onTouchMove={(event) => {
        traceTouch("TOUCH_MOVE", event);
        if (renderedEpoch !== listEpoch.current) return;
        const touch = readingTouch.current;
        const { touches, pageY, identifier } = event.nativeEvent;
        if (
          touch?.epoch !== renderedEpoch ||
          touch.ended ||
          touches.length !== 1 ||
          touch.id !== identifier ||
          !Number.isFinite(pageY)
        ) {
          readingTouch.current = null;
          return;
        }
        const delta = touch.y - pageY;
        touch.y = pageY;
        // Native content offsets also contain MVCP compensation; finger movement does not.
        if (dragging.current && delta) {
          trace("READING_MOTION", { delta });
          live.current.onReadingMotion?.(delta);
        } else if (!dragging.current) {
          // iOS may deliver the only touch move before its drag-begin notification.
          touch.pendingDelta += delta;
        }
      }}
      onTouchEnd={(event) => {
        traceTouch("TOUCH_END", event);
        if (renderedEpoch === listEpoch.current) {
          const touch = readingTouch.current;
          const native = event?.nativeEvent;
          // iOS can finish the single-finger touch before reporting its native drag.
          if (
            !dragging.current &&
            touch?.epoch === renderedEpoch &&
            !touch.ended &&
            touch.pendingDelta &&
            native?.touches.length === 0 &&
            native.identifier === touch.id &&
            Number.isFinite(native.pageY)
          )
            touch.ended = true;
          else readingTouch.current = null;
          dragging.current = false;
        }
      }}
      onTouchCancel={(event) => {
        traceTouch("TOUCH_CANCEL", event);
        if (renderedEpoch === listEpoch.current) {
          readingTouch.current = null;
          dragging.current = false;
        }
      }}
      onLayout={({ nativeEvent }) => {
        viewportHeight.current = nativeEvent.layout.height;
        publishViewport();
        if (renderedEpoch !== listEpoch.current) return;
        trace("VIEWPORT_LAYOUT", {
          height: nativeEvent.layout.height,
          rows: rows.length,
        });
        retry();
      }}
      onScrollToTop={() => {
        if (
          renderedEpoch !== listEpoch.current ||
          pending.current ||
          !live.current.scrollEnabled
        )
          return;
        prepending.current = false;
        followPrependOrigin.current = null;
        preserveReachedAnchor.current = false;
        if (live.current.origin === 0) recordAnchor();
        else prependPrevious(0, "status-bar");
      }}
      onScrollBeginDrag={() => {
        if (renderedEpoch !== listEpoch.current) return;
        statusBarOrigin.current = null;
        firstHeaderCheck.current = null;
        dragging.current = true;
        // Trackpad/wheel scrolling has a native drag but no single-finger stream.
        nativeReading.current = readingTouch.current === null;
        nativeLayoutChanged.current = false;
        // Layout/overscroll from this gesture must not unlock another previous-date prepend.
        prepending.current = false;
        followPrependOrigin.current = null;
        diagnostic.current.count = 0;
        diagnostic.current.until = Date.now() + 10000;
        preserveReachedAnchor.current = false;
        trace("DRAG_BEGIN", { origin, listEpoch: renderedEpoch });
        const touch = readingTouch.current;
        if (touch?.epoch === renderedEpoch && touch.pendingDelta) {
          const delta = touch.pendingDelta;
          touch.pendingDelta = 0;
          trace("READING_MOTION", { delta });
          live.current.onReadingMotion?.(delta);
        }
        finish();
        onInteraction?.();
        prependPrevious(offset.current, "drag-begin");
      }}
      onScrollEndDrag={(event) => {
        if (renderedEpoch !== listEpoch.current) return;
        trace("DRAG_END", { origin, listEpoch: renderedEpoch });
        dragging.current = false;
        readingTouch.current = null;
        // A nonzero release velocity is still reading until native momentum ends.
        if (event?.nativeEvent.velocity?.y === 0) live.current.onReadingStopped?.();
      }}
      onMomentumScrollEnd={() => {
        if (renderedEpoch === listEpoch.current && !dragging.current)
          live.current.onReadingStopped?.();
      }}
      onScroll={(event) => {
        if (renderedEpoch !== listEpoch.current) return;
        const rawOffset = event.nativeEvent.contentOffset.y;
        if (
          followPrependOrigin.current !== null &&
          live.current.origin < followPrependOrigin.current &&
          rawOffset > 0
        ) {
          // Native maintainVisibleContentPosition has compensated the committed prepend.
          prepending.current = false;
          followPrependOrigin.current = null;
        }
        const nativeDelta = rawOffset - lastNativeOffset.current;
        if (
          dragging.current &&
          nativeReading.current &&
          !readingTouch.current &&
          !nativeLayoutChanged.current &&
          !pending.current &&
          !prepending.current &&
          Number.isFinite(nativeDelta) &&
          nativeDelta
        )
          live.current.onReadingMotion?.(nativeDelta);
        nativeLayoutChanged.current = false;
        const movingUp = dragging.current && rawOffset < lastNativeOffset.current - 1;
        lastNativeOffset.current = rawOffset;
        if (movingUp) prependPrevious(rawOffset, "scroll");
        offset.current = Math.max(0, event.nativeEvent.contentOffset.y);
        trace("SCROLL", {
          offset: offset.current,
          zoomScale: event.nativeEvent.zoomScale ?? "MISSING",
          viewportHeight: event.nativeEvent.layoutMeasurement?.height ?? "MISSING",
          contentHeight: event.nativeEvent.contentSize?.height ?? "MISSING",
          mountedRows: mounted.current,
        });
        live.current.onOffsetChange?.(offset.current);
        const check = firstHeaderCheck.current;
        if (check && preserveReachedAnchor.current && !pending.current && saved.current &&
            !dragging.current && !readingTouch.current && Date.now() <= check.until &&
            offset.current > check.offset + 2 && cells.current.has(saved.current.key)) {
          restore(saved.current, true);
          return;
        }
        publishViewport();
        if (pending.current) {
          retry();
          return;
        }
        recordAnchor();
      }}
      onViewableItemsChanged={viewability}
      viewabilityConfig={{ itemVisiblePercentThreshold: 1 }}
      onContentSizeChange={(_width, height) => {
        if (renderedEpoch !== listEpoch.current) return;
        if (contentHeight.current !== height && dragging.current)
          nativeLayoutChanged.current = true;
        const previousHeight = contentHeight.current;
        contentHeight.current = height;
        trace("CONTENT_SIZE", { height });
        if (
          live.current.scrollEnabled &&
          statusBarOrigin.current === live.current.origin &&
          statusBarFrame.current === null
        ) {
          const expectedOrigin = live.current.origin;
          // UIKit must commit the prefix before animating; MVCP must not undo that animation.
          list.current?.scrollToOffset({
            offset: Math.max(0, height - previousHeight),
            animated: false,
          });
          statusBarFrame.current = requestAnimationFrame(() => {
            statusBarFrame.current = null;
            if (
              renderedEpoch !== listEpoch.current ||
              !live.current.scrollEnabled ||
              statusBarOrigin.current !== expectedOrigin ||
              live.current.origin !== expectedOrigin
            )
              return;
            statusBarOrigin.current = null;
            offset.current = 0;
            list.current?.scrollToOffset({ offset: 0, animated: true });
            list.current?.recordInteraction?.();
          });
        }
        retry();
      }}
      debug={false}
    />
  );
}
