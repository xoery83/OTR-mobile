import { z } from "zod";
import {
  tripPersonManagementCommand,
  tripPersonManagementReceipt,
} from "@/domain/trip/tripPersonManagement";

export const tripPersonManageKind = "TRIP_PERSON_MANAGE";

export const tripPersonManagementIntent = z.strictObject({
  request: tripPersonManagementCommand,
  dispatch: z.enum(["UNSENT", "SENT_OR_UNKNOWN"]),
  receipt: tripPersonManagementReceipt.optional(),
});
export type TripPersonManagementIntent = z.infer<typeof tripPersonManagementIntent>;

export function readTripPersonManagementIntent(
  payload: string,
  binding: { operationId: string; tripId: string; personId: string },
) {
  const intent = tripPersonManagementIntent.parse(JSON.parse(payload));
  if (
    intent.request.operationId !== binding.operationId ||
    intent.request.tripId !== binding.tripId ||
    intent.request.personId !== binding.personId
  ) throw new Error("PERSON_MANAGEMENT_QUEUE_BINDING");
  return intent;
}
