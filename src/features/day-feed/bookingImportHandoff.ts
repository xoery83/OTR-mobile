import { createContext, type ReactNode } from "react";
import { createItineraryPickerHandoff } from "./itineraryPickerHandoff";

export function createBookingImportView() {
  let content: ReactNode = null;
  let dismiss: (() => boolean) | undefined;
  const listeners = new Set<() => void>();
  return {
    read: () => content,
    dismiss: () => dismiss?.(),
    hasDismiss: () => Boolean(dismiss),
    registerDismiss(next: () => boolean) {
      dismiss = next;
      return () => { if (dismiss === next) dismiss = undefined; };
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

type BookingImportEntry = {
  view: ReturnType<typeof createBookingImportView>;
  onDismiss(): void;
};

export const createBookingImportHandoff = () => createItineraryPickerHandoff<BookingImportEntry>();
export const BookingImportHandoffContext = createContext<ReturnType<typeof createBookingImportHandoff> | null>(null);
export const OpenBookingImportContext = createContext<((entry: BookingImportEntry) => boolean) | null>(null);
