import { SheetRoutePanel } from "@/components/SheetRoutePanel";
import { CaptureConnections } from "@/features/capture/CaptureConnections";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";

export default function SettingsAiConnectionsRoute() {
  useUiLocale();
  return (
    <SheetRoutePanel title={t("capture.composer.aiTitle")}>
      <CaptureConnections page="ai" />
    </SheetRoutePanel>
  );
}
