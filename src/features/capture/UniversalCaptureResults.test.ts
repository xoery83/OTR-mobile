import { createElement, type ReactNode } from "react";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
import { UniversalResultView, UniversalCaptureResults } from "./UniversalCaptureResults";
import { useUniversalCapture } from "./useUniversalCapture";
import type { UniversalImportResult } from "@/data/api/universalImportContracts";
import type { CaptureJobReadModel } from "@/domain/capture/captureSubmission";
import { setUiLocale, t } from "@/ui/locale";
import { uiPalette } from "@/ui/palette";
const { renderToStaticMarkup } = createRequire(import.meta.url)("react-dom/server");
// Directory native controls have their own owning tests.
vi.mock("./ImportActivityList", () => ({ ImportActivityList: () => null }));
const state = vi.hoisted(() => ({
  buttons: [] as { label: string; disabled?: boolean; onPress(): void }[],
  showHistory: false,
}));
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return {
    ...react,
    useState: (initial: unknown) =>
      react.useState(state.showHistory && initial === false ? true : initial),
  };
});
vi.mock("./useUniversalCapture", () => ({ useUniversalCapture: vi.fn() }));
vi.mock("./useUniversalP1Admission", () => ({ useUniversalP1Admission: () => ({}) }));
vi.mock("react-native", () => ({
  View: "div",
  ActivityIndicator: () => null,
  Modal: "dialog",
  StyleSheet: { create: (v: unknown) => v },
}));
vi.mock("react-native-safe-area-context", () => ({ SafeAreaProvider: "div" }));
vi.mock("@/components/AppIcon", () => ({
  AppIcon: (p: { name: string }) => createElement("i", { "data-format-icon": p.name }),
}));
vi.mock("@/ui/theme", () => ({
  useThemedStyles: (f: (c: unknown) => unknown) => f(uiPalette("light")),
  useUiTheme: () => uiPalette("light"),
}));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: () => "en" }));
vi.mock("@/ui/controls", () => ({
  UiText: (p: { children: ReactNode }) => createElement("span", {}, p.children),
  UiSection: (p: { title: string; children: ReactNode }) =>
    createElement("section", {}, p.title, p.children),
  UiButton: (p: { label: string; disabled?: boolean; onPress(): void }) => {
    state.buttons.push(p);
    return createElement("button", { disabled: p.disabled }, p.label);
  },
}));
beforeEach(() => {
  state.buttons = [];
  state.showHistory = false;
  setUiLocale("en");
});
it("offers only a status read on a historical import with unconfirmed results", () => {
  const f = fixture();
  const recover = vi.fn(async () => {});
  const start = vi.fn(async () => {});
  vi.mocked(useUniversalCapture).mockReturnValueOnce({
    localFirstSelected: false,
    localFirstReadOnly: false,
    localFirst: null,
    busy: false,
    canStart: true,
    unavailable: true,
    attempted: true,
    activity: null,
    result: null,
    queued: false,
    formatUnavailable: false,
    photoReviewRequired: false,
    canStartDuringRead: false,
    recover,
    start,
    continueUpload: vi.fn(),
    canResumeUnstarted: false,
    resumeUnstarted: vi.fn(),
  });
  const html = renderToStaticMarkup(
    createElement(UniversalCaptureResults, {
      model: f.props.model,
      historical: true,
      isCurrent: () => true,
    }),
  );
  expect(html).toContain(t("capture.history.unconfirmed"));
  expect(html).toContain(t("capture.history.reviewAndSave"));
  expect(html).not.toContain(t("capture.ai.process"));
  state.buttons.find(({ label }) => label === t("capture.ai.check"))?.onPress();
  expect(recover).toHaveBeenCalledOnce();
  expect(start).not.toHaveBeenCalled();
});

