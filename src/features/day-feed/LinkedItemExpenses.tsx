import { createContext, useCallback, useContext, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { ActionSheetIOS, Alert, Platform, View } from "react-native";
import { SheetRoutePanel } from "@/components/SheetRoutePanel";
import { useSheetMotion } from "@/components/SheetHost";
import { visual } from "@/ui/visual";
import { subscribeLedgerOperationalSyncCompletion } from "@/data/operations/ledgerActivity";
import { router, useFocusEffect, useNavigation } from "expo-router";
import { getAccountGeneration, subscribeAccountGeneration } from "@/data/auth/accountGeneration";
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

function useLinkedExpenseRelations({ tripId, itemId, generation, onAdd }: Scope) {
  const navigation = useNavigation();
  const [links, setLinks] = useState<{
    rows: Awaited<ReturnType<typeof readLedgerItemExpenses>>;
    resolve: ReturnType<typeof observeLedgerItemExpenses>["resolve"];
  } | null>(null);
  const [choices, setChoices] = useState<Awaited<ReturnType<typeof openExpenseItemRelations>>>(null);
  const [canAdd, setCanAdd] = useState(false);
  const hasAdd = Boolean(onAdd);
  const current = () => navigation.isFocused() && generation === getAccountGeneration();
  useFocusEffect(useCallback(() => {
    let active = true;
    let revision = 0;
    const refresh = () => {
      if (generation !== getAccountGeneration()) return;
      const latest = ++revision;
      if (hasAdd) void readNewExpenseItemSource(itemId, tripId, generation).then(source => {
        if (active && latest === revision && generation === getAccountGeneration()) setCanAdd(Boolean(source));
      }).catch(() => {
        if (active && latest === revision && generation === getAccountGeneration()) setCanAdd(false);
      });
      void openExpenseItemRelations(itemId, tripId, generation).then((state) => {
        if (!active || latest !== revision || generation !== getAccountGeneration()) return;
        setChoices(state);
      }).catch(() => {
        if (active && latest === revision && generation === getAccountGeneration()) setChoices(null);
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
      stop();
      observer.dispose();
    };
  }, [tripId, itemId, generation, hasAdd]));

  const canManage = Boolean(choices?.change && !choices.pending && choices.choices.length);
  const canLinkExisting = canManage && Boolean(choices?.choices.some(choice => !choice.linkId));
  return { links, choices, canAdd, canManage, canLinkExisting, current };
}

function openExpenseLinkSearch({ tripId, itemId, generation }: Scope) {
  if (generation !== getAccountGeneration()) return;
  router.push({
    pathname: "/expenses/search",
    params: { journeyId: tripId, linkItemId: itemId, linkGeneration: String(generation) },
  });
}

function LinkedExpenses(scope: Scope) {
  useUiLocale();
  const { tripId, itemId, generation, onAdd } = scope;
  const { links, choices, canAdd, canManage, canLinkExisting, current } = useLinkedExpenseRelations(scope);
  if (generation !== getAccountGeneration()) return null;
  const rows = links?.rows ?? [];
  const first = rows[0]?.original;
  const searchExisting = () => {
    if (current() && canLinkExisting) openExpenseLinkSearch(scope);
  };
  const total = first && rows.length > 1 && rows.every(({ original }) =>
    isValidMoney(original) && original.currency === first.currency && original.scale === first.scale,
  ) ? { ...first, minor: Number(rows.reduce((minor, row) => minor + BigInt(row.original.minor), 0n)) } : null;
  const showManagement = () => {
    if (!current()) return;
    router.push({
      pathname: "/trip-item-expense-links",
      params: { tripId, itemId, generation: String(generation) },
    });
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
    </ImmersiveSectionCard>
  );
}

export const LinkedExpenseManagementBusy = createContext<RefObject<boolean> | null>(null);

export function LinkedExpenseManagement(scope: Scope) {
  useUiLocale();
  const activeGeneration = useSyncExternalStore(subscribeAccountGeneration, getAccountGeneration);
  const { requestClose, requestCloseWithAction, isExitPending } = useSheetMotion();
  const { links, choices, canLinkExisting, current } = useLinkedExpenseRelations(scope);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const localBusy = useRef(false);
  const busy = useContext(LinkedExpenseManagementBusy) ?? localBusy;
  const canAct = () => current() && !busy.current && !isExitPending();
  const change = async (choice: NonNullable<typeof choices>["choices"][number]) => {
    if (!choices?.change || choices.pending || !canAct()) return;
    busy.current = true;
    setSaving(true);
    setFailed(false);
    try {
      await choices.change(choice);
      busy.current = false;
      if (current()) requestClose();
    } catch {
      if (current()) setFailed(true);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };
  const openUnlinkMenu = (choice: NonNullable<typeof choices>["choices"][number]) => {
    if (!canAct()) return;
    const unlink = t("expense.unlinkItem");
    const cancel = t("common.cancel");
    const confirm = () => {
      if (!canAct()) return;
      Alert.alert(unlink, t("expense.unlinkItemHelp"), [
        { text: cancel, style: "cancel" },
        { text: unlink, style: "destructive", onPress: () => void change(choice) },
      ]);
    };
    // The iPad action-sheet popover lets outside taps reach the underlying sheet.
    if (Platform.OS === "ios" && !Platform.isPad)
      ActionSheetIOS.showActionSheetWithOptions({
        options: [unlink, cancel],
        destructiveButtonIndex: 0,
        cancelButtonIndex: 1,
      }, (index) => { if (index === 0) confirm(); });
    else confirm();
  };
  const linkedChoices = new Map(choices?.choices.flatMap(choice =>
    choice.linkId ? [[choice.expenseId, choice] as const] : [],
  ));
  const linkedRows = links?.rows.filter(row => row.linkedServerId) ?? [];
  return (
    <SheetRoutePanel title={t("expense.manageItemLinks")} leadingDisabled={saving}>
      {scope.generation === activeGeneration ? (
        <View style={{ paddingHorizontal: visual.space.page }}>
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
              action disabled={saving} onPress={() => {
                if (canAct()) requestCloseWithAction(() => openExpenseLinkSearch(scope));
              }} />
          ) : null}
        </View>
      ) : null}
    </SheetRoutePanel>
  );
}
