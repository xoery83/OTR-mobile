import { createElement, useContext, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import {
  HostedManualEditorContext,
  HostedManualEditorIntent,
} from "./ManualEditorHeader";
import { OpenFlightAirportContext } from "./hostedFlightAirport";
import { OpenItineraryClockContext } from "./itineraryClockPicker";
import { ManualEditorPresentation } from "./ManualEditorPresentation";

vi.mock("react-native", () => ({
  Modal: ({ children }: { children: ReactNode }) => createElement("div", null, children),
}));
vi.mock("@/components/SheetHeader", () => ({ SheetHeader: () => null }));

it.each([true, false])(
  "uses host UI hooks only in embedded editors (%s), while retaining the owning intent",
  (embedded) => {
    const intent = () => false;
    const header = () => null;
    const clock = () => true;
    const airport = () => true;
    function Observe() {
      expect(useContext(HostedManualEditorIntent)).toBe(intent);
      expect(useContext(HostedManualEditorContext)).toBe(embedded ? header : null);
      expect(useContext(OpenFlightAirportContext)).toBe(embedded ? airport : null);
      expect(useContext(OpenItineraryClockContext)).toBe(embedded ? clock : null);
      return null;
    }
    renderToStaticMarkup(
      createElement(
        HostedManualEditorIntent.Provider,
        { value: intent },
        createElement(
          HostedManualEditorContext.Provider,
          { value: header },
          createElement(
            OpenFlightAirportContext.Provider,
            { value: airport },
            createElement(
              OpenItineraryClockContext.Provider,
              { value: clock },
              createElement(ManualEditorPresentation, {
                embedded,
                onClose() {},
                children: createElement(Observe),
              }),
            ),
          ),
        ),
      ),
    );
  },
);
