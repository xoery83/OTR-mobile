import { useCallback, useRef, useState } from "react";
import { ActionSheetIOS, Alert, Platform } from "react-native";
import { Stack, useFocusEffect, useNavigation } from "expo-router";
import { useRoute } from "expo-router/react-navigation";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import type { ItemDeletePreview } from "@/data/repositories/tripItemDeleteRepository";
import { UiButton, UiSection } from "@/ui/controls";
import { formatUiDate, t, type MessageKey } from "@/ui/locale";
import type { ManualItineraryFamily } from "./ManualItineraryContent";

type Target = {
  family: ManualItineraryFamily;
  tripId: string;
  itemId: string;
  generation: number;
  enabled?: boolean;
  disabled?: boolean;
  isCurrent?: () => boolean;
  onDeleted: (itemId: string) => void;
};

const deleteLabelKeys: Record<ManualItineraryFamily, MessageKey> = {
  P1: "dayFeed.itemDeletePlan",
  P2: "dayFeed.itemDeleteFlightOnly",
  P3: "dayFeed.itemDeleteStay",
  P4: "dayFeed.itemDeleteRental",
  P5: "dayFeed.itemDeleteTransport",
  P6: "dayFeed.itemDeleteActivity",
};

export function itineraryItemDeleteMessage(preview: ItemDeletePreview): string {
  const date = (value: string | null) => {
    if (!value) return null;
    const instant = new Date(`${value}T12:00:00Z`);
    return Number.isFinite(instant.getTime())
      ? formatUiDate(instant, { dateStyle: "medium", timeZone: "UTC" })
      : null;
  };
  const dates = [...new Set([date(preview.startDate), date(preview.endDate)].filter(Boolean))];
  return [
    preview.title.trim() || t("dayFeed.itemDeleteUnnamed"),
    dates.join(" – ") || t("dayFeed.itemDeleteNoDate"),
    t(preview.shared ? "dayFeed.itemDeleteSharedImpact" : "dayFeed.itemDeleteLocalImpact"),
    t("dayFeed.itemDeleteLinkedImpact", {
      documents: preview.documentCount,
      bookings: preview.bookingCount,
      expenses: preview.expenseCount,
    }),
    t("dayFeed.itemDeletePreserve"),
    t("dayFeed.itemDeleteSupplier"),
  ].join("\n\n");
}

function useItineraryItemDelete({
  family, tripId, itemId, generation, enabled = true, disabled, isCurrent, onDeleted,
}: Target) {
  const title = t(deleteLabelKeys[family]);
  const scope = JSON.stringify([generation, tripId, itemId, family]);
  const active = useRef<{ scope: string; busy: boolean } | null>(null);
  const [eligibleScope, setEligibleScope] = useState<string | null>(null);
  const [busyScope, setBusyScope] = useState<string | null>(null);
  useFocusEffect(useCallback(() => {
    const life = { scope, busy: false };
    active.current = life;
    setEligibleScope(null);
    setBusyScope(null);
    if (enabled) {
      void import("@/data/repositories/tripItemDeleteRepository")
        .then(({ readItemDeletePreview }) => readItemDeletePreview(tripId, itemId, family))
        .then((preview) => {
          if (preview && active.current === life && getAccountGeneration() === generation) {
            setEligibleScope(scope);
          }
        }, () => undefined);
    }
    return () => { if (active.current === life) active.current = null; };
  }, [enabled, family, generation, itemId, scope, tripId]));

  const request = () => {
    const life = active.current;
    const current = () => active.current === life && life?.scope === scope
      && generation === getAccountGeneration() && (isCurrent?.() ?? true);
    if (!enabled || disabled || !life || life.busy || !current()) return;
    const release = () => {
      life.busy = false;
      if (active.current === life) setBusyScope(null);
    };
    const failed = () => {
      if (current()) Alert.alert(title, t("dayFeed.itemDeleteFailed"));
      release();
    };
    life.busy = true;
    setBusyScope(scope);
    void import("@/data/repositories/tripItemDeleteRepository").then(async ({ readItemDeletePreview, commitItemDelete }) => {
      if (!current()) { release(); return; }
      const preview = await readItemDeletePreview(tripId, itemId, family);
      if (!current()) { release(); return; }
      if (!preview) {
        setEligibleScope(null);
        failed();
        return;
      }
      if (preview.blocked) {
        Alert.alert(title, t(preview.blocked === "JOURNEY"
          ? "dayFeed.itemDeleteJourneyBlocked" : "dayFeed.itemDeletePendingBlocked"));
        release();
        return;
      }
      let confirmed = false;
      Alert.alert(title, itineraryItemDeleteMessage(preview), [
        { text: t("common.cancel"), style: "cancel", onPress: release },
        {
          text: title,
          style: "destructive",
          onPress: () => {
            if (confirmed) return;
            if (!current() || !life.busy) { release(); return; }
            confirmed = true;
            void commitItemDelete(preview).then(() => {
              if (current()) onDeleted(itemId);
              release();
            }, failed);
          },
        },
      ], { cancelable: false });
    }).catch(failed);
  };
  return { available: enabled && eligibleScope === scope, busy: busyScope === scope, request };
}

