import { expect, it } from "vitest";
import { isCoverWaiting, recordCoverReady, revealReadyCovers } from "./myTripsCoverBatch";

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

it("preserves a ready cover when refresh removes the last waiting cover then adds another", () => {
  const state = recordCoverReady(null, 5, ["visible", "removed"], "visible");
  const revealed = revealReadyCovers(state, 5, ["visible"]);
  expect(isCoverWaiting(revealed, 5, ["visible", "new"], "visible")).toBe(false);
  expect(isCoverWaiting(revealed, 5, ["visible", "new"], "new")).toBe(true);
});

it("does not wait for a second native event for a cover decoded outside the first batch", () => {
  const state = recordCoverReady(null, 5, ["another"], "already-visible");
  const reordered = revealReadyCovers(state, 5, ["already-visible"]);
  expect(isCoverWaiting(reordered, 5, ["already-visible"], "already-visible")).toBe(false);
});

it("keeps a decoded cover visible if it leaves a waiting batch and later reenters", () => {
  const state = recordCoverReady(null, 5, ["ready", "waiting"], "ready");
  expect(isCoverWaiting(state, 5, ["ready", "waiting"], "ready")).toBe(true);
  const reordered = revealReadyCovers(state, 5, ["waiting"]);
  expect(isCoverWaiting(reordered, 5, ["ready", "waiting"], "ready")).toBe(false);
});
