import { createElement } from "react";
import type { CoreFlightDayProjection } from "@/domain/trip/tripCoreV2DayFeed";
import { bindRenderer } from "./rendererContribution";
import { P1Row } from "./P1Row";
import { acceptedP1MoveRowKey } from "./p1CivilMove";
import type { P1ReadFacts } from "./p1ReadPresentation";

// Consume the existing actor-filtered Core projection; missing associations grant no actions.
export type CoreP1PresentationActions = {
  instant?: string;
  insertionToday?: string | null;
  onInsert?(itemId: string, side: "BEFORE" | "AFTER", date: string): void;
};
export function createCoreP1Renderer(
  projection: CoreFlightDayProjection,
  actions?: CoreP1PresentationActions,
) {
  const facts: Record<string, P1ReadFacts> = {};
  for (const item of projection.items) {
    const event = projection.events.find((entry) => entry.id === item.itemId);
    if (
      item.family !== "P1" ||
      item.hidden ||
      item.tripId !== projection.tripId ||
      !event ||
      event.semantic_revision !== item.itemRevision
    )
      continue;
    const mode = item.participation.mode;
    const personIds = item.participation.personIds.filter(
      (id): id is string => typeof id === "string",
    );
    const participation: P1ReadFacts["participation"] =
      mode === "WHOLE_GROUP" || mode === "SELF"
        ? {
            mode,
            ...(mode === "SELF" && typeof item.participation.selfPersonId === "string"
              ? { selfPersonId: item.participation.selfPersonId, tripId: projection.tripId }
              : {}),
          }
        : mode === "SELECTED_MEMBERS" && personIds.length
          ? { mode, personIds, tripId: projection.tripId }
          : undefined;
    facts[item.itemId] = {
      itemId: item.itemId,
      semanticRevision: event.semantic_revision,
      place: item.place,
      ...(typeof item.description === "string" ? { note: item.description } : {}),
      ...(participation ? { participation } : {}),
      documentIds: item.documentSummaries
        .filter((document) => document.custody !== "LOCAL_ONLY")
        .map((document) => document.id)
        .filter((id): id is string => typeof id === "string"),
      pending:
        item.localState === "PENDING" ||
        projection.source.localTargetIds?.includes(item.itemId) === true,
      // expenseLinkIds are link identities, not deduplicated Expense IDs; do not count them.
    };
  }
  return bindRenderer({
    version: "day-feed-renderer/1",
    family: "P1",
    facts,
    render: ({ row, depth, onDepth, context, nextFocused, withinMarker, facts, p1Move }) => {
      const event = row.item.event;
      const start = row.item.roles.includes("START")
        ? event.boundaries.find((boundary) => boundary.role === "START")
        : undefined;
      const date = start?.local_date;
      const clockTime = start?.local_time;
      const move = date && depth !== "I" && p1Move?.canMove(event.id) ? p1Move : undefined;
      const rowKey = date ? acceptedP1MoveRowKey(event.id, date) : null;
      const content = createElement(P1Row, {
        event: row.item.event,
        depth,
        onDepth,
        context,
        facts,
        instant: actions?.instant,
        insertionToday: actions?.insertionToday,
        onInsert: actions?.onInsert
          ? (side) => {
              const date = row.item.event.boundaries.find(
                (boundary) => boundary.role === "START",
              )?.local_date;
              if (date) actions.onInsert!(row.item.event.id, side, date);
            }
          : undefined,
        withinMarker,
        moveGesture: move
          ? {
              start: (point) => move.start(event.id, point),
              prepare: move.prepare && ((point, onPickup) => move.prepare!(event.id, point, onPickup)),
            }
          : undefined,
        wrapMoveClock: move && rowKey && date && clockTime
          ? (role, clock) => role === "PRIMARY"
            ? move.wrapClock(
                `${rowKey}:PRIMARY`,
                date,
                Number(clockTime.slice(0, 2)) * 60 + Number(clockTime.slice(3, 5)),
                clock,
              )
            : clock
          : undefined,
        hideDivider: nextFocused,
        occurrence:
          row.item.roles.includes("END") && !row.item.roles.includes("START")
            ? "END"
            : "START",
      });
      return move && rowKey && date ? move.wrapRow(rowKey, date, content) : content;
    },
  });
}
