import { router, useLocalSearchParams, useNavigation } from "expo-router";
import { StackActions, usePreventRemove, useRoute } from "expo-router/react-navigation";
import { useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useWindowDimensions } from "react-native";
import { SheetNavigationHeader, useSheetContentSize } from "@/components/SheetNavigationHeader";
import { SheetRoutePanel } from "@/components/SheetRoutePanel";
import { SheetBackSwipeEdge } from "@/components/SheetScrollView";
import { useSheetMotion } from "@/components/SheetHost";
import { useSheetRouteLayout } from "@/components/sheetRouteContext";
import { getAccountGeneration, subscribeAccountGeneration } from "@/data/auth/accountGeneration";
import { HostedManualEditorBodySize, HostedManualEditorContext, HostedManualEditorIntent, type ManualEditorHeaderProps } from "@/features/day-feed/ManualEditorHeader";
import { isManualItineraryFamily, ManualItineraryContent } from "@/features/day-feed/ManualItineraryContent";
import { FlightAirportHandoffContext, OpenFlightAirportContext } from "@/features/day-feed/hostedFlightAirport";
import { ManualItineraryExitContext, readManualItinerary, releaseManualItinerary, subscribeManualItinerary, type DetailEditorPresentation } from "@/features/day-feed/hostedManualItinerary";
import { OpenParticipantPickerContext, ParticipantPickerHandoffContext } from "@/features/day-feed/participantPickerHandoff";
import { CalendarRangePickerHandoffContext, OpenCalendarRangePickerContext } from "@/features/day-feed/calendarRangePickerHandoff";
import { ItineraryClockHandoffContext, OpenItineraryClockContext } from "@/features/day-feed/itineraryClockPicker";
import { HostedPlaceSearchHandoffContext, OpenHostedPlaceSearchContext, type PlaceSearchSheetProps } from "@/features/place-search/hostedPlaceSearch";
import { FormScanSourceHandoffContext, OpenFormScanSourceContext, type FormScanSourceEntry } from "@/features/day-feed/formScanSourceHandoff";
import { OpenTransportTypeContext, TransportTypeHandoffContext, type TransportTypeEntry } from "@/features/day-feed/transportTypePickerHandoff";
import { BookingImportHandoffContext, OpenBookingImportContext } from "@/features/day-feed/bookingImportHandoff";
import { t } from "@/ui/locale";

export default function QuickAddItineraryEditorRoute() {
  return <HostedQuickAddEditor />;
}

type Exit = { kind: "back" | "close"; afterClose?: () => void } | { kind: "saved"; id: string };

