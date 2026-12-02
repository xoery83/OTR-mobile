import { useSheetMotion } from "@/components/SheetHost";
import DocumentsScreen from "@/features/documents/DocumentsScreen";

export default function DocumentsRoute() {
  const { requestClose } = useSheetMotion();
  return <DocumentsScreen onClose={requestClose} />;
}
