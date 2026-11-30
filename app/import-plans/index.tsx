import { useSheetMotion } from "@/components/SheetHost";
import CaptureRoute from "../(tabs)/capture";

export default function ImportPlansRoute() {
  return <HostedImportEntry />;
}

function HostedImportEntry() {
  const { requestClose } = useSheetMotion();
  return <CaptureRoute overlay hosted onHostedClose={requestClose} />;
}
