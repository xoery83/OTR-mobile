import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { advanceAccountGeneration } from "../auth/accountGeneration";
import { requestFormAdvice } from "./aiFormTransport";

const account = "00000000-0000-4000-8000-000000000001";
const trip = "00000000-0000-4000-8000-000000000002";
const item = "00000000-0000-4000-8000-000000000003";
const token = vi.hoisted(() => vi.fn());
vi.mock("../auth/authRepository", () => ({ requireActiveUserId: async () => account }));
vi.mock("../auth/sessionAccessToken", () => ({ sessionAccessToken: token }));

const input = {
  version: "otr.form-assist/1",
  requestId: "one",
  formId: "form-a",
  family: "P3",
  binding: { mode: "EDIT", targetItemId: item, targetRevision: 5 },
  materials: [{ id: "source", kind: "TEXT", label: "Test", text: "Synthetic stay" }],
} as const;
const request = () =>
  requestFormAdvice(
    trip,
    {
      ...input,
      materials: [...input.materials],
    },
    new AbortController().signal,
  );
const result = {
  version: input.version,
  requestId: input.requestId,
  formId: input.formId,
  fieldContract: "OTR-AI-FORM-FIELDS-V2-2026-11-21.1",
  family: "P3",
  mode: "EDIT",
  coverage: "COMPLETE",
  issues: [],
  sources: [{ id: "source", kind: "TEXT", label: "Test" }],
  objects: [
    {
      ref: "o1",
      sourceIds: ["source"],
      fields: { title: "Synthetic stay" },
      uncertainFields: [],
      observations: [],
    },
  ],
};

beforeEach(() => {
  vi.stubEnv("EXPO_PUBLIC_OTR_API_BASE_URL", "https://advice.test");
  token.mockClear();
  token.mockResolvedValue({ token: "synthetic-token", userId: account });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("requests the original edit target once and verifies echoed bindings", async () => {
  const fetch = vi.fn(async (_url: string, init: RequestInit) => {
    expect(JSON.parse(init.body as string)).toEqual(input);
    return Response.json(result);
  });
  vi.stubGlobal("fetch", fetch);
  await expect(request()).resolves.toEqual(result);
  expect(fetch.mock.calls[0][0]).toBe(`https://advice.test/v2/trips/${trip}/form-assist`);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it.each([401, 403, 409, 502, 503])(
  "does not replay advisory POST after HTTP %s",
  async (status) => {
    const fetch = vi.fn(async () =>
      Response.json({ error: { code: "TEST" } }, { status }),
    );
    vi.stubGlobal("fetch", fetch);
    await expect(request()).rejects.toMatchObject({ status });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(token).toHaveBeenCalledTimes(1);
  },
);

it("discards a response from a different form or material", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ ...result, formId: "another-form" }))
    .mockResolvedValueOnce(
      Response.json({ ...result, sources: [{ id: "other", kind: "TEXT" }] }),
    );
  vi.stubGlobal("fetch", fetch);
  await expect(request()).rejects.toThrow("AI_ADVICE_BINDING_MISMATCH");
  await expect(request()).rejects.toThrow("AI_ADVICE_BINDING_MISMATCH");
});

it("discards advice arriving after an account generation change", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      advanceAccountGeneration();
      return Response.json(result);
    }),
  );
  await expect(request()).rejects.toThrow();
});

it("does not dispatch a flight lookup after its form changes during session lookup", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  let finishSession!: (value: { token: string; userId: string }) => void;
  token.mockImplementationOnce(() => new Promise((resolve) => { finishSession = resolve; }));
  let current = true;
  const lookup = requestFormAdvice(trip, {
    version: "otr.form-assist/1", requestId: "lookup", formId: "flight",
    binding: { mode: "EDIT", targetItemId: item, targetRevision: 5 },
    flightNumber: "NZ1", departureDate: "2026-12-12", trigger: "USER_CLICK",
  }, new AbortController().signal, () => {
    if (!current) throw Error("AI_FORM_DRAFT_CHANGED");
  });
  await vi.waitFor(() => expect(token).toHaveBeenCalledOnce());
  current = false;
  finishSession({ token: "synthetic-token", userId: account });
  await expect(lookup).rejects.toThrow();
  expect(fetch).not.toHaveBeenCalled();
});
