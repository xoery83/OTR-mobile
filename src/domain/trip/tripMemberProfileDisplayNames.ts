import { z } from "zod";
import { coreText, coreUuid } from "./tripCoreV2";

export const tripMemberProfileDisplayNameRows = z.array(z.strictObject({
  personId: coreUuid,
  displayName: coreText(256).refine(name => name.trim().length > 0),
})).max(20_000).refine(rows => new Set(rows.map(row => row.personId)).size === rows.length);

export const tripMemberProfileDisplayNamesResponse = z.strictObject({
  tripId: coreUuid,
  people: tripMemberProfileDisplayNameRows,
});
