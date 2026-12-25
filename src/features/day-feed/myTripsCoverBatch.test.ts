import { expect, it } from "vitest";
import { isCoverWaiting, recordCoverReady } from "./myTripsCoverBatch";

it("reveals the visible batch together and keeps ready covers on incremental list refresh", () => {
  const first = ["bundled-sydney", "personal-nelson", "bundled-auckland"];
  let state = recordCoverReady(null, 5, first, first[0]);
  state = recordCoverReady(state, 5, first, first[2]);
  expect(first.map(key => isCoverWaiting(state, 5, first, key))).toEqual([true, true, true]);
  state = recordCoverReady(state, 5, first, first[1]);
  expect(first.map(key => isCoverWaiting(state, 5, first, key))).toEqual([false, false, false]);

  const next = [...first, "new-personal"];
  expect(isCoverWaiting(state, 5, next, next[0])).toBe(false);
  expect(isCoverWaiting(state, 5, next, next[3])).toBe(true);
  expect(isCoverWaiting(state, 6, first, first[0])).toBe(true);
  expect(isCoverWaiting(state, 6, first, "not-mounted-yet")).toBe(false);
});