it("opens related Updates through its hosted Results owner with the exact Batch and Job", () => {
  const { model: source } = fixture().props;
  const model = { ...source, batch: { ...source.batch, createdAt: "2026-11-23T09:00:00Z" } };
  vi.mocked(useUniversalCapture).mockReturnValueOnce({
    localFirstSelected: true,
    localFirst: { state: "REVIEW_READY", candidates: [] },
    unavailable: false,
    busy: false,
  } as never);
  let current = true;
  const open = vi.fn();
  state.showHistory = true;
  renderToStaticMarkup(createElement(UniversalCaptureResults, {
    model, isCurrent: () => current, onOpenRelatedUpdates: open,
  }));
  const related = state.buttons.find(({ label }) => label === t("updates.relatedActivity"))!;
  related.onPress();
  current = false;
  related.onPress();
  expect(open).toHaveBeenCalledExactlyOnceWith({
    batchId: model.batch.batchId,
    jobId: model.batch.jobId,
    tripId: model.batch.context.tripPrior?.id ?? model.assignedTripId ?? "",
  });
});
function fixture() {
  const accountId = randomUUID(),
    tripId = randomUUID(),
    batchId = randomUUID();
  const inputs = [
    { id: randomUUID(), kind: "FILE", originalFilename: "行程.txt" },
    { id: randomUUID(), kind: "TEXT", originalFilename: null },
  ];
  const bindings = inputs.map((input, index) => ({
    alias: `S${index}`,
    inputId: input.id,
    sourceId: randomUUID(),
    representationId: randomUUID(),
    revision: 1,
    mime: "text/plain",
    originalSha256: "a".repeat(64),
    submittedSha256: "a".repeat(64),
    status: "READY",
  }));
  const evidence = (alias: string, path: string, raw: string) => ({
    sourceId: alias,
    path,
    raw,
    start: 0,
    end: raw.length,
  });
  const candidate = {
    id: "1".repeat(24),
    token: "i1",
    kind: "P1" as const,
    subtype: "ACTIVITY",
    fields: [
      evidence("S0", "activity.name", "Museum walk"),
      evidence("S0", "activity.date", "2026-11-03"),
    ],
    bookingTokens: [],
    ticketTokens: [],
    validation: "CANDIDATE_VALIDATED" as const,
    admission: "NOT_RUN" as const,
    closure: "POLICY_PENDING" as const,
    visualReviewRequired: false,
    presentationTier: "HIGH_CONFIDENCE" as const,
  };
  const result = {
    version: "otr.backend.universal-interpretation/1",
    actorId: accountId,
    accountId,
    tripId,
    batchId,
    taskId: randomUUID(),
    requestSha256: "b".repeat(64),
    status: "CANDIDATES_READY",
    promptVersion: "fixture",
    providerOutcome: "SETTLED",
    providerReceipt: null,
    sourceBindings: bindings,
    candidates: [
      candidate,
      {
        ...candidate,
        id: "2".repeat(24),
        token: "i2",
        kind: "P3",
        subtype: "ACCOMMODATION",
        fields: [evidence("S0", "property.name", "Grand Hotel")],
      },
    ],
    bookingObservations: [],
    ticketObservations: [],
    quality: {
      decisions: [
        {
          token: "i1",
          kind: "P1",
          tier: "REVIEWABLE",
          reasons: ["FIELD_EVIDENCE_PARTIAL"],
          sourceIds: ["S0"],
          fieldCount: 2,
        },
      ],
      acceptedTokens: [],
      reviewableTokens: ["i1"],
      abstainedTokens: [],
      formalQualification: "NOT_SCORABLE",
    },
    minimumFacts: [],
    sourceObservations: [],
    advisoryStatus: "ABSENT",
    advisoryIssues: [],
    outputCoverage: "PARTIAL_COVERAGE",
    coverageGaps: [],
    unresolved: [],
    formalReview: "NOT_RUN",
    admission: "NOT_RUN",
    canonicalWrites: false,
  } as UniversalImportResult;
  const model = {
    allInputsAccepted: true,
    inputs,
    batch: { accountId, batchId, context: { tripPrior: { id: tripId } } },
  } as unknown as CaptureJobReadModel;
  const props = {
    model,
    result,
    busy: false,
    unavailable: false,
    attempted: true,
    canStart: false,
    isCurrent: () => true,
    start: vi.fn(),
    recover: vi.fn(),
  };
  return { props, result, bindings, evidence };
}
it("shows mixed candidates and each field's actual original without creating linked Canonical items", () => {
  const f = fixture(),
    html = renderToStaticMarkup(createElement(UniversalResultView, f.props));
  expect(html).toContain("Museum walk");
  expect(html).toContain("Grand Hotel");
  expect(html).toContain("行程.txt");
  expect(html).toContain(t("capture.ai.submittedText"));
  expect(html).toContain(t("capture.ai.suggestionsStatus"));
  expect(html).not.toContain(t("capture.ai.notSaved"));
  expect(html).toContain("doc.text");
  expect(html).not.toContain(f.result.candidates[0].id);
  expect(state.buttons.some((b) => b.label === t("capture.ai.manual"))).toBe(false);
});
it("labels original PDF provenance even when its submitted representation is text", () => {
  const f = fixture();
  f.result.sourceBindings[0].pdfSource = {
    original: { representationId: randomUUID(), sha256: "c".repeat(64), byteCount: 1676 },
    sealSha256: "d".repeat(64),
    pageMapSha256: "e".repeat(64),
    transformOptionsSha256: "f".repeat(64),
  };
  const html = renderToStaticMarkup(createElement(UniversalResultView, f.props));
  expect(html).toContain("doc.richtext");
  expect(f.result.sourceBindings[0].mime).toBe("text/plain");
});
it("keeps unknown machine reasons out of user prose while preserving the sealed result", () => {
  const f = fixture();
  f.result.unresolved = [{ sourceId: "S0", reason: "FUTURE_INTERNAL_STATE" }];
  const html = renderToStaticMarkup(createElement(UniversalResultView, f.props));
  expect(html).not.toContain("FUTURE_INTERNAL_STATE");
  expect(html).toContain(t("capture.ai.evidenceInsufficient"));
  expect(f.result.unresolved[0].reason).toBe("FUTURE_INTERNAL_STATE");
});
it("keeps ticket observations distinct from rights and content classification distinct from file format", () => {
  const f = fixture(),
    binding = f.bindings[0];
  f.result.ticketObservations = [
    {
      id: "3".repeat(24),
      token: "t1",
      label: f.evidence("S0", "label", "QA entry ticket"),
      objectTokens: ["i1"],
      authority: "NONE",
    },
  ];
  f.result.sourceObservations = [
    {
      type: "DOCUMENT_CLASSIFICATION",
      labels: ["TICKET", "INVOICE"],
      authority: "ADVISORY_ONLY",
      evidence: { ...binding, raw: "QA original", start: 0, end: 11 },
    },
  ];
  const html = renderToStaticMarkup(createElement(UniversalResultView, f.props));
  expect(html).toContain(t("capture.ai.ticketObservation"));
  expect(html).toContain(t("capture.ai.contentInvoice"));
  expect(html).toContain(t("capture.ai.contentTicket"));
  expect(html).toContain("doc.text");
  expect(html).toContain(t("capture.ai.observationsOnly"));
});
it("retains optional source details without making them creation requirements", () => {
  const f = fixture();
  f.result.sourceObservations = [
    {
      type: "OPTIONAL_SOURCE_FIELD",
      authority: "SOURCE_OBSERVATION_ONLY",
      evidence: { ...f.bindings[1], raw: "QA Contact" },
      label: { raw: "Hotel contact" },
    },
  ];
  const html = renderToStaticMarkup(createElement(UniversalResultView, f.props));
  expect(html).toContain("QA Contact");
  expect(html).toContain("Hotel contact");
  expect(html).not.toContain(t("capture.ai.missingFacts"));
});
it("UNKNOWN does not become ABSTAIN or a repeat paid action", () => {
  const f = fixture();
  f.result.status = "EXECUTION_OUTCOME_UNKNOWN";
  f.result.providerOutcome = "UNKNOWN";
  f.result.candidates = [];
  const html = renderToStaticMarkup(createElement(UniversalResultView, f.props));
  expect(html).toContain(t("capture.ai.unknown"));
  expect(html).not.toContain(t("capture.ai.noCandidates"));
  expect(state.buttons.some((b) => b.label === t("capture.ai.process"))).toBe(false);
  state.buttons.find((b) => b.label === t("capture.ai.check"))!.onPress();
  expect(f.props.recover).toHaveBeenCalledOnce();
  expect(f.props.start).not.toHaveBeenCalled();
});
it("empty results preserve originals while the deferred manual-editor entry stays closed", () => {
  const f = fixture();
  f.result.candidates = [];
  f.result.status = "ABSTAIN";
  const html = renderToStaticMarkup(createElement(UniversalResultView, f.props));
  expect(html).toContain(t("capture.ai.noCandidates"));
  expect(html).not.toContain(t("capture.ai.manual"));
  expect(html).not.toContain("Review now");
});
it("Chinese preview keeps supplied original names and uses localized status", () => {
  setUiLocale("zh-Hans");
  const f = fixture();
  const html = renderToStaticMarkup(createElement(UniversalResultView, f.props));
  expect(html).toContain("行程.txt");
  expect(html).toContain(t("capture.ai.suggestionsStatus"));
  expect(html).not.toContain(t("capture.ai.notSaved"));
  expect(html).not.toContain(t("capture.ai.manual"));
  setUiLocale("en");
});

