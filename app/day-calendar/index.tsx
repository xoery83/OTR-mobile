import { useEffect, useSyncExternalStore } from "react";
import { useLocalSearchParams } from "expo-router";
import { SheetRoutePanel } from "@/components/SheetRoutePanel";
import { useSheetMotion } from "@/components/SheetHost";
import { DayFeedCalendarContent } from "@/features/day-feed/DayFeedCalendarSheet";
import { readDayCalendar, subscribeDayCalendar } from "@/features/day-feed/dayCalendarHandoff";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";

export default function DayCalendarRoute() {
  useUiLocale();
  const { invocation } = useLocalSearchParams<{ invocation?: string }>();
  const { requestClose, requestCloseWithAction, isExitPending } = useSheetMotion();
  const read = () => readDayCalendar(invocation);
  const calendar = useSyncExternalStore(subscribeDayCalendar, read, read);
  useEffect(() => () => {
    // Allow the enclosing route to finish its synchronous pop and selection callback.
    queueMicrotask(() => readDayCalendar(invocation)?.onClose());
  }, [invocation]);

  return (
    <SheetRoutePanel title={calendar?.tripName ?? t("dayShell.calendar.open")} ownsScroll>
      {calendar ? (
        <DayFeedCalendarContent
          {...calendar}
          hosted
          onClose={requestClose}
          onSelect={date => {
            if (isExitPending() || readDayCalendar(invocation) !== calendar || !calendar.canSelect(date)) return;
            requestCloseWithAction(() => {
              // A newer date snapshot can arrive during dismissal, within the same invocation.
              readDayCalendar(invocation)?.onSelect(date);
            });
          }}
        />
      ) : null}
    </SheetRoutePanel>
  );
}
