import { expect, it, vi } from "vitest";
import { createDevBackendHandler, type DevBackendGateway } from "./app";
import { flightCitation } from "./aiFormFlightEvidence";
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
  expect(result.objects[0].uncertainFields).toEqual([
    "originCode",
    "departureDate",
    "originTerminal",
  ]);
  expect(result.coverage).toBe("PARTIAL");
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
  const advisoryAccess = vi
    .fn()
    .mockResolvedValue({ item: { revision: 7, family: "P3" } });
  const coreConnection = { read: { advisoryAccess } } as unknown as CoreHttpConnection;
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
  advisoryAccess.mockResolvedValueOnce(null);
  expect((await handler(req(form))).status).toBe(403);
  advisoryAccess.mockResolvedValueOnce({ item: null });
  expect((await handler(req(edit))).status).toBe(403);
  expect(send).not.toHaveBeenCalled();
  vi.mocked(gateway.validateAccessToken).mockClear();
  vi.mocked(gateway.canWriteTrip).mockClear();
  advisoryAccess.mockClear();
  send.mockResolvedValueOnce(reply(completion([object({ title: "Stay" })])));
  const response = await handler(req(edit));
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(advisoryAccess).toHaveBeenCalledExactlyOnceWith(actor, trip, item);
  expect(gateway.validateAccessToken).toHaveBeenCalledTimes(1);
  expect(gateway.canWriteTrip).toHaveBeenCalledExactlyOnceWith(actor, trip);
  expect(send).toHaveBeenCalledTimes(1);
});

it("keeps valid source-bound fields and siblings while rejecting malformed facts", async () => {
  const { send, provider } = setup();
  const good = object({ title: "Other stay" });
  send.mockResolvedValueOnce(
    reply(
      completion([
        {
          ...object({
            title: "Stay",
            startDate: "2026-02-30",
            endTime: "12:00",
            checkInInstruction: "code",
          }),
          uncertainFields: ["startDate"],
          observations: [
            { label: "Breakfast", value: "Included", sourceIds: ["s1"] },
            { label: "Invented", value: "Bad", sourceIds: ["unbound"] },
          ],
        },
        object({ title: "Unbound stay" }, "unbound"),
        good,
      ]),
    ),
  );
  const result = await provider.form(formRequest.parse(form), signal, allow);
  expect(result).toMatchObject({
    coverage: "PARTIAL",
    issues: ["INVALID_PROVIDER_OUTPUT"],
    objects: [
      {
        ref: "o1",
        fields: { title: "Stay" },
        uncertainFields: [],
        observations: [{ label: "Breakfast", value: "Included", sourceIds: ["s1"] }],
      },
      { ref: "o3", ...good },
    ],
  });
  expect(result.objects[0].fields).toEqual({ title: "Stay" });
  expect(send).toHaveBeenCalledOnce();
});

it("isolates rental leaves and Flight arrival dependencies without changing shared paths", async () => {
  const { send, provider } = setup();
  const edit = formRequest.parse({
    ...form,
    family: "P4",
    binding: { mode: "EDIT", targetItemId: item, targetRevision: 7 },
  });
  send.mockResolvedValueOnce(
    reply(
      completion([
        object({
          rentalDetails: { supplier: "Valid", reservedCategory: null, orSimilar: true },
        }),
      ]),
    ),
  );
  expect((await provider.form(edit, signal, allow)).objects[0].fields).toEqual({
    rentalDetails: { supplier: "Valid" },
  });
  const formP2 = formRequest.parse({ ...form, family: "P2" });
  send.mockResolvedValueOnce(
    reply(
      completion([
        object({
          departureDate: "2026-11-20",
          arrivalTime: "01:00",
          arrivalDate: null,
        }),
      ]),
    ),
  );
  expect(await provider.form(formP2, signal, allow)).toMatchObject({
    coverage: "PARTIAL",
    objects: [{ fields: { departureDate: "2026-11-20" } }],
  });
});

