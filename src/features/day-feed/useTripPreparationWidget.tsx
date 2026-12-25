import { subscribeLedgerOperationalSyncCompletion } from "@/data/operations/ledgerActivity";
import type { LocalManualRead } from "@/data/repositories/tripLocalManualReadRepository";
import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { AppState } from "react-native";
import { router, useFocusEffect } from "expo-router";
import {
  readTripPreparationSetupRepository,
  type TripPreparationSetup,
} from "@/data/repositories/tripPreparationSetupRepository";
import type { TripSetupMetadata } from "./TripSetupRows";
import {
  getAccountGeneration,
  subscribeAccountGeneration,
} from "@/data/auth/accountGeneration";
import {
  readTripPreparation,
  type TripPreparationRead,
} from "@/data/repositories/tripPreparationRepository";
import type { TripHomeWidget } from "@/features/trip/TripHomeWidgetHost";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { TripPreparationWidget } from "./TripPreparationWidget";

export function useTripPreparationWidget({
  refreshKey = 0,
  tripId,
  undated,
  showPreparation = true,
  onImport,
  onBuild,
  onOpenDay,
  onOpenItem,
  onOpenLocalItem,
  metadata,
  onEdit,
  onCover,
  onSetup,
  onPreparationReady,
}: {
  refreshKey?: number;
  tripId: string | null;
  undated: boolean;
  showPreparation?: boolean;
  onImport?: () => void;
  onBuild?: () => void;
  onOpenDay?: () => void;
  onOpenItem?: (tripId: string, itemId: string, epoch: string) => Promise<void>;
  onOpenLocalItem?: (
    tripId: string,
    itemId: string,
    expected: Pick<LocalManualRead, "scope" | "source">,
  ) => Promise<void>;
  metadata?: TripSetupMetadata;
  onEdit?: () => void;
  onCover?: () => void;
  onSetup?: (value: TripPreparationSetup | null) => void;
  onPreparationReady?: () => void;
}): TripHomeWidget | null {
  useUiLocale();
  const generation = useSyncExternalStore(
    subscribeAccountGeneration,
    getAccountGeneration,
  );
  const [read, setRead] = useState<TripPreparationRead | null>(null);
  const [state, setState] = useState<"LOADING" | "READY" | "UNAVAILABLE">("LOADING");
  const [setup, setSetup] = useState<TripPreparationSetup | null>(null);
  const request = useRef(0);
  const observedAccount = useRef<{ tripId: string; generation: number; accountId: string } | null>(null);
  const metadataEdit = useRef<{
    tripId: string | null;
    generation: number;
    onEdit?: () => void;
    active: boolean;
  } | null>(null);
  useLayoutEffect(() => {
    const current = { tripId, generation, onEdit, active: true };
    metadataEdit.current = current;
    return () => {
      current.active = false;
    };
  }, [tripId, generation, onEdit]);

  const load = useCallback(async () => {
    const ticket = ++request.current;
    if (!tripId) return;
    // Keep a scoped local projection visible during refresh; failure still clears it.
    setState((previous) => (previous === "READY" ? previous : "LOADING"));
    try {
      const [value, facts] = await Promise.all([
        showPreparation
          ? readTripPreparation().then((reader) => reader.read(tripId)).catch(() => null)
          : Promise.resolve(null),
        readTripPreparationSetupRepository()
          .then((reader) => reader.read(tripId))
          .catch(() => null),
      ]);
      if (request.current !== ticket || generation !== getAccountGeneration()) return;
      setRead(value);
      const scopedFacts =
        facts &&
        facts.context.tripId === tripId &&
        (!value || facts.context.accountId === value.scope.accountId) &&
        facts.context.generation === generation
          ? facts
          : null;
      const accountId = value?.scope.accountId ?? scopedFacts?.context.accountId;
      observedAccount.current = accountId ? { tripId, generation, accountId } : null;
      setSetup(scopedFacts);
      onSetup?.(scopedFacts);
      setState(value ? "READY" : "UNAVAILABLE");
      if (showPreparation) onPreparationReady?.();
    } catch {
      if (request.current === ticket && generation === getAccountGeneration()) {
        observedAccount.current = null;
        setRead(null);
        setSetup(null);
        onSetup?.(null);
        setState("UNAVAILABLE");
        if (showPreparation) onPreparationReady?.();
      }
    }
    // A committed manual mutation invalidates this retained projection even while Home stays mounted.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tripId, generation, onSetup, refreshKey, showPreparation, onPreparationReady]);
  const cancelPending = useCallback(() => {
    request.current++;
  }, []);
  useFocusEffect(
    useCallback(() => {
      let active = true;
      void Promise.resolve().then(() => {
        if (active) void load();
      });
      const sub = AppState.addEventListener("change", (value) => {
        if (value === "active") void load();
      });
      const stopSync = subscribeLedgerOperationalSyncCompletion((event) => {
        if (
          active &&
          event.generation === generation &&
          generation === getAccountGeneration() &&
          event.accountId === observedAccount.current?.accountId &&
          observedAccount.current?.generation === generation &&
          tripId && observedAccount.current.tripId === tripId &&
          event.journeyIds.includes(tripId)
        )
          void load();
      });
      return () => {
        stopSync();
        active = false;
        cancelPending();
        sub.remove();
      };
    }, [load, cancelPending, generation, tripId]),
  );
  const visible =
    read?.scope.tripId === tripId && read.scope.generation === generation ? read : null;
  const visibleSetup =
    setup?.context.tripId === tripId &&
    (!visible || setup.context.accountId === visible.scope.accountId) &&
    setup.context.generation === generation
      ? setup
      : null;
  const openCurrency = async () => {
    if (!tripId || !visibleSetup || generation !== getAccountGeneration()) return;
    const ticket = request.current;
    try {
      const reader = await readTripPreparationSetupRepository();
      const facts = await reader.read(tripId);
      if (
        request.current !== ticket ||
        generation !== getAccountGeneration() ||
        facts.context.tripId !== tripId ||
        facts.context.accountId !== visibleSetup.context.accountId ||
        facts.context.generation !== generation ||
        facts.currency.state !== "AVAILABLE" ||
        facts.currency.permission !== "OWNER" ||
        facts.currency.lock !== "NOT_OBSERVED"
      )
        return;
      router.push({ pathname: "/trip-currency", params: { journeyId: tripId } });
    } catch {
      // An unavailable Ledger authority cannot authorize a currency action.
    }
  };
  const act = async (callback: () => void, needsPlan = false, itemId?: string) => {
    if (!tripId || generation !== getAccountGeneration()) return;
    const ticket = request.current;
    try {
      const reader = await readTripPreparation();
      if (itemId) {
        const expected = visible?.sourceToken;
        if (
          !expected ||
          expected.scope.tripId !== tripId ||
          expected.scope.generation !== generation
        )
          return;
        const resolved = await reader.resolveItemFromSource(tripId, itemId, expected);
        if (
          !resolved ||
          request.current !== ticket ||
          generation !== getAccountGeneration()
        )
          return;
        if (
          resolved.item.localState === "PENDING" &&
          expected.kind !== "ACCEPTED" &&
          onOpenLocalItem
        ) {
          await onOpenLocalItem(tripId, itemId, {
            scope: expected.scope,
            source: { kind: "LOCAL_MANUAL_COMMITTED", fingerprint: expected.fingerprint },
          });
        } else if (
          resolved.item.localState === "ACCEPTED" &&
          resolved.epoch &&
          onOpenItem
        ) {
          await onOpenItem(tripId, itemId, resolved.epoch);
        }
        return;
      }
      const current = await reader.read(tripId);
      if (
        !current ||
        !visible ||
        current.scope.accountId !== visible.scope.accountId ||
        current.epoch !== visible.epoch ||
        (needsPlan && !current.canPlan)
      )
        return;
      if (request.current !== ticket || generation !== getAccountGeneration()) return;
      callback();
    } catch {
      if (request.current === ticket && generation === getAccountGeneration())
        setState("UNAVAILABLE");
    }
  };
  if (!tripId || !showPreparation) return null;
  const title = t(
    visible?.preparation.itemCount === 0
      ? "tripForm.prepare"
      : undated
        ? "tripHome.preparation.undated"
        : "tripHome.preparation.title",
  );
  return {
    id: "preparation",
    title,
    content: (
      <TripPreparationWidget
        setup={visibleSetup}
        metadata={metadata}
        onEdit={
          onEdit
            ? () => {
                const current = metadataEdit.current;
                if (
                  current?.active &&
                  current.tripId === tripId &&
                  current.generation === generation &&
                  generation === getAccountGeneration()
                )
                  current.onEdit?.();
              }
            : undefined
        }
        onCover={
          visible && onCover
            ? () => {
                void act(onCover);
              }
            : undefined
        }
        onCurrency={
          visibleSetup
            ? () => {
                void openCurrency();
              }
            : undefined
        }
        value={visible?.preparation ?? null}
        state={visible ? state : state === "READY" ? "UNAVAILABLE" : state}
        copy={{
          title,
          empty: t("tripHome.preparation.empty"),
          recent: t("tripHome.preparation.recent"),
          loading: t("tripHome.preparation.loading"),
          unavailable: t("tripHome.preparation.unavailable"),
          importPlans: t("tripHome.preparation.import"),
          buildItinerary: t("tripHome.preparation.build"),
          importMore: t("tripHome.preparation.more"),
          openDay: t("tripHome.preparation.day"),
          families: {
            P1: t("tripHome.preparation.P1"),
            P2: t("tripHome.preparation.P2"),
            P3: t("tripHome.preparation.P3"),
            P4: t("tripHome.preparation.P4"),
            P5: t("tripHome.preparation.P5"),
            P6: t("tripHome.preparation.P6"),
          },
        }}
        onImport={
          visible?.canPlan && onImport
            ? () => {
                void act(onImport, true);
              }
            : undefined
        }
        onBuildItinerary={
          visible?.canPlan && onBuild
            ? () => {
                void act(onBuild, true);
              }
            : undefined
        }
        onOpenDay={
          visible && onOpenDay
            ? () => {
                void act(onOpenDay);
              }
            : undefined
        }
        onOpenItem={
          visible?.sourceToken && (onOpenItem || onOpenLocalItem)
            ? (itemId) => {
                void act(() => {}, false, itemId);
              }
            : undefined
        }
      />
    ),
  };
}
