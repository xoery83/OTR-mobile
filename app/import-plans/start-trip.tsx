import { router, useFocusEffect, useLocalSearchParams, useNavigation, useNavigationContainerRef } from "expo-router";
import { useRoute } from "expo-router/react-navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { StartTripChoices } from "@/components/StartTripSheet";
import { SheetRoutePanel } from "@/components/SheetRoutePanel";
import { useSheetMotion } from "@/components/SheetHost";
import { readStartTrip, releaseStartTrip, subscribeStartTrip } from "@/features/sheet-navigation/startTripHandoff";
import { readLocalTripDiscoveryRepository } from "@/data/repositories/tripDiscoveryRepository";
import { readLocalTripPrincipal } from "@/data/auth/localTripAccess";
import type { ReturningTripAction } from "@/features/auth/hostedSignIn";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";

export default function StartTripRoute() {
  return <HostedStartTrip />;
}

function HostedStartTrip() {
  useUiLocale();
  const { invocation } = useLocalSearchParams<{ invocation?: string }>();
  const entry = useSyncExternalStore(subscribeStartTrip, () => readStartTrip(invocation));
  const route = useRoute();
  const navigation = useNavigation();
  const rootNavigation = useNavigationContainerRef() as {
    getCurrentRoute(): { key: string } | undefined;
  };
  const opening = useRef(false);
  const [aiEntry, setAiEntry] = useState<typeof entry>();
  useEffect(() => {
    if (!entry) return;
    let active = true;
    void (async () => {
      const principal = await readLocalTripPrincipal();
      if (principal?.kind !== "ACCOUNT" || !active || readStartTrip(invocation) !== entry) return;
      const trips = await (await readLocalTripDiscoveryRepository()).readMerged();
      if (active && trips.trips.length && readStartTrip(invocation) === entry) setAiEntry(entry);
    })().catch(() => {});
    return () => { active = false; };
  }, [entry, invocation]);
  useFocusEffect(useCallback(() => { opening.current = false; }, []));
  const { requestCloseWithAction, isExitPending } = useSheetMotion();
  useEffect(() => () => {
    queueMicrotask(() => releaseStartTrip(invocation));
  }, [invocation]);

  const current = () => navigation.isFocused() && !isExitPending() && entry && readStartTrip(invocation) === entry;
  async function choose(action: ReturningTripAction) {
    if (!entry || !current() || opening.current) return;
    opening.current = true;
    const principal = entry.originRouteKey ? await readLocalTripPrincipal().catch(() => null) : null;
    opening.current = false;
    if (!current()) return;
    if (principal?.kind === "SIGNED_OUT") {
      requestCloseWithAction(() => {
        if (readStartTrip(invocation) !== entry ||
            rootNavigation.getCurrentRoute()?.key !== entry.originRouteKey) return;
        router.setParams({ tripSignIn: `${action}:${entry.generation}` });
      });
    } else if (action === "CREATE") {
      requestCloseWithAction(() => {
        if (readStartTrip(invocation) === entry) entry.create();
      });
    } else {
      opening.current = true;
      router.push({
        pathname: "/import-plans/start-trip-composer",
        params: { invocation, chooserKey: route.key, origin: "TRIPS", originGeneration: String(entry.generation) },
      });
    }
  }

  return <SheetRoutePanel title={t("actionIsland.startTrip")} action={entry && aiEntry === entry ? {
    // ui-foundation-exception: string -- native SF Symbol for AI Connections
    icon: "sparkles",
    label: t("capture.composer.aiTitle"),
    onPress: () => {
      if (!current() || opening.current) return;
      opening.current = true;
      router.push("/import-plans/ai-connections");
    },
  } : undefined}>
    {entry ? <StartTripChoices onImport={() => void choose("IMPORT")} onCreate={() => void choose("CREATE")} /> : null}
  </SheetRoutePanel>;
}
