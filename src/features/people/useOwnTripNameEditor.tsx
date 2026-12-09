import { useEffect, useRef, useState } from "react";
import { View, StyleSheet } from "react-native";
import { captureAccountRequestContext } from "@/data/auth/accountRequestContext";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { readNativeSelfTripNameOperations, requireAdoptedUserId } from "@/data/auth/authRepository";
import { invalidateTripFromCloud } from "@/data/sync/tripDownstreamCoordinator";
import { coreText } from "@/domain/trip/tripCoreV2";
import { UiButton, UiSection, UiText } from "@/ui/controls";
import { UiTextInput } from "@/ui/forms";
import { t } from "@/ui/locale";
import { visual } from "@/ui/visual";

export function useOwnTripNameEditor(tripId: string | undefined, personId: string | undefined, onChanged: () => void) {
  const generation = getAccountGeneration();
  const [entry, setEntry] = useState<{
    scope: Awaited<ReturnType<typeof captureAccountRequestContext>> & { personId: string };
    operations: Awaited<ReturnType<typeof readNativeSelfTripNameOperations>>;
    result: Awaited<ReturnType<Awaited<ReturnType<typeof readNativeSelfTripNameOperations>>["read"]>>;
  }>();
  const [visible, setVisible] = useState(false);
  const [input, setInput] = useState("");
  const [feedback, setFeedback] = useState<"pending" | "conflict">();
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  useEffect(() => {
    if (!tripId || !personId) return;
    let active = true;
    void (async () => {
      const scope = { ...await captureAccountRequestContext(tripId, requireAdoptedUserId), personId };
      const operations = await readNativeSelfTripNameOperations();
      const result = await operations.read(scope);
      if (active && generation === getAccountGeneration()) setEntry({ scope, operations, result });
    })().catch(() => {});
    return () => {
      active = false;
      setEntry(undefined);
      setVisible(false);
    };
  }, [tripId, personId, generation]);

  const ready = entry && entry.scope.tripId === tripId && entry.scope.personId === personId &&
    entry.scope.generation === generation ? entry : undefined;
  const trimmed = input.trim();
  const inputValid = coreText(256).safeParse(trimmed).success;
  const name = trimmed || null;

  const open = ready ? () => {
    if (ready.scope.generation !== getAccountGeneration()) return;
    setFeedback(undefined);
    setInput(ready.result.observation.nickname ?? "");
    setVisible(true);
  } : undefined;

  async function saveOrCheck() {
    if (!ready || inFlight.current || generation !== getAccountGeneration()) return;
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
      if (verified.conflict) setFeedback("conflict");
      else setVisible(false);
      try {
        await invalidateTripFromCloud(scope);
        if (generation === getAccountGeneration()) onChanged();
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

  return {
    open,
    confirmedName: ready?.result.observation.nickname,
    editor: visible && ready ? (
      <UiSection title={t("people.selfTripName.title")}>
        <View style={styles.editor}>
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
          <UiButton label={t("common.cancel")} variant="text" disabled={busy} onPress={() => setVisible(false)} />
        </View>
      </UiSection>
    ) : null,
  };
}

const styles = StyleSheet.create({
  editor: { gap: visual.space.card },
});
