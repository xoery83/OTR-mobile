import { useCallback } from "react";
import { useSheetMotion } from "@/components/SheetHost";
import CaptureRoute from "../(tabs)/capture";

export default function ImportPlansRoute() {
  return <HostedImportEntry />;
}

function HostedImportEntry() {
  const { requestClose, isExitPending } = useSheetMotion();
  const canUseHostedSource = useCallback(() => !isExitPending(), [isExitPending]);
  return <CaptureRoute overlay hosted onHostedClose={requestClose} canUseHostedSource={canUseHostedSource} />;
}
