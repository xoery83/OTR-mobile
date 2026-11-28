import { useCallback, useState } from "react";
import { router, useFocusEffect, useNavigation } from "expo-router";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import {
  observeLedgerItemExpenses,
  type readLedgerItemExpenses,
} from "@/data/operations/ledgerExpenseTripItems";
import { formatLedgerMoney } from "@/features/ledger/format";
import { UiSection } from "@/ui/controls";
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
  useFocusEffect(useCallback(() => {
    const observer = observeLedgerItemExpenses(itemId, tripId, generation, (rows) =>
      setLinks(rows.length ? { rows, resolve: observer.resolve } : null),
    );
    return observer.dispose;
  }, [tripId, itemId, generation]));

  if (!links || generation !== getAccountGeneration()) return null;
  return (
    <UiSection title={t("expense.linkedExpenses")}>
      {links.rows.map(({ id, title, original }) => (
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
    </UiSection>
  );
}
