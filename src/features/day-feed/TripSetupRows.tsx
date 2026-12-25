import { personInitials } from "@/ui/personInitials";
import { router } from "expo-router";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import type { TripPreparationSetup } from "@/data/repositories/tripPreparationSetupRepository";
import { AppIcon } from "@/components/AppIcon";
import { UiText } from "@/ui/controls";
import { UiFormRow } from "@/ui/forms";
import { formatUiNumber, t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";
import { tripRangeLabel } from "./TripCalendarRangeField";
import { TripMembersSheet } from "./TripMembersSheet";
import { tripDestinationDisplay } from "./tripDestinationDisplay";
import type { AddTravelerInput } from "@/features/people/AddTravelerSheet";

export type TripSetupMetadata = {
  startDate: string | null;
  endDate: string | null;
  destination: string | null;
  destinations?: readonly { displayLabel: string }[];
};

export function TripCurrencyRow({
  setup,
  onOpen,
  presentation = "row",
}: {
  setup: TripPreparationSetup | null;
  onOpen?: () => void;
  presentation?: "row" | "field";
}) {
  useUiLocale();
  const currency = setup?.currency;
  const available = currency?.state === "AVAILABLE";
  const canChange =
    available &&
    currency.permission === "OWNER" &&
    currency.lock === "NOT_OBSERVED" &&
    !!onOpen;
  const statusLabel = currency?.state === "AVAILABLE" && currency.lock === "FINALIZED"
    ? "tripForm.currencyLocked"
    : canChange
      ? "tripForm.currencyChange"
      : "tripForm.currencyReadOnly";
  return (
    <UiFormRow
      variant={presentation}
      label={t("tripForm.currency")}
      value={
        !available
          ? t("tripForm.currencyUnknown")
          : presentation === "field" && canChange
            ? currency.code
            : t(statusLabel, { code: currency.code })
      }
      stacked
      disabled={!canChange}
      onPress={() => {
        if (canChange) onOpen?.();
      }}
    />
  );
}

export function TripSetupRows({
  setup,
  metadata,
  onEdit,
  onCurrency,
  onCover,
}: {
  setup: TripPreparationSetup | null;
  metadata?: TripSetupMetadata;
  onEdit?: () => void;
  onCurrency?: () => void;
  onCover?: () => void;
}) {
  useUiLocale();
  const styles = useThemedStyles(createStyles);
  const destination = metadata ? tripDestinationDisplay(metadata)?.trim() : null;
  return (
    <View style={styles.setupRows}>
      {metadata && ((!metadata.startDate && !metadata.endDate) || !destination) ? (
        <UiText accessibilityRole="header" style={styles.title}>
          {t("tripForm.setup")}
        </UiText>
      ) : null}
      {metadata && !metadata.startDate && !metadata.endDate ? (
        <View style={styles.setupRow}>
          <UiFormRow
            label={t("tripForm.dates")}
            value={tripRangeLabel({ start: "", end: "" })}
            disabled={!onEdit}
            onPress={() => onEdit?.()}
            stacked
          />
        </View>
      ) : null}
      {metadata && !destination ? (
        <View style={styles.setupRow}>
          <UiFormRow
            label={t("tripCreate.destination")}
            value={t("tripCreate.notSet")}
            disabled={!onEdit}
            onPress={() => onEdit?.()}
            stacked
          />
        </View>
      ) : null}
      <View style={styles.setupRow}>
        <TripCurrencyRow setup={setup} onOpen={onCurrency} />
      </View>
      {onCover ? (
        <View style={styles.setupRow}>
          <UiFormRow
            label={t("tripHome.coverTools")}
            value={t("tripForm.changeCover")}
            onPress={onCover}
          />
        </View>
      ) : null}
    </View>
  );
}

export function TripMembersSummary({
  setup,
  tripId,
  generation,
  showInvitation,
  loading = false,
  onAddTraveler,
  onSetup,
}: {
  setup: TripPreparationSetup | null;
  tripId: string;
  generation: number;
  showInvitation: boolean;
  loading?: boolean;
  onAddTraveler?(input: AddTravelerInput): Promise<void>;
  onSetup?(setup: TripPreparationSetup): void;
}) {
  const current =
    setup?.context.tripId === tripId && setup.context.generation === generation
      ? setup
      : null;
  return (
    <ScopedMembersSummary
      key={JSON.stringify([tripId, generation, current?.context.accountId ?? null])}
      setup={current}
      showInvitation={showInvitation}
      loading={loading}
      onSetup={onSetup}
      onAddTraveler={current ? onAddTraveler : undefined}
    />
  );
}
function ScopedMembersSummary({
  setup,
  showInvitation,
  loading,
  onAddTraveler,
  onSetup,
}: {
  setup: TripPreparationSetup | null;
  showInvitation: boolean;
  loading: boolean;
  onAddTraveler?(input: AddTravelerInput): Promise<void>;
  onSetup?(setup: TripPreparationSetup): void;
}) {
  useUiLocale();
  const [open, setOpen] = useState(false);
  const members = setup?.members.state === "AVAILABLE" ? setup.members : null;
  const people = members?.people ?? null;
  const styles = useThemedStyles(createStyles);
  const colors = useUiTheme();
  const ordered = [...(people ?? [])].sort((left, right) =>
    Number(right.isCurrentActor) - Number(left.isCurrentActor),
  );
  const preview = ordered.slice(0, 5);
  const remaining = ordered.length - preview.length;
  const label = remaining
    ? t("people.titleWithCount", { count: formatUiNumber(ordered.length) })
    : t("people.title");
  const countLabel = people ? t(people.length === 1 ? "tripForm.peopleCount.one" : "tripForm.peopleCount.many", {
    count: formatUiNumber(people.length),
  }) : null;
  return (
    <>
      <UiFormRow
        label={label}
        value={people ? "" : t(loading ? "common.loading" : "tripForm.membersUnknown")}
        accessibilityLabel={countLabel && !remaining ? `${label}, ${countLabel}` : undefined}
        trailing={preview.length ? (
          <View style={styles.avatars} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            {preview.map((person, index) => {
              const name = person.displayName.trim() ||
                (person.isCurrentActor ? members?.selfDisplayName?.trim() ?? "" : "");
              const initial = personInitials(name);
              return (
                <View key={person.personId} style={[styles.avatar, index > 0 && styles.overlap, person.isCurrentActor && styles.ownAvatar]}>
                  {initial
                    ? <UiText style={[styles.initial, person.isCurrentActor && styles.ownInitial]} numberOfLines={1} maxFontSizeMultiplier={1.2}>{initial}</UiText>
                    : <AppIcon name="person.fill" size={14} color={person.isCurrentActor ? colors.accent : colors.textSecondary} />}
                </View>
              );
            })}
            {remaining ? (
              <View style={[styles.avatar, styles.overlap, styles.overflow]}>
                <UiText style={styles.initial} maxFontSizeMultiplier={1.2}>+{formatUiNumber(remaining)}</UiText>
              </View>
            ) : null}
          </View>
        ) : null}
        disabled={loading && !people}
        onPress={() => setOpen(true)}
      />
      <TripMembersSheet
        tripId={setup?.context.tripId}
        visible={open}
        members={open ? (setup?.members ?? null) : null}
        onClose={() => setOpen(false)}
        onAddTraveler={onAddTraveler}
        accountId={showInvitation ? setup?.context.accountId : undefined}
        onSetup={onSetup}
        onInvitePerson={
          showInvitation && setup
            ? (personId) => {
                if (setup.context.generation !== getAccountGeneration()) return;
                router.push({
                  pathname: "/directed-invite",
                  params: { tripId: setup.context.tripId, personId },
                });
              }
            : undefined
        }
      />
    </>
  );
}
const createStyles = (c: UiColors) =>
  StyleSheet.create({
    setupRows: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: c.separator,
      paddingTop: visual.space.heading,
    },
    setupRow: {
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.separator,
      paddingVertical: visual.space.heading,
    },
    title: { ...visual.type.section, color: c.textPrimary },
    avatars: { flexDirection: "row", alignItems: "center" },
    avatar: {
      width: 30,
      height: 30,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: visual.radius.pill,
      borderWidth: 2,
      borderColor: c.surface,
      backgroundColor: c.controlTrack,
    },
    overlap: { marginStart: -8 },
    ownAvatar: { backgroundColor: c.accentSurface },
    initial: { ...visual.type.meta, color: c.textSecondary },
    ownInitial: { color: c.accent },
    overflow: { minWidth: 30, width: "auto", paddingHorizontal: 4 },
  });
