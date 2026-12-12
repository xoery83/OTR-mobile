import { useEffect, useState, type ComponentProps, type ReactNode } from "react";
import { StyleSheet, useWindowDimensions, View, type StyleProp, type ViewStyle } from "react-native";
import { SheetNavigationHeader, useSheetContentSize } from "./SheetNavigationHeader";
import { SheetBackSwipeEdge, SheetScrollView } from "./SheetScrollView";
import { useSheetMotion } from "./SheetHost";
import { useSheetRouteLayout } from "./sheetRouteContext";

export function SheetRoutePanel({
  title, onBack, leadingDisabled, action, ownsScroll = false, keyboardInsets = false, preferNativeScroll, protectContentTouches = false, compact = false, leadingIcon, children, footer, overlay, bodyStyle,
}: {
  title: string;
  onBack?: () => void;
  leadingDisabled?: boolean;
  leadingIcon?: ComponentProps<typeof SheetNavigationHeader>["leadingIcon"];
  action?: ComponentProps<typeof SheetNavigationHeader>["action"];
  ownsScroll?: boolean;
  keyboardInsets?: boolean;
  preferNativeScroll?: boolean;
  protectContentTouches?: boolean;
  compact?: boolean;
  children: ReactNode;
  footer?: ReactNode;
  overlay?: ReactNode;
  bodyStyle?: StyleProp<ViewStyle>;
}) {
  const { requestClose } = useSheetMotion();
  const { reportContentHeight, reportHeaderHeight } = useSheetRouteLayout();
  const [footerHeight, setFooterHeight] = useState(0);
  const onContentSizeChange = useSheetContentSize(reportContentHeight, reportHeaderHeight, footer ? footerHeight : 0);
  const { height } = useWindowDimensions();
  useEffect(() => {
    if (ownsScroll) onContentSizeChange(0, compact ? height * 0.5 : height);
  }, [compact, height, ownsScroll, onContentSizeChange]);
  // Preserve native text-selection gestures when the body owns an editor.
  const swipeBack = leadingDisabled || protectContentTouches ? undefined : onBack;
  return (
    <>
      <SheetNavigationHeader
        title={title}
        level={onBack ? "child" : "root"}
        onLeadingAction={onBack ?? requestClose}
        leadingDisabled={leadingDisabled}
        leadingIcon={leadingIcon}
        action={action}
        nativeBackGesture={false}
      />
      {ownsScroll ? (
        <View style={[styles.panel, bodyStyle]}>
          {children}
          {swipeBack ? <SheetBackSwipeEdge onBack={swipeBack} /> : null}
        </View>
      ) : (
        <SheetScrollView
          automaticallyAdjustKeyboardInsets={keyboardInsets}
          preferNativeScroll={preferNativeScroll}
          dismissFromBody={!protectContentTouches}
          canCancelContentTouches={protectContentTouches ? false : undefined}
          onSwipeRight={swipeBack}
          keyboardShouldPersistTaps="handled"
          onContentSizeChange={onContentSizeChange}
          style={bodyStyle}
          contentContainerStyle={styles.readingColumn}
        >
          {children}
        </SheetScrollView>
      )}
      {footer ? <View onLayout={(event) => setFooterHeight(event.nativeEvent.layout.height)}>{footer}</View> : null}
      {overlay}
    </>
  );
}

const styles = StyleSheet.create({
  panel: { flex: 1 },
  readingColumn: { alignSelf: "center", maxWidth: 680, width: "100%" },
});
