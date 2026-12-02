import type { ReactNode } from "react";
import { Modal, useWindowDimensions } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { SheetHeader } from "./SheetHeader";
import { SheetHost, useSheetMotion } from "./SheetHost";
import { SheetScrollView } from "./SheetScrollView";
import { visual } from "@/ui/visual";

type Props = {
  title: string;
  children: ReactNode;
  busy: boolean;
  onClose(): void;
  action?: { label: string; onPress(): void; disabled: boolean };
};

export function SheetActionOverlay({ onClose, compact = false, ...props }: Props & { compact?: boolean }) {
  const { height } = useWindowDimensions();
  return (
    <Modal visible transparent onRequestClose={() => { if (!props.busy) onClose(); }}>
      <SafeAreaProvider style={{ flex: 1 }}>
        <SheetHost
          height={compact ? { mode: "content", measuredHeight: height * 0.60 } : { mode: "immersive" }}
          headerHeight={0}
          confirmClose={() => !props.busy}
          onClose={() => { onClose(); return true; }}
        >
          <ActionPanel {...props} />
        </SheetHost>
      </SafeAreaProvider>
    </Modal>
  );
}

function ActionPanel({ title, action, busy, children }: Omit<Props, "onClose">) {
  const { requestClose } = useSheetMotion();
  return (
    <>
      <SheetHeader category={action ? "form" : "picker"} title={title}
        safeTop={false} onLeft={requestClose} leftDisabled={busy}
        rightLabel={action?.label} rightDisabled={action?.disabled} onRight={action?.onPress} />
      <SheetScrollView
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ alignSelf: "center", width: "100%", maxWidth: 680, padding: visual.space.page, gap: visual.space.card }}
      >
        {children}
      </SheetScrollView>
    </>
  );
}