it("offers GET-only recovery on a cold Batch before any new interpretation attempt", () => {
  const f = fixture();
  renderToStaticMarkup(
    createElement(UniversalResultView, {
      ...f.props,
      result: null,
      attempted: false,
      canStart: true,
    }),
  );
  const check = state.buttons.find((b) => b.label === t("capture.ai.check"));
  expect(check?.disabled).toBe(false);
  check!.onPress();
  expect(f.props.recover).toHaveBeenCalledOnce();
  expect(f.props.start).not.toHaveBeenCalled();
});

it("keeps P1 confirmation disabled until original, Journey and NEW have been reviewed", () => {
  const f = fixture(),
    confirm = vi.fn(async () => {}),
    admission = {
      enabled: true,
      busyToken: null,
      statuses: {},
      confirm,
      readOriginal: vi.fn(async () => "original"),
    };
  const html = renderToStaticMarkup(
    createElement(UniversalResultView, { ...f.props, admission }),
  );
  expect(confirm).not.toHaveBeenCalled();
  expect(html).toContain("Grand Hotel");
  const buttons = state.buttons.filter((b) => b.label === t("capture.ai.p1Confirm"));
  expect(buttons).toHaveLength(1);
  expect(buttons[0].disabled).toBe(true);
  buttons[0].onPress();
  expect(confirm).not.toHaveBeenCalled();
  expect(html).toContain(t("capture.ai.p1OpenOriginal"));
});
it("keeps Source sync pending separate from accepted and disables a stale view", () => {
  const f = fixture(),
    confirm = vi.fn(async () => {}),
    admission = {
      enabled: true,
      busyToken: "i1",
      statuses: { i1: "SYNC_PENDING" as const },
      confirm,
      readOriginal: vi.fn(async () => "original"),
    };
  const html = renderToStaticMarkup(
    createElement(UniversalResultView, { ...f.props, isCurrent: () => false, admission }),
  );
  expect(html).toContain(t("capture.ai.p1Pending"));
  expect(html).not.toContain(t("capture.ai.p1Accepted"));
  expect(state.buttons.find((b) => b.label === t("capture.ai.p1Confirm"))?.disabled).toBe(
    true,
  );
  expect(confirm).not.toHaveBeenCalled();
});
it("shows the P3 three-field review only with its own family opt-in and keeps confirmation explicit", () => {
  const f = fixture(),
    stay = f.result.candidates.find((c) => c.kind === "P3")!;
  stay.fields.push(
    f.evidence("S0", "check_in.date", "2026-11-02"),
    f.evidence("S0", "check_out.date", "2026-11-03"),
  );
  f.result.quality!.decisions.push({
    token: stay.token,
    kind: "P3",
    tier: "REVIEWABLE",
    reasons: [],
    sourceIds: ["S0"],
    fieldCount: 3,
  });
  const confirm = vi.fn(async () => {});
  const admission = {
    enabled: true,
    enabledFamilies: ["P3"] as const,
    statuses: {},
    busyToken: null,
    confirm,
    readOriginal: vi.fn(async () => "original"),
  };
  const html = renderToStaticMarkup(
    createElement(UniversalResultView, { ...f.props, admission }),
  );
  expect(html).toContain("2026-11-02");
  expect(html).toContain("2026-11-03");
  const button = state.buttons.find((b) => b.label === t("capture.ai.p3Confirm"));
  expect(button?.disabled).toBe(true);
  button!.onPress();
  expect(confirm).not.toHaveBeenCalled();
  expect(state.buttons.some((b) => b.label === t("capture.ai.p1Confirm"))).toBe(false);
});

