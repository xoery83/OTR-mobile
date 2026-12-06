import { useLayoutEffect, type ReactNode } from "react";
import { Modal, type ModalProps } from "react-native";
import { HostedManualEditorContext } from "./ManualEditorHeader";
import { OpenFlightAirportContext } from "./hostedFlightAirport";
import { OpenParticipantPickerContext } from "./participantPickerHandoff";
import { OpenCalendarRangePickerContext } from "./calendarRangePickerHandoff";
import { OpenItineraryClockContext } from "./itineraryClockPicker";
import { OpenHostedPlaceSearchContext } from "@/features/place-search/hostedPlaceSearch";
import { OpenFormScanSourceContext } from "./formScanSourceHandoff";
import { OpenBookingImportContext } from "./bookingImportHandoff";
import { OpenTransportTypeContext } from "./transportTypePickerHandoff";

// The type chooser expands its existing native sheet; existing direct editor callers keep theirs.
export function ManualEditorPresentation({
  embedded,
  registerDismissHandler,
  onClose,
  children,
  presentationStyle,
}: {
  embedded: boolean;
  registerDismissHandler?: (handler: () => void) => () => void;
  onClose(): void;
  children: ReactNode;
  presentationStyle?: ModalProps["presentationStyle"];
}) {
  useLayoutEffect(() => {
    if (embedded) return registerDismissHandler?.(onClose);
  }, [embedded, registerDismissHandler, onClose]);
  return embedded ? (
    children
  ) : (
    <Modal
      visible
      animationType="slide"
      presentationStyle={presentationStyle}
      onRequestClose={onClose}
      allowSwipeDismissal={false}
    >
      <HostedManualEditorContext.Provider value={null}>
        <OpenFlightAirportContext.Provider value={null}>
          <OpenParticipantPickerContext.Provider value={null}>
            <OpenCalendarRangePickerContext.Provider value={null}>
              <OpenItineraryClockContext.Provider value={null}>
                <OpenHostedPlaceSearchContext.Provider value={null}>
                  <OpenFormScanSourceContext.Provider value={null}>
                    <OpenTransportTypeContext.Provider value={null}>
                      <OpenBookingImportContext.Provider value={null}>
                        {children}
                      </OpenBookingImportContext.Provider>
                    </OpenTransportTypeContext.Provider>
                  </OpenFormScanSourceContext.Provider>
                </OpenHostedPlaceSearchContext.Provider>
              </OpenItineraryClockContext.Provider>
            </OpenCalendarRangePickerContext.Provider>
          </OpenParticipantPickerContext.Provider>
        </OpenFlightAirportContext.Provider>
      </HostedManualEditorContext.Provider>
    </Modal>
  );
}
