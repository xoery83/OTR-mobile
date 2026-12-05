import { Stack, useLocalSearchParams } from "expo-router";
import { DirectedInviteFlow } from "@/features/people/DirectedInviteFlow";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";

export default function DirectedInviteRoute() {
  useUiLocale();
  const { tripId, personId } = useLocalSearchParams<{ tripId?: string; personId?: string }>();
  return (
    <>
      <Stack.Screen options={{ headerShown: true, title: t("people.directedInvite.title") }} />
      <DirectedInviteFlow key={JSON.stringify([tripId, personId])} tripId={tripId} personId={personId} />
    </>
  );
}
