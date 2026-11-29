import { ScrollView } from "react-native";
import { CaptureConnections } from "@/features/capture/CaptureConnections";

export default function SettingsAiConnectionsRoute() {
  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentInsetAdjustmentBehavior="automatic">
      <CaptureConnections page="ai" />
    </ScrollView>
  );
}
