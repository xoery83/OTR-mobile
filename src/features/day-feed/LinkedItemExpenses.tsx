import { useCallback, useRef, useState } from "react";
import { Alert } from "react-native";
import { SheetActionOverlay } from "@/components/SheetActionOverlay";
import { subscribeLedgerOperationalSyncCompletion } from "@/data/operations/ledgerActivity";
import { router, useFocusEffect, useNavigation } from "expo-router";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import {
  observeLedgerItemExpenses,
  openExpenseItemRelations,
  type readLedgerItemExpenses,
} from "@/data/operations/ledgerExpenseTripItems";
import { formatLedgerMoney } from "@/features/ledger/format";
import { UiButton, UiSection, UiText } from "@/ui/controls";
import { UiFormRow } from "@/ui/forms";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";

type Scope = { tripId: string; itemId: string; generation: number };

export function LinkedItemExpenses(props: Scope) {
  return <LinkedExpenses key={JSON.stringify([props.tripId, props.itemId, props.generation])} {...props} />;
}

function LinkedExpenses({ tripId, itemId, generation }: Scope) {
  useUiLocale();
  const navigation = useNavigation();
  const [links, setLinks] = useState<{
    rows: Awaited<ReturnType<typeof readLedgerItemExpenses>>;
    resolve: ReturnType<typeof observeLedgerItemExpenses>["resolve"];
  } | null>(null);
  const [choices, setChoices] = useState<Awaited<ReturnType<typeof openExpenseItemRelations>>>(null);
  const [showChoices, setShowChoices] = useState(false);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const current = () => navigation.isFocused() && generation === getAccountGeneration();
  useFocusEffect(useCallback(() => {
    let active = true;
    let revision = 0;
    const refresh = () => {
      const latest = ++revision;
      setChoices(null);
      void openExpenseItemRelations(itemId, tripId, generation).then((state) => {
        if (!active || latest !== revision || generation !== getAccountGeneration()) return;
        setChoices(state);
        if (!state?.change) setShowChoices(false);
      }).catch(() => {
        if (active && latest === revision && generation === getAccountGeneration()) {
          setShowChoices(false);
        }
      });
    };
    refresh();
    const stop = subscribeLedgerOperationalSyncCompletion((event) => {
      if (event.generation === generation && event.journeyIds.includes(tripId)) refresh();
    });
    const observer = observeLedgerItemExpenses(itemId, tripId, generation, (rows) =>
      setLinks(rows.length ? { rows, resolve: observer.resolve } : null),
    );
    return () => {
      active = false;
      setShowChoices(false);
      stop();
      observer.dispose();
    };
  }, [tripId, itemId, generation]));

  if ((!links && !choices && !showChoices) || generation !== getAccountGeneration()) return null;
  const change = async (choice: NonNullable<typeof choices>["choices"][number]) => {
    if (!choices?.change || choices.pending || busy.current || !current()) return;
    busy.current = true;
    setSaving(true);
    setFailed(false);
    try {
      await choices.change(choice);
      if (!current()) return;
      setShowChoices(false);
      const refreshed = await openExpenseItemRelations(itemId, tripId, generation).catch(() => null);
      if (current() && refreshed) setChoices(refreshed);
    } catch {
      if (current()) setFailed(true);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };
  return (
    <UiSection title={t("expense.linkedExpenses")}>
      {links?.rows.map(({ id, title, original }) => (
        <UiFormRow
          key={id}
          label={title}
          value={formatLedgerMoney(original.minor, original.currency, original.scale)}
          onPress={() => {
            void links.resolve(id).then((current) => {
              if (!current || !navigation.isFocused() || generation !== getAccountGeneration()) return;
              router.push({ pathname: "/trip-expense/[id]", params: { id: current.id } });
            }).catch(() => undefined);
          }}
        />
      ))}
      {choices?.pending || choices?.waitingForExpense ? <UiText>{t("tripCreate.itemPending")}</UiText> : null}
      {choices?.needsReview ? <UiText>{t("tripCreate.itemNeedsAttention")}</UiText> : null}
      {choices?.change && !choices.pending ? (
        <UiButton variant="secondary" label={t("expense.manageItemLinks")} onPress={() => {
          if (current()) {
            setFailed(false);
            setShowChoices(true);
          }
        }} />
      ) : null}
      {showChoices && current() ? (
        <SheetActionOverlay title={t("expense.manageItemLinks")} busy={saving} onClose={() => setShowChoices(false)}>
            {failed ? <UiText accessibilityRole="alert">{t("expense.itemLinkFailed")}</UiText> : null}
            {choices ? choices.choices.map((choice) => (
              <UiFormRow key={choice.expenseId} label={choice.title} disabled={saving || Boolean(choices.pending)}
                value={t(choice.linkId ? "expense.unlinkItem" : "fidelity.linkExpense")}
                onPress={() => {
                  if (!choice.linkId) void change(choice);
                  else Alert.alert(t("expense.unlinkItem"), t("expense.unlinkItemHelp"), [
                    { text: t("common.cancel"), style: "cancel" },
                    { text: t("expense.unlinkItem"), onPress: () => void change(choice) },
                  ]);
                }} />
            )) : <UiText>{t("common.loading")}</UiText>}
            {choices && !choices.choices.length ? <UiText>{t("expense.noItemLinkChoices")}</UiText> : null}
        </SheetActionOverlay>
      ) : null}
    </UiSection>
  );
}
