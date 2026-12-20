import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { ApiClientError } from "../api/client";
import { readMeteredFormAdvice } from "./meteredFormAdvice";
import { stayFormReferences } from "./meteredFormAdviceStayReferences";
import type { FormRequest } from "@/domain/intelligence/aiFormContracts";
import { rentalAuthorizationImageReferenceLabel, rentalAuthorizationReferenceKey, type UniversalV3ExecutionStatus } from "../api/universalV3Contracts";
import { planFormPopulation } from "@/features/day-feed/aiFormPopulation";

const context = { accountId: randomUUID(), tripId: randomUUID(), generation: 0 };
const taskId = randomUUID();
const current = () => {};
type Transport = Parameters<typeof readMeteredFormAdvice>[3];

function fixture(family: FormRequest["family"]) {
  const input: FormRequest = {
    version: "otr.form-assist/1", requestId: randomUUID(), formId: randomUUID(), family,
    binding: { mode: "EDIT", targetItemId: randomUUID(), targetRevision: 3 },
    materials: [{ kind: "TEXT", id: "text", label: "Original", text: "\nSynthetic supplier confirmation\n" }],
  };
  const startLocalFirst = vi.fn<Transport["startLocalFirst"]>(async (_context, id, manifest) => ({
    analysisId: id, missingFiles: manifest.files.map(({ fileId }) => fileId),
  }));
  const readLocalFirstExecution = vi.fn<Transport["readLocalFirstExecution"]>().mockResolvedValue(null);
  const t = {
    startLocalFirst, readLocalFirstExecution,
    uploadLocalFirst: vi.fn<Transport["uploadLocalFirst"]>().mockResolvedValue(undefined),
  };
  return { input, t };
}

