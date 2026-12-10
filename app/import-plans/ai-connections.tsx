import { useCallback, useContext, useRef } from "react";
import { router, useFocusEffect, useNavigation } from "expo-router";
import { SheetRoutePanel } from "@/components/SheetRoutePanel";
import { CaptureConnections } from "@/features/capture/CaptureConnections";
import { ManualItineraryExitContext } from "@/features/day-feed/hostedManualItinerary";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";

export default function ImportAiConnectionsRoute() {
  useUiLocale();
  const navigation = useNavigation();
  const exit = useContext(ManualItineraryExitContext);
  const closing = useRef(false);
  const back = useCallback(() => {
    if (closing.current || !navigation.isFocused() || !router.canGoBack()) return;
    closing.current = true;
    router.back();
  }, [navigation]);
  useFocusEffect(useCallback(() => {
    closing.current = false;
    return exit?.registerChildClose?.(back);
  }, [back, exit]));
  return (
    <SheetRoutePanel title={t("capture.composer.aiTitle")} onBack={back}>
      <CaptureConnections page="ai" />
    </SheetRoutePanel>
  );
}
