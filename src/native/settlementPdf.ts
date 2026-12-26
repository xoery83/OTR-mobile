import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";

type SettlementPdfNative = {
  render(id: string, filename: string, layoutJson: string): Promise<string>;
  archive(id: string, filename: string, partition: string): Promise<void>;
  discardArchive(id: string, filename: string, partition: string): Promise<void>;
  discard(id: string): Promise<void>;
  cancel(id: string): void;
};

export function getSettlementPdfNative() {
  return Platform.OS === "ios" ? requireOptionalNativeModule<SettlementPdfNative>("SettlementPdf") : null;
}