it("offers the explicit P2 literal/date review only under its own opt-in, without changing generic readiness", () => {
  const f = fixture(),
    flight = f.result.candidates[0];
  Object.assign(flight, {
    kind: "P2",
    subtype: "FLIGHT",
    presentationTier: "INCOMPLETE",
    fields: [
      f.evidence("S0", "service", "NZ501"),
      f.evidence("S0", "origin.local_date", "2026-11-02"),
    ],
  });
  f.result.quality!.decisions[0].kind = "P2";
  const confirm = vi.fn(async () => {});
  renderToStaticMarkup(
    createElement(UniversalResultView, {
      ...f.props,
      admission: {
        enabled: true,
        enabledFamilies: ["P1"],
        statuses: {},
        busyToken: null,
        confirm,
        readOriginal: vi.fn(async () => "original"),
      },
    }),
  );
  expect(state.buttons.some((b) => b.label === t("capture.ai.p2Confirm"))).toBe(false);
  state.buttons = [];
  state.showHistory = false;
  const html = renderToStaticMarkup(
    createElement(UniversalResultView, {
      ...f.props,
      admission: {
        enabled: true,
        enabledFamilies: ["P2"],
        statuses: {},
        busyToken: null,
        confirm,
        readOriginal: vi.fn(async () => "original"),
      },
    }),
  );
  expect(html).toContain("NZ501");
  expect(html).toContain(t("capture.ai.p2Details"));
  const button = state.buttons.find((b) => b.label === t("capture.ai.p2Confirm"));
  expect(button?.disabled).toBe(true);
  button!.onPress();
  expect(confirm).not.toHaveBeenCalled();
  expect(flight.presentationTier).toBe("INCOMPLETE");
});

