import { useState, type ReactNode } from "react";
import { Modal, useWindowDimensions } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { SheetHeader } from "./SheetHeader";
import { SheetHost, useSheetMotion, useShortSheetBodyDrag } from "./SheetHost";
import { SheetScrollView } from "./SheetScrollView";
import { visual } from "@/ui/visual";

type Props = {
  title: string;
  titleContent?: ReactNode;
  children: ReactNode;
  busy: boolean;
  onClose(): void;
  action?: { label: string; onPress(): void; disabled: boolean };
};

export function SheetActionOverlay({
  onClose, compact = false, fitContent = false, ...props
}: Props & { compact?: boolean; fitContent?: boolean }) {
  const { height } = useWindowDimensions();
  const [measuredHeight, setMeasuredHeight] = useState<number>();
  return (
    <Modal visible transparent onRequestClose={() => { if (!props.busy) onClose(); }}>
      <SafeAreaProvider style={{ flex: 1 }}>
        <SheetHost
          height={fitContent ? { mode: "content", measuredHeight, fitToContent: true }
            : compact ? { mode: "content", measuredHeight: height * 0.60 } : { mode: "immersive" }}
          headerHeight={0}
          confirmClose={() => !props.busy}
          onClose={() => { onClose(); return true; }}
        >
          <ActionPanel {...props} onHeight={fitContent ? setMeasuredHeight : undefined} />
        </SheetHost>
      </SafeAreaProvider>
    </Modal>
  );
}

function ActionPanel({ title, titleContent, action, busy, children, onHeight }: Omit<Props, "onClose"> & {
  onHeight?(height: number): void;
}) {
  const { requestClose } = useSheetMotion();
  const indicatorDrag = useShortSheetBodyDrag();
  const header = (
    <SheetHeader category={action ? "form" : onHeight ? "action" : "picker"}
      title={title} titleContent={titleContent} indicatorDrag={onHeight && !busy ? indicatorDrag : undefined} safeTop={false} onLeft={requestClose} leftDisabled={busy}
      rightLabel={action?.label} rightDisabled={action?.disabled} onRight={action?.onPress} />
  );
  return (
    <>
      {!onHeight ? header : null}
      <SheetScrollView
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        dismissFromBody={!onHeight}
        onContentSizeChange={onHeight ? (_width, measured) => { if (measured > 0) onHeight(Math.ceil(measured)); } : undefined}
        contentContainerStyle={{
          alignSelf: "center", width: "100%", maxWidth: 680,
          ...(onHeight ? { paddingHorizontal: visual.space.page, paddingBottom: visual.space.card }
            : { padding: visual.space.page, gap: visual.space.card }),
        }}
      >
        {onHeight ? header : null}
        {children}
      </SheetScrollView>
    </>
  );
}
