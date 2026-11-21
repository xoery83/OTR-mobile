import { expect, it, vi } from "vitest";
import { createDevBackendHandler, type DevBackendGateway } from "./app";
import { createAiFormProvider } from "./aiFormProvider";
import { flightRequest, formRequest, outputFields } from "./aiFormProviderContracts";
import type { CoreHttpConnection } from "./tripCoreV2Http";

const trip = "10000000-0000-4000-8000-000000000001";
const actor = "10000000-0000-4000-8000-000000000002";
const item = "10000000-0000-4000-8000-000000000003";
const common = {
  version: "otr.form-assist/1",
  formId: "current-form",
  requestId: "request",
  binding: { mode: "CREATE" },
};
const form = {
  ...common,
  family: "P3",
  materials: [{ id: "s1", label: "booking", kind: "TEXT", text: "Stay: South Wharf." }],
};
const flight = {
  ...common,
  trigger: "USER_CLICK",
  flightNumber: "NZ1",
  departureDate: "2026-11-20",
};
const allow = async () => {};
const signal = new AbortController().signal;
const object = (fields: object, id = "s1") => ({
  fields,
  sourceIds: [id],
  uncertainFields: [],
  observations: [],
});
const completion = (objects: object[], finish = "stop") => ({
  id: "safe-provider-id",
  model: "deepseek-flash",
  choices: [
    {
      finish_reason: finish,
      message: { content: JSON.stringify({ objects, coverage: "COMPLETE" }) },
    },
  ],
});
const reply = (payload: object, status = 200) => ({
  status,
  redirected: false,
  body: (async function* () {
    yield Buffer.from(JSON.stringify(payload));
  })(),
});
const setup = () => {
  const send = vi.fn<NonNullable<Parameters<typeof createAiFormProvider>[0]["send"]>>();
  return { send, provider: createAiFormProvider({ key: () => "test-only", send }) };
};

it("maps only the audited, partial fields and enforces mode, date and temporal roles", () => {
  const values = {
    P2: {
      flightNumberLiteral: "NZ1",
      departureDate: "2026-11-20",
      originCode: "AKL",
      originName: "Auckland",
      originTerminal: "2",
      departureTime: "23:00",
      departureZone: "Pacific/Auckland",
      destinationCode: "LAX",
      destinationName: "Los Angeles",
      destinationTerminal: "3",
      arrivalDate: "2026-11-19",
      arrivalTime: "15:00",
      arrivalZone: "America/Los_Angeles",
    },
    P3: {
      title: "Stay",
      location: "10 Test Rd",
      startDate: "2026-11-20",
      endDate: "2026-11-21",
      startTime: "15:00",
      endTime: "09:00",
      description: "Note",
    },
    P4: {
      title: "Rental",
      startDate: "2026-11-20",
      endDate: "2026-11-21",
      startTime: "15:00",
      endTime: "09:00",
      pickupLocation: "A",
      returnLocation: "B",
      description: "Note",
    },
    P5: {
      transportType: "FERRY",
      title: "Ferry",
      departureDate: "2026-11-20",
      departureTime: "13:00",
      departureLocation: "A",
      arrivalDate: "2026-11-20",
      arrivalTime: "16:00",
      arrivalLocation: "B",
      description: "Note",
    },
  } as const;
  for (const family of ["P2", "P3", "P4", "P5"] as const) {
    const schema = outputFields(family, "CREATE");
    expect(schema.parse(values[family])).toEqual(values[family]);
    for (const [key, value] of Object.entries(values[family]))
      expect(schema.parse({ [key]: value })).toEqual({ [key]: value });
    expect(schema.safeParse({ ...values[family], participantId: actor }).success).toBe(
      false,
    );
  }
  const rentalDetails = {
    supplier: "Supplier",
    reservedCategory: "Compact",
    actualVehicleModel: "Model",
    verifiedPlate: "QA102",
  };
  expect(outputFields("P4", "EDIT").parse({ rentalDetails })).toEqual({ rentalDetails });
  expect(outputFields("P4", "CREATE").safeParse({ rentalDetails }).success).toBe(false);
  expect(
    outputFields("P3", "EDIT").safeParse({ checkInInstruction: "Code" }).success,
  ).toBe(false);
  expect(
    outputFields("P2", "CREATE").safeParse({ departureDate: "2026-02-30" }).success,
  ).toBe(false);
  expect(
    outputFields("P2", "CREATE").safeParse({ departureZone: "+12:00" }).success,
  ).toBe(false);
  expect(
    outputFields("P5", "CREATE").safeParse({ transportType: "CABLE_CAR" }).success,
  ).toBe(false);
  expect(outputFields("P5", "CREATE").parse({ arrivalTime: "10:30" })).toEqual({
    arrivalTime: "10:30",
  });
});

it("preserves zero or multiple distinct objects and rejects unbound source or truncated output", async () => {
  const { send, provider } = setup();
  send.mockResolvedValueOnce(
    reply(completion([object({ title: "Same stay" }), object({ title: "Same stay" })])),
  );
  const input = formRequest.parse(form);
  const result = await provider.form(input, signal, allow);
  expect(result.objects.map(({ ref }) => ref)).toEqual(["o1", "o2"]);
  send.mockResolvedValueOnce(reply(completion([])));
  expect((await provider.form(input, signal, allow)).issues).toEqual(["NO_MATCH"]);
  send.mockResolvedValueOnce(reply(completion([object({ title: "Stay" }, "unbound")])));
  await expect(provider.form(input, signal, allow)).rejects.toMatchObject({
    code: "AI_OUTPUT_INVALID",
  });
  send.mockResolvedValueOnce(reply(completion([], "length")));
  await expect(provider.form(input, signal, allow)).rejects.toMatchObject({
    code: "AI_OUTPUT_INVALID",
    execution: "MAY_HAVE_STARTED",
  });
  expect(send).toHaveBeenCalledTimes(4);
});

