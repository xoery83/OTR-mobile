import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { View, StyleSheet } from "react-native";
import { useNavigation } from "expo-router";
import { usePreventRemove } from "expo-router/react-navigation";
import { SheetRoutePanel } from "@/components/SheetRoutePanel";
import { TripMembersExitContext } from "@/features/day-feed/hostedTripMembers";
import { captureAccountRequestContext } from "@/data/auth/accountRequestContext";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { readNativeSelfTripNameOperations, requireAdoptedUserId } from "@/data/auth/authRepository";
import { invalidateTripFromCloud } from "@/data/sync/tripDownstreamCoordinator";
import { coreText } from "@/domain/trip/tripCoreV2";
import { UiButton, UiText } from "@/ui/controls";
import { UiTextInput } from "@/ui/forms";
import { t } from "@/ui/locale";
import { visual } from "@/ui/visual";

export function OwnTripNameSheet({ tripId, personId, isCurrent, canReturn, onClose, onConfirmed, onPeopleChanged }: {
  tripId: string;
  personId: string;
  isCurrent(): boolean;
  canReturn(): boolean;
  onClose(): void;
  onConfirmed(name: string | null): void;
  onPeopleChanged(): void;
}) {
  const navigation = useNavigation();
  const exit = useContext(TripMembersExitContext);
  const generation = getAccountGeneration();
  const [entry, setEntry] = useState<{
    scope: Awaited<ReturnType<typeof captureAccountRequestContext>> & { personId: string };
    operations: Awaited<ReturnType<typeof readNativeSelfTripNameOperations>>;
    result: Awaited<ReturnType<Awaited<ReturnType<typeof readNativeSelfTripNameOperations>>["read"]>>;
  }>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [input, setInput] = useState("");
  const [feedback, setFeedback] = useState<"pending" | "conflict">();
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  useEffect(() => {
    let active = true;
    void (async () => {
      const scope = { ...await captureAccountRequestContext(tripId, requireAdoptedUserId), personId };
      const operations = await readNativeSelfTripNameOperations();
      const result = await operations.read(scope);
      if (!active || generation !== scope.generation || generation !== getAccountGeneration()) return;
      setEntry({ scope, operations, result });
      setInput(result.observation.nickname ?? "");
    })().catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [tripId, personId, generation, attempt]);

  const ready = entry && entry.scope.tripId === tripId && entry.scope.personId === personId &&
    entry.scope.generation === generation ? entry : undefined;
  const trimmed = input.trim();
  const inputValid = coreText(256).safeParse(trimmed).success;
  const name = trimmed || null;

  const close = useCallback(() => { if (!inFlight.current) onClose(); }, [onClose]);
  useLayoutEffect(() => exit?.register(close), [exit, close]);
  usePreventRemove(busy, ({ data: { action } }) => {
    if (canReturn()) navigation.dispatch(action);
  });

  async function saveOrCheck() {
    if (!ready || !isCurrent() || inFlight.current || generation !== getAccountGeneration()) return;
    const { scope, operations, result } = ready;
    if (!result.pending && (!inputValid || name === result.observation.nickname)) return;
    inFlight.current = true;
    setBusy(true);
    setFeedback(undefined);
    try {
      const verified = result.pending
        ? await operations.recover(scope)
        : await operations.save(scope, result.observation, name);
      if (generation !== getAccountGeneration()) return;
      if (!verified) {
        setFeedback("pending");
        return;
      }
      setEntry({ ...ready, result: { observation: verified.observation, pending: false } });
      setInput(verified.observation.nickname ?? "");
      onConfirmed(verified.observation.nickname);
      if (verified.conflict) setFeedback("conflict");
      else onClose();
      try {
        await invalidateTripFromCloud(scope);
        if (generation === getAccountGeneration()) onPeopleChanged();
      } catch {
        // The server readback is already authoritative. Ordinary sync can refresh the roster.
      }
    } catch {
      const after = await operations.read(scope).catch(() => null);
      if (generation === getAccountGeneration()) {
        setEntry({ ...ready, result: after ?? { ...result, pending: true } });
        setFeedback("pending");
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <SheetRoutePanel title={t("people.selfTripName.title")} onBack={close}
      leadingIcon="close" leadingDisabled={busy} preferNativeScroll protectContentTouches>
      <View style={styles.editor}>
        {ready ? (
          <>
            <UiTextInput value={input} onChangeText={setInput}
              accessibilityLabel={t("people.selfTripName.title")}
              placeholder={t("people.selfTripName.placeholder")}
              autoCapitalize="words" editable={!busy && !ready.result.pending} />
            {feedback ? <UiText accessibilityLiveRegion="polite">
              {t(feedback === "conflict" ? "people.selfTripName.changed" : "people.selfTripName.checkAgain")}
            </UiText> : null}
            <UiButton
              label={t(ready.result.pending ? "people.selfTripName.checkSave" : "people.selfTripName.save")}
              disabled={busy || (!ready.result.pending && (!inputValid || name === ready.result.observation.nickname))}
              onPress={() => { void saveOrCheck(); }}
            />
          </>
        ) : failed ? (
          <UiButton label={t("common.tryAgain")} variant="text" onPress={() => { setFailed(false); setAttempt(value => value + 1); }} />
        ) : <UiText>{t("common.loading")}</UiText>}
      </View>
    </SheetRoutePanel>
  );
}

const styles = StyleSheet.create({
  editor: { gap: visual.space.card, paddingHorizontal: visual.space.page, paddingBottom: visual.space.card },
});
