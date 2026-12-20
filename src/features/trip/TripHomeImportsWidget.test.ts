import { describe, expect, it, vi } from "vitest";
import { projectTripHomeImports, tripHomeImportRoutes } from "./TripHomeImportsWidget";
import type { TripHomeImportActivity, TripHomeImportRead } from "./tripHomeImportsRead";
import type { UniversalV3ExecutionStatus } from "@/data/api/universalV3Contracts";
import type { V3ActivityProgress } from "@/data/operations/universalActivityReader";

vi.mock("react-native", () => ({ View: "View", StyleSheet: { create: (value: object) => value } }));
vi.mock("expo-router", () => ({ router: { push: vi.fn() }, useNavigation: () => ({ isFocused: () => true }) }));
vi.mock("@/data/operations/universalActivityReader", () => ({}));
vi.mock("@/data/operations/ledgerActivity", () => ({}));
vi.mock("./tripHomeImportsRead", () => ({}));
vi.mock("@/ui/controls", () => ({}));
vi.mock("@/ui/forms", () => ({}));
vi.mock("@/ui/useUiLocale", () => ({}));
vi.mock("@/ui/theme", () => ({}));
vi.mock("@/components/AppIcon", () => ({}));


const minute = 60_000;
const now = Date.parse("2026-12-04T01:30:00Z");
const at = (minutes: number) => new Date(now - minutes * minute).toISOString();
function activity(id: string, age: number, recover = false): TripHomeImportActivity {
  return {
    job: {
      batch: { batchId: id, jobId: id, createdAt: at(age) },
      allInputsAccepted: !recover,
      availableActions: { canRetryKnownFailedItem: recover, reacquireInputIds: [] },
    } as unknown as TripHomeImportActivity["job"],
  };
}
function source(jobs: TripHomeImportActivity[], docAges: number[] = []): TripHomeImportRead {
  return {
    accountId: "account", jobs,
    core: docAges.map((age, index) => ({
      id: String(index), origin: "CORE", title: "Attachment", mediaType: "image/png",
      byteCount: 25, recordedAt: at(age), localAvailable: true, visibility: "PRIVATE",
    })),
    originals: [],
  };
}

describe("Trip Home Imports", () => {
  it("puts actionable work ahead of newer analyzing activity and keeps one deterministic batch", () => {
    const data = source([activity("working", 2), activity("z", 800), activity("a", 800, true)]);
    const results: Record<string, V3ActivityProgress> = {
      working: { state: "analyzing", saved: 0 },
      z: { state: "confirmation", saved: 0, candidateCount: 4, reviewableCount: 2 },
    };
    const project = (jobs: typeof data.jobs) => projectTripHomeImports({
      ...data, jobs: jobs.map(entry => ({ ...entry, progress: results[entry.job.batch.jobId] })),
    }, "Past", now, false);
    expect(project(data.jobs)).toMatchObject({ batch: { job: { batch: { jobId: "a" } } }, badge: 2 });
    expect(project([...data.jobs].reverse()).batch?.job.batch.jobId).toBe("a");
    expect(project(data.jobs.slice(0, 2)).batch).toMatchObject({
      state: "review", candidateCount: 4, reviewableCount: 2, savedCount: undefined,
    });
  });

  it("expires status and upload priorities, omits unrelated old past activity and sorts real documents", () => {
    const data = source([activity("old", 8 * 24 * 60), activity("working", 10),
      activity("completed", 100)], [35, 24, 29, 10, 8 * 24 * 60]);
    const progress: Record<string, V3ActivityProgress> = {
      working: { state: "analyzing", saved: 0 },
      completed: { state: "complete", saved: 2, resultCount: 2, updatedAt: at(30) },
    };
    const view = projectTripHomeImports({
      ...data, jobs: data.jobs.map(entry => ({ ...entry, progress: progress[entry.job.batch.jobId] })),
    }, "Past", now, false);
    expect(view.docs.map(doc => doc.id)).toEqual(["3", "1", "2"]);
    expect(view.signals.map(signal => signal.at)).toEqual([Date.parse(at(10)), Date.parse(at(24)), Date.parse(at(29))]);
    expect(projectTripHomeImports(source([activity("old", 8 * 24 * 60)], [8 * 24 * 60]),
      "Past", now, false)).toMatchObject({ batch: undefined, docs: [], signals: [], badge: 0 });
  });

  it("does not turn a Guest's accepted originals or an unverified analysis into saved plans", () => {
    const data = source([activity("original", 1)]);
    expect(projectTripHomeImports(data, "Upcoming", now, true).batch)
      .toMatchObject({ state: "local", candidateCount: undefined, savedCount: undefined });
    expect(projectTripHomeImports(data, "Upcoming", now, false).batch)
      .toMatchObject({ state: "uncertain", candidateCount: undefined, savedCount: undefined });
  });

  it("uses the original job, documents and document viewer routes", () => {
    expect(tripHomeImportRoutes.plans("trip", 4, "job")).toEqual({
      pathname: "/import-plans", params: { tripId: "trip", origin: "TRIP", originGeneration: "4", jobId: "job" },
    });
    expect(tripHomeImportRoutes.directory("trip", "ACTIVITY")).toEqual({
      pathname: "/documents", params: { tripId: "trip", scope: "ACTIVITY", fromTripHome: "1" },
    });
    const [row] = source([], [10]).core;
    expect(tripHomeImportRoutes.document("trip", row)).toEqual({
      pathname: "/document-detail", params: { tripId: "trip", documentId: "0", origin: "CORE", preview: "1" },
    });
  });
});

