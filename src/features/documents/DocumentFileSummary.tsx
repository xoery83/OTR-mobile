import { StyleSheet, View } from "react-native";
import { AppIcon } from "@/components/AppIcon";
import { UiSection, UiText } from "@/ui/controls";
import { formatUiDate, formatUiNumber, t } from "@/ui/locale";
import type { UiColors } from "@/ui/palette";
import { useThemedStyles } from "@/ui/theme";
import { visual } from "@/ui/visual";
import { documentFormat, documentFormatLabel, type DocumentListEntry } from "./documentListPresentation";

const icons = { PDF: "doc.richtext", IMAGE: "photo", TEXT: "text.alignleft", FILE: "doc" } as const;

export function DocumentFileSummary({ entry }: {
  entry: Pick<DocumentListEntry, "title" | "mediaType" | "byteCount" | "recordedAt" | "acquiredAt" | "visibility" | "localAvailable">;
}) {
  const styles = useThemedStyles(createStyles);
  const format = documentFormat(entry);
  const bytes = entry.byteCount;
  const size = bytes == null ? null : bytes < 1000
    ? t("documents.byteSize", { count: formatUiNumber(bytes) })
    : formatUiNumber(bytes / (bytes < 1_000_000 ? 1000 : 1_000_000), {
        style: "unit",
        unit: bytes < 1_000_000 ? "kilobyte" : "megabyte",
        maximumFractionDigits: 1,
      });
  const date = entry.acquiredAt ?? entry.recordedAt;
  const visibility = t(entry.visibility === "GROUP" ? "documents.sharedTrip"
    : entry.visibility === "SELECTED_PERSONS" ? "documents.sharedPeople" : "importDocuments.private");

  return (
    <UiSection>
      <View style={styles.identity}>
        <AppIcon name={icons[format]} size={25} color={styles.meta.color} />
        <View style={styles.copy}>
          <UiText style={styles.title} accessibilityRole="header">{entry.title}</UiText>
          <UiText style={styles.meta}>{[t(documentFormatLabel[format]), size].filter(Boolean).join(" · ")}</UiText>
        </View>
      </View>
      <UiText style={styles.meta}>
        {[visibility, date && formatUiDate(new Date(date), { dateStyle: "medium" })].filter(Boolean).join(" · ")}
      </UiText>
      <UiText style={styles.meta}>{t(entry.localAvailable ? "documents.originalLocal" : "documents.originalUnavailable")}</UiText>
    </UiSection>
  );
}

const createStyles = (colors: UiColors) => StyleSheet.create({
  identity: { flexDirection: "row", alignItems: "center", gap: visual.space.card },
  copy: { flex: 1, gap: visual.space.heading },
  title: { ...visual.type.section, color: colors.textPrimary },
  meta: { ...visual.type.meta, color: colors.textSecondary },
});