export function ItineraryItemDeleteFooter({
  label, ...target
}: Target & { label?: string }) {
  const deletion = useItineraryItemDelete(target);
  return deletion.available ? (
    <UiSection>
      <UiButton
        label={label ?? t(deleteLabelKeys[target.family])}
        variant="destructive"
        disabled={target.disabled || deletion.busy}
        onPress={deletion.request}
      />
    </UiSection>
  ) : null;
}

export function ItineraryDetailActions({
  editLabel, onEdit, ...target
}: Target & { editLabel: string; onEdit?: () => void }) {
  const deletion = useItineraryItemDelete(target);
  const openMenu = () => {
    const remove = t(deleteLabelKeys[target.family]);
    const cancel = t("common.cancel");
    if (Platform.OS === "ios") {
      const choices = onEdit ? [editLabel, remove, cancel] : [remove, cancel];
      const destructive = choices.length - 2;
      ActionSheetIOS.showActionSheetWithOptions(
        { options: choices, destructiveButtonIndex: destructive, cancelButtonIndex: choices.length - 1 },
        (index) => {
          if (index === destructive) deletion.request();
          else if (index === 0) onEdit?.();
        },
      );
      return;
    }
    Alert.alert(t("dayFeed.itemActions"), undefined, [
      ...(onEdit ? [{ text: editLabel, onPress: onEdit }] : []),
      { text: remove, style: "destructive", onPress: deletion.request },
      { text: cancel, style: "cancel" },
    ]);
  };
  if (!deletion.available && !onEdit) return null;
  return (
    <Stack.Toolbar placement="right">
      <Stack.Toolbar.Button
        icon={deletion.available ? "ellipsis" : "square.and.pencil"}
        accessibilityLabel={deletion.available ? t("dayFeed.itemActions") : editLabel}
        disabled={deletion.busy}
        onPress={deletion.available ? openMenu : onEdit}
      />
    </Stack.Toolbar>
  );
}

export function useFinishItineraryItemDelete(
  tripId: string,
  itemId: string,
  generation: number,
  reportManualOutcome: (tripId: string, generation: number, itemId: string) => void,
) {
  const navigation = useNavigation();
  const route = useRoute();
  return (deletedItemId: string) => {
    if (generation !== getAccountGeneration()) return;
    reportManualOutcome(tripId, generation, deletedItemId);
    const state = navigation.getState();
    const origin = state?.routes[state.index];
    if (!origin || origin.key !== route.key || !navigation.isFocused()) return;
    const params = origin.params as { tripId?: string; itemId?: string; flightOnly?: string } | undefined;
    if (params?.tripId !== tripId || params.itemId !== itemId || !navigation.canGoBack()) return;
    const previous = state.routes[state.index - 1];
    const previousParams = previous?.params as { tripId?: string } | undefined;
    if (params.flightOnly === "1" && previous?.name === origin.name && previousParams?.tripId === tripId) {
      navigation.dispatch({ type: "POP", target: state.key, source: origin.key, payload: { count: 2 } });
    } else {
      navigation.dispatch({ type: "GO_BACK", target: state.key, source: origin.key });
    }
  };
}
