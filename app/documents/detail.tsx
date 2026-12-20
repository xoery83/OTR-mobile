import { router, useLocalSearchParams, useNavigation, useNavigationContainerRef } from "expo-router";
import { useRoute } from "expo-router/react-navigation";
import { useCallback, useContext, useSyncExternalStore } from "react";
import { SheetRoutePanel } from "@/components/SheetRoutePanel";
import { useSheetMotion } from "@/components/SheetHost";
import { getAccountGeneration, subscribeAccountGeneration } from "@/data/auth/accountGeneration";
import { DocumentsRootRouteKey } from "@/features/documents/documentFileInfoReadback";
import DocumentDetailScreen from "@/features/documents/DocumentDetailScreen";
import { UiText } from "@/ui/controls";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { visual } from "@/ui/visual";

export default function DocumentsSheetDetail() {
  useUiLocale();
  const { isExitPending } = useSheetMotion();
  const { documentId, originGeneration, origin, tripId } = useLocalSearchParams<{
    documentId?: string;
    originGeneration?: string;
    origin?: string;
    tripId?: string;
  }>();
  const { key } = useRoute();
  const documentsKey = useContext(DocumentsRootRouteKey);
  const navigation = useNavigation();
  const rootNavigation = useNavigation("/");
  const container = useNavigationContainerRef();
  const subscribeToRoot = useCallback((notify: () => void) =>
    container.addListener("state", notify), [container]);
  const readFileInfoKey = useCallback(() => {
    const root = rootNavigation.getState();
    if (!root) return undefined;
    const foreground = root.routes[root.index];
    const source = root.routes[root.index - 1];
    const stack = navigation.getState();
    const sourcePage = stack?.routes[stack.index];
    return foreground?.name === "document-file-info" && documentsKey &&
      source?.key === documentsKey && sourcePage?.key === key ? foreground.key : undefined;
  }, [documentsKey, key, navigation, rootNavigation]);
  const fileInfoKey = useSyncExternalStore(subscribeToRoot, readFileInfoKey, readFileInfoKey);
  const generation = useSyncExternalStore(subscribeAccountGeneration, getAccountGeneration);
  const validOrigin = origin === "CAPTURE" || (origin === "CORE" && Boolean(tripId));
  return (
    <SheetRoutePanel title={t("documents.documentTitle")} onBack={() => {
      if (!isExitPending() && router.canGoBack()) router.back();
    }} ownsScroll>
      {documentsKey && documentId && validOrigin && originGeneration === String(generation) ? (
        <DocumentDetailScreen key={JSON.stringify([generation, tripId, origin, documentId])} hosted={{ fileInfoKey }} />
      ) : (
        <UiText style={{ padding: visual.space.page }} accessibilityRole="alert">{t("documents.denied")}</UiText>
      )}
    </SheetRoutePanel>
  );
}
