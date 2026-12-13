import {
  getAccountGeneration,
  subscribeAccountGeneration,
} from "@/data/auth/accountGeneration";
import type { AccountRequestContext } from "@/data/auth/accountRequestContext";
import type { PersonPresentation } from "./PersonRow";

export type TargetedInvitePresentation = {
  context: AccountRequestContext;
  person: PersonPresentation;
  tripName?: string;
};

let last: TargetedInvitePresentation | undefined;
subscribeAccountGeneration(() => {
  last = undefined;
});

export function rememberTargetedInvitePresentation(
  presentation: TargetedInvitePresentation,
) {
  if (presentation.context.generation === getAccountGeneration()) last = presentation;
}

export function readTargetedInvitePresentation(tripId?: string, personId?: string) {
  return last &&
    last.context.tripId === tripId &&
    last.person.personId === personId &&
    last.context.generation === getAccountGeneration()
    ? last
    : undefined;
}