function HostedQuickAddEditor() {
  const { invocation, family, chooserKey, detail, fallback } = useLocalSearchParams<{
    invocation?: string; family?: string; chooserKey?: string; detail?: string; fallback?: string;
  }>();
  useSyncExternalStore(subscribeAccountGeneration, getAccountGeneration);
  const entry = useSyncExternalStore(subscribeManualItinerary, () => readManualItinerary(invocation));
  const standalone = detail === "1";
  const navigation = useNavigation();
  const route = useRoute();
  const exit = useContext(ManualItineraryExitContext);
  const airport = useContext(FlightAirportHandoffContext);
  const participants = useContext(ParticipantPickerHandoffContext);
  const calendar = useContext(CalendarRangePickerHandoffContext);
  const clock = useContext(ItineraryClockHandoffContext);
  const place = useContext(HostedPlaceSearchHandoffContext);
  const bookingImport = useContext(BookingImportHandoffContext);
  const scanSource = useContext(FormScanSourceHandoffContext);
  const transportType = useContext(TransportTypeHandoffContext);
  const { isExitPending, exitPending, requestClose, requestCloseWithAction } = useSheetMotion();
  const { reportContentHeight, reportHeaderHeight } = useSheetRouteLayout();
  const measureBody = useSheetContentSize(reportContentHeight, reportHeaderHeight);
  const dismiss = useRef<(() => void) | null>(null);
  const intent = useRef<"back" | "close">("back");
  const dispatched = useRef(false);
  const savedId = useRef<string | null>(null);
  const [approved, setApproved] = useState<Exit>();
  const editorFocusEpoch = useRef(0);
  useEffect(() => navigation.addListener("blur", () => { editorFocusEpoch.current++; }), [navigation]);
  const activePicker = useRef<(() => unknown) | undefined>(undefined);
  const hasChooser = useCallback(() => {
    const routes = navigation.getState()?.routes;
    const index = routes?.findIndex(candidate => candidate.key === route.key) ?? -1;
    if (index < 1 || !chooserKey || routes?.[index - 1]?.key !== chooserKey) return false;
    const origin = entry?.importFallback;
    if (!origin) return fallback === undefined;
    return fallback === origin.invocation && chooserKey === origin.chooserKey &&
      routes?.[index - 2]?.key === origin.sourceKey;
  }, [chooserKey, entry, fallback, navigation, route.key]);
  const belongsToOwner = useCallback(() => {
    const origin = entry?.detailEdit;
    if (origin) return standalone && fallback === undefined && !chooserKey &&
      origin.family === family && exit?.hasOrigin?.(origin.originKey) === true;
    if (standalone || !hasChooser()) return false;
    if (entry?.entryPoint !== "day-insertion") return true;
    return !!entry.dayInsertionOriginKey && exit?.hasOrigin?.(entry.dayInsertionOriginKey) === true;
  }, [chooserKey, entry, exit, fallback, family, hasChooser, standalone]);
  const familyAllowed = entry && belongsToOwner() && family && isManualItineraryFamily(family, entry.localOnly) ? family : null;
  const adaptiveFlight = familyAllowed === "P2" && !standalone;
  const { height } = useWindowDimensions();
  useEffect(() => {
    if (!adaptiveFlight && familyAllowed) measureBody(0, height);
  }, [adaptiveFlight, familyAllowed, height, measureBody]);

  const canEdit = useCallback(() =>
    !savedId.current && !isExitPending() && !!entry && readManualItinerary(invocation) === entry && belongsToOwner(),
  [belongsToOwner, entry, invocation, isExitPending]);
  const canOpenPicker = useCallback(() => navigation.isFocused() && canEdit() && !activePicker.current?.(), [canEdit, navigation]);
  const openPlaceSearch = useCallback((read: () => PlaceSearchSheetProps | null) => {
    if (!place || !canOpenPicker()) return undefined;
    const selection = place.stage(() => readManualItinerary(invocation) ? read() : null);
    if (!selection) return undefined;
    activePicker.current = () => place.read(selection);
    router.push({ pathname: "/import-plans/quick-add-place",
      params: { invocation, selection, editorKey: route.key } });
    return () => place.release(selection);
  }, [canOpenPicker, invocation, place, route.key]);
  const openScanSource = useCallback((read: () => FormScanSourceEntry | null) => {
    if (!scanSource || !canOpenPicker()) return;
    const owner = readManualItinerary(invocation);
    const ownsEditor = () => owner && readManualItinerary(invocation) === owner && canEdit();
    const selection = scanSource.stage(() => {
      const entry = ownsEditor() ? read() : null;
      if (!entry) return null;
      return { ...entry, acquire(source) {
        const epoch = editorFocusEpoch.current;
        const isCurrent = () => {
          const state = navigation.getState();
          return Boolean(ownsEditor() && editorFocusEpoch.current === epoch &&
            navigation.isFocused() && state?.routes[state.index]?.key === route.key);
        };
        if (isCurrent()) entry.choose(source, isCurrent);
      } };
    });
    if (!selection) return;
    activePicker.current = () => scanSource.read(selection);
    router.push({ pathname: "/import-plans/quick-add-scan-source",
      params: { invocation, selection, editorKey: route.key } });
  }, [canEdit, canOpenPicker, invocation, navigation, route.key, scanSource]);
  const openTransportType = useCallback((choice: TransportTypeEntry) => {
    if (!transportType || !canOpenPicker()) return;
    const owner = readManualItinerary(invocation);
    const selection = transportType.stage(() =>
      owner && readManualItinerary(invocation) === owner && canEdit() && choice.isCurrent() ? choice : null);
    if (!selection) return;
    activePicker.current = () => transportType.read(selection);
    router.push({ pathname: "/import-plans/quick-add-transport-type",
      params: { invocation, selection, editorKey: route.key } });
  }, [canEdit, canOpenPicker, invocation, route.key, transportType]);
  const goBack = useCallback((afterClose?: () => void, unavailable = false) => {
    const state = navigation.getState();
    if (!navigation.isFocused() || isExitPending() || state?.routes[state.index]?.key !== route.key) return false;
    if (unavailable && state.index === 0) {
      requestClose();
      return true;
    }
    const previous = state.routes[state.index - 1];
    if (!previous || (!unavailable && !belongsToOwner())) return false;
    navigation.dispatch({ type: "GO_BACK", target: state.key, source: route.key });
    const next = navigation.getState();
    if (next?.key !== state.key || next.routes[next.index]?.key !== previous.key ||
        next.routes.some(candidate => candidate.key === route.key)) return false;
    if (!unavailable && entry && readManualItinerary(invocation) === entry) {
      afterClose?.();
      if (entry.importFallback) entry.onClose();
    }
    return true;
  }, [belongsToOwner, entry, invocation, isExitPending, navigation, requestClose, route.key]);
  const returnToBatch = useCallback((action: () => void) => {
    const origin = entry?.importFallback;
    const state = navigation.getState();
    const current = state?.routes[state.index];
    if (!origin || !state || !current || isExitPending() || !hasChooser() ||
        readManualItinerary(invocation) !== entry) return false;
    const editorIsCurrent = current.key === route.key && navigation.isFocused();
    const params = current.params;
    const ownsCurrentPicker = navigation.getParent()?.isFocused() &&
      state.routes[state.index - 1]?.key === route.key && params && "invocation" in params &&
      params.invocation === invocation && "editorKey" in params && params.editorKey === route.key;
    if (!editorIsCurrent && !ownsCurrentPicker) return false;
    navigation.dispatch({ ...StackActions.pop(editorIsCurrent ? 2 : 3), target: state.key, source: current.key });
    const next = navigation.getState();
    if (next?.key !== state.key || next.routes[next.index]?.key !== origin.sourceKey ||
        next.routes.some(candidate => candidate.key === current.key ||
          candidate.key === route.key || candidate.key === origin.chooserKey)) return false;
    if (readManualItinerary(invocation) === entry) action();
    return true;
  }, [entry, hasChooser, invocation, isExitPending, navigation, route.key]);
  const registerDismissHandler = useCallback((handler: () => void) => {
    dismiss.current = handler;
    const unregister = exit?.registerClose(() => {
      if (savedId.current) setApproved({ kind: "saved", id: savedId.current });
      else {
        intent.current = "close";
        handler();
      }
    });
    return () => {
      if (dismiss.current === handler) dismiss.current = null;
      unregister?.();
    };
  }, [exit]);
  useEffect(() => {
    if (!standalone) return;
    return () => {
      queueMicrotask(() => {
        if (navigation.getState()?.routes.some(candidate => candidate.key === route.key)) return;
        releaseManualItinerary(invocation);
      });
    };
  }, [invocation, navigation, route.key, standalone]);
  const back = () => {
    if (savedId.current) setApproved({ kind: "saved", id: savedId.current });
    else {
      intent.current = standalone ? "close" : "back";
      dismiss.current?.();
    }
  };
  usePreventRemove(Boolean(familyAllowed && !approved), ({ data: { action } }) => {
    if (action.type !== "GO_BACK" && action.type !== "POP") return;
    const state = navigation.getState();
    if (standalone) {
      if (!navigation.isFocused()) return;
    } else if (action.target ? action.target !== state?.key : !navigation.isFocused()) return;
    back();
  });

  useEffect(() => {
    if (!approved || dispatched.current) return;
    dispatched.current = true;
    const retryDismissal = () => {
      queueMicrotask(() => {
        dispatched.current = false;
        setApproved(current => current === approved ? undefined : current);
      });
    };
    if (approved.kind === "back") {
      if (!goBack(approved.afterClose)) retryDismissal();
      return;
    }
    if (entry?.importFallback) {
      if (!returnToBatch(() => {
        if (approved.kind === "saved") {
          savedId.current = null;
          entry.onSaved(approved.id);
        } else {
          approved.afterClose?.();
          entry.onClose();
        }
      })) retryDismissal();
      return;
    }
    const detailOwner = standalone ? readManualItinerary(invocation) : undefined;
    if (standalone && (!detailOwner || detailOwner !== entry || !belongsToOwner())) return;
    exit?.allowClose();
    requestCloseWithAction(() => {
      if (standalone) {
        if (!detailOwner?.detailEdit || readManualItinerary(invocation) !== detailOwner) return;
        releaseManualItinerary(invocation);
        if (approved.kind === "saved") {
          savedId.current = null;
          const detail = detailOwner.detailEdit;
          if (
            detail.originFocused() &&
            (approved.id === detail.itemId || (detail.family === "P2" && detail.allowJourneyRetarget))
          ) detailOwner.onSaved(approved.id);
        } else if (approved.kind === "close") {
          approved.afterClose?.();
        }
      } else if (approved.kind === "saved") {
        savedId.current = null;
        readManualItinerary(invocation)?.onSaved(approved.id);
      } else approved.afterClose?.();
    });
  }, [approved, belongsToOwner, entry, exit, goBack, invocation, requestCloseWithAction, returnToBatch, standalone]);
  useEffect(() => {
    if (entry?.importFallback || !approved || approved.kind === "back" || !dispatched.current || exitPending || isExitPending()) return;
    dispatched.current = false;
    setApproved(undefined);
  }, [approved, entry, exitPending, isExitPending]);

  if (!entry || !familyAllowed)
    return <SheetRoutePanel title={t("formEntry.title")} onBack={standalone ? undefined : () => goBack(undefined, true)}>{null}</SheetRoutePanel>;
  const DetailEditor = entry.detailEdit?.render;
  const presentation: DetailEditorPresentation = {
    embedded: true,
    registerDismissHandler,
    onClose: afterClose => setApproved({ kind: standalone ? "close" : intent.current, afterClose }),
    onSaved: id => {
      savedId.current = id;
      setApproved({ kind: "saved", id });
    },
  };
  return (
    <HostedManualEditorIntent.Provider value={canEdit}>
      <HostedManualEditorBodySize.Provider value={adaptiveFlight ? measureBody : undefined}>
      <HostedManualEditorContext.Provider value={props => (
        <HostedHeader
          {...props}
          onLeft={props.onInternalBack ?? (adaptiveFlight ? requestClose : back)}
          root={(standalone || adaptiveFlight) && !props.onInternalBack}
          leftDisabled={props.leftDisabled && !savedId.current}
          rightDisabled={props.rightDisabled || Boolean(savedId.current)}
        />
      )}>
        <OpenFlightAirportContext.Provider value={read => {
          if (!airport || !canOpenPicker()) return false;
          const owner = readManualItinerary(invocation);
          const selection = airport.stage(() =>
            owner && readManualItinerary(invocation) === owner && canEdit() ? read() : null);
          if (!selection) return false;
          activePicker.current = () => airport.read(selection);
          router.push({ pathname: "/import-plans/quick-add-airport", params: { invocation, selection, editorKey: route.key } });
          return true;
        }}>
          <OpenParticipantPickerContext.Provider value={read => {
            if (!participants || !canOpenPicker()) return;
            const selection = participants.stage(() => readManualItinerary(invocation) ? read() : null);
            if (!selection) return;
            activePicker.current = () => participants.read(selection);
            router.push({
              pathname: "/import-plans/quick-add-participants",
              params: { invocation, selection, editorKey: route.key },
            });
          }}>
            <OpenCalendarRangePickerContext.Provider value={read => {
              if (!calendar || !canOpenPicker()) return false;
              const selection = calendar.stage(() => readManualItinerary(invocation) ? read() : null);
              if (!selection) return false;
              activePicker.current = () => calendar.read(selection);
              router.push({ pathname: "/import-plans/quick-add-calendar-range",
                params: { invocation, selection, editorKey: route.key } });
              return true;
            }}>
              <OpenItineraryClockContext.Provider value={read => {
                if (!clock || !canOpenPicker()) return false;
                const selection = clock.stage(() => readManualItinerary(invocation) ? read() : null);
                if (!selection) return false;
                activePicker.current = () => clock.read(selection);
                router.push({ pathname: "/import-plans/quick-add-clock",
                  params: { invocation, selection, editorKey: route.key } });
                return true;
              }}>
                <OpenHostedPlaceSearchContext.Provider value={openPlaceSearch}>
                  <OpenFormScanSourceContext.Provider value={openScanSource}>
                    <OpenTransportTypeContext.Provider value={openTransportType}>
                      <OpenBookingImportContext.Provider value={child => {
                        if (!bookingImport || !canOpenPicker()) return false;
                        const owner = readManualItinerary(invocation);
                        const selection = bookingImport.stage(() =>
                          owner && readManualItinerary(invocation) === owner && canEdit() ? child : null);
                        if (!selection) return false;
                        activePicker.current = () => bookingImport.read(selection);
                        router.push({ pathname: "/import-plans/quick-add-booking-import",
                          params: { invocation, selection, editorKey: route.key } });
                        return true;
                      }}>
                        {DetailEditor
                          ? <DetailEditor {...presentation} />
                          : <ManualItineraryContent {...entry} {...presentation} hostedFamily={familyAllowed} />}
                      </OpenBookingImportContext.Provider>
                    </OpenTransportTypeContext.Provider>
                  </OpenFormScanSourceContext.Provider>
                </OpenHostedPlaceSearchContext.Provider>
              </OpenItineraryClockContext.Provider>
            </OpenCalendarRangePickerContext.Provider>
          </OpenParticipantPickerContext.Provider>
        </OpenFlightAirportContext.Provider>
      </HostedManualEditorContext.Provider>
      </HostedManualEditorBodySize.Provider>
    </HostedManualEditorIntent.Provider>
  );
}

function HostedHeader({ title, onLeft, leftDisabled, onRight, rightLabel, rightDisabled, root }: ManualEditorHeaderProps & { root: boolean }) {
  return (
    <>
      <SheetNavigationHeader
        title={title}
        level={root ? "root" : "child"}
        nativeBackGesture={false}
        onLeadingAction={onLeft}
        leadingDisabled={leftDisabled}
        action={onRight && rightLabel ? { label: rightLabel, onPress: onRight, disabled: rightDisabled } : undefined}
      />
      {root || leftDisabled ? null : <SheetBackSwipeEdge onBack={onLeft} />}
    </>
  );
}
