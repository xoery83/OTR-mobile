import { Pressable, StyleSheet, View } from "react-native";
import { AppIcon } from "@/components/AppIcon";
import { UiText } from "@/ui/controls";
import { UiFormRow } from "@/ui/forms";
import { formatUiDate, t } from "@/ui/locale";
import type { UiColors } from "@/ui/palette";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import { visual } from "@/ui/visual";
import type { FlightSegmentDraft } from "./manualFlightFormFields";

export function FlightSegmentSummary({
  segment, index, status, disabled, expanded, onPress, onMove, onRemove, detachesFromJourney,
}: {
  segment: FlightSegmentDraft;
  index: number;
  status?: "PENDING" | "LOCAL_COMMITTED" | "FAILED";
  disabled?: boolean;
  expanded?: boolean;
  onPress(): void;
  onMove?(): void;
  onRemove?(): void;
  detachesFromJourney?: boolean;
}) {
  const styles = useThemedStyles(createStyles);
  const colors = useUiTheme();
  const position = t("manualFlight.segment", { number: index + 1 });
  const number = segment.flightNumberLiteral.trim();
  const date = Date.parse(segment.departureDate + "T12:00:00Z");
  const origin = segment.originCode || segment.originName;
  const destination = segment.destinationCode || segment.destinationName;
  const route = origin && destination ? `${origin} → ${destination}` : origin || destination;
  const participation = segment.participation;
  const people = participation.mode === "WHOLE_GROUP"
    ? t("tripCreate.planEveryone")
    : participation.mode === "SELF"
      ? t("tripCreate.planOnlyMe")
      : participation.mode === "SELECTED_MEMBERS"
        ? t("tripCreate.participantCount", { count: participation.people.length })
        : null;

  return (
    <View style={styles.segment}>
      <View style={styles.row}>
        <View style={styles.summary}>
          <UiFormRow
            variant="action"
            compact
            disabled={disabled}
            label={number ? t("manualFlight.segmentNumber", { position, number }) : position}
            value={[
              route,
              Number.isFinite(date) ? formatUiDate(new Date(date), { dateStyle: "medium", timeZone: "UTC" }) : null,
              segment.departureTime && segment.arrivalTime
                ? `${segment.departureTime} → ${segment.arrivalTime}`
                : segment.departureTime || segment.arrivalTime,
              people,
            ].filter(Boolean).join(" · ")}
            trailing={
              <AppIcon
                name={expanded === undefined ? "chevron.right" : expanded ? "chevron.up" : "chevron.down"}
                color={colors.textSecondary}
                size={14}
              />
            }
            onPress={onPress}
          />
        </View>
        {onMove || onRemove ? (
          <View style={styles.actions}>
            {onMove ? (
              <Pressable
                style={styles.action}
                accessibilityRole="button"
                accessibilityLabel={t("manualFlight.moveSegment", { flight: number || position })}
                disabled={disabled}
                onPress={onMove}
              >
                <AppIcon name="arrow.up" color={disabled ? colors.textSecondary : colors.accent} size={16} />
              </Pressable>
            ) : null}
            {onRemove ? (
              <Pressable
                style={styles.action}
                accessibilityRole="button"
                accessibilityLabel={t(detachesFromJourney ? "manualFlight.detachSegment" : "manualFlight.removeSegment", { flight: number || position })}
                disabled={disabled}
                onPress={onRemove}
              >
                <AppIcon name="minus.circle" color={disabled ? colors.textSecondary : colors.accent} size={18} />
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>
      {status ? (
        <UiText style={styles.status}>{t(
          status === "FAILED" ? "manualFlight.legFailed" :
            status === "LOCAL_COMMITTED" ? "manualFlight.legSaved" : "tripCreate.itemPending",
        )}</UiText>
      ) : null}
    </View>
  );
}

const createStyles = (colors: UiColors) => StyleSheet.create({
  segment: { gap: visual.space.heading },
  row: { flexDirection: "row", alignItems: "center", gap: visual.space.heading },
  summary: { flex: 1 },
  actions: { flexDirection: "row" },
  action: { width: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
  status: { ...visual.type.meta, color: colors.textSecondary, paddingHorizontal: visual.space.card },
});
