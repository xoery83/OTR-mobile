import { useRef } from "react";
import { SheetRouteLayout } from "@/components/SheetRouteLayout";
import { LinkedExpenseManagementBusy } from "@/features/day-feed/LinkedItemExpenses";

export default function TripItemExpenseLinksLayout() {
  const busy = useRef(false);
  return (
    <LinkedExpenseManagementBusy.Provider value={busy}>
      <SheetRouteLayout guardNativeBack confirmClose={() => !busy.current} />
    </LinkedExpenseManagementBusy.Provider>
  );
}
