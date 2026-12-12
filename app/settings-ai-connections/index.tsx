import { AiConnectionsSheet } from "@/features/capture/CaptureConnections";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";

export default function SettingsAiConnectionsRoute() {
  useUiLocale();
  return (
    <AiConnectionsSheet title={t("capture.composer.aiTitle")} />
  );
}