it.each([
  [true, "title"],
  [false, "title"],
  [true, "rental.company"],
  [false, "agency.name"],
] as const)(
  "offers explicit Rental review with optional return %s and evidenced name %s under its own opt-in",
  (hasReturn, titlePath) => {
    const f = fixture(),
      rental = f.result.candidates[0];
    Object.assign(rental, {
      kind: "P4",
      subtype: "RENTAL_CAR",
      fields: [
        f.evidence("S0", titlePath, "Harbour QA Rental"),
        f.evidence("S0", "pickup.date", "2026-11-03"),
        ...(hasReturn ? [f.evidence("S0", "return.date", "2026-11-05")] : []),
      ],
    });
    f.result.quality!.decisions[0].kind = "P4";
    const confirm = vi.fn(async () => {});
    const html = renderToStaticMarkup(
      createElement(UniversalResultView, {
        ...f.props,
        admission: {
          enabled: true,
          enabledFamilies: ["P4"],
          statuses: {},
          busyToken: null,
          confirm,
          readOriginal: vi.fn(async () => "original"),
        },
      }),
    );
    expect(html).toContain("Harbour QA Rental");
    expect(html).toContain("2026-11-03");
    const button = state.buttons.find((b) => b.label === t("capture.ai.p4Confirm"));
    expect(button?.disabled).toBe(true);
    button!.onPress();
    expect(confirm).not.toHaveBeenCalled();
    expect(state.buttons.some((b) => b.label === t("capture.ai.p1Confirm"))).toBe(false);
  },
);

it.each(["TRAIN", "TAXI"])(
  "offers only evidenced Train P5 review, never maps %s to another transport",
  (subtype) => {
    const f = fixture();
    Object.assign(f.result.candidates[0], {
      kind: "P5",
      subtype,
      fields: [
        f.evidence("S0", "service", "Coastal QA Train"),
        f.evidence("S0", "operator.name", "Coastal QA Rail"),
        f.evidence("S0", "service.number", "CQ101"),
        f.evidence("S0", "origin.local_date", "2026-11-04"),
        f.evidence("S0", "transport_subtype", subtype),
      ],
    });
    f.result.quality!.decisions[0].kind = "P5";
    const confirm = vi.fn(async () => {});
    renderToStaticMarkup(
      createElement(UniversalResultView, {
        ...f.props,
        admission: {
          enabled: true,
          enabledFamilies: ["P5"],
          statuses: {},
          busyToken: null,
          confirm,
          readOriginal: vi.fn(async () => "original"),
        },
      }),
    );
    const button = state.buttons.find((b) => b.label === t("capture.ai.p5Confirm"));
    if (subtype === "TRAIN") {
      expect(button?.disabled).toBe(true);
      button!.onPress();
      expect(confirm).not.toHaveBeenCalled();
    } else expect(button).toBeUndefined();
  },
);

it.each(["2026-11-03", "November 3, 2026"])(
  "offers P6 dated %s only under its own opt-in and explicit original/Trip Review",
  (dateRaw) => {
    const f = fixture();
    f.result.candidates[0].fields.find((f) => f.path === "activity.date")!.raw = dateRaw;
    Object.assign(f.result.candidates[0], { kind: "P6", subtype: "ACTIVITY" });
    f.result.quality!.decisions[0].kind = "P6";
    const confirm = vi.fn(async () => {});
    renderToStaticMarkup(
      createElement(UniversalResultView, {
        ...f.props,
        admission: {
          enabled: true,
          enabledFamilies: ["P6"],
          statuses: {},
          busyToken: null,
          confirm,
          readOriginal: vi.fn(async () => "original"),
        },
      }),
    );
    const button = state.buttons.find((b) => b.label === t("capture.ai.p6Confirm"));
    expect(button?.disabled).toBe(true);
    button!.onPress();
    expect(confirm).not.toHaveBeenCalled();
    expect(state.buttons.some((b) => b.label === t("capture.ai.p1Confirm"))).toBe(false);
  },
);

it.each([
  "PENDING",
  "WAITING",
  "PROCESSING",
  "RESULTS_READY",
  "FAILED",
  "UNKNOWN",
] as const)(
  "shows owning %s separately from the screen request and queue hint",
  (status) => {
    const f = fixture();
    const html = renderToStaticMarkup(
      createElement(UniversalResultView, {
        ...f.props,
        result: null,
        queued: true,
        activity: {
          state: status,
          recordedAt: "2026-10-28T00:00:00Z",
          updatedAt: "2026-10-28T00:00:01Z",
          completedAt: null,
          rowRevision: 2,
          attemptCount: 0,
          waitReason: null,
        },
      }),
    );
    expect(html).toContain(t(`capture.ai.task.${status}`));
    expect(html).not.toContain(t("capture.ai.queued"));
  },
);

