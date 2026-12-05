import { Pressable, StyleSheet, View } from "react-native";
import { AppIcon } from "@/components/AppIcon";
import { UiText } from "@/ui/controls";
import { formatUiNumber, t } from "@/ui/locale";
import { useUiTheme } from "@/ui/theme";
import { visual } from "@/ui/visual";
import { documentFormat, documentFormatLabel } from "./documentListPresentation";

export function ImportDocumentRow({
  title, mediaType, subtitle, linkCount, separated = false, onPress,
}: {
  title: string;
  mediaType: string | null;
  subtitle: string;
  linkCount?: number;
  separated?: boolean;
  onPress?: () => void;
}) {
  const colors = useUiTheme();
  const type = documentFormat({ mediaType });
  const icon = type === "IMAGE" ? "photo" : type === "PDF" || type === "TEXT" ? "doc.text" : "doc";
  return (
    <Pressable
      accessibilityRole={onPress ? "button" : undefined}
      accessibilityLabel={[title, t(documentFormatLabel[type]), subtitle,
        linkCount === undefined ? null : t("tripHome.imports.itemCount", { count: formatUiNumber(linkCount) })]
        .filter(Boolean).join(", ")}
      disabled={!onPress}
      onPress={onPress}
      style={[styles.row, separated && { borderTopColor: colors.separator, borderTopWidth: StyleSheet.hairlineWidth }]}
    >
      <View style={[styles.icon, { backgroundColor: colors.controlTrack }]}>
        <AppIcon name={icon} color={colors.textSecondary} size={18} />
      </View>
      <View style={styles.copy}>
        <UiText numberOfLines={1} style={[visual.type.feedTitle, { color: colors.textPrimary }]}>{title}</UiText>
        {subtitle || linkCount !== undefined ? (
          <View style={styles.metadata}>
            {subtitle ? <UiText numberOfLines={1} style={[styles.date, visual.type.feedNote, { color: colors.textSecondary }]}>{subtitle}</UiText> : null}
            {linkCount !== undefined ? (
              <>
                <AppIcon name="link" color={colors.textSecondary} size={12} />
                <UiText style={[visual.type.feedNote, { color: colors.textSecondary }]}>{formatUiNumber(linkCount)}</UiText>
              </>
            ) : null}
          </View>
        ) : null}
      </View>
      {onPress ? <AppIcon name="chevron.right" color={colors.textSecondary} size={12} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 54, paddingVertical: 8, flexDirection: "row", alignItems: "center", gap: visual.space.card },
  icon: { width: 38, height: 38, borderRadius: visual.radius.control, alignItems: "center", justifyContent: "center" },
  copy: { flex: 1, minWidth: 0 },
  metadata: { flexDirection: "row", alignItems: "center", gap: 4 },
  date: { flexShrink: 1 },
});
