import { useCallback, useContext, useLayoutEffect, useSyncExternalStore } from "react";
import { View } from "react-native";
import { SheetRoutePanel } from "@/components/SheetRoutePanel";
import { getAccountGeneration, subscribeAccountGeneration } from "@/data/auth/accountGeneration";
import { BookingImportHandoffContext } from "@/features/day-feed/bookingImportHandoff";
import { ManualItineraryExitContext } from "@/features/day-feed/hostedManualItinerary";
import { useHostedItineraryPickerNavigation } from "@/features/day-feed/useHostedItineraryPickerNavigation";
import { t } from "@/ui/locale";
import { useUiTheme } from "@/ui/theme";
import { useUiLocale } from "@/ui/useUiLocale";
import { visual } from "@/ui/visual";

const empty = () => null;
const subscribeEmpty = () => () => {};

export default function QuickAddBookingImportRoute() {
  useUiLocale();
  useSyncExternalStore(subscribeAccountGeneration, getAccountGeneration);
  const colors = useUiTheme();
  const { selection, hasEditor, pop, back } = useHostedItineraryPickerNavigation();
  const handoff = useContext(BookingImportHandoffContext);
  const exit = useContext(ManualItineraryExitContext);
  const entry = hasEditor() ? handoff?.read(selection) : null;
  const content = useSyncExternalStore(entry?.view.subscribe ?? subscribeEmpty, entry?.view.read ?? empty);

  useLayoutEffect(() => {
    if (!entry) return;
    const dismiss = () => {
      if (!pop()) return false;
      entry.onDismiss();
      handoff?.release(selection);
      return true;
    };
    const releaseRoute = entry.view.registerRoute({ dismiss, isActive: hasEditor });
    const unregister = exit?.registerChildClose?.(dismiss);
    return () => {
      releaseRoute();
      unregister?.();
    };
  }, [entry, exit, handoff, hasEditor, pop, selection]);
  useLayoutEffect(() => () => {
    queueMicrotask(() => {
      if (entry?.view.hasRoute() || handoff?.read(selection) !== entry) return;
      entry?.onDismiss();
      handoff?.release(selection);
    });
  }, [entry, handoff, selection]);

  const close = useCallback(() => {
    if (entry) entry.view.dismiss();
    else back();
  }, [entry, back]);

  return (
    <SheetRoutePanel
      title={t(entry?.title ?? "aiForm.importBooking")}
      onBack={close}
      bodyStyle={{ backgroundColor: colors.background }}
      keyboardInsets
      preferNativeScroll
      protectContentTouches
    >
      <View style={{ padding: visual.space.page }}>{content}</View>
    </SheetRoutePanel>
  );
}