it("shows each unresolved source and reason once without changing sealed results", () => {
  const f = fixture();
  const reason = "Transport type TRAIN stated but no origin/destination place given";
  f.result.unresolved = [
    { sourceId: "S0", reason },
    { sourceId: "S0", reason },
    { sourceId: "S1", reason },
    { sourceId: "S0", reason: "Cancellation needs review" },
  ];
  const before = JSON.stringify(f.result);
  const html = renderToStaticMarkup(createElement(UniversalResultView, f.props));
  expect(html.split(reason).length - 1).toBe(2);
  expect(html).toContain("Cancellation needs review");
  expect(html).toContain("行程.txt");
  expect(html).toContain(t("capture.ai.submittedText"));
  expect(JSON.stringify(f.result)).toBe(before);
});

it("shows photo verification reasons as user copy while retaining sealed codes", () => {
  const f = fixture();
  const reason = "VISUAL_CANDIDATE_UNVERIFIED:activity.name";
  f.result.unresolved = [{ sourceId: "S0", reason }];
  const before = JSON.stringify(f.result);
  const html = renderToStaticMarkup(createElement(UniversalResultView, f.props));
  expect(html).toContain(t("capture.ai.evidenceInsufficient"));
  expect(html).not.toContain(reason);
  expect(JSON.stringify(f.result)).toBe(before);
});

it("lists unprocessed originals separately without inventing a candidate or Review action", () => {
  const f = fixture();
  f.props.model.inputs = [
    ...f.props.model.inputs,
    {
      id: randomUUID(),
      kind: "FILE",
      originalFilename: "Retained-only.pdf",
      declaredContentType: "application/pdf",
    } as CaptureJobReadModel["inputs"][number],
  ];
  const html = renderToStaticMarkup(createElement(UniversalResultView, f.props));
  expect(html).toContain("Retained-only.pdf");
  expect(html).toContain("Not processed (1)");
  expect(f.result.sourceBindings).toHaveLength(2);
});

it("shows retained original metadata before Results without inventing a processing outcome", () => {
  const f = fixture();
  const model = {
    ...f.props.model,
    inputs: [
      { ...f.props.model.inputs[0], declaredContentType: "text/plain" },
      f.props.model.inputs[1],
      {
        id: randomUUID(),
        kind: "FILE",
        originalFilename: "Retained-before-task.pdf",
        declaredContentType: "application/pdf",
      },
    ],
  } as CaptureJobReadModel;
  const html = renderToStaticMarkup(
    createElement(UniversalResultView, { ...f.props, model, result: null, busy: true }),
  );
  expect(html).toContain("Retained-before-task.pdf");
  expect(html).toContain(t("capture.ai.originals"));
  expect(html).not.toContain("Not processed (1)");
  expect(html).not.toContain(t("capture.ai.retainedUnprocessedDescription"));
  expect(html).not.toContain("Museum walk");
  expect(f.props.start).not.toHaveBeenCalled();
  expect(f.result.sourceBindings).toHaveLength(2);
});

it.each([true, false])(
  "only allows an explicit Start during a read when permitted: %s",
  (canStartDuringRead) => {
    const f = fixture();
    renderToStaticMarkup(
      createElement(UniversalResultView, {
        ...f.props,
        result: null,
        canStart: true,
        busy: true,
        canStartDuringRead,
      }),
    );
    const button = state.buttons.find((entry) => entry.label === t("capture.ai.process"));
    expect(button).toBeDefined();
    expect(button?.disabled).toBe(!canStartDuringRead);
    expect(f.props.start).not.toHaveBeenCalled();
  },
);

it("shows the owning accepted receipt even when save controls are closed, without an incomplete prompt", () => {
  const f = fixture();
  const result = {
    ...f.result,
    candidates: [{ ...f.result.candidates[0], presentationTier: "INCOMPLETE" as const }],
  };
  const confirm = vi.fn(async () => {});
  const html = renderToStaticMarkup(
    createElement(UniversalResultView, {
      ...f.props,
      result,
      admission: {
        enabled: false,
        busyToken: null,
        statuses: { i1: "SERVER_ACCEPTED" as const },
        completed: { i1: true },
        confirm,
        readOriginal: vi.fn(async () => "original"),
      },
    }),
  );
  expect(html).toContain(t("capture.ai.p1Accepted"));
  expect(html).not.toContain(t("capture.ai.incomplete"));
  expect(state.buttons.some((b) => b.label === t("capture.ai.p1Confirm"))).toBe(false);
  expect(confirm).not.toHaveBeenCalled();
});

it("shows an unresolved Save read and blocks confirmation instead of treating it as a new item", () => {
  const f = fixture();
  const token = f.result.candidates[0].token;
  const html = renderToStaticMarkup(
    createElement(UniversalResultView, {
      ...f.props,
      admission: {
        enabled: true,
        statuses: { [token]: "UNAVAILABLE" },
        busyToken: null,
        readOriginal: vi.fn(),
        confirm: vi.fn(),
      },
    }),
  );
  expect(html).toContain(t("capture.ai.p1Unavailable"));
  expect(
    state.buttons.find((b) => b.label === t("capture.ai.p1OpenOriginal"))?.disabled,
  ).toBe(false);
});

