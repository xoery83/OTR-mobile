import { router } from "expo-router";
import DocumentsScreen from "@/features/documents/DocumentsScreen";

export default function DocumentsSheetSearch() {
  return <DocumentsScreen searchOnly onBack={() => router.back()} />;
}
