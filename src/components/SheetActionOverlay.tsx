import { useState, type ReactNode } from "react";
import { Modal, useWindowDimensions, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { SheetHeader, sheetIndicatorHeight } from "./SheetHeader";
import { SheetHost, useSheetMotion } from "./SheetHost";
import { SheetScrollView } from "./SheetScrollView";
import { visual } from "@/ui/visual";
import { useUiTheme } from "@/ui/theme";

type Props = {
  title: string;
  titleContent?: ReactNode;
  children: ReactNode;
  busy: boolean;
  closeOnLeft?: boolean;
  editor?: boolean;
  onClose(): void;
  action?: { label: string; onPress(): void; disabled: boolean };
};

export function SheetActionOverlay({
  onClose, compact = false, fitContent = false, ...props
}: Props & { compact?: boolean; fitContent?: boolean }) {
  const { height } = useWindowDimensions();
  const [measuredHeaderHeight, setMeasuredHeaderHeight] = useState<number>();
  const [measuredBodyHeight, setMeasuredBodyHeight] = useState<number>();
  const measuredHeight = measuredHeaderHeight === undefined || measuredBodyHeight === undefined
    ? undefined
    : Math.ceil(measuredHeaderHeight + measuredBodyHeight);
  return (
    <Modal visible transparent onRequestClose={() => { if (!props.busy) onClose(); }}>
      <SafeAreaProvider style={{ flex: 1 }}>
        <SheetHost
          height={fitContent ? { mode: "content", measuredHeight, fitToContent: true }
            : compact ? { mode: "content", measuredHeight: height * 0.60 } : { mode: "immersive" }}
          headerHeight={fitContent && !props.busy ? sheetIndicatorHeight : 0}
          confirmClose={() => !props.busy}
          dismissFromBody={!props.editor}
          onClose={() => { onClose(); return true; }}
        >
          <ActionPanel
            {...props}
            onHeaderHeight={fitContent ? setMeasuredHeaderHeight : undefined}
            onBodyHeight={fitContent ? setMeasuredBodyHeight : undefined}
          />
        </SheetHost>
      </SafeAreaProvider>
    </Modal>
  );
}

function ActionPanel({ title, titleContent, action, busy, closeOnLeft, editor, children, onHeaderHeight, onBodyHeight }: Omit<Props, "onClose"> & {
  onHeaderHeight?(height: number): void;
  onBodyHeight?(height: number): void;
}) {
  const { requestClose } = useSheetMotion();
  const colors = useUiTheme();
  const header = (
    <SheetHeader category={action ? "form" : editor || onHeaderHeight ? "action" : "picker"}
      title={title} titleContent={titleContent} closeOnLeft={closeOnLeft} safeTop={false} onLeft={requestClose} leftDisabled={busy}
      rightLabel={action?.label} rightDisabled={action?.disabled} onRight={action?.onPress} />
  );
  return (
    <>
      {onHeaderHeight ? (
        <View
          onLayout={({ nativeEvent }) => onHeaderHeight(nativeEvent.layout.height)}
          style={{ alignSelf: "center", width: "100%", maxWidth: 680, paddingHorizontal: visual.space.page }}
        >
          {header}
        </View>
      ) : header}
      <SheetScrollView
        automaticallyAdjustKeyboardInsets={!editor}
        preferNativeScroll={editor}
        style={editor ? { backgroundColor: colors.background } : undefined}
        keyboardShouldPersistTaps="handled"
        dismissFromBody={!editor && !onBodyHeight}
        onContentSizeChange={onBodyHeight ? (_width, measured) => onBodyHeight(measured) : undefined}
        contentContainerStyle={{
          alignSelf: "center", width: "100%", maxWidth: 680,
          ...(onBodyHeight ? { paddingHorizontal: visual.space.page, paddingBottom: visual.space.card }
            : { padding: visual.space.page, gap: visual.space.card }),
        }}
      >
        {children}
      </SheetScrollView>
    </>
  );
}
