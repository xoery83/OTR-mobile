import type { CoreDayRow } from "@/domain/trip/tripCoreV2Day";
// A same-day transport leg is displayed once and uses its departure clock.
export function transportDisplayOwningRow(
  rows: readonly CoreDayRow[],
): CoreDayRow | undefined {
  if (rows.length === 1) return rows[0];
  if (rows.length !== 2) return undefined;
  const origin = rows.find((row) => row.rowKey.projectionRole === "ORIGIN");
  const destination = rows.find((row) => row.rowKey.projectionRole === "DESTINATION");
  if (
    !origin ||
    !destination ||
    !["P2", "P5"].includes(origin.family) ||
    rows.some(
      (row) =>
        row.family !== origin.family ||
        row.itemRef !== origin.itemRef ||
        row.rowKey.itemId !== origin.rowKey.itemId ||
        row.rowKey.localDate !== origin.rowKey.localDate ||
        row.itemRevision !== origin.itemRevision,
    )
  )
    return undefined;
  return origin;
}
