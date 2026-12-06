import { createContext, type ReactNode } from "react";
import { createItineraryPickerHandoff } from "./itineraryPickerHandoff";

export function createBookingImportView() {
  let content: ReactNode = null;
  let route: { dismiss(): boolean; isActive(): boolean } | undefined;
  const listeners = new Set<() => void>();
  return {
    read: () => content,
    dismiss: () => route?.dismiss(),
    hasRoute: () => Boolean(route),
    isActive: () => route?.isActive() ?? false,
    registerRoute(next: NonNullable<typeof route>) {
      route = next;
      return () => { if (route === next) route = undefined; };
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    publish(next: ReactNode) {
      if (content === next) return;
      content = next;
      listeners.forEach(listener => listener());
    },
  };
}

export type BookingImportEntry = {
  title: "manualFlight.import" | "aiForm.importBooking";
  view: ReturnType<typeof createBookingImportView>;
  onDismiss(): void;
};

export const createBookingImportHandoff = () => createItineraryPickerHandoff<BookingImportEntry>();
export const BookingImportHandoffContext = createContext<ReturnType<typeof createBookingImportHandoff> | null>(null);
export const OpenBookingImportContext = createContext<((entry: BookingImportEntry) => boolean) | null>(null);
