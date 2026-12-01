import { Stack, router, useLocalSearchParams } from "expo-router";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { TripSectionFrame } from "@/components/TripSectionFrame";
import TripRoute from "./(tabs)/trip";

// A real native Stack screen keeps the underlying My Trips tree and scroll position mounted.
export default function TripHomeRoute() {
  useUiLocale();
  const params = useLocalSearchParams<{ tripId?: string; importJobId?: string }>();
  return (
    <>
      {params.importJobId ? (
        <Stack.Toolbar placement="left">
          <Stack.Toolbar.Button
            icon="chevron.left"
            accessibilityLabel={t("capture.results.back")}
            onPress={() =>
              router.push({
                pathname: "/import-plans",
                params: { tripId: params.tripId, jobId: params.importJobId },
              })
            }
          />
        </Stack.Toolbar>
      ) : null}
      <TripSectionFrame pathname="/trip-home">
        <TripRoute />
      </TripSectionFrame>
    </>
  );
}
