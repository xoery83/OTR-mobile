import { useState, type ComponentProps, type ReactNode } from "react";
import { Modal, Pressable, StyleSheet, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AppIcon } from "@/components/AppIcon";
import { OverlayDismissAction } from "@/components/OverlayDismissAction";
import { SheetHost, useSheetMotion, useShortSheetBodyDrag } from "@/components/SheetHost";
import { SheetScrollView } from "@/components/SheetScrollView";
import { UiText } from "@/ui/controls";
import { t } from "@/ui/locale";
import type { UiColors } from "@/ui/palette";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import { visual } from "@/ui/visual";
import { PersonIdentity, type PersonPresentation } from "./PersonRow";

type Icon = ComponentProps<typeof AppIcon>["name"];

export function ActionSheetRow({ icon, label, detail, disabled, destructive, onPress }: {
  icon: Icon;
  label: string;
  detail?: string;
  disabled?: boolean;
  destructive?: boolean;
  onPress(): void;
}) {
  const styles = useThemedStyles(createStyles);
  const colors = useUiTheme();
  const color = disabled ? colors.textSecondary : destructive ? colors.destructive : colors.textPrimary;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityHint={detail}
      accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={styles.action}>
      <AppIcon name={icon} size={20} color={color} />
      <View style={styles.copy}>
        <UiText style={[styles.label, { color }]}>{label}</UiText>
        {detail ? <UiText style={styles.detail}>{detail}</UiText> : null}
      </View>
    </Pressable>
  );
}

export function PersonActionSheet({ person, busy, onClose, children }: {
  person: PersonPresentation;
  busy: boolean;
  onClose(): void;
  children: ReactNode;
}) {
  const [height, setHeight] = useState<number>();
  return (
    <Modal visible transparent onRequestClose={() => { if (!busy) onClose(); }}>
      <SafeAreaProvider style={stylesProvider}>
        <SheetHost height={{ mode: "content", measuredHeight: height, fitToContent: true }}
          headerHeight={0} confirmClose={() => !busy}
          onClose={() => { onClose(); return true; }}>
          <PersonActionContent person={person} onHeight={setHeight}>{children}</PersonActionContent>
        </SheetHost>
      </SafeAreaProvider>
    </Modal>
  );
}

function PersonActionContent({ person, onHeight, children }: {
  person: PersonPresentation; onHeight(height: number): void; children: ReactNode;
}) {
  const styles = useThemedStyles(createStyles);
  const { requestClose } = useSheetMotion();
  const drag = useShortSheetBodyDrag();
  return (
    <SheetScrollView automaticallyAdjustKeyboardInsets dismissFromBody={false}
      onContentSizeChange={(_width, height) => { if (height > 0) onHeight(Math.ceil(height)); }}
      contentContainerStyle={styles.column}>
      <View {...drag} accessible={false} style={styles.handleTarget}>
        <View style={styles.handle} />
      </View>
      <View style={styles.header}>
        <PersonIdentity person={person} />
        <OverlayDismissAction label={t("common.close")} onPress={requestClose} />
      </View>
      {children}
    </SheetScrollView>
  );
}

const stylesProvider = { flex: 1 } as const;
const createStyles = (c: UiColors) => StyleSheet.create({
  column: { alignSelf: "center", width: "100%", maxWidth: 680, paddingHorizontal: visual.space.page,
    paddingBottom: visual.space.card },
  handleTarget: { minHeight: 28, alignItems: "center", justifyContent: "center" },
  handle: { width: 36, height: 4, borderRadius: visual.radius.pill, backgroundColor: c.separator },
  header: { minHeight: 62, flexDirection: "row", alignItems: "center", gap: visual.space.heading,
    paddingBottom: visual.space.card },
  action: { minHeight: 54, flexDirection: "row", alignItems: "center", gap: visual.space.row,
    paddingVertical: visual.space.heading, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.separator },
  copy: { flex: 1 },
  label: visual.type.row,
  detail: { ...visual.type.meta, color: c.textSecondary },
});
