import { router, useLocalSearchParams } from "expo-router";
import { useSyncExternalStore } from "react";
import { SheetRoutePanel } from "@/components/SheetRoutePanel";
import { useSheetMotion } from "@/components/SheetHost";
import { getAccountGeneration, subscribeAccountGeneration } from "@/data/auth/accountGeneration";
import DocumentDetailScreen from "@/features/documents/DocumentDetailScreen";
import { UiText } from "@/ui/controls";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { visual } from "@/ui/visual";

export default function DocumentsSheetDetail() {
  useUiLocale();
  const { isExitPending } = useSheetMotion();
  const { documentId, originGeneration } = useLocalSearchParams<{
    documentId?: string;
    originGeneration?: string;
  }>();
  const generation = useSyncExternalStore(subscribeAccountGeneration, getAccountGeneration);
  return (
    <SheetRoutePanel title={t("documents.documentTitle")} onBack={() => {
      if (!isExitPending() && router.canGoBack()) router.back();
    }} ownsScroll>
      {documentId && originGeneration === String(generation) ? (
        <DocumentDetailScreen key={JSON.stringify([generation, documentId])} hosted />
      ) : (
        <UiText style={{ padding: visual.space.page }} accessibilityRole="alert">{t("documents.denied")}</UiText>
      )}
    </SheetRoutePanel>
  );
}
