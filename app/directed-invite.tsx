import { Stack, useLocalSearchParams } from "expo-router";
import { DirectedInviteFlow } from "@/features/people/DirectedInviteFlow";
import { readTargetedInvitePresentation } from "@/features/people/targetedInvitePresentation";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";

export default function DirectedInviteRoute() {
  useUiLocale();
  const { tripId, personId } = useLocalSearchParams<{
    tripId?: string;
    personId?: string;
  }>();
  const presentation = readTargetedInvitePresentation(tripId, personId);
  return (
    <>
      <Stack.Screen
        options={{
          headerShown: true,
          title: presentation?.person.displayName
            ? t("people.targetedInvite.title", { name: presentation.person.displayName })
            : t("people.targetedInvite.genericTitle"),
        }}
      />
      <DirectedInviteFlow
        key={JSON.stringify([tripId, personId])}
        tripId={tripId}
        personId={personId}
        presentation={presentation}
      />
    </>
  );
}
