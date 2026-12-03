import { useState } from "react";
import { PixelRatio, View } from "react-native";
import { t } from "@/ui/locale";
import { useUiTheme } from "@/ui/theme";
import { tripInvitationQrQuietZone as quietZone, type encodeTripInvitationQr } from "./encodeTripInvitationQr";

export function TripInvitationQr({ code }: { code: ReturnType<typeof encodeTripInvitationQr> }) {
  const colors = useUiTheme();
  const [width, setWidth] = useState(0);
  const side = code.modules + 2 * quietZone;
  const scale = PixelRatio.get();
  const pitch = Math.floor(Math.min(280, width) * scale / side) / scale;
  return (
    <View onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}>
      {pitch > 0 ? (
        <View accessible accessibilityRole="image" accessibilityLabel={t("people.tripLink.qr")}
          style={{ alignSelf: "center", backgroundColor: colors.qrLight, width: side * pitch, height: side * pitch }}>
          {code.runs.map(({ row, start, length }) => (
            <View key={`${row}:${start}`} importantForAccessibility="no"
              style={{ position: "absolute", top: (row + quietZone) * pitch, left: (start + quietZone) * pitch,
                width: length * pitch, height: pitch, backgroundColor: colors.qrDark }} />
          ))}
        </View>
      ) : null}
    </View>
  );
}