it("checks Flight departure and arrival roles independently and preserves grounded sibling fields", async () => {
  const { send, provider } = setup();
  const authorize = vi.fn(allow);
  const quote =
    "NZ1 | Departure date: 2026-11-20 | Departure airport: JFK | Departure time: 19:25 | Arrival airport: AKL | Arrival date: 2026-11-22 | Arrival time: 07:30";
  const field = (field: string, value: unknown) => ({
    field,
    value,
    sourceId: "S1",
    quote,
  });
  send.mockResolvedValueOnce(
    reply({
      results: [
        { url: "https://example.com/nz1", title: "NZ1", summary: quote, snippet: "" },
      ],
    }),
  );
  send.mockResolvedValueOnce(
    reply(
      completion([
        {
          fields: [
            field("departureDate", "2026-11-20"),
            field("arrivalDate", "2026-11-22"),
            field("departureTime", "07:30"),
            field("arrivalTime", "07:30"),
            field("originCode", "AKL"),
            field("destinationCode", "AKL"),
            field("arrivalZone", null),
          ],
        },
      ]),
    ),
  );
  const result = await provider.flight(flightRequest.parse(flight), signal, authorize);
  expect(result.coverage).toBe("PARTIAL");
  expect(result.objects[0].fields).toEqual({
    departureDate: "2026-11-20",
    arrivalDate: "2026-11-22",
    arrivalTime: "07:30",
    destinationCode: "AKL",
  });
  expect(result.objects[0].uncertainFields).toEqual([]);
  expect(authorize).toHaveBeenCalledOnce();
  expect(send).toHaveBeenCalledTimes(2);
});

it("reports fixed Flight failure stages and never repairs with a Provider retry", async () => {
  const { send, provider } = setup();
  const input = flightRequest.parse(flight);
  send.mockResolvedValueOnce(reply({}, 503));
  await expect(provider.flight(input, signal, allow)).rejects.toMatchObject({
    stage: "SEARCH",
  });
  const search = {
    results: [
      { url: "https://example.com/nz1", title: "NZ1", summary: "NZ1", snippet: "" },
    ],
  };
  const malformedJson = completion([]);
  malformedJson.choices[0].message.content = " ";
  for (const [payload, stage] of [
    [completion([], "length"), "COMPLETION"],
    [malformedJson, "JSON_PARSE"],
    [
      {
        ...malformedJson,
        choices: [
          {
            finish_reason: "stop",
            message: { content: '{"objects":[],"coverage":"COMPLETE","extra":true}' },
          },
        ],
      },
      "SCHEMA",
    ],
    [
      completion([
        {
          fields: [
            { field: "departureTime", value: "07:30", sourceId: "S1", quote: "07:30" },
          ],
        },
      ]),
      "EVIDENCE_PROJECTION",
    ],
  ] as const) {
    send.mockResolvedValueOnce(reply(search)).mockResolvedValueOnce(reply(payload));
    await expect(provider.flight(input, signal, allow)).rejects.toMatchObject({
      stage,
      execution: "MAY_HAVE_STARTED",
    });
  }
  expect(send).toHaveBeenCalledTimes(9);
});

it("retains usable Search sources beside malformed ones without declaring complete coverage", async () => {
  const { send, provider } = setup();
  send.mockResolvedValueOnce(
    reply({
      results: [
        {
          url: "https://example.com/nz1",
          title: "NZ1",
          summary: "NZ1 from JFK to AKL",
          snippet: "",
        },
        { url: "missing-url", title: "Bad", summary: null },
      ],
    }),
  );
  send.mockResolvedValueOnce(reply(completion([])));
  const result = await provider.flight(flightRequest.parse(flight), signal, allow);
  expect(result).toMatchObject({
    coverage: "PARTIAL",
    issues: ["INVALID_PROVIDER_OUTPUT"],
    objects: [],
    sources: [{ url: "https://example.com/nz1" }],
  });
  expect(send).toHaveBeenCalledTimes(2);
});

it("holds clipped or mixed-service Flight evidence as reference", () => {
  const input = flightRequest.parse(flight);
  const record = "Flight NZ1 | Departure date: 2026-11-20";
  const clipped = record + " | Departure time: 19:25";
  const mixed = record + " | NZ2 | Departure time: 19:25";
  expect(
    flightCitation(input, "departureTime", "19:25", clipped, clipped + " unconfirmed"),
  ).toBe("REFERENCE");
  expect(flightCitation(input, "departureTime", "19:25", mixed, mixed)).toBe("REFERENCE");
});
