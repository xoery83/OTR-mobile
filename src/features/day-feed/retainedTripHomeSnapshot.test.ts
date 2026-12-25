import { expect, it } from "vitest";
import { createRetainedTripHomeSnapshots } from "./retainedTripHomeSnapshot";

const scope = { accountId: "account", generation: 1, tripId: "trip" };
const read = {
  scope,
  trip: null,
  epoch: "verified",
  candidateDays: [],
  snapshot: { days: 0, places: 0, activities: 0, itemCount: 0, tags: [] },
};

it("reuses a summary only for its Account, Trip and generation and clears it on relevant changes", () => {
  const store = createRetainedTripHomeSnapshots();
  store.retain(read);
  expect(store.get(scope)).toBe(read);
  expect(store.get({ ...scope, accountId: "other" })).toBeNull();
  expect(store.get({ ...scope, tripId: "other" })).toBeNull();
  expect(store.get({ ...scope, generation: 2 })).toBeNull();

  store.invalidate({ ...scope, journeyIds: ["other"] });
  expect(store.get(scope)).toBe(read);
  store.invalidate({ ...scope, journeyIds: [scope.tripId] });
  expect(store.get(scope)).toBeNull();
  store.retain(read);
  store.invalidate({ ...scope, journeyIds: [], discoveryChanged: true });
  expect(store.get(scope)).toBeNull();
  store.retain(read);
  store.clear();
  expect(store.get(scope)).toBeNull();
});
