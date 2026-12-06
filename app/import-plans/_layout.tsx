import { useGlobalSearchParams, useLocalSearchParams, useNavigation, usePathname } from "expo-router";
import { useRoute } from "expo-router/react-navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SheetRouteLayout } from "@/components/SheetRouteLayout";
import { useUiTheme } from "@/ui/theme";
import { ImportReviewDraftContext, type ImportReviewDraft } from "@/features/capture/importReviewDraft";
import { subscribeAccountGeneration } from "@/data/auth/accountGeneration";
import { createFlightAirportHandoff, FlightAirportHandoffContext } from "@/features/day-feed/hostedFlightAirport";
import { createParticipantPickerHandoff, ParticipantPickerHandoffContext } from "@/features/day-feed/participantPickerHandoff";
import { CalendarRangePickerHandoffContext, createCalendarRangePickerHandoff } from "@/features/day-feed/calendarRangePickerHandoff";
import { ItineraryClockHandoffContext, createItineraryClockHandoff } from "@/features/day-feed/itineraryClockPicker";
import { createHostedPlaceSearchHandoff, HostedPlaceSearchHandoffContext } from "@/features/place-search/hostedPlaceSearch";
import { createFormScanSourceHandoff, FormScanSourceHandoffContext } from "@/features/day-feed/formScanSourceHandoff";
import { createTransportTypeHandoff, TransportTypeHandoffContext } from "@/features/day-feed/transportTypePickerHandoff";
import { BookingImportHandoffContext, createBookingImportHandoff } from "@/features/day-feed/bookingImportHandoff";
import { ManualItineraryExitContext } from "@/features/day-feed/hostedManualItinerary";

export const unstable_settings = { initialRouteName: "index" };

export default function ImportSheetLayout() {
  const { jobId } = useLocalSearchParams<{ jobId?: string }>();
  const pathname = usePathname();
  const { family, detail } = useGlobalSearchParams<{ family?: string; detail?: string }>();
  const colors = useUiTheme();
  const historyPage = Boolean(jobId) && (pathname === "/import-plans" || pathname === "/import-plans/composer");
  const batchPage = pathname === "/import-plans/review" || pathname === "/import-plans/updates";
  const editingItinerary = pathname === "/import-plans/quick-add-edit";
  const bookingImport = pathname === "/import-plans/quick-add-booking-import";
  const creatingFlight = editingItinerary && family === "P2" && detail !== "1";
  const immersive = !creatingFlight && (Boolean(jobId) || batchPage || editingItinerary
    || pathname === "/import-plans/quick-add-airport" || pathname === "/import-plans/quick-add-calendar-range"
    || pathname === "/import-plans/quick-add-place" || bookingImport);
  return <HostedImportRoutes immersive={immersive} fitToContent={creatingFlight} nativeKeyboardInsets={bookingImport} editorOpen={editingItinerary || bookingImport} safeAreaBackgroundColor={historyPage ? colors.background : undefined} />;
}

function HostedImportRoutes({ immersive, fitToContent, editorOpen, nativeKeyboardInsets, safeAreaBackgroundColor }: { immersive: boolean; fitToContent: boolean; editorOpen: boolean; nativeKeyboardInsets: boolean; safeAreaBackgroundColor?: string }) {
  const navigation = useNavigation("/");
  const route = useRoute();
  const [airport] = useState(createFlightAirportHandoff);
  const [participants] = useState(createParticipantPickerHandoff);
  const [calendar] = useState(createCalendarRangePickerHandoff);
  const [clock] = useState(createItineraryClockHandoff);
  const [place] = useState(createHostedPlaceSearchHandoff);
  const [bookingImport] = useState(createBookingImportHandoff);
  const [scanSource] = useState(createFormScanSourceHandoff);
  const [reviewDrafts] = useState(() => new Map<string, ImportReviewDraft>());
  useEffect(() => subscribeAccountGeneration(() => reviewDrafts.clear()), [reviewDrafts]);
  const [transportType] = useState(createTransportTypeHandoff);
  const handler = useRef<(() => void) | null>(null);
  const childHandler = useRef<(() => void) | null>(null);
  const allowed = useRef(false);
  const exit = useMemo(() => ({
    registerClose(close: () => void) {
      handler.current = close;
      return () => { if (handler.current === close) handler.current = null; };
    },
    registerChildClose(close: () => void) {
      childHandler.current = close;
      return () => { if (childHandler.current === close) childHandler.current = null; };
    },
    allowClose() {
      allowed.current = true;
      queueMicrotask(() => { allowed.current = false; });
    },
    hasOrigin(routeKey: string) {
      const state = navigation.getState();
      return Boolean(state?.routes[state.index]?.key === route.key &&
        state.routes[state.index - 1]?.key === routeKey);
    },
  }), [navigation, route.key]);
  const interceptClose = useCallback(() => {
    if (allowed.current) {
      allowed.current = false;
      return false;
    }
    const close = childHandler.current ?? handler.current;
    if (!close) return false;
    close();
    return true;
  }, []);
  return (
    <ManualItineraryExitContext.Provider value={exit}>
      <FlightAirportHandoffContext.Provider value={airport}>
        <ParticipantPickerHandoffContext.Provider value={participants}>
          <CalendarRangePickerHandoffContext.Provider value={calendar}>
            <ItineraryClockHandoffContext.Provider value={clock}>
              <HostedPlaceSearchHandoffContext.Provider value={place}>
                <FormScanSourceHandoffContext.Provider value={scanSource}>
                  <TransportTypeHandoffContext.Provider value={transportType}>
                    <BookingImportHandoffContext.Provider value={bookingImport}>
                      <ImportReviewDraftContext.Provider value={reviewDrafts}>
                        <SheetRouteLayout immersive={immersive} fitToContent={fitToContent} nativeKeyboardInsets={nativeKeyboardInsets} dismissOnBackdrop={!editorOpen} dismissFromBody={!editorOpen} interceptClose={interceptClose} safeAreaBackgroundColor={safeAreaBackgroundColor} />
                      </ImportReviewDraftContext.Provider>
                    </BookingImportHandoffContext.Provider>
                  </TransportTypeHandoffContext.Provider>
                </FormScanSourceHandoffContext.Provider>
              </HostedPlaceSearchHandoffContext.Provider>
            </ItineraryClockHandoffContext.Provider>
          </CalendarRangePickerHandoffContext.Provider>
        </ParticipantPickerHandoffContext.Provider>
      </FlightAirportHandoffContext.Provider>
    </ManualItineraryExitContext.Provider>
  );
}
