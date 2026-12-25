import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { UiChoiceChip } from "@/ui/forms";
import { formatUiNumber, t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";

import { reconcileTripHomeWidgets, type TripHomeWidgetSignal } from "./tripHomeWidgetOrder";

export type TripHomeWidget = Readonly<{
  id: string;
  title: string;
  content: ReactNode;
  badge?: number;
  signals?: readonly TripHomeWidgetSignal[];
  presentationExpiresAt?: number;
}>;
// Caller supplies only separately approved, currently qualified pages.
export function TripHomeWidgetHost({
  widgets: ranked,
  initialReadsReady = true,
}: {
  widgets: readonly TripHomeWidget[];
  initialReadsReady?: boolean;
}) {
  useUiLocale();
  const styles = useThemedStyles(createStyles);
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const [storedOrder, setStoredOrder] = useState<string[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const { order, selected: currentId } = reconcileTripHomeWidgets(storedOrder, selectedId, ranked.map(widget => widget.id));
  const widgets = order.flatMap(id => ranked.find(widget => widget.id === id) ?? []);
  const index = Math.max(0, currentId === null ? -1 : order.indexOf(currentId));
  // While initial local reads are pending, show the lead card without locking
  // the order ahead of actionable imports, membership or settlement signals.
  if (initialReadsReady) {
    if (storedOrder.length !== order.length || storedOrder.some((id, at) => id !== order[at]))
      setStoredOrder(order);
    if (selectedId !== currentId) setSelectedId(currentId);
  }
  const [width, setWidth] = useState(0);
  const [sizes, setSizes] = useState<
    Record<string, { width: number; fontScale: number; height: number }>
  >({});
  const scroll = useRef<ScrollView>(null);
  const position = useRef<{ width: number; index: number } | null>(null);
  const moveToPage = useCallback((nextIndex: number) => {
    const view = scroll.current;
    if (!width || !view) return;

    const previous = position.current;
    if (previous?.width === width && previous.index === nextIndex) return;

    view.scrollTo({ x: nextIndex * width, animated: false });
    position.current = { width, index: nextIndex };
  }, [width]);
  const hasPager = widgets.length > 1;
  useLayoutEffect(() => {
    if (hasPager) moveToPage(index);
    else position.current = null;
  }, [hasPager, index, moveToPage]);
  if (!widgets.length) return null;
  if (widgets.length === 1) return <View style={styles.page}>{widgets[0].content}</View>;
  const measured = currentId ? sizes[currentId] : undefined;
  const pageHeight =
    measured?.width === width && measured.fontScale === fontScale
      ? measured.height
      : undefined;
  return (
    <View style={styles.host}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.tags}
      >
        {widgets.map((widget, at) => (
          <UiChoiceChip
            compact
            key={widget.id}
            label={widget.badge && widget.badge > 0
              ? t("tripHome.widgetCount", { title: widget.title, count: formatUiNumber(widget.badge) })
              : widget.title}
            selected={widget.id === currentId}
            onPress={() => {
              moveToPage(at);
              setSelectedId(widget.id);
            }}
          />
        ))}
      </ScrollView>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        ref={scroll}
        horizontal
        pagingEnabled
        style={[styles.pager, pageHeight !== undefined && { height: pageHeight }]}
        contentContainerStyle={styles.pages}
        showsHorizontalScrollIndicator={false}
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        onMomentumScrollEnd={(event) => {
          if (!width) return;
          const at = Math.max(
            0,
            Math.min(
              widgets.length - 1,
              Math.round(event.nativeEvent.contentOffset.x / width),
            ),
          );
          position.current = { width, index: at };
          setSelectedId(widgets[at].id);
        }}
      >
        {widgets.map((widget) => (
          <View
            key={widget.id}
            accessibilityElementsHidden={widget.id !== currentId}
            importantForAccessibility={
              widget.id === currentId ? "auto" : "no-hide-descendants"
            }
            style={[styles.page, { width: width || (widget.id === currentId ? windowWidth : 0) }]}
            onLayout={(event) => {
              if (!width) return;
              const height = Math.ceil(event.nativeEvent.layout.height);
              setSizes((previous) =>
                previous[widget.id]?.width === width &&
                previous[widget.id]?.fontScale === fontScale &&
                previous[widget.id]?.height === height
                  ? previous
                  : { ...previous, [widget.id]: { width, fontScale, height } },
              );
            }}
          >
            {width > 0 || widget.id === currentId ? widget.content : null}
          </View>
        ))}
      </ScrollView>
    </View>
  );
}
const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    host: { gap: visual.space.card },
    tags: { gap: visual.space.heading, alignItems: "center" },
    pager: { flexGrow: 0 },
    pages: { alignItems: "flex-start" },
    page: {
      padding: visual.space.page,
      backgroundColor: colors.surface,
      borderRadius: visual.radius.hero,
    },
  });
