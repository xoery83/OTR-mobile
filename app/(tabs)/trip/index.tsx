import { useCallback, useState, useSyncExternalStore } from "react";
import { useTripView } from "@/features/day-feed/TripViewContext";
import {
  getAccountGeneration,
  subscribeAccountGeneration,
} from "@/data/auth/accountGeneration";
import { router, useFocusEffect, useLocalSearchParams, useNavigation } from "expo-router";
import { useRoute } from "expo-router/react-navigation";
import { AccountManagementScreen } from "@/components/AccountManagementScreen";
import { readLocalTripPrincipal } from "@/data/auth/localTripAccess";
import type { MyTripsSignInIntent } from "@/features/auth/hostedSignIn";
import { openHostedTripCreate } from "@/features/day-feed/hostedTripCreate";
import { TripScreen } from "@/features/day-feed/TripScreen";
import { GlobalMenu } from "@/components/GlobalMenu";
import { TripSearchEntry } from "@/features/trip-search/TripSearchEntry";
import { NavigationContentFrame } from "@/components/navigationChrome";
export default function TripRoute({ sectionDay = false }: { sectionDay?: boolean } = {}) {
  const params = useLocalSearchParams<{
    tripId?: string;
    view?: string;
    importJobId?: string;
    tripSignIn?: string;
  }>();
  const navigation = useNavigation();
  const { key: routeKey } = useRoute();
  // Own the sign-in above Trip content, which remounts during Account activation.
  const [signInIntent, setSignInIntent] = useState<MyTripsSignInIntent | null>(null);

  useFocusEffect(useCallback(() => {
    if (!params.tripSignIn) return;
    const generation = getAccountGeneration();
    const requested = params.tripSignIn;
    const intent = requested === `CREATE:${generation}` ? "CREATE"
      : requested === `IMPORT:${generation}` ? "IMPORT" : null;
    if (!intent) {
      router.setParams({ tripSignIn: "" });
      return;
    }
    let current = true;
    void readLocalTripPrincipal().then(principal => {
      if (!current || !navigation.isFocused() || generation !== getAccountGeneration()) return;
      router.setParams({ tripSignIn: "" });
      if (principal?.kind === "SIGNED_OUT") setSignInIntent(intent);
    }, () => {
      if (current && navigation.isFocused()) router.setParams({ tripSignIn: "" });
    });
    return () => { current = false; };
  }, [navigation, params.tripSignIn]));

  function finishSignIn(signedIn?: true) {
    setSignInIntent(null);
    if (!signedIn || !navigation.isFocused()) return;
    const generation = getAccountGeneration();
    if (signInIntent === "IMPORT") {
      router.push({
        pathname: "/import-plans",
        params: { origin: "TRIPS", originGeneration: String(generation), importOriginRouteKey: routeKey },
      });
    } else if (signInIntent === "CREATE" && !openHostedTripCreate(routeKey, generation)) {
      router.setParams({ tripId: "", date: "", zone: "", view: "create" });
    }
  }

  const selectedTrip =
    !!params.tripId && !["trips", "create"].includes(params.view ?? "");
  const day = selectedTrip && (sectionDay || params.view === "day");
  const home = selectedTrip && !day;
  const generation = useSyncExternalStore(
    subscribeAccountGeneration,
    getAccountGeneration,
  );
  const { dayShellChrome } = useTripView();
  const hideActions =
    day &&
    !!dayShellChrome &&
    dayShellChrome.tripId === params.tripId &&
    dayShellChrome.generation === generation &&
    !dayShellChrome.navigationVisible;
  return (
    <>
      {!hideActions && !params.importJobId ? (
        <GlobalMenu module="TRIP" nativeToolbar />
      ) : null}
      {!hideActions ? (
        <TripSearchEntry
          nativeToolbar
          entry={selectedTrip ? "HOME" : "MY_TRIPS"}
          tripId={selectedTrip ? params.tripId : undefined}
          showUnavailableTripEdit={home}
        />
      ) : null}
      <NavigationContentFrame underlapHeader={home || day}>
        <TripScreen contentFrameManaged={!home && !day} hasBottomShell sectionDay={sectionDay} onMyTripsSignIn={setSignInIntent} />
      </NavigationContentFrame>
      {signInIntent ? (
        <AccountManagementScreen
          finishEmbeddedSignIn={finishSignIn}
          returningTripAction={signInIntent === "SIGN_IN" ? undefined : signInIntent}
        />
      ) : null}
    </>
  );
}
