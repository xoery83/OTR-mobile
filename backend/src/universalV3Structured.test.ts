import { createHash, randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { canonicalEventJson } from "../../src/domain/trip/eventIntentJson";
import { rentalAuthorizationReferenceKey, stayTimelineClockFields, universalV3Manifest } from "../../src/data/api/universalV3Contracts";
import { buildUniversalV3TaskDraft } from "./universalV3TaskDraft";
import { prepareUniversalV3Materials } from "./universalV3Materials";
import { buildUniversalDeepSeekRequest } from "./universalProviderRequest";
import { verifySourcePdfV2LinuxBytes } from "./sourcePdfV2LinuxVerifier";
import { projectUniversalV3Structured, publicUniversalV3StructuredCandidates, universalV3Reference } from "./universalV3Structured";
import { universalV3Profile, universalV3RentalEvidenceProfile } from "./universalV3Profile";

const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const text = Buffer.from("Museum visit\n9:05 p.m.\n9:05 pm\n2026-02-29\n2026-12-04\ntomorrow\nAir South\nABC321\nNZD 12.34\nAdmission\n");
const image = Buffer.alloc(24);
Buffer.from("89504e470d0a1a0a", "hex").copy(image);
image.writeUInt32BE(200, 16);
image.writeUInt32BE(100, 20);
const sources = [text, image].map((bytes, index) => ({
  index, sourceId: `S${index}`, sha256: sha(bytes), bytes,
  mime: index === 0 ? "text/plain" : "image/png",
  modality: index === 0 ? "TEXT" as const : "IMAGE" as const,
}));
const manifest = universalV3Manifest.parse({
  version: "otr.import.local-first/1", tripId: randomUUID(), mode: "UNIVERSAL",
  requestTimeZone: "Pacific/Auckland",
  files: sources.map((source) => ({ fileId: randomUUID(), documentId: randomUUID(),
    mediaType: source.mime, length: source.bytes.length, sha256:source.sha256 })),
});
const fact = (path: string, value: unknown, quote: string) => ({ path, value, evidence: { kind: "TEXT", input: 0, quote } });

it("publishes the explicit source zone for the bilingual meeting, without giving the model a zone field", () => {
  const title = "集合 / Meet";
  const date = "2026-12-21";
  const clock = "09:15";
  const line = `${title}: ${date} ${clock} Pacific/Auckland`;
  const candidate = {
    token: "meet", kind: "P1", subtype: "ACTIVITY",
    fields: [
      fact("activity.name", title, title),
      fact("activity.date", date, date),
      fact("activity.time", clock, clock),
      fact("activity.location", "Nelson QA Gate", "Nelson QA Gate"),
    ],
  };
  const project = (body: string, item = candidate) => {
    const bytes = Buffer.from(body);
    const source = { ...sources[0], bytes, sha256: sha(bytes) };
    const input = universalV3Manifest.parse({ ...manifest, files: [{
      ...manifest.files[0], length: bytes.length, sha256: source.sha256,
    }] });
    return publicUniversalV3StructuredCandidates(projectUniversalV3Structured({
      items: [item], bookings: [], tickets: [],
    }, input, [source]))[0];
  };
  const sourceBody = `SYNTHETIC QA · 无效行程\n${line}\n地点: Nelson QA Gate\n明天上午 / tomorrow morning (anchor unspecified)`;
  const key = "reference.activity.start_civil_zone";
  const candidates = project(sourceBody);
  expect(candidates.fields[key]).toBe(JSON.stringify({ documentId: manifest.files[0].documentId, quote: line }));
  expect(candidates.fields["activity.date"]).toBe(date);
  expect(candidates.fields["activity.time"]).toBe(clock);
  for (const disallowed of [
    sourceBody.replace(" Pacific/Auckland", "\nTZ: Pacific/Auckland"),
    sourceBody.replace("Pacific/Auckland", "Pacific/NoSuchZone"),
    sourceBody.replace("Pacific/Auckland", "Pacific/Auckland or Australia/Sydney"),
    `${sourceBody}\n${title}: ${date} ${clock} Australia/Sydney`,
    sourceBody.replace(`${title}:`, `${title}\nAnother meeting:`),
  ]) {
    expect(project(disallowed).fields[key]).toBeUndefined();
  }
  const invented = fact(key, "Pacific/Auckland", "Pacific/Auckland");
  expect(project(sourceBody.replace(" Pacific/Auckland", "\nTZ: Pacific/Auckland"), {
    ...candidate, fields: [...candidate.fields, invented],
  }).fields[key]).toBeUndefined();
});

it("preserves explicit flight zones only from the verified PDF page of each flight", async () => {
  const departure = "Departure 2026-12-21 21:20 Pacific/Auckland";
  const arrival = "Arrival 2026-12-21 12:10 Pacific/Honolulu";
  const parsedItem = {
    token: "flight", kind: "P2", subtype: "FLIGHT",
    fields: [
      fact("flight_number", "QA2407", "QA2407"),
      fact("origin.local_date", "2026-12-21", departure),
      fact("origin.local_time", "21:20", departure),
      fact("destination.local_date", "2026-12-21", arrival),
      fact("destination.local_time", "12:10", arrival),
    ],
  };
  const output = { items: [parsedItem], bookings: [], tickets: [] };
  const flightPage = ["Flight QA2407", departure, arrival, "Currency observation USD 35.00 quoted; no payment"].join("\n");
  const parisPage = ["Place Fixture Paris", "Arrival block 2026-10-25 02:30 Europe/Paris", "Offset unprovided; clock repeated"].join("\n");
  const projectAll = async (pageTexts: string[], recognized = output) => {
    const original = Buffer.from("%PDF-1.7\n% verified extractor fixture");
    const inputManifest = universalV3Manifest.parse({ ...manifest, files: [{
      ...manifest.files[0], mediaType: "application/pdf", length: original.length, sha256: sha(original),
    }] });
    let start = 0;
    const pages = pageTexts.map((text, pageIndex) => {
      const end = start + Buffer.byteLength(text);
      const page = { pageIndex, start, end };
      start = end + 1;
      return page;
    });
    const materials = await prepareUniversalV3Materials(inputManifest, async () => original,
      async () => { throw Error("unexpected image"); },
      async (bytes) => verifySourcePdfV2LinuxBytes(bytes, async () => ({
        engine: "qpdf-poppler", version: 1, originalSha256: sha(bytes),
        originalByteCount: bytes.length, text: pageTexts.join("\n"), pages,
        toleratedUnreferencedZeroOffsetObjects: [],
      })),
    );
    const actor = { accountId: randomUUID(), analysisId: randomUUID() };
    const acceptedAt = "2026-12-20T00:00:00Z";
    const draft = await buildUniversalV3TaskDraft(actor, inputManifest, materials, undefined, acceptedAt, acceptedAt);
    expect(draft.providerInput.sources[0].bytes.toString("utf8")).toBe(pageTexts.join("\n"));
    expect(draft.providerInput.sources[0]).not.toHaveProperty("pdfPages");
    const structured = projectUniversalV3Structured(recognized, inputManifest, draft.projectionSources);
    const candidates = publicUniversalV3StructuredCandidates(structured);
    expect(() => canonicalEventJson({ structured, candidates })).not.toThrow();
    return candidates;
  };
  const project = async (pageTexts: string[]) => (await projectAll(pageTexts))[0];

  const documentId = manifest.files[0].documentId;
  expect((await project([flightPage, parisPage])).fields).toMatchObject({
    "origin.zone.source_reference": JSON.stringify({ documentId, quote: departure }),
    "destination.zone.source_reference": JSON.stringify({ documentId, quote: arrival }),
  });
  expect((await project([flightPage, `${parisPage}\nFlight QA2408\nDeparture 2026-12-21 21:20 Europe/Paris`])).fields)
    .not.toHaveProperty(["origin.zone.source_reference"]);
  expect((await project([flightPage.replace(arrival, "Arrival 2026-12-21 12:10"), parisPage])).fields)
    .not.toHaveProperty(["destination.zone.source_reference"]);
  expect((await project([flightPage.replace(arrival, ""), `${parisPage}\n${arrival}`])).fields)
    .not.toHaveProperty(["destination.zone.source_reference"]);
  expect((await project([`${arrival}\n${flightPage.replace(arrival, "")}`, parisPage])).fields)
    .not.toHaveProperty(["destination.zone.source_reference"]);
  for (const heading of ["Flight number: QA2408", "Flight no. QA2408", "Flight # QA2408"]) {
    expect((await project([flightPage.replace(arrival, `${heading}\n${arrival}`), parisPage])).fields)
      .not.toHaveProperty(["destination.zone.source_reference"]);
  }

  const f01 = [
    ["Outbound flight", "QA1401", "2026-12-14", "09:10", "10:40"],
    ["Return flight", "QA2202", "2026-12-22", "16:15", "17:45"],
  ].map(([heading, number, day, depart, arrive]) => {
    const departure = `Departure local ${day} ${depart} Pacific/Auckland`;
    const arrival = `Arrival local ${day} ${arrive} Pacific/Auckland`;
    return {
      departure, arrival,
      text: [heading, "Flight literal " + number, departure, arrival].join("\n"),
      item: {
        ...parsedItem, token: number,
        fields: [
          fact("flight_number", number, number),
          fact("origin.local_date", day, departure),
          fact("origin.local_time", depart, departure),
          fact("destination.local_date", day, arrival),
          fact("destination.local_time", arrive, arrival),
        ],
      },
    };
  });
  const f01Output = { ...output, items: f01.map(({ item }) => item) };
  const f01Pages = f01.map(({ text }) => text);
  const f01Candidates = await projectAll(f01Pages, f01Output);
  expect(f01Candidates).toHaveLength(2);
  for (const { item, departure, arrival } of f01) {
    expect(f01Candidates.find(({ fields }) => fields.flight_number === item.token)?.fields).toMatchObject({
      "origin.zone.source_reference": JSON.stringify({ documentId, quote: departure }),
      "destination.zone.source_reference": JSON.stringify({ documentId, quote: arrival }),
    });
  }
  const repeated = ["Flight literal QA1401", f01[0].departure].join("\n");
  expect((await projectAll([...f01Pages, repeated], f01Output))[0].fields)
    .not.toHaveProperty(["origin.zone.source_reference"]);
  const duplicate = { ...f01[0].item, token: "duplicate" };
  const ambiguous = await projectAll(f01Pages, { ...f01Output, items: [...f01Output.items, duplicate] });
  for (const { fields } of ambiguous.filter(({ fields }) => fields.flight_number === "QA1401")) {
    expect(fields).not.toHaveProperty(["origin.zone.source_reference"]);
    expect(fields).not.toHaveProperty(["destination.zone.source_reference"]);
  }
  const alternative = "Departure local 2026-12-14 09:15 Pacific/Fiji";
  const conflicting = await projectAll([`${f01Pages[0]}\n${alternative}`, f01Pages[1]], f01Output);
  expect(conflicting.find(({ fields }) => fields.flight_number === "QA1401")?.fields)
    .not.toHaveProperty(["origin.zone.source_reference"]);
});

it("binds a literal rental authorization to its source without producing a payable field", async () => {
  const quote = "NZD 500.00 refundable authorization";
  const payment = "NZD 50.00 paid";
  const negative = "No security hold was taken";
  const estimate = "Estimated refundable authorization: NZD 600.00";
  const alternate = "Security hold: NZD 200.00";
  const bytes = Buffer.from(["Rental confirmation", quote, payment, negative, estimate, alternate].join("\n"));
  const rentalSources = [{ ...sources[0], sha256: sha(bytes), bytes }, sources[1]];
  const rentalManifest = universalV3Manifest.parse({
    ...manifest,
    mode: "TYPE_SCOPED", purpose: "FORM_ASSIST", family: "P4",
    form: { family: "P4", formId: randomUUID(), draftSha256: "a".repeat(64), binding: { mode: "CREATE" } },
    files: [{ ...manifest.files[0], sha256: sha(bytes), length: bytes.length }, manifest.files[1]],
  });
  const documentId = rentalManifest.files[0].documentId;
  const item = {
    token: "rental", kind: "P4", subtype: "RENTAL_CAR",
    fields: [fact("title", "Rental confirmation", "Rental confirmation")],
    references: [fact(rentalAuthorizationReferenceKey, quote, quote)],
  };
  const output = { items: [item], bookings: [], tickets: [] };
  expect(projectUniversalV3Structured(output, rentalManifest, rentalSources).items).toEqual([]);
  const result = projectUniversalV3Structured(output, rentalManifest, rentalSources, undefined, undefined, true);
  expect(result.items[0]).toMatchObject({
    fields: { title: "Rental confirmation" },
    rentalAuthorization: { documentId, quote, sourceKind: "TEXT" },
  });
  expect(result.items[0].evidence.map(({ path }) => path)).toEqual(["title"]);
  expect(result.bookings).toEqual([]);
  const candidate = publicUniversalV3StructuredCandidates(result)[0];
  expect(candidate.fields).toEqual({
    title: "Rental confirmation",
    [rentalAuthorizationReferenceKey]: JSON.stringify({ documentId, quote, sourceKind: "TEXT" }),
  });
  expect(projectUniversalV3Structured(output, manifest, rentalSources, undefined, undefined, true)
    .items[0].rentalAuthorization).toBeUndefined();
  item.references[0].value = "NZD 1000 refundable authorization";
  expect(projectUniversalV3Structured(output, rentalManifest, rentalSources, undefined, undefined, true)
    .items[0].rentalAuthorization).toBeUndefined();
  item.references = [fact(rentalAuthorizationReferenceKey, payment, payment)];
  expect(projectUniversalV3Structured(output, rentalManifest, rentalSources, undefined, undefined, true)
    .items[0].rentalAuthorization).toBeUndefined();
  for (const unqualified of [negative, estimate, "security hold", "Security hold: NZD 200"]) {
    item.references = [fact(rentalAuthorizationReferenceKey, unqualified, unqualified)];
    expect(projectUniversalV3Structured(output, rentalManifest, rentalSources, undefined, undefined, true)
      .items[0].rentalAuthorization).toBeUndefined();
  }
  const imageEvidence = { kind: "IMAGE", input: 1, sha256: rentalSources[1].sha256,
    x: 1, y: 1, width: 190, height: 15, quote };
  const visual = { ...output, items: [{ ...item, references: [{
    path: rentalAuthorizationReferenceKey, value: quote, evidence: imageEvidence,
  }] }] };
  expect(projectUniversalV3Structured(visual, rentalManifest, rentalSources, undefined, undefined, true)
    .items[0].rentalAuthorization).toEqual({
      documentId: rentalManifest.files[1].documentId, quote, sourceKind: "IMAGE",
    });
  imageEvidence.width = 201;
  expect(projectUniversalV3Structured(visual, rentalManifest, rentalSources, undefined, undefined, true)
    .items[0].rentalAuthorization).toBeUndefined();
  const draft = await buildUniversalV3TaskDraft({ accountId: randomUUID(), analysisId: randomUUID() },
    { ...rentalManifest, interpretationProfile: 3 }, rentalSources, undefined,
    "2026-12-20T00:00:00Z", "2026-12-20T00:00:00Z");
  expect(draft.task.schema_version).toBe(3);
  expect(draft.task.schema_sha256).toBe(universalV3RentalEvidenceProfile.output_schema_sha256);
  expect(draft.requestProfile).toBe("local-first-rental-evidence");
});

it("publishes only explicit accommodation timeline clocks tied to the cited source", () => {
  const literal = [
    "Tui Test Motel",
    "14 Fixture Lane, Nelson",
    "2026-12-14",
    "2026-12-16",
    "Permitted check-in: 15:00 to 20:00",
    "Permitted checkout: 10:00",
    "Planned arrival: 18:30",
    "Actual departure: 09:15",
  ].join("\n");
  const bytes = Buffer.from(literal);
  const staySources = [{ ...sources[0], bytes, sha256: sha(bytes) }, sources[1]];
  const documentId = manifest.files[0].documentId;
  const stayManifest = universalV3Manifest.parse({
    ...manifest,
    files: [{ ...manifest.files[0], sha256: sha(bytes), length: bytes.length }, manifest.files[1]],
  });
  const item = {
    token: "stay", kind: "P3", subtype: "ACCOMMODATION",
    fields: [
      fact("property.name", "Tui Test Motel", "Tui Test Motel"),
      fact("property.address", "14 Fixture Lane, Nelson", "14 Fixture Lane, Nelson"),
      fact("check_in.date", "2026-12-14", "2026-12-14"),
      fact("check_out.date", "2026-12-16", "2026-12-16"),
    ],
  };
  const publish = (items: unknown[]) => publicUniversalV3StructuredCandidates(
    projectUniversalV3Structured({ items, bookings: [], tickets: [] }, stayManifest, staySources),
  );
  expect(publish([{ ...item, fields: [...item.fields,
    fact("check_in.time", "15:00", "15:00"),
    fact("check_out.time", "10:00", "Permitted checkout: 10:00"),
  ] }])[0]).toEqual({
    kind: "P3", subtype: "ACCOMMODATION", documentIds: [documentId],
    fields: {
      "property.name": "Tui Test Motel", "property.address": "14 Fixture Lane, Nelson",
      "check_in.date": "2026-12-14", "check_out.date": "2026-12-16",
    },
  });

  const planned = { ...item, fields: [...item.fields,
    fact("check_in.time", "18:30", "18:30"),
    fact("check_out.time", "09:15", "Actual departure: 09:15"),
  ] };
  expect(publish([planned])[0].fields).toMatchObject({
    "check_in.time": "18:30",
    "check_out.time": "09:15",
    [stayTimelineClockFields.startTime.reference]: JSON.stringify({
      documentId, quote: "Planned arrival: 18:30",
    }),
    [stayTimelineClockFields.endTime.reference]: JSON.stringify({
      documentId, quote: "Actual departure: 09:15",
    }),
  });
  expect(publish([planned, { ...item, token: "other-stay" }])[0].fields["check_in.time"]).toBeUndefined();

  const otherBytes = Buffer.from("Unrelated document\nPlanned arrival: 18:30");
  const otherSource = { ...staySources[0], index: 1, sourceId: "S1", bytes: otherBytes, sha256: sha(otherBytes) };
  const mixedManifest = universalV3Manifest.parse({
    ...stayManifest,
    files: [stayManifest.files[0], { ...stayManifest.files[1], mediaType: "text/plain",
      length: otherBytes.length, sha256: sha(otherBytes) }],
  });
  const unrelatedClock = fact("check_in.time", "18:30", "Planned arrival: 18:30");
  unrelatedClock.evidence.input = 1;
  const mixed = projectUniversalV3Structured({
    items: [{ ...item, fields: [...item.fields, unrelatedClock] }], bookings: [], tickets: [],
  }, mixedManifest, [staySources[0], otherSource]);
  const mixedCandidate = publicUniversalV3StructuredCandidates(mixed)[0];
  expect(mixedCandidate.fields["check_in.time"]).toBeUndefined();
  expect(mixedCandidate.fields[stayTimelineClockFields.startTime.reference]).toBeUndefined();
  expect(mixedCandidate.documentIds).toEqual([documentId, mixedManifest.files[1].documentId]);

  const imageClock = {
    path: "check_in.time", value: "18:30",
    evidence: { kind: "IMAGE", input: 1, quote: "Planned arrival: 18:30",
      sha256: sources[1].sha256, x: 1, y: 1, width: 190, height: 15 },
  };
  expect(publish([{ ...item, fields: [...item.fields, imageClock] }])[0].fields["check_in.time"]).toBeUndefined();
});

it("retains supported facts and N:M review associations with their own evidence", () => {
  const supported = projectUniversalV3Structured({
    items: [
      { token: "museum", kind: "P1", subtype: "ACTIVITY", fields: [
        fact("activity.name", "Museum visit", "Museum visit"),
        fact("activity.date", "2026-02-29", "2026-02-29"),
        fact("activity.time", "21:05", "9:05 pm"),
        fact("title", "Museum trip", "Museum visit"),
        fact("activity.description", null, "Museum visit"),
        fact("activity.category", true, "Museum visit"),
      ] },
      { token: "wrong", kind: "P0", subtype: "ACTIVITY", fields: [] },
      { token: "image", kind: "P3", subtype: "ACCOMMODATION", fields: [
        { path: "property.name", value: "Harbor Hotel", evidence: {
          kind: "IMAGE", input: 1, quote: "Harbor Hotel", sha256: sha(image),
          x: 20, y: 40, width: 110, height: 20,
        } },
        { path: "check_in.date", value: "2026-12-04", evidence: {
          kind: "IMAGE", input: 1, quote: "2026-12-04", sha256: sha(image),
          x: 180, y: 40, width: 110, height: 20,
        } },
      ] },
    ],
    bookings: [{ items: ["museum","image"], fields: [
      fact("booking.supplier","Air South","Air South"),
      fact("booking.reference","ABC321","ABC321"),
      fact("booking.amount",{minor:1234,currency:"NZD",scale:2},"NZD 12.34"),
    ] }],
    tickets: [
      { items: ["museum"], fields: [fact("ticket.label","Admission","Admission")] },
      { items: ["unknown"], fields: [fact("ticket.label","Admission","Admission")] },
    ],
  }, manifest, sources);
  expect(supported.items.map(({ fields, documentIds }) => ({ fields, documentIds }))).toEqual([
    { fields: { "activity.name": "Museum visit", "activity.time": "21:05" }, documentIds: [manifest.files[0].documentId] },
    { fields: { "property.name": "Harbor Hotel" }, documentIds: [manifest.files[1].documentId] },
  ]);
  expect(supported.bookings[0]).toMatchObject({ items: ["museum","image"], evidence: expect.arrayContaining([
    expect.objectContaining({ value: {minor:1234,currency:"NZD",scale:2} }),
  ]) });
  expect(supported.tickets).toHaveLength(1);
});

it.each([
  ["NZD 12.34", "NZD 12.34", 1234, "NZD", true],
  ["NZD 12.34", "NZD 12.34", 9999, "NZD", false],
  ["NZD -12.34", "NZD -12.34", 1234, "NZD", false],
  ["-NZD 12.34", "NZD 12.34", 1234, "NZD", false],
  ["- NZD 12.34", "NZD 12.34", 1234, "NZD", false],
  ["-12.34 NZD", "12.34 NZD", 1234, "NZD", false],
  ["NZD 12.34", "NZD 12", 1200, "NZD", false],
  ["(NZD 12.34)", "NZD 12.34", 1234, "NZD", false],
  ["( NZD 12.34 )", "NZD 12.34", 1234, "NZD", false],
  ["Total: NZD 12.34.", "NZD 12.34", 1234, "NZD", true],
  ["NZD 12.34 USD 57.00", "NZD 12.34 USD 57.00", 9999, "NZD", false],
  ["EUR 12,34", "EUR 12,34", 1234, "EUR", true],
  ["EUR 12,34", "EUR 12,34", 9999, "EUR", false],
  ["12,34 EUR", "12,34 EUR", 1234, "EUR", true],
  ["EUR 12,345", "EUR 12,345", 1234500, "EUR", false],
  ["EUR 12.345", "EUR 12.345", 1234, "EUR", false],
  ["EUR 12", "EUR 12", 1200, "EUR", true],
  ["NZD 12.34", "NZD 12.34", 1234, "EUR", false],
  ["EUR 1 234,56", "EUR 1 234,56", 123456, "EUR", true],
  ["EUR 1 234,56", "EUR 1", 100, "EUR", false],
  ["1 234,56 EUR", "234,56 EUR", 23456, "EUR", false],
  ["1.234,56 EUR", "1.234,56 EUR", 123456, "EUR", true],
  ["NZD 1,234.56", "NZD 1,234.56", 123456, "NZD", true],
  ["NZD 1,234.56", "NZD 1,234.56", 1234, "NZD", false],
  ["EUR 12\n34", "EUR 12\n34", 1234, "EUR", false],
] as const)("checks the booking amount in %j with quoted evidence %j", (sourceText, quote, minor, currency, accepted) => {
  const bytes = Buffer.from(`Harbor Hotel\nHarbor Desk\nREF321\n${sourceText}\n`);
  const source = { ...sources[0], bytes, sha256: sha(bytes) };
  const inline = universalV3Manifest.parse({
    ...manifest, files: [{ ...manifest.files[0], length: bytes.length, sha256: source.sha256 }],
  });
  const publication = projectUniversalV3Structured({
    items: [{ token: "hotel", kind: "P3", subtype: "ACCOMMODATION", fields: [
      fact("property.name", "Harbor Hotel", "Harbor Hotel"),
    ] }],
    bookings: [{ items: ["hotel"], fields: [
      fact("booking.supplier", "Harbor Desk", "Harbor Desk"),
      fact("booking.reference", "REF321", "REF321"),
      fact("booking.amount", { minor, currency, scale: 2 }, quote),
    ] }],
    tickets: [],
  }, inline, [source]);
  expect(publication.items).toHaveLength(1);
  expect(publication.bookings).toHaveLength(1);
  expect(publication.bookings[0].evidence.map(({ path }) => path)).toEqual([
    "booking.supplier", "booking.reference", ...(accepted ? ["booking.amount"] : []),
  ]);
});

it.each([
  ["2 adults", "2 adults", 2, true],
  ["2 adults", "2 adults", 9, false],
  ["٢ adults", "٢ adults", 2, false],
  ["２名", "２名", 2, true],
  ["１２名", "１２名", 12, true],
  ["１２ tickets", "２", 2, false],
  ["１２ tickets", "１", 1, false],
  ["２名", "２名", 8, false],
  ["2 billets", "2 billets", 2, true],
  ["two tickets", "two tickets", 2, false],
  ["2 adults + 1 child", "2 adults + 1 child", 3, false],
  ["Section A2", "Section A2", 2, false],
  ["-2 tickets", "-2 tickets", 2, false],
  ["-2 tickets", "2 tickets", 2, false],
  ["－２名", "２名", 2, false],
  ["2.5 tickets", "5 tickets", 5, false],
  ["2.5 tickets", "2", 2, false],
  ["２．５枚", "５枚", 5, false],
] as const)("checks the ticket count in %j with quoted evidence %j", (sourceText, quote, quantity, accepted) => {
  const bytes = Buffer.from(`Museum visit\nAdmission\n${sourceText}\n`);
  const source = { ...sources[0], bytes, sha256: sha(bytes) };
  const inline = universalV3Manifest.parse({
    ...manifest, files: [{ ...manifest.files[0], length: bytes.length, sha256: source.sha256 }],
  });
  const publication = projectUniversalV3Structured({
    items: [{ token: "museum", kind: "P1", subtype: "ACTIVITY", fields: [
      fact("activity.name", "Museum visit", "Museum visit"),
    ] }],
    bookings: [],
    tickets: [{ items: ["museum"], fields: [
      fact("ticket.label", "Admission", "Admission"),
      fact("ticket.quantity", quantity, quote),
    ] }],
  }, inline, [source]);
  expect(publication.items).toHaveLength(1);
  expect(publication.tickets).toHaveLength(1);
  expect(publication.tickets[0].evidence).toEqual([
    fact("ticket.label", "Admission", "Admission"),
    ...(accepted ? [fact("ticket.quantity", quantity, quote)] : []),
  ]);
});

it("keeps two English activities on their own sides of midnight across a year boundary", () => {
  const bytes = Buffer.from(
    "On December 31, 2026 at 11:30 PM, visit the synthetic QA observatory. " +
    "On January 1, 2027 at 12:30 AM, visit the synthetic QA museum.\n",
  );
  const source = { ...sources[0], bytes, sha256: sha(bytes) };
  const inline = universalV3Manifest.parse({
    ...manifest,
    files: [{ ...manifest.files[0], length: bytes.length, sha256: source.sha256 }],
  });
  const items = [
    { token: "observatory", name: "visit the synthetic QA observatory",
      date: "2026-12-31", dateQuote: "December 31, 2026", time: "23:30", timeQuote: "11:30 PM" },
    { token: "museum", name: "visit the synthetic QA museum",
      date: "2027-01-01", dateQuote: "January 1, 2027", time: "00:30", timeQuote: "12:30 AM" },
  ];
  const publication = projectUniversalV3Structured({
    items: items.map(({ token, name, date, dateQuote, time, timeQuote }) => ({
      token, kind: "P1", subtype: "ACTIVITY", fields: [
        fact("activity.name", name, name),
        fact("activity.date", date, dateQuote),
        fact("activity.time", time, timeQuote),
      ],
    })),
    bookings: [],
    tickets: [],
  }, inline, [source], { startDate: "2026-12-30", endDate: "2027-01-02" });
  expect(publication.items).toHaveLength(2);
  for (const [index, input] of items.entries()) {
    expect(publication.items[index]).toMatchObject({
      token: input.token,
      fields: {
        "activity.name": input.name,
        "activity.date": input.date,
        "activity.time": input.time,
      },
      documentIds: [inline.files[0].documentId],
      evidence: expect.arrayContaining([
        fact("activity.date", input.date, input.dateQuote),
        fact("activity.time", input.time, input.timeQuote),
      ]),
    });
  }
});

it("requires a proved reference for relative dates and never substitutes the server/device default", () => {
  const scoped = { ...manifest, mode: "TYPE_SCOPED" as const, family: "P1" as const };
  const document = { items: [{ token: "date", kind: "P1", subtype: "ACTIVITY", fields: [
    { ...fact("activity.date", "2026-12-04", "tomorrow"), dateBasis: { relativeDays: 1 } },
  ] }], bookings: [], tickets: [] };
  const reference = universalV3Reference("2026-12-02T23:30:00.000Z", "Pacific/Auckland");
  expect(reference?.localDate).toBe("2026-12-03");
  expect(projectUniversalV3Structured(document, scoped, sources).items).toEqual([]);
  expect(projectUniversalV3Structured(document, scoped, sources, undefined, reference).items).toEqual([]);
  expect(projectUniversalV3Structured(document, manifest, sources, undefined, reference).items).toEqual([]);
  const inline = universalV3Manifest.parse({ ...manifest, files: [manifest.files[0]],
    relativeDateInputId: manifest.files[0].fileId });
  expect(projectUniversalV3Structured(document, inline, [sources[0]], undefined, reference).items[0].fields)
    .toEqual({ "activity.date":"2026-12-04" });
  expect(universalV3Manifest.safeParse({ ...scoped, files: inline.files,
    relativeDateInputId: inline.relativeDateInputId }).success).toBe(false);
  expect(universalV3Manifest.safeParse({ ...inline,
    files: [{...inline.files[0], mediaType: "application/pdf"}] }).success).toBe(false);
  expect(universalV3Manifest.safeParse({ ...inline,
    relativeDateInputId: randomUUID() }).success).toBe(false);
});

it("rebuilds the old body byte-exact and pins a distinct new output contract and request", async () => {
  const scope = {accountId:randomUUID(),analysisId:randomUUID()};
  const at = "2026-12-02T23:30:00.000Z";
  const legacy = await buildUniversalV3TaskDraft(scope,manifest,sources,undefined,at);
  const structured = await buildUniversalV3TaskDraft(scope,manifest,sources,undefined,at,at);
  const legacyRepeat = await buildUniversalV3TaskDraft(scope,manifest,sources,undefined,at);
  expect(legacyRepeat.requestSha256).toBe(legacy.requestSha256);
  expect(legacy.task.schema_version).toBe(1);
  expect(legacy.task.schema_sha256).toBe("f3b61c6f7c580bebf31b753a37f7272d5a2c337e8be5977c01dacb4f92090c60");
  expect(universalV3Profile.prompt_sha256).toBe("82b4c295bad0520c4cf6a868f26feb7a6198f27702030025eaca57bf3652e0cc");
  expect(structured.task.schema_version).toBe(2);
  expect(structured.task.task_id).toBe(legacy.task.task_id);
  expect(structured.requestSha256).not.toBe(legacy.requestSha256);
  const request = buildUniversalDeepSeekRequest(structured.providerInput, structured.requestProfile, structured.structuredContext);
  expect(request.requestSha256).toBe(structured.requestSha256);
  expect(JSON.parse(request.body)).toMatchObject({ response_format: {type:"json_object"} });
  expect(request.body).toContain("Pacific/Auckland");
});

it.each(["2025年12月3日", "２０２５年12月3日", "二〇二五年12月3日", "٢٠٢٥-12-03"])(
  "rejects contextual year or day inference when %s could specify a year",
  (quote) => {
    const bytes = Buffer.from(quote);
    const source = { ...sources[0], bytes, sha256: sha(bytes) };
    const file = { ...manifest.files[0], length: bytes.length, sha256: source.sha256 };
    const inline = universalV3Manifest.parse({ ...manifest, files: [file], relativeDateInputId: file.fileId });
    const calendar = { startDate: "2026-12-01", endDate: "2026-12-05" };
    const reference = { localDate: "2026-12-02", timeZone: "Pacific/Auckland" };
    for (const dateBasis of ["TRIP_YEAR", { relativeDays: 1 }]) {
      const output = { items: [{ token: "date", kind: "P1", subtype: "ACTIVITY", fields: [
        { ...fact("activity.date", "2026-12-03", quote), dateBasis },
      ] }], bookings: [], tickets: [] };
      expect(projectUniversalV3Structured(output, inline, [source], calendar, reference).items).toEqual([]);
    }
  },
);

it.each([
  ["2026-12-03", "2026-12-03", true],
  ["2026/12/3", "2026-12-03", true],
  ["2026/12/3", "2026-12-30", false],
  ["2026.12.3", "2026-12-03", true],
  ["2026.12.3", "2026-03-12", false],
  ["２０２６／１２／０３", "2026-12-03", true],
  ["２０２６／１２／０３", "2026-12-04", false],
  ["2026/02/29", "2026-02-28", false],
  ["2028-2-29", "2028-02-29", true],
  ["2026/12/03", "2026-12-03", false, "TRIP_YEAR"],
  ["3 décembre 2026", "2026-12-03", true],
] as const)("checks explicit year-first numeric date %j against %j", (quote, date, accepted, dateBasis?) => {
  const bytes = Buffer.from(`Museum visit\n${quote}\n`);
  const source = { ...sources[0], bytes, sha256: sha(bytes) };
  const inline = universalV3Manifest.parse({
    ...manifest, files: [{ ...manifest.files[0], length: bytes.length, sha256: source.sha256 }],
  });
  const publication = projectUniversalV3Structured({
    items: [{ token: "museum", kind: "P1", subtype: "ACTIVITY", fields: [
      fact("activity.name", "Museum visit", "Museum visit"),
      { ...fact("activity.date", date, quote), ...(dateBasis && { dateBasis }) },
    ] }],
    bookings: [],
    tickets: [],
  }, inline, [source], { startDate: "2026-12-01", endDate: "2026-12-05" });
  expect(publication.items.map(({ fields }) => fields)).toEqual([
    { "activity.name": "Museum visit", ...(accepted ? { "activity.date": date } : {}) },
  ]);
});

it.each([
  ["16:00", "16:00", true],
  ["16:00", "07:00", false],
  ["１６：００", "16:00", true],
  ["１６：００", "07:00", false],
  ["２４：００", "00:00", false],
  ["午後4時", "16:00", true],
  ["9:05 PM", "21:05", true],
] as const)("checks explicit 24-hour time %j against %j", (quote, time, accepted) => {
  const bytes = Buffer.from(`Museum visit\n${quote}\n`);
  const source = { ...sources[0], bytes, sha256: sha(bytes) };
  const inline = universalV3Manifest.parse({
    ...manifest, files: [{ ...manifest.files[0], length: bytes.length, sha256: source.sha256 }],
  });
  const publication = projectUniversalV3Structured({
    items: [{ token: "museum", kind: "P1", subtype: "ACTIVITY", fields: [
      fact("activity.name", "Museum visit", "Museum visit"),
      fact("activity.time", time, quote),
    ] }],
    bookings: [],
    tickets: [],
  }, inline, [source]);
  expect(publication.items.map(({ fields }) => fields)).toEqual([
    { "activity.name": "Museum visit", ...(accepted ? { "activity.time": time } : {}) },
  ]);
});

it.each([
  ["２０２６／１２／３０", "２０２６／１２／３", "activity.date", "2026-12-03"],
  ["１１６：００", "１６：００", "activity.time", "16:00"],
] as const)("rejects a partial numeric quotation %j from %j", (sourceValue, quote, path, value) => {
  const bytes = Buffer.from(`Museum visit\n${sourceValue}\n`);
  const source = { ...sources[0], bytes, sha256: sha(bytes) };
  const inline = universalV3Manifest.parse({
    ...manifest, files: [{ ...manifest.files[0], length: bytes.length, sha256: source.sha256 }],
  });
  const publication = projectUniversalV3Structured({
    items: [{ token: "museum", kind: "P1", subtype: "ACTIVITY", fields: [
      fact("activity.name", "Museum visit", "Museum visit"),
      fact(path, value, quote),
    ] }],
    bookings: [],
    tickets: [],
  }, inline, [source]);
  expect(publication.items.map(({ fields }) => fields)).toEqual([{ "activity.name": "Museum visit" }]);
});

it.each([
  ["9:05", "9:05", "09:05", true],
  ["9:05", "9:05", "21:05", false],
  ["９：０５", "９：０５", "21:05", false],
  ["9:05 PM", "9:05 PM", "21:05", true],
  ["9:05 PM", "9:05 PM", "09:05", false],
  ["9:05 PM", "9:05", "09:05", false],
  ["09:05 p.m.", "09:05", "09:05", false],
  ["09:05 p.m.", "09:05 p.", "09:05", false],
  ["09:05 p.m.", "09:05 p", "09:05", false],
  ["(09:05 PM)", "(09:05", "09:05", false],
  ["09:05\nAM Terminal", "09:05", "09:05", true],
  ["9:05 PM,", "9:05 PM,", "09:05", false],
  ["(9:05 PM)", "(9:05 PM)", "21:05", true],
  ["9:05 PM)", "9:05 PM)", "09:05", false],
  ["09:05.", "09:05.", "21:05", false],
  ["9:05 PM開場", "9:05", "09:05", false],
  ["9:05 PM開場", "9:05 PM", "21:05", true],
  ["9:05 PM開場", "9:05 PM", "09:05", false],
  ["9:05 PMshow", "9:05 PM", "21:05", false],
  ["9:05 PM2", "9:05 PM", "21:05", false],
  ["09:05 Amsterdam", "09:05", "09:05", true],
  ["12:30 AM", "12:30 AM", "00:30", true],
  ["12:30 PM", "12:30 PM", "00:30", false],
  ["12:30 PM", "12:30 PM", "12:30", true],
  ["00:30 PM", "00:30 PM", "12:30", false],
  ["24:00", "24:00", "00:00", false],
  ["午後5時", "午後5時", "17:00", true],
] as const)("checks explicit clock evidence in %s with quote %s and value %s", (sourceText, quote, time, accepted) => {
  const bytes = Buffer.from(`Museum visit
${sourceText}
`);
  const source = { ...sources[0], bytes, sha256: sha(bytes) };
  const input = universalV3Manifest.parse({
    ...manifest,
    files: [{ ...manifest.files[0], length: bytes.length, sha256: source.sha256 }],
  });
  const publication = projectUniversalV3Structured({
    items: [{
      token: "museum",
      kind: "P1",
      subtype: "ACTIVITY",
      fields: [
        fact("activity.name", "Museum visit", "Museum visit"),
        fact("activity.time", time, quote),
      ],
    }],
    bookings: [],
    tickets: [],
  }, input, [source]);
  expect(publication.items.map(({ fields }) => fields)).toEqual([{
    "activity.name": "Museum visit",
    ...(accepted ? { "activity.time": time } : {}),
  }]);
});

it("accepts the multilingual date and time suggestions with literal evidence and omits competing aliases", () => {
  const bytes = Buffer.from("接闺女，12月3日，下午4点。\n12月3日午後5時\n4 janvier à 18 heures\n");
  const source = { ...sources[0], bytes, sha256: sha(bytes) };
  const makeDate = (path: string, value: string, quote: string) =>
    ({ ...fact(path, value, quote), dateBasis: "TRIP_YEAR" });
  const output = { items: [
    { token:"zh", kind:"P1", subtype:"ACTIVITY",fields:[
      fact("activity.name","接闺女","接闺女"),
      makeDate("activity.date","2026-12-03","12月3日，"),
      makeDate("schedule.start.local_date","2026-12-03","12月3日，"),
      fact("activity.time","16:00","下午4点"),
      fact("schedule.start.local_time","16:00","下午4点"),
    ] },
    { token:"ja", kind:"P6", subtype:"ACTIVITY",fields:[
      makeDate("activity.date","2026-12-03","12月3日午後"),
      fact("activity.time","17:00","午後5時"),
      fact("schedule.start.local_time","18:00","午後5時"),
    ] },
    { token:"fr", kind:"P1", subtype:"ACTIVITY",fields:[
      makeDate("activity.date","2027-01-04","4 janvier"),
    ] },
  ], bookings:[], tickets:[] };
  const calendar = {startDate:"2026-12-01",endDate:"2027-01-05"};
  expect(projectUniversalV3Structured(output, manifest, [source], calendar).items.map((item)=>item.fields))
    .toEqual([
      {"activity.name":"接闺女","activity.date":"2026-12-03","schedule.start.local_date":"2026-12-03","activity.time":"16:00","schedule.start.local_time":"16:00"},
      {"activity.date":"2026-12-03"},
      {"activity.date":"2027-01-04"},
    ]);
  expect(projectUniversalV3Structured(output, manifest, [source]).items.map(({fields})=>fields))
    .toEqual([{"activity.name":"接闺女","activity.time":"16:00","schedule.start.local_time":"16:00"}]);
});
