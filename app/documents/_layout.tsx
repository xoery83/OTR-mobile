import { useRoute } from "expo-router/react-navigation";
import { SheetRouteLayout } from "@/components/SheetRouteLayout";
import { DocumentsRootRouteKey } from "@/features/documents/documentFileInfoReadback";

export default function DocumentsLayout() {
  const { key } = useRoute();
  return (
    <DocumentsRootRouteKey.Provider value={key}>
      <SheetRouteLayout immersive />
    </DocumentsRootRouteKey.Provider>
  );
}
