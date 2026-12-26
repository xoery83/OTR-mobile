import { expect, it } from "vitest";
import { advanceAccountGeneration, getAccountGeneration } from "@/data/auth/accountGeneration";
import { createRetainedTripSection } from "./retainedTripSection";

it("reuses a warm section only for the current Trip and Account generation", () => {
  const section = createRetainedTripSection<string>();
  const scope = { generation: getAccountGeneration(), accountId: "a", tripId: "trip-1" };
  section.retain(scope, "previous verified data", section.version(scope.tripId));
  expect(section.get(scope.tripId, scope.generation)).toBe("previous verified data");
  expect(section.get("trip-2", scope.generation)).toBeNull();
  section.invalidate({ ...scope, accountId: "b", journeyIds: [scope.tripId], accessRevoked: true });
  expect(section.get(scope.tripId, scope.generation)).toBe("previous verified data");
  section.invalidate({ ...scope, journeyIds: [scope.tripId], accessRevoked: true });
  expect(section.get(scope.tripId, scope.generation)).toBeNull();
  section.retain(scope, "new verified data", section.version(scope.tripId));
  const generation = advanceAccountGeneration();
  expect(section.get(scope.tripId, generation)).toBeNull();
  section.retain(scope, "late update", section.version(scope.tripId));
  expect(section.get(scope.tripId, scope.generation)).toBeNull();
});

it("bounds warm presentations and invalidates only the changed Trip", () => {
  const section = createRetainedTripSection<number>();
  const scope = { generation: getAccountGeneration(), accountId: "a" };
  for (let n = 1; n <= 4; n++) section.retain({ ...scope, tripId: String(n) }, n, section.version(String(n)));
  expect(section.get("1", scope.generation)).toBeNull();
  section.invalidate({ ...scope, journeyIds: ["3"], discoveryChanged: true });
  expect(section.get("3", scope.generation)).toBeNull();
  expect(section.get("2", scope.generation)).toBe(2);
  expect(section.get("4", scope.generation)).toBe(4);
});

it("rejects an older in-flight read after the owning Trip changed or lost access", () => {
  const section = createRetainedTripSection<string>();
  const scope = { generation: getAccountGeneration(), accountId: "a", tripId: "trip-1" };
  const inFlight = section.version(scope.tripId);
  section.invalidate({ ...scope, journeyIds: ["another-trip"] });
  section.retain(scope, "unaffected", inFlight);
  expect(section.get(scope.tripId, scope.generation)).toBe("unaffected");
  section.invalidate({ ...scope, journeyIds: [scope.tripId], accessRevoked: true });
  section.retain(scope, "older read", inFlight);
  expect(section.get(scope.tripId, scope.generation)).toBeNull();
});