it("rejects unsupported families, missing click proof and malformed material without Provider execution", async () => {
  const { send, provider } = setup();
  expect(formRequest.safeParse({ ...form, family: "P6" }).success).toBe(false);
  expect(flightRequest.safeParse({ ...flight, trigger: "DEBOUNCE" }).success).toBe(false);
  const bad = formRequest.parse({
    ...form,
    materials: [
      { id: "s1", label: "bad.png", kind: "IMAGE", mediaType: "image/png", data: "!!!!" },
    ],
  });
  await expect(provider.form(bad, signal, allow)).rejects.toMatchObject({
    code: "MATERIAL_INVALID",
    execution: "NOT_STARTED",
  });
  expect(send).not.toHaveBeenCalled();
});

it("searches once and cites only exact web evidence linked to the requested service", async () => {
  const { send, provider } = setup();
  const evidence = "NZ1 from JFK to AKL, scheduled for 2026-11-20. Terminal 1.";
  send.mockResolvedValueOnce(
    reply({
      results: [
        {
          url: "https://example.com/nz1",
          title: "NZ1 schedule",
          summary: evidence,
          snippet: "",
        },
      ],
    }),
  );
  send.mockResolvedValueOnce(
    reply(
      completion([
        {
          fields: [
            { field: "originCode", value: "JFK", sourceId: "S1", quote: evidence },
            {
              field: "departureDate",
              value: "2026-11-20",
              sourceId: "S1",
              quote: evidence,
            },
            { field: "originTerminal", value: "1", sourceId: "S1", quote: "Terminal 1." },
            {
              field: "arrivalZone",
              value: "Pacific/Auckland",
              sourceId: "S1",
              quote: "Pacific/Auckland",
            },
          ],
        },
      ]),
    ),
  );
  const result = await provider.flight(flightRequest.parse(flight), signal, allow);
  expect(result.objects[0].fields).toEqual({
    originCode: "JFK",
    departureDate: "2026-11-20",
    originTerminal: "1",
  });
  expect(result.objects[0].uncertainFields).toEqual(["originTerminal"]);
  expect(result.sources[0].url).toBe("https://example.com/nz1");
  expect(send.mock.calls.map(([call]) => new URL(call.url).pathname)).toEqual([
    "/v1/tools/search",
    "/chat/completions",
  ]);
  send.mockResolvedValueOnce(reply({ results: [] }));
  expect(
    (await provider.flight(flightRequest.parse(flight), signal, allow)).issues,
  ).toEqual(["NO_MATCH"]);
  expect(send).toHaveBeenCalledTimes(3);
});

it("maps upstream auth rejection to a non-session error and does not retry", async () => {
  const { send, provider } = setup();
  send.mockResolvedValueOnce(
    reply({ error: "upstream secret-bearing diagnostics" }, 401),
  );
  await expect(
    provider.form(formRequest.parse(form), signal, allow),
  ).rejects.toMatchObject({
    status: 502,
    code: "AI_PROVIDER_REJECTED",
    execution: "MAY_HAVE_STARTED",
  });
  expect(send).toHaveBeenCalledTimes(1);
});

it("mounts default-closed and checks ordinary auth, Trip write, family and revision before dispatch", async () => {
  const { send, provider } = setup();
  const gateway = {
    validateAccessToken: vi.fn(async (token: string) =>
      token === "normal"
        ? { id: actor, accountClass: "NORMAL_ACCOUNT" }
        : token === "guest"
          ? { id: actor, accountClass: "ANONYMOUS" }
          : null,
    ),
    canWriteTrip: vi.fn(async (_id: string, targetTrip: string) => targetTrip === trip),
  } as unknown as DevBackendGateway;
  const itemSnapshot = vi.fn().mockResolvedValue({
    item: {
      itemId: item,
      tripId: trip,
      itemRevision: 7,
      family: "P3",
      capabilities: { canEdit: true },
    },
  });
  const coreConnection = { read: { itemSnapshot } } as unknown as CoreHttpConnection;
  const req = (data: object, token = "normal", tripId = trip) =>
    new Request(`https://localhost/v2/trips/${tripId}/form-assist`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify(data),
    });
  expect((await createDevBackendHandler({ gateway })(req(form))).status).toBe(503);
  const handler = createDevBackendHandler({
    gateway,
    aiFormProvider: provider,
    coreConnection,
  });
  expect((await handler(req(form, "unknown"))).status).toBe(401);
  expect((await handler(req(form, "guest"))).status).toBe(403);
  expect((await handler(req(form, "normal", actor))).status).toBe(403);
  const edit = {
    ...form,
    binding: { mode: "EDIT", targetItemId: item, targetRevision: 7 },
  };
  expect((await handler(req({ ...edit, family: "P4" }))).status).toBe(403);
  expect(
    (await handler(req({ ...edit, binding: { ...edit.binding, targetRevision: 6 } })))
      .status,
  ).toBe(409);
  expect(send).not.toHaveBeenCalled();
  send.mockResolvedValueOnce(reply(completion([object({ title: "Stay" })])));
  const response = await handler(req(edit));
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(itemSnapshot).toHaveBeenLastCalledWith(actor, trip, item);
  expect(send).toHaveBeenCalledTimes(1);
});
