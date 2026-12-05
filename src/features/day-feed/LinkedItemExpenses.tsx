import { useCallback, useRef, useState } from "react";
import { ActionSheetIOS, Alert, Platform } from "react-native";
import { SheetActionOverlay } from "@/components/SheetActionOverlay";
import { subscribeLedgerOperationalSyncCompletion } from "@/data/operations/ledgerActivity";
import { router, useFocusEffect, useNavigation } from "expo-router";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import {
  readNewExpenseItemSource,
  observeLedgerItemExpenses,
  openExpenseItemRelations,
  type readLedgerItemExpenses,
} from "@/data/operations/ledgerExpenseTripItems";
import { formatLedgerDate, formatLedgerMoney } from "@/features/ledger/format";
import { UiText } from "@/ui/controls";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";

import { isValidMoney } from "@/domain/ledger/money";
import { MoneyText } from "@/features/ledger/MoneyText";
import { ImmersiveSectionCard, ImmersiveSectionRow } from "./ImmersiveSectionCard";

type Scope = { tripId: string; itemId: string; generation: number; onAdd?: () => void };

export function LinkedItemExpenses(props: Scope) {
  return <LinkedExpenses key={JSON.stringify([props.tripId, props.itemId, props.generation])} {...props} />;
}

function LinkedExpenses({ tripId, itemId, generation, onAdd }: Scope) {
  useUiLocale();
  const navigation = useNavigation();
  const [links, setLinks] = useState<{
    rows: Awaited<ReturnType<typeof readLedgerItemExpenses>>;
    resolve: ReturnType<typeof observeLedgerItemExpenses>["resolve"];
  } | null>(null);
  const [choices, setChoices] = useState<Awaited<ReturnType<typeof openExpenseItemRelations>>>(null);
  const [showChoices, setShowChoices] = useState(false);
  const [failed, setFailed] = useState(false);
  const [canAdd, setCanAdd] = useState(false);
  const hasAdd = Boolean(onAdd);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const current = () => navigation.isFocused() && generation === getAccountGeneration();
  useFocusEffect(useCallback(() => {
    let active = true;
    let revision = 0;
    const refresh = () => {
      const latest = ++revision;
      if (hasAdd) void readNewExpenseItemSource(itemId, tripId, generation).then(source => {
        if (active && latest === revision && generation === getAccountGeneration()) setCanAdd(Boolean(source));
      }).catch(() => {
        if (active && latest === revision && generation === getAccountGeneration()) setCanAdd(false);
      });
      void openExpenseItemRelations(itemId, tripId, generation).then((state) => {
        if (!active || latest !== revision || generation !== getAccountGeneration()) return;
        setChoices(state);
        if (!state?.change) setShowChoices(false);
      }).catch(() => {
        if (active && latest === revision && generation === getAccountGeneration()) {
          setChoices(null);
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
  }, [tripId, itemId, generation, hasAdd]));

  if (generation !== getAccountGeneration()) return null;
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
  const openUnlinkMenu = (choice: NonNullable<typeof choices>["choices"][number]) => {
    if (!current()) return;
    const unlink = t("expense.unlinkItem");
    const cancel = t("common.cancel");
    const confirm = () => {
      if (!current()) return;
      Alert.alert(unlink, t("expense.unlinkItemHelp"), [
        { text: cancel, style: "cancel" },
        { text: unlink, onPress: () => void change(choice) },
      ]);
    };
    if (Platform.OS === "ios")
      ActionSheetIOS.showActionSheetWithOptions({
        options: [unlink, cancel],
        destructiveButtonIndex: 0,
        cancelButtonIndex: 1,
      }, (index) => { if (index === 0) confirm(); });
    else confirm();
  };
  const rows = links?.rows ?? [];
  const first = rows[0]?.original;
  const canManage = Boolean(choices?.change && !choices.pending && choices.choices.length);
  const canLinkExisting = canManage && Boolean(choices?.choices.some(choice => !choice.linkId));
  const linkedChoices = new Map(choices?.choices.flatMap(choice =>
    choice.linkId ? [[choice.expenseId, choice] as const] : [],
  ));
  const linkedRows = rows.filter(row => row.linkedServerId);
  const searchExisting = () => {
    if (!current() || !canLinkExisting) return;
    setShowChoices(false);
    router.push({
      pathname: "/expenses/search",
      params: { journeyId: tripId, linkItemId: itemId, linkGeneration: String(generation) },
    });
  };
  const total = first && rows.length > 1 && rows.every(({ original }) =>
    isValidMoney(original) && original.currency === first.currency && original.scale === first.scale,
  ) ? { ...first, minor: Number(rows.reduce((minor, row) => minor + BigInt(row.original.minor), 0n)) } : null;
  const showManagement = () => {
    if (!current()) return;
    setFailed(false);
    setShowChoices(true);
  };
  const add = () => {
    if (!onAdd || !canAdd || !current()) return;
    if (rows.length || !canLinkExisting) {
      onAdd();
      return;
    }
    Alert.alert(t("fidelity.expensesTitle"), undefined, [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("fidelity.linkExpense"), onPress: searchExisting },
      { text: t("fidelity.addExpense"), onPress: () => { if (current()) onAdd(); } },
    ]);
  };
  if (!rows.length && !canAdd && !canLinkExisting && !choices?.pending && !choices?.waitingForExpense && !choices?.needsReview) return null;
  return (
    <ImmersiveSectionCard title={t("fidelity.expensesTitle")} icon="wallet.bifold" count={rows.length}
      manage={rows.length && canManage ? { label: t("expense.manageItemLinks"), onPress: showManagement } : undefined}>
      {rows.map(({ id, title, original, date }) => (
        <ImmersiveSectionRow key={id} title={title} meta={date ? formatLedgerDate(date) : undefined}
          icon="receipt" amount={<MoneyText {...original} />} amountLabel={formatLedgerMoney(original.minor, original.currency, original.scale)}
          onPress={() => {
            void links?.resolve(id).then((entry) => {
              if (!entry || !current()) return;
              router.push({ pathname: "/trip-expense/[id]", params: { id: entry.id } });
            }).catch(() => undefined);
          }}
        />
      ))}
      {total && isValidMoney(total) ? (
        <ImmersiveSectionRow title={t("fidelity.totalLinkedExpenses")} amount={<MoneyText {...total} />} />
      ) : null}
      {choices?.pending || choices?.waitingForExpense ? <UiText>{t("expense.itemLinkSyncing")}</UiText> : null}
      {choices?.needsReview ? <UiText>{t("tripCreate.itemNeedsAttention")}</UiText> : null}
      {canAdd ? (
        <ImmersiveSectionRow title={t("fidelity.addExpense")} icon="plus.circle" action onPress={add} />
      ) : !rows.length && canLinkExisting ? (
        <ImmersiveSectionRow title={t("fidelity.linkExpense")} icon="plus.circle" action onPress={searchExisting} />
      ) : null}
      {showChoices && current() ? (
        <SheetActionOverlay compact title={t("expense.manageItemLinks")} busy={saving} onClose={() => setShowChoices(false)}>
            {failed ? <UiText accessibilityRole="alert">{t("expense.itemLinkFailed")}</UiText> : null}
            {linkedRows.map((row) => {
              const choice = row.linkedServerId ? linkedChoices.get(row.linkedServerId) : undefined;
              return (
                <ImmersiveSectionRow key={row.id} title={row.title}
                  amount={<MoneyText {...row.original} />}
                  menu={choice ? {
                    label: t("expense.itemLinkActions", { title: row.title }),
                    disabled: saving || Boolean(choices?.pending),
                    onPress: () => openUnlinkMenu(choice),
                  } : undefined} />
              );
            })}
            {canLinkExisting ? (
              <ImmersiveSectionRow title={t("fidelity.linkExpense")} icon="magnifyingglass"
                action onPress={searchExisting} />
            ) : null}
        </SheetActionOverlay>
      ) : null}
    </ImmersiveSectionCard>
  );
}
