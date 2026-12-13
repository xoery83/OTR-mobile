import { useEffect, useState, useSyncExternalStore } from "react";
import { StyleSheet, View } from "react-native";
import {
  getAccountGeneration,
  subscribeAccountGeneration,
} from "@/data/auth/accountGeneration";
import { formatUiNumber, t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { visual } from "@/ui/visual";
import { ImmersiveSectionBody, ImmersiveSectionCard } from "./ImmersiveSectionCard";
import { ReadFactTag } from "./ReadFactTag";
import { participationLabel, type ReadParticipation } from "./bookingReadPresentation";

export function ImmersiveParticipantsCard({
  participation,
  onPress,
}: {
  participation?: ReadParticipation;
  onPress?: () => void;
}) {
  useUiLocale();
  const generation = useSyncExternalStore(
    subscribeAccountGeneration,
    getAccountGeneration,
    getAccountGeneration,
  );
  const ids =
    participation?.mode === "SELECTED_MEMBERS"
      ? [...new Set(participation.personIds)]
      : participation?.mode === "SELF" && participation.selfPersonId
        ? [participation.selfPersonId]
        : [];
  const tripId = ids.length ? participation?.tripId : undefined;
  const [roster, setRoster] = useState<{
    tripId: string;
    generation: number;
    names: Map<string, string>;
  } | null>(null);

  useEffect(() => {
    if (!tripId) return;
    let current = true;
    void import("@/data/repositories/tripPreparationSetupRepository")
      .then(({ readTripPreparationSetupRepository }) =>
        readTripPreparationSetupRepository(),
      )
      .then((repository) => repository.read(tripId))
      .then(({ context, members }) => {
        if (
          !current ||
          getAccountGeneration() !== generation ||
          context.tripId !== tripId ||
          context.generation !== generation
        )
          return;
        const names = new Map<string, string>();
        if (members.state === "AVAILABLE") {
          for (const person of members.people) {
            const name =
              person.displayName.trim() ||
              (person.isCurrentActor ? members.selfDisplayName?.trim() : undefined);
            if (name) names.set(person.personId, name);
          }
        }
        setRoster({ tripId, generation, names });
      })
      .catch(() => {
        if (current && getAccountGeneration() === generation) setRoster(null);
      });
    return () => {
      current = false;
    };
  }, [tripId, generation]);

  const names =
    roster?.tripId === tripId && roster?.generation === generation
      ? roster.names
      : undefined;
  const visible = ids.flatMap((id) => {
    const name = names?.get(id);
    return name ? [{ id, name }] : [];
  });
  const remaining = ids.length - visible.length;
  const fallback = visible.length
    ? remaining
      ? t(
          remaining === 1 ? "fidelity.moreParticipants.one" : "fidelity.moreParticipants",
          {
            count: formatUiNumber(remaining),
          },
        )
      : null
    : participationLabel(participation);

  return visible.length || fallback ? (
    <ImmersiveSectionCard
      title={t("tripCreate.planParticipants")}
      onPress={onPress ?? participation?.onOpen}
      accessibilityValue={[...visible.map(({ name }) => name), fallback]
        .filter(Boolean)
        .join(" · ")}
    >
      <ImmersiveSectionBody>
        <View style={styles.tags}>
          {visible.map(({ id, name }) => (
            <ReadFactTag key={id} label={name} />
          ))}
          {fallback ? <ReadFactTag label={fallback} /> : null}
        </View>
      </ImmersiveSectionBody>
    </ImmersiveSectionCard>
  ) : null;
}

const styles = StyleSheet.create({
  tags: { flexDirection: "row", flexWrap: "wrap", gap: visual.space.heading },
});
