import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { readMeteredFormAdvice } from "./meteredFormAdvice";
import type { FormRequest } from "@/domain/intelligence/aiFormContracts";
import type { UniversalV3ExecutionStatus } from "../api/universalV3Contracts";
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
    localFirstFormCapability: vi.fn<Transport["localFirstFormCapability"]>().mockResolvedValue({ available: true }),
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
    t.localFirstFormCapability.mockResolvedValue({ available: false });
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

  it("uses validated business fields while leaving a noncanonical optional value out", async () => {
    const { input, t } = fixture("P3");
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

  it("checks capability before source intake and preserves UNKNOWN under its original ID", async () => {
    const { input, t } = fixture("P3");
    t.localFirstFormCapability.mockResolvedValue({ available: false });
    expect(await readMeteredFormAdvice(context, input, { title: "Draft" }, t, current)).toEqual({ state: "UNAVAILABLE" });
    expect(t.startLocalFirst).not.toHaveBeenCalled();
    expect(t.uploadLocalFirst).not.toHaveBeenCalled();
    const analysis = t.readLocalFirstExecution.mock.calls[0][1];
    t.readLocalFirstExecution.mockResolvedValue({ state: "OUTCOME_UNKNOWN", taskId });
    expect(await readMeteredFormAdvice(context, { ...input, formId: randomUUID(), requestId: randomUUID() }, { title: "Draft" }, t, current))
      .toEqual({ state: "OUTCOME_UNKNOWN" });
    expect(t.readLocalFirstExecution.mock.calls[1][1]).toBe(analysis);
    expect(t.localFirstFormCapability).toHaveBeenCalledOnce();
    t.readLocalFirstExecution.mockResolvedValue({ state: "PROCESSING", taskId });
    expect(await readMeteredFormAdvice(context, input, { title: "Draft" }, t, current))
      .toEqual({ state: "PROCESSING" });
    expect(t.localFirstFormCapability).toHaveBeenCalledOnce();
    expect(t.startLocalFirst).not.toHaveBeenCalled();
  });

  it("a superseded draft stops before creating intake or sending bytes", async () => {
    const { input, t } = fixture("P3");
    let stale = false;
    t.localFirstFormCapability.mockImplementation(async () => {
      stale = true;
      return { available: true };
    });
    await expect(readMeteredFormAdvice(context, input, { title: "Original" }, t, () => {
      if (stale) throw Error("DRAFT_CHANGED");
    })).rejects.toThrow("DRAFT_CHANGED");
    expect(t.startLocalFirst).not.toHaveBeenCalled();
    expect(t.uploadLocalFirst).not.toHaveBeenCalled();
  });
});
