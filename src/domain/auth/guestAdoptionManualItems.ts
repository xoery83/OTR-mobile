import {
  isNormalManualCoreCommand,
  isNormalManualCreate,
  type CoreCommand,
} from "../trip/tripCoreV2Commands";

const itineraryEdits = new Set([
  "SET_ITEM_TEXT",
  "SET_ITEM_SCHEDULE",
  "SET_ITEM_PLACE",
  "SET_ITEM_PARTICIPATION",
  "SET_AUTHORED_FLIGHT_DETAILS",
  "SET_STAY_DETAILS",
  "SET_RENTAL_DETAILS",
  "SET_TRANSPORT_DETAILS",
  "SET_ACTIVITY_DETAILS",
]);

export function inventoryGuestManualItems(commands: readonly CoreCommand[], allFamilies: boolean) {
  const creates = new Map<string, string>();
  let unsupportedFamily = false;
  let unsupportedIntent = false;
  const key = (intent: CoreCommand) => `${intent.tripId}/${intent.target.id}`;

  for (const intent of commands) {
    if (intent.command !== "CREATE_ITEM" && intent.command !== "CREATE_SPARSE_FLIGHT")
      continue;
    const family = intent.command === "CREATE_SPARSE_FLIGHT"
      ? "P2"
      : (intent.payload as { family: string }).family;
    if (!allFamilies && family !== "P1") {
      unsupportedFamily = true;
      continue;
    }
    if (creates.has(key(intent))) unsupportedIntent = true;
    creates.set(key(intent), family);
  }

  for (const intent of commands) {
    const family = creates.get(key(intent));
    if (
      intent.target.kind !== "ITEM" || !family ||
      (!isNormalManualCreate(intent) &&
        (!itineraryEdits.has(intent.command) || !isNormalManualCoreCommand(intent, family)))
    ) unsupportedIntent = true;
  }

  return {
    items: creates.size,
    includesTypedItems: [...creates.values()].some((family) => family !== "P1"),
    unsupportedFamily,
    unsupportedIntent,
  };
}