it.each([
  ["SERVER_ACCEPTED", true, true],
  ["SERVER_ACCEPTED", false, false],
  ["UNAVAILABLE", true, false],
  ["SYNC_PENDING", true, false],
] as const)(
  "opens Day only for the same Task's actual accepted Item (%s, %s)",
  (status, sameTask, shown) => {
    const f = fixture(),
      onOpenAcceptedItem = vi.fn(),
      itemId = randomUUID();
    let current = true;
    renderToStaticMarkup(
      createElement(UniversalResultView, {
        ...f.props,
        isCurrent: () => current,
        onOpenAcceptedItem,
        admission: {
          enabled: false,
          busyToken: null,
          statuses: { i1: status },
          acceptedItems: {
            i1: { taskId: sameTask ? f.result.taskId : randomUUID(), itemId },
          },
          confirm: vi.fn(async () => {}),
          readOriginal: vi.fn(async () => "original"),
        },
      }),
    );
    const button = state.buttons.find((b) => b.label === t("tripHome.preparation.day"));
    expect(Boolean(button)).toBe(shown);
    if (button) {
      button.onPress();
      expect(onOpenAcceptedItem).toHaveBeenCalledExactlyOnceWith({
        tripId: f.result.tripId,
        itemId,
        family: "P1",
      });
      current = false;
      button.onPress();
      expect(onOpenAcceptedItem).toHaveBeenCalledTimes(1);
    } else expect(onOpenAcceptedItem).not.toHaveBeenCalled();
  },
);

it.each(["en", "zh-Hans"] as const)(
  "explains missing photo confirmation with localized next steps (%s)",
  (locale) => {
    setUiLocale(locale);
    const f = fixture();
    const html = renderToStaticMarkup(
      createElement(UniversalResultView, {
        ...f.props,
        result: null,
        photoReviewRequired: true,
      }),
    );
    expect(html).toContain(t("capture.ai.photoReviewRequired"));
    expect(html).not.toContain(t("capture.ai.unavailable"));
    expect(f.props.start).not.toHaveBeenCalled();
  },
);

it("leaves the sole original list to CaptureProgress before Results without creating an outcome", () => {
  const f = fixture();
  const model = {
    ...f.props.model,
    inputs: [
      {
        ...f.props.model.inputs[0],
        originalFilename: "Original.pdf",
        declaredContentType: "application/pdf",
      },
    ],
  } as CaptureJobReadModel;
  const html = renderToStaticMarkup(
    createElement(UniversalResultView, {
      ...f.props,
      model,
      result: null,
      originalsListedElsewhere: true,
    }),
  );
  expect(html).not.toContain(t("capture.ai.originals"));
  expect(html).not.toContain("Original.pdf");
  expect(html).toContain(t("capture.ai.previewOnly"));
  expect(f.props.start).not.toHaveBeenCalled();
});
it("keeps real result evidence names and unprocessed warnings when the parent lists originals", () => {
  const f = fixture();
  f.props.model.inputs = [
    ...f.props.model.inputs,
    {
      id: randomUUID(),
      kind: "FILE",
      originalFilename: "Retained-only.pdf",
      declaredContentType: "application/pdf",
    } as CaptureJobReadModel["inputs"][number],
  ];
  const before = JSON.stringify(f.result);
  const html = renderToStaticMarkup(
    createElement(UniversalResultView, { ...f.props, originalsListedElsewhere: true }),
  );
  expect(html).not.toContain(t("capture.ai.originals"));
  expect(html).toContain("Not processed (1)");
  expect(html).toContain("Retained-only.pdf");
  expect(html).toContain("行程.txt");
  expect(html).toContain("Museum walk");
  expect(JSON.stringify(f.result)).toBe(before);
  expect(f.props.start).not.toHaveBeenCalled();
});