describe("metered ordinary form suggestions", () => {
  it.each([
    ["P2", "FLIGHT", "flight_number", "NZ123", "flightNumberLiteral"],
    ["P3", "ACCOMMODATION", "property.name", "Kauri Hotel", "title"],
    ["P4", "RENTAL_CAR", "pickup.place_label", "Airport", "pickupLocation"],
    ["P5", "TRAIN", "service", "Northern Express", "title"],
  ] as const)("%s reads source suggestions into existing Manual Save fields", async (family, subtype, path, value, field) => {
    const { input, t } = fixture(family);
    const revision = { localDraft: 3, ...(family === "P2" && { key: "old-ui-row" }) };
    t.readLocalFirstExecution.mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ state: "PROCESSING", taskId });
    const first = await readMeteredFormAdvice(context, input, revision, t, current);
    expect(first.state).toBe("PROCESSING");
    const [, id, manifest] = t.startLocalFirst.mock.calls[0];
    expect(t.uploadLocalFirst).toHaveBeenCalledWith(context, id, manifest.files[0].fileId,
      new TextEncoder().encode("\nSynthetic supplier confirmation\n"));
    expect(manifest.requestTimeZone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect(manifest.form).toMatchObject({
      family, formId: expect.any(String), binding: input.binding, draftSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    const ready: UniversalV3ExecutionStatus = {
      state: "REVIEW_READY", taskId,
      candidates: [{
        candidateId: randomUUID(), kind: family, subtype,
        fields: { [path]: value }, documentIds: [manifest.files[0].documentId],
      }],
    };
    t.readLocalFirstExecution.mockResolvedValue(ready);
    const reopened = { ...input, formId: randomUUID(), requestId: randomUUID() };
    const reopenedDraft = family === "P2" ? { ...revision, key: "new-ui-row" } : revision;
    const result = await readMeteredFormAdvice(context, reopened, reopenedDraft, t, current);
    expect(t.readLocalFirstExecution).toHaveBeenLastCalledWith(context, id, manifest.form);
    expect(t.startLocalFirst).toHaveBeenCalledOnce();
    expect(t.uploadLocalFirst).toHaveBeenCalledOnce();
    if (result.state !== "REVIEW_READY") throw Error("FIXTURE_SUGGESTIONS_MISSING");
    expect(result.advice.formId).toBe(reopened.formId);
    expect(result.advice.objects[0]).toMatchObject({ fields: { [field]: value }, sourceIds: ["text"] });
    const plan = planFormPopulation({ [field]: "Existing field" }, result.advice.objects[0], new Set());
    expect(plan.blank).not.toHaveProperty(field);
    expect(plan.replacement).toHaveProperty(field, value);
  });

  it("picks up a completed original job after processing without another upload", async () => {
    vi.useFakeTimers();
    try {
      const { input, t } = fixture("P2");
      t.readLocalFirstExecution
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ state: "PROCESSING", taskId })
        .mockImplementationOnce(async () => ({
          state: "REVIEW_READY", taskId,
          candidates: [{
            kind: "P2", subtype: "FLIGHT", candidateId: randomUUID(),
            fields: { flight_number: "NZ507" },
            documentIds: [t.startLocalFirst.mock.calls[0][2].files[0].documentId],
          }],
        }));
      const result = readMeteredFormAdvice(context, input, {}, t, current, { waitForResult: true });
      await vi.advanceTimersByTimeAsync(1_000);
      expect(await result).toMatchObject({
        state: "REVIEW_READY", advice: { objects: [{ fields: { flightNumberLiteral: "NZ507" } }] },
      });
      expect(t.startLocalFirst).toHaveBeenCalledOnce();
      expect(t.uploadLocalFirst).toHaveBeenCalledOnce();
      const [, analysisId, manifest] = t.startLocalFirst.mock.calls[0];
      expect(t.readLocalFirstExecution).toHaveBeenLastCalledWith(context, analysisId, manifest.form, 2_000);
    } finally {
      vi.useRealTimers();
    }
  });

  it("uses validated business fields while leaving a noncanonical optional value out", async () => {
    const { input, t } = fixture("P3");
    input.materials = [{
      kind: "TEXT", id: "text", label: "Itinerary", text: "Planned arrival: 16:00",
    }];
    const draft = { title: "Draft" };
    await readMeteredFormAdvice(context, input, draft, t, current);
    const [, , manifest] = t.startLocalFirst.mock.calls[0];
    t.readLocalFirstExecution.mockResolvedValue({
      state: "REVIEW_READY", taskId,
      candidates: [{
        candidateId: randomUUID(), kind: "P3", subtype: "ACCOMMODATION",
        documentIds: [manifest.files[0].documentId],
        fields: { "property.name": "  Kauri Hotel  ", "check_in.date": "2026-12-03",
          "check_in.time": "16:00", "check_out.time": "下午四点" },
      }],
    });
    const result = await readMeteredFormAdvice(context, input, draft, t, current);
    if (result.state !== "REVIEW_READY") throw Error("FIXTURE_SUGGESTIONS_MISSING");
    expect(result.advice.objects[0].fields).toEqual({
      title: "Kauri Hotel", startDate: "2026-12-03", startTime: "16:00",
    });
    expect(t.startLocalFirst).toHaveBeenCalledOnce();
  });

  it("shows sourced stay policy and rooms as read-only evidence under the bound candidate", async () => {
    const { input, t } = fixture("P3");
    input.materials = [{
      kind: "TEXT", id: "text", label: "Confirmation",
      text: [
        "Stay Tui Test Motel",
        "Permitted check-in 15:00 to 20:00",
        "Permitted checkout 10:00",
        "Rooms 2 family units; seven guests total",
      ].join("\n"),
    }];
    const draft = { title: "Existing lodging", startTime: "18:00" };
    await readMeteredFormAdvice(context, input, draft, t, current);
    const [, , manifest] = t.startLocalFirst.mock.calls[0];
    const candidate = {
      kind: "P3" as const, subtype: "ACCOMMODATION", candidateId: randomUUID(),
      fields: {
        "property.name": "Tui Test Motel",
        "check_in.time": "15:00",
        "check_out.time": "10:00",
      },
      documentIds: [manifest.files[0].documentId],
    };
    t.readLocalFirstExecution.mockResolvedValue({ state: "REVIEW_READY", taskId, candidates: [candidate] });
    const result = await readMeteredFormAdvice(context, input, draft, t, current, { readOnly: true });
    expect(result).toMatchObject({
      state: "REVIEW_READY", advice: { objects: [{
        fields: { title: "Tui Test Motel" },
        observations: [
          { label: "Permitted check-in", value: "15:00 to 20:00", sourceIds: ["text"] },
          { label: "Permitted checkout", value: "10:00", sourceIds: ["text"] },
          { label: "Rooms", value: "2 family units; seven guests total", sourceIds: ["text"] },
        ],
      }] },
    });
    if (result.state !== "REVIEW_READY") throw Error("FIXTURE_SUGGESTIONS_MISSING");
    const [stay] = result.advice.objects;
    expect(stay.fields).toEqual({ title: "Tui Test Motel" });
    expect(planFormPopulation(draft, stay, new Set()).replacement).not.toHaveProperty("startTime");
    expect(t.uploadLocalFirst).toHaveBeenCalledOnce();
    t.readLocalFirstExecution.mockResolvedValue({
      state: "REVIEW_READY", taskId,
      candidates: [{ ...candidate, fields: { "property.name": "Another Motel" } }],
    });
    expect(await readMeteredFormAdvice(context, input, draft, t, current)).toMatchObject({
      state: "REVIEW_READY", advice: { objects: [{ observations: [] }] },
    });
  });

  it("uses validated UTF-8 page boundaries for separate stays on one PDF", () => {
    const first = "预订\nName Rimu Lodge\nRooms Family unit";
    const second = "Name Te Kāinga\n最晚退房：10:00\n房型：双床房";
    const firstEnd = new TextEncoder().encode(first).length;
    const secondEnd = firstEnd + 1 + new TextEncoder().encode(second).length;
    const source = {
      text: first + "\n" + second,
      pages: [{ pageIndex: 0, start: 0, end: firstEnd }, { pageIndex: 1, start: firstEnd + 1, end: secondEnd }],
    };
    expect(stayFormReferences(source, "Te Kāinga", ["Rimu Lodge"])).toEqual([
      { label: "最晚退房", value: "10:00" },
      { label: "房型", value: "双床房" },
    ]);
    expect(stayFormReferences({ text: source.text }, "Te Kāinga", ["Rimu Lodge"])).toEqual([]);
    expect(stayFormReferences({ text: source.text }, "Te Kāinga", [])).toEqual([]);
    expect(stayFormReferences({
      text: "Tui Test Motel agency letterhead\nRooms: Twin\nPermitted checkout: 10:00",
    }, "Tui Test Motel", [])).toEqual([]);
    expect(stayFormReferences({
      text: "Name Tui Test Motel\nConfirmation ref: 1\nReservation 2\nRooms: Twin\nPermitted checkout: 10:00",
    }, "Tui Test Motel", [])).toEqual([]);
    expect(stayFormReferences({
      text: "Property: Tui Test Motel\nRimu Lodge\nRoom type: Twin\nPermitted checkout: 10:00",
    }, "Tui Test Motel", ["Rimu Lodge"])).toEqual([]);
    expect(stayFormReferences({
      text: "Property: Tui Test Motel\nRimu Lodge\nRoom type: Twin\nPermitted checkout: 10:00",
    }, "Tui Test Motel", [])).toEqual([]);
    expect(stayFormReferences({
      text: "Property: Tui Test Motel\nBooking reference: 1\nProperty check-in window: 15:00–20:00",
    }, "Tui Test Motel", [])).toEqual([
      { label: "Property check-in window", value: "15:00–20:00" },
    ]);
  });

  it("joins confident image rows without promoting ambiguous or unlabeled values", () => {
    const cell = (text: string, x: number, y: number, confidence = 1) => ({
      text, confidence, boundingBox: { x, y: 1 - y, width: 0.25, height: 0.019 },
    });
    const observations = [
      cell("Stay", 0.08, 0.80), cell("Tui Test Motel", 0.36, 0.801),
      cell("Permitted check-in", 0.08, 0.65), cell("15:00 to 20:00", 0.36, 0.65),
      cell("Permitted checkout", 0.08, 0.60), cell("09:00", 0.36, 0.599, 0.52),
      cell("Room type", 0.08, 0.56), cell("Family unit", 0.36, 0.56),
      cell("Planned arrival: 18:00", 0.08, 0.51),
    ];
    expect(stayFormReferences({ text: observations.map(({ text }) => text).join("\n"), observations },
      "Tui Test Motel", [])).toEqual([
      { label: "Permitted check-in", value: "15:00 to 20:00" },
      { label: "Room type", value: "Family unit" },
    ]);
    const mixed = [
      ...observations,
      cell("Property: Rimu Lodge", 0.08, 0.70, 0.72),
    ];
    expect(stayFormReferences({
      text: mixed.map(({ text }) => text).join("\n"), observations: mixed,
    }, "Tui Test Motel", [])).toEqual([]);
    const twoColumns = [...observations,
      cell("Guest James", 0.10, 0.70), cell("Property: Rimu Lodge", 0.55, 0.70, 0.72),
    ];
    expect(stayFormReferences({
      text: twoColumns.map(({ text }) => text).join("\n"), observations: twoColumns,
    }, "Tui Test Motel", [])).toEqual([]);
    expect(stayFormReferences({
      text: "Stay Tui Test Motel\nPermitted check-in: 15:00\nPermitted check-in: 17:00",
    }, "Tui Test Motel", [])).toEqual([]);
  });

  it.each(["CREATE", "EDIT"] as const)("does not apply permitted P3 clocks to an original %s draft", async (mode) => {
    const { input, t } = fixture("P3");
    if (mode === "CREATE") input.binding = { mode };
    input.materials = [{
      kind: "IMAGE", id: "photo", label: "F03 motel confirmation", mediaType: "image/png",
      data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgaDgBAAHMAUm4iA/rAAAAAElFTkSuQmCC",
    }];
    const draft = mode === "EDIT" ? { startTime: "18:30", endTime: "09:00" } : {};
    await readMeteredFormAdvice(context, input, draft, t, current);
    const [, analysisId, manifest] = t.startLocalFirst.mock.calls[0];
    t.readLocalFirstExecution.mockResolvedValue({
      state: "REVIEW_READY", taskId,
      candidates: [{
        candidateId: randomUUID(), kind: "P3", subtype: "ACCOMMODATION",
        documentIds: [manifest.files[0].documentId],
        fields: {
          "property.name": "Tui Test Motel",
          "property.address": "14 Fixture Lane, Nelson",
          "check_in.date": "2026-12-14", "check_out.date": "2026-12-16",
          "check_in.time": "15:00", "check_out.time": "10:00",
        },
      }],
    });
    const result = await readMeteredFormAdvice(context, input, draft, t, current, { readOnly: true });
    if (result.state !== "REVIEW_READY") throw Error("FIXTURE_SUGGESTIONS_MISSING");
    const suggestion = result.advice.objects[0];
    expect(suggestion.fields).toEqual({
      title: "Tui Test Motel", location: "14 Fixture Lane, Nelson",
      startDate: "2026-12-14", endDate: "2026-12-16",
    });
    const plan = planFormPopulation(draft, suggestion, new Set(["startTime", "endTime"]));
    expect(plan.conflicts).toEqual([]);
    expect(plan.blank).not.toHaveProperty("startTime");
    expect(plan.blank).not.toHaveProperty("endTime");
    expect(t.readLocalFirstExecution).toHaveBeenLastCalledWith(context, analysisId, manifest.form);
    expect(t.startLocalFirst).toHaveBeenCalledOnce();
    expect(t.uploadLocalFirst).toHaveBeenCalledOnce();
  });

  it.each([
    ["Planned arrival: 18:30\nActual check-out: 09:15", 1, { startTime: "18:30", endTime: "09:15" }],
    ["Permitted check-in: 18:30 to 21:00\nCheckout by: 09:15", 1, {}],
    ["Planned arrival: 18:30\nPlanned arrival: 19:00\nActual check-out: 09:15", 1, { endTime: "09:15" }],
    ["Planned arrival: 18:30\nActual check-out: 09:15", 2, {}],
    ["Planned arrival: 18:30 or later\nActual check-out: 09:15 (provisional)", 1, {}],
  ] as const)("qualifies P3 clocks against the exact, unshared source for %s", async (source, count, expected) => {
    const { input, t } = fixture("P3");
    input.materials = [{ kind: "TEXT", id: "text", label: "Original", text: source }];
    await readMeteredFormAdvice(context, input, {}, t, current);
    const documentId = t.startLocalFirst.mock.calls[0][2].files[0].documentId;
    t.readLocalFirstExecution.mockResolvedValue({
      state: "REVIEW_READY", taskId,
      candidates: Array.from({ length: count }, () => ({
        candidateId: randomUUID(), kind: "P3", subtype: "ACCOMMODATION", documentIds: [documentId],
        fields: { "property.name": "Tui Test Motel", "check_in.time": "18:30", "check_out.time": "09:15" },
      })),
    });
    const result = await readMeteredFormAdvice(context, input, {}, t, current);
    if (result.state !== "REVIEW_READY") throw Error("FIXTURE_SUGGESTIONS_MISSING");
    expect(result.advice.objects.map(({ fields }) => fields))
      .toEqual(Array.from({ length: count }, () => ({ title: "Tui Test Motel", ...expected })));
  });

  it.each(["CREATE", "EDIT"] as const)("keeps structured rental fields only in the supported %s form", async (mode) => {
    const { input, t } = fixture("P4");
    if (mode === "CREATE") input.binding = { mode };
    const draft = { title: "Rental", rentalDetails: { supplier: "My supplier" } };
    await readMeteredFormAdvice(context, input, draft, t, current);
    const manifest = t.startLocalFirst.mock.calls[0][2];
    t.readLocalFirstExecution.mockResolvedValue({
      state: "REVIEW_READY", taskId,
      candidates: [{
        candidateId: randomUUID(), kind: "P4", subtype: "RENTAL_CAR",
        documentIds: [manifest.files[0].documentId],
        fields: { "rental.company": "Travel Rentals", "rental.category": "Compact", "driver.name": "Synthetic driver" },
      }],
    });
    const result = await readMeteredFormAdvice(context, input, draft, t, current);
    if (result.state !== "REVIEW_READY") throw Error("FIXTURE_SUGGESTIONS_MISSING");
    expect(result.advice.objects[0]).toMatchObject({
      fields: mode === "EDIT"
        ? { title: "Travel Rentals", rentalDetails: { supplier: "Travel Rentals", reservedCategory: "Compact" } }
        : { title: "Travel Rentals" },
      sourceIds: ["text"],
    });
    if (mode === "CREATE") expect(result.advice.objects[0].fields).not.toHaveProperty("rentalDetails");
    if (mode === "EDIT") {
      const plan = planFormPopulation(draft, result.advice.objects[0], new Set(["rentalDetails.supplier"]));
      expect(plan.blank.rentalDetails).toEqual({ supplier: "My supplier", reservedCategory: "Compact" });
      expect(plan.conflicts).toContain("My supplier → Travel Rentals");
    }
    expect(t.startLocalFirst).toHaveBeenCalledOnce();
  });

  it("reads source-bound rental authorization as an observation with no writable field", async () => {
    const { input, t } = fixture("P4");
    input.binding = { mode: "CREATE" };
    input.materials.push({
      kind: "IMAGE", id: "photo", label: "Original image", mediaType: "image/png",
      data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgaDgBAAHMAUm4iA/rAAAAAElFTkSuQmCC",
    });
    const draft = { title: "Rental", description: "" };
    await readMeteredFormAdvice(context, input, draft, t, current);
    const [document, image] = t.startLocalFirst.mock.calls[0][2].files;
    const documentId = document.documentId;
    const quote = "NZD 500.00 refundable authorization";
    const candidate = {
      candidateId: randomUUID(), kind: "P4" as const, subtype: "RENTAL_CAR",
      documentIds: [documentId, image.documentId],
      fields: { [rentalAuthorizationReferenceKey]: JSON.stringify({ documentId, quote, sourceKind: "TEXT" }) },
    };
    t.readLocalFirstExecution.mockResolvedValue({ state: "REVIEW_READY", taskId, candidates: [candidate] });
    const result = await readMeteredFormAdvice(context, input, draft, t, current);
    if (result.state !== "REVIEW_READY") throw Error("FIXTURE_SUGGESTIONS_MISSING");
    expect(result.advice.objects[0]).toMatchObject({
      fields: {},
      observations: [{ label: rentalAuthorizationReferenceKey, value: quote, sourceIds: ["text"] }],
    });
    expect(planFormPopulation(draft, result.advice.objects[0], new Set()).blank).toEqual({});
    candidate.fields[rentalAuthorizationReferenceKey] = JSON.stringify({ documentId, quote, sourceKind: "IMAGE" });
    expect(await readMeteredFormAdvice(context, input, draft, t, current))
      .toMatchObject({ state: "REVIEW_READY", advice: { objects: [] } });
    candidate.fields[rentalAuthorizationReferenceKey] = JSON.stringify({ documentId: image.documentId, quote, sourceKind: "IMAGE" });
    expect(await readMeteredFormAdvice(context, input, draft, t, current)).toMatchObject({
      state: "REVIEW_READY", advice: { objects: [{
        fields: {}, observations: [{ label: rentalAuthorizationImageReferenceLabel, value: quote, sourceIds: ["photo"] }],
      }] },
    });
    candidate.fields[rentalAuthorizationReferenceKey] = JSON.stringify({ documentId: randomUUID(), quote, sourceKind: "TEXT" });
    expect(await readMeteredFormAdvice(context, input, draft, t, current))
      .toMatchObject({ state: "REVIEW_READY", advice: { objects: [] } });
    expect(t.startLocalFirst).toHaveBeenCalledOnce();
  });

  it("reconciles a closed intake without uploading or restarting original work", async () => {
    const { input, t } = fixture("P3");
    t.startLocalFirst.mockRejectedValueOnce(
      new ApiClientError("Intake closed", "http", 503, "UNIVERSAL_V3_INTAKE_UNAVAILABLE"),
    );
    expect(await readMeteredFormAdvice(context, input, { title: "Draft" }, t, current)).toEqual({ state: "UNAVAILABLE" });
    expect(t.startLocalFirst).toHaveBeenCalledOnce();
    expect(t.uploadLocalFirst).not.toHaveBeenCalled();
    const analysis = t.readLocalFirstExecution.mock.calls[0][1];
    t.readLocalFirstExecution.mockResolvedValue({ state: "OUTCOME_UNKNOWN", taskId });
    expect(await readMeteredFormAdvice(context, { ...input, formId: randomUUID(), requestId: randomUUID() }, { title: "Draft" }, t, current))
      .toEqual({ state: "OUTCOME_UNKNOWN" });
    expect(t.readLocalFirstExecution.mock.lastCall?.[1]).toBe(analysis);
    t.readLocalFirstExecution.mockResolvedValue({ state: "PROCESSING", taskId });
    expect(await readMeteredFormAdvice(context, input, { title: "Draft" }, t, current))
      .toEqual({ state: "PROCESSING" });
    expect(t.startLocalFirst).toHaveBeenCalledOnce();
    expect(t.uploadLocalFirst).not.toHaveBeenCalled();
  });

  it.each([null, { state: "NEEDS_ACTION" as const }, { state: "WAITING_INPUT" as const, missingFiles: [randomUUID()] }])(
    "does not stage when a status-only check returns %j",
    async (status) => {
      const { input, t } = fixture("P3");
      const draft = { title: "Original draft" };
      t.readLocalFirstExecution.mockResolvedValueOnce({ state: "PROCESSING", taskId })
        .mockResolvedValueOnce(status);
      await expect(readMeteredFormAdvice(context, input, draft, t, current))
        .resolves.toEqual({ state: "PROCESSING" });
      await expect(readMeteredFormAdvice(context, input, draft, t, current, { readOnly: true }))
        .resolves.toEqual({ state: "UNAVAILABLE" });
      expect(t.readLocalFirstExecution).toHaveBeenCalledTimes(2);
      expect(t.readLocalFirstExecution.mock.calls[1]).toEqual(t.readLocalFirstExecution.mock.calls[0]);
      expect(t.startLocalFirst).not.toHaveBeenCalled();
      expect(t.uploadLocalFirst).not.toHaveBeenCalled();
    },
  );

  it("recovers the ready suggestions if the final upload response is lost", async () => {
    const { input, t } = fixture("P3");
    t.uploadLocalFirst.mockImplementationOnce(async () => {
      const [, , manifest] = t.startLocalFirst.mock.calls[0];
      t.readLocalFirstExecution.mockResolvedValueOnce({
        state: "REVIEW_READY", taskId,
        candidates: [{
          candidateId: randomUUID(), kind: "P3", subtype: "ACCOMMODATION",
          fields: { "property.name": "Harbor Hotel" },
          documentIds: [manifest.files[0].documentId],
        }],
      });
      throw new ApiClientError("Upload response timed out", "timeout");
    });
    await expect(readMeteredFormAdvice(context, input, {}, t, current)).resolves.toMatchObject({
      state: "REVIEW_READY", advice: { objects: [{ fields: { title: "Harbor Hotel" } }] },
    });
    expect(t.startLocalFirst).toHaveBeenCalledOnce();
    expect(t.uploadLocalFirst).toHaveBeenCalledOnce();
    expect(t.readLocalFirstExecution.mock.calls).toEqual([
      [context, t.startLocalFirst.mock.calls[0][1], t.startLocalFirst.mock.calls[0][2].form],
      [context, t.startLocalFirst.mock.calls[0][1], t.startLocalFirst.mock.calls[0][2].form],
    ]);
  });

  it.each(["PROCESSING", "OUTCOME_UNKNOWN"] as const)(
    "recovers confirmed %s after an ambiguous start response",
    async (state) => {
      const { input, t } = fixture("P4");
      t.startLocalFirst.mockRejectedValueOnce(new ApiClientError("Server unavailable", "http", 503));
      t.readLocalFirstExecution.mockResolvedValueOnce(null).mockResolvedValueOnce({ state, taskId });
      await expect(readMeteredFormAdvice(context, input, {}, t, current)).resolves.toEqual({ state });
      expect(t.readLocalFirstExecution.mock.calls[1]).toEqual(t.readLocalFirstExecution.mock.calls[0]);
      expect(t.startLocalFirst).toHaveBeenCalledOnce();
      expect(t.uploadLocalFirst).not.toHaveBeenCalled();
    },
  );

  it.each([null, { state: "NEEDS_ACTION" } as const])(
    "never reports processing after successful staging when the owning read returns %j",
    async (state) => {
      const { input, t } = fixture("P5");
      t.readLocalFirstExecution.mockResolvedValueOnce(null).mockResolvedValueOnce(state);
      await expect(readMeteredFormAdvice(context, input, {}, t, current)).resolves.toEqual({ state: "UNAVAILABLE" });
      expect(t.startLocalFirst).toHaveBeenCalledOnce();
      expect(t.uploadLocalFirst).toHaveBeenCalledOnce();
    },
  );

  it("resumes only the missing bytes after a partial upload without reopening intake", async () => {
    const { input, t } = fixture("P3");
    input.materials.push({ kind: "TEXT", id: "second", label: "Second", text: "Second original" });
    let missingFiles: string[] = [];
    t.startLocalFirst.mockImplementationOnce(async (_context, analysisId, { files }) => {
      missingFiles = files.map(({ fileId }) => fileId);
      return { analysisId, missingFiles };
    });
    const error = new ApiClientError("Upload disconnected", "network");
    t.uploadLocalFirst.mockImplementationOnce(async () => { missingFiles = missingFiles.slice(1); });
    t.uploadLocalFirst.mockImplementationOnce(async () => { throw error; });
    t.readLocalFirstExecution.mockResolvedValueOnce(null);
    t.readLocalFirstExecution.mockImplementation(async () => ({ state: "WAITING_INPUT", missingFiles }));
    const draft = { title: "Draft" };
    await expect(readMeteredFormAdvice(context, input, draft, t, current)).rejects.toBe(error);
    const [first, second] = t.startLocalFirst.mock.calls[0][2].files;
    t.uploadLocalFirst.mockImplementationOnce(async () => {
      t.readLocalFirstExecution.mockResolvedValueOnce({ state: "PROCESSING", taskId });
    });
    await expect(readMeteredFormAdvice(context,
      { ...input, formId: randomUUID(), requestId: randomUUID() }, draft, t, current,
    )).resolves.toEqual({ state: "PROCESSING" });
    expect(t.startLocalFirst).toHaveBeenCalledOnce();
    expect(t.readLocalFirstExecution.mock.calls.every((call) =>
      call[1] === t.startLocalFirst.mock.calls[0][1])).toBe(true);
    expect(t.uploadLocalFirst.mock.calls.map((call) => call[2])).toEqual([
      first.fileId, second.fileId, second.fileId,
    ]);
  });

  it("does not probe or upload after a definite Trip refusal", async () => {
    const { input, t } = fixture("P2");
    const error = new ApiClientError("Trip denied", "http", 403);
    t.startLocalFirst.mockRejectedValueOnce(error);
    await expect(readMeteredFormAdvice(context, input, {}, t, current)).rejects.toBe(error);
    expect(t.readLocalFirstExecution).toHaveBeenCalledOnce();
    expect(t.uploadLocalFirst).not.toHaveBeenCalled();
  });

  it("does not read the original advice after the draft changes during a failed upload", async () => {
    const { input, t } = fixture("P3");
    let stale = false;
    t.uploadLocalFirst.mockImplementationOnce(async () => {
      stale = true;
      throw new ApiClientError("Upload disconnected", "network");
    });
    await expect(readMeteredFormAdvice(context, input, {}, t, () => {
      if (stale) throw Error("DRAFT_CHANGED");
    })).rejects.toThrow("DRAFT_CHANGED");
    expect(t.readLocalFirstExecution).toHaveBeenCalledOnce();
  });

  it("a superseded draft stops before creating intake or sending bytes", async () => {
    const { input, t } = fixture("P3");
    let stale = false;
    t.readLocalFirstExecution.mockImplementationOnce(async () => {
      stale = true;
      return null;
    });
    await expect(readMeteredFormAdvice(context, input, { title: "Original" }, t, () => {
      if (stale) throw Error("DRAFT_CHANGED");
    })).rejects.toThrow("DRAFT_CHANGED");
    expect(t.startLocalFirst).not.toHaveBeenCalled();
    expect(t.uploadLocalFirst).not.toHaveBeenCalled();
  });
});