it("distinguishes an uncertain save from an unfinished analysis in the Home card", async () => {
  const { importStatusPresentation } = await import("@/features/capture/importStatusPresentation");
  const { projectUniversalV3Activity } = await import("@/data/operations/universalV3Activity");
  const state: UniversalV3ExecutionStatus = {
    state: "REVIEW_READY",
    taskId: "task",
    candidates: [{ candidateId: "plan", kind: "P3", subtype: "ACCOMMODATION", fields: {}, documentIds: [] }],
  };
  const project = (progress: V3ActivityProgress) =>
    projectTripHomeImports(source([{ ...activity("import", 2), progress }]), "Upcoming", now, false).batch;
  const save = project(projectUniversalV3Activity(state, { plan: "OUTCOME_UNKNOWN" }));
  expect(importStatusPresentation(save!.state).title).toBe("We couldn’t confirm what was added yet");
  const analysis = project(projectUniversalV3Activity({ state: "OUTCOME_UNKNOWN", taskId: "task" }));
  expect(importStatusPresentation(analysis!.state).title).toBe("Analysis pending");
  const restored = projectTripHomeImports(source([{
    ...activity("import", 2),
    submission: { confirmed: true, analysisTask: { state: "REVIEW_READY" } } as TripHomeImportActivity["submission"],
  }]), "Upcoming", now, false).batch;
  expect(importStatusPresentation(restored!.state).title).toBe("Checking import results…");
  expect(project(projectUniversalV3Activity(state, { plan: "VERIFIED" }))?.state).toBe("complete");
});

it("uses the same status semantics for active, review, partial and terminal import summaries", async () => {
  const { importStatusPresentation } = await import("@/features/capture/importStatusPresentation");
  expect(importStatusPresentation("local", { compact: true }).title).toBe("Saved locally");
  expect(importStatusPresentation("waiting", { compact: true }).title).toBe("Waiting to analyze");
  expect(importStatusPresentation("analyzing", { compact: true }).tone).toBe("active");
  expect(importStatusPresentation("review", { review: 3, compact: true }).title).toBe("3 plans to review");
  expect(importStatusPresentation("uncertain", { added: 1, compact: true }).state).toBe("partial");
  expect(importStatusPresentation("uncertain", { compact: true }).state).toBe("uncertain");
  expect(importStatusPresentation("complete", { added: 2, compact: true }).title).toBe("2 plans added");
});

it("keeps the document cap and real link counts even when there is no Import history", () => {
  const data = source([], [1, 2, 3, 4]);
  data.core[0].title = "Long confirmation ".repeat(20) + ".pdf";
  data.core[0].linkedItemCount = 2;
  data.core[1].linkedItemCount = 0;
  const view = projectTripHomeImports(data, "Upcoming", now, false);
  expect(view.batch).toBeUndefined();
  expect(view.docs.map((row) => row.linkedItemCount)).toEqual([2, 0, undefined]);
  expect(view.docs[0].title).toBe(data.core[0].title);
});

it("labels the original explicit confirmation separately from an exception Review", async () => {
  const { importStatusPresentation } = await import("@/features/capture/importStatusPresentation");
  const project = (progress: V3ActivityProgress) =>
    projectTripHomeImports(source([{ ...activity("import", 2), progress }]), "Upcoming", now, false).batch;
  const confirmation = project({ state: "confirmation", saved: 0, confirmationPending: true, reviewableCount: 0 });
  expect(confirmation?.signal?.priority).toBe(0);
  expect(importStatusPresentation(confirmation!.state, { compact: true }).title).toBe("Ready to add");
  const review = project({ state: "attention", saved: 0, confirmationPending: true, reviewableCount: 1 });
  expect(review?.state).toBe("review");
});