it("shows a new V3 batch as waiting without requiring a manual Analyze button", () => {
  vi.mocked(useUniversalCapture).mockReturnValue({
    localFirstSelected: true,
    localFirst: { state: "NEEDS_ACTION" },
    unavailable: false,
    busy: false,
    canStart: true,
    start: vi.fn(),
    recover: vi.fn(),
  } as never);
  const input = {
    id: randomUUID(),
    itemKey: randomUUID(),
    ordinal: 0,
    acquisitionSource: "files" as const,
    kind: "FILE" as const,
    originalFilename: "sample.txt",
    declaredContentType: "text/plain",
    continuesFromInputId: null,
  };
  const accountId = randomUUID(),
    batchId = randomUUID(),
    createdAt = "2026-11-14T00:00:00Z";
  const model: CaptureJobReadModel = {
    batch: {
      formatVersion: 2,
      manifestVersion: 2,
      accountId,
      batchId,
      jobId: randomUUID(),
      submissionKey: randomUUID(),
      createdAt,
      inputs: [input],
      context: {
        id: randomUUID(),
        version: 1,
        accountId,
        batchId,
        observedAt: createdAt,
        clock: "DEVICE_WALL",
        entrySurface: "CAPTURE",
        tripPrior: null,
      },
    },
    inputs: [
      {
        ...input,
        revision: 1,
        contentSha256: null,
        contentByteCount: null,
        state: "PENDING",
        pendingReason: "READ",
        failureCode: null,
        captureId: null,
        payloadId: null,
        captureRevision: null,
        acceptedAt: null,
        continuedIn: [],
        continuesFromJobId: null,
      },
    ],
    counts: { selected: 1, accepted: 0, failed: 0, pending: 1 },
    allInputsAccepted: false,
    intakeSettled: false,
    processing: {
      capability: "NOT_INSTALLED",
      assessedInputs: null,
      totalInputs: null,
      currentPassComplete: null,
    },
    results: { admittedCreates: 0, admittedUpdates: 0, currentAttention: null },
    availableActions: {
      canHide: true,
      canReopen: true,
      canAddMore: true,
      canResumeAcceptedLocalWork: false,
      canReviewNow: false,
      canOpenCurrentReview: false,
      canRetryKnownFailedItem: false,
      reacquireInputIds: [],
      unavailableReasons: ["PROCESSING_NOT_INSTALLED"],
    },
  };
  const html = renderToStaticMarkup(
    createElement(UniversalCaptureResults, {
      model,
      isCurrent: () => true,
    }),
  );
  expect(html).toContain(t("capture.steps.analyze"));
  expect(html).toContain(t("capture.steps.next"));
  expect(html).not.toContain(t("capture.activityStatus.waiting"));
  expect(state.buttons.some((button) => button.label === t("capture.ai.check"))).toBe(false);
  expect(html).not.toContain(t("capture.ai.unavailable"));
  expect(state.buttons.some((button) => button.label === t("capture.ai.process"))).toBe(
    false,
  );
});

it("shows an offline pause in the steps without exposing the legacy Analysis controls", () => {
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "dev");
  const start = vi.fn(),
    recover = vi.fn();
  vi.mocked(useUniversalCapture).mockReturnValue({
    localFirstSelected: null,
    unavailable: true,
    busy: false,
    start,
    recover,
  } as never);
  const html = renderToStaticMarkup(
    createElement(UniversalCaptureResults, {
      model: { batch: { batchId: "offline", context: {} } } as CaptureJobReadModel,
      isCurrent: () => true,
    }),
  );
  expect(html).toContain(t("capture.steps.paused"));
  expect(html).not.toContain(t("capture.jobLoading"));
  expect(state.buttons.some((button) => button.label === t("capture.ai.process"))).toBe(
    false,
  );
  expect(state.buttons.some((button) => button.label === t("capture.ai.check"))).toBe(false);
  expect(recover).not.toHaveBeenCalled();
  expect(start).not.toHaveBeenCalled();
});

it.each(["OUTCOME_UNKNOWN", "PROCESSING"])(
  "V3 %s never offers another Analyze",
  (stage) => {
    const start = vi.fn();
    vi.mocked(useUniversalCapture).mockReturnValue({
      localFirstSelected: true,
      localFirst: { state: stage },
      unavailable: false,
      busy: false,
      canStart: true,
      start,
      recover: vi.fn(),
    } as never);
    renderToStaticMarkup(
      createElement(UniversalCaptureResults, {
        model: {
          batch: {
            batchId: randomUUID(),
            createdAt: "2026-11-21T00:00:00Z",
            context: {},
          },
          inputs: [],
        } as unknown as CaptureJobReadModel,
        isCurrent: () => true,
      }),
    );
    expect(state.buttons.some((button) => button.label === t("capture.ai.process"))).toBe(
      false,
    );
    expect(start).not.toHaveBeenCalled();
  },
);

vi.mock("@/data/operations/universalV3Review", () => ({
  openUniversalV3Review: vi.fn(async () => {
    throw Error("TEST_UNEXPECTED_V3_WRITE_PATH");
  }),
  applyUniversalV3Batch: vi.fn(async () => {
    throw Error("TEST_UNEXPECTED_V3_WRITE_PATH");
  }),
}));

vi.mock("@/data/repositories/importSubmissionRepository", () => ({
  readImportSubmission: vi.fn(async () => null),
  updateImportSubmission: vi.fn(async () => {
    throw Error("TEST_UNEXPECTED_SUBMISSION_WRITE");
  }),
}));
