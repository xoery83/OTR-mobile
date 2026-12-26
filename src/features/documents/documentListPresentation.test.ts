import { expect, it } from "vitest";
import {
  coreDocumentDisplayTitle,
  documentFormat,
  formatDocumentSize,
  documentReadFailure,
  documentChromeAfterScroll,
  searchDocumentRows,
  showDocumentDirectoryRows,
  mergeDocumentRows,
  filterDocumentSearch,
  filterDocumentRows,
  type DocumentListEntry,
} from "./documentListPresentation";
const row = (id: string, mediaType: string | null): DocumentListEntry => ({
  id,
  mediaType,
  origin: "CORE",
  title: id,
  recordedAt: null,
  byteCount: null,
  visibility: "PRIVATE",
  localAvailable: false,
});
it("uses only the still-current authorized directory to show rows behind a sheet", () => {
  const accepted = Symbol("accepted directory");
  const changed = Symbol("updated directory");
  expect(showDocumentDirectoryRows(false, false, accepted, accepted)).toBe(true);
  expect(showDocumentDirectoryRows(false, false, accepted, changed)).toBe(false);
  expect(showDocumentDirectoryRows(false, false, undefined, changed)).toBe(false);
  expect(showDocumentDirectoryRows(true, false, changed, changed)).toBe(false);
  expect(showDocumentDirectoryRows(true, true, changed, changed)).toBe(true);
});

it("uses actual MIME for all six supported formats, never filename or inferred Item type", () => {
  const rows = [
    row("fake.png", "text/plain"),
    row("pdf", "application/pdf"),
    ...["png", "jpeg", "webp", "gif"].map((x) => row(x, "image/" + x)),
    row("unknown.pdf", null),
  ];
  expect(filterDocumentRows(rows, "ALL")).toHaveLength(7);
  expect(filterDocumentRows(rows, "IMAGE")).toHaveLength(4);
  expect(filterDocumentRows(rows, "TEXT").map((x) => x.id)).toEqual(["fake.png"]);
  expect(documentFormat(rows.at(-1)!)).toBe("FILE");
});

it("offline and private filters use separate real facts, not filename or cloud inference", () => {
  const available = { ...row("local", "text/plain"), localAvailable: true };
  const shared = { ...row("remote", "text/plain"), visibility: "GROUP" as const };
  expect(filterDocumentRows([available, shared], "OFFLINE")).toEqual([available]);
  expect(filterDocumentRows([available, shared], "PRIVATE")).toEqual([available]);
});

it("searches retained filenames and groups identical originals without losing authorized locations", () => {
  const first = {
    ...row("one", "application/pdf"),
    title: "Travel DETAILS.pdf",
    tripId: "trip-a",
    sha256: "a".repeat(64),
    byteCount: 100,
  };
  const second = { ...first, id: "two", tripId: "trip-b" };
  const different = { ...second, id: "three", sha256: "b".repeat(64) };
  expect(searchDocumentRows([first, second, first, different], "travel details")).toEqual(
    [[first, second], [different]],
  );
  expect(searchDocumentRows([first], "hotel")).toEqual([]);
  expect(searchDocumentRows([first], "ＴＲＡＶＥＬ")).toEqual([[first]]);
});

it("does not show retained Capture and formal Document as two originals after Save", () => {
  const accepted = {
    ...row("document", "text/plain"),
    sha256: "a".repeat(64),
    byteCount: 50,
  };
  const captured = { ...accepted, id: "capture", origin: "CAPTURE" as const };
  expect(mergeDocumentRows([accepted], [captured])).toEqual([
    {
      ...accepted,
      captureId: "capture",
      acquiredAt: null,
      source: undefined,
      retainedText: undefined,
    },
  ]);
  expect(mergeDocumentRows([accepted], [{ ...captured, byteCount: 51 }])).toHaveLength(2);
});

it("combines actual privacy, storage, recorded source and date facts with keyword search", () => {
  const doc = {
    ...row("receipt.txt", "text/plain"),
    localAvailable: true,
    source: "magic_input" as const,
    retainedText: "Harbour reservation",
    recordedAt: "2026-11-14T12:00:00.000Z",
  };
  const at = new Date(doc.recordedAt);
  expect(
    searchDocumentRows(
      filterDocumentSearch([doc], {
        visibility: "PRIVATE",
        storage: "LOCAL",
        source: "magic_input",
        from: at,
        to: at,
      }),
      "harbour",
    ),
  ).toEqual([[doc]]);
  expect(filterDocumentSearch([doc], { source: "files" })).toEqual([]);
  expect(filterDocumentSearch([doc], { storage: "UNAVAILABLE" })).toEqual([]);
  expect(filterDocumentSearch([doc], { from: new Date(2027, 0, 1) })).toEqual([]);
});

it("collapses on a small real upward scroll and ignores layout/inset offset resets", () => {
  expect(documentChromeAfterScroll(false, 9, 9, true)).toBe(true);
  expect(documentChromeAfterScroll(false, 160, 0, false)).toBe(true);
  expect(documentChromeAfterScroll(false, 6, 0, false)).toBe(false);
  expect(documentChromeAfterScroll(true, 0, 0, false)).toBe(true);
  expect(documentChromeAfterScroll(true, 0, 0, true)).toBe(true);
  expect(documentChromeAfterScroll(true, -9, -9, true)).toBe(false);
  expect(documentChromeAfterScroll(true, 30, -15, true)).toBe(true);
});

it("relation facets use authorized direct link counts and exclude unknown legacy links", () => {
  const unknown = row("historical", "text/plain");
  const zero = { ...row("zero", "text/plain"), linkedItemCount: 0 };
  const one = { ...row("one", "text/plain"), linkedItemCount: 1 };
  const two = { ...row("two", "text/plain"), linkedItemCount: 2 };
  expect(
    filterDocumentSearch([unknown, zero, one, two], { relation: "UNLINKED" }),
  ).toEqual([zero]);
  expect(filterDocumentSearch([unknown, zero, one, two], { relation: "LINKED" })).toEqual(
    [one, two],
  );
  expect(
    filterDocumentSearch([unknown, zero, one, two], { relation: "MULTIPLE" }),
  ).toEqual([two]);
});
it("does not report a denied, unavailable offline or failed read as an empty directory", () => {
  expect(documentReadFailure(Error("DOCUMENTS_TRIP_ACCESS"), true)).toBe("DENIED");
  expect(documentReadFailure(Error("DOCUMENTS_LOCAL_STATE_UNKNOWN"), false)).toBe(
    "OFFLINE_UNKNOWN",
  );
  expect(documentReadFailure(Error("IO_ERROR"), true)).toBe("OFFLINE_UNKNOWN");
  expect(documentReadFailure(Error("IO_ERROR"), false)).toBe("FAILED");
});

it("uses the readable name only for the imported Core text fallback", () => {
  const original = row("text/plain", "text/plain");
  expect(coreDocumentDisplayTitle(original, "Submitted text")).toBe("Submitted text");
  expect(original.title).toBe("text/plain");
  expect(coreDocumentDisplayTitle(row("Travel note.txt", "text/plain"), "Submitted text")).toBe("Travel note.txt");
});


it.each([
  [512, /512.*(bytes|字节)/],
  [1_000, /1\s*kB/i],
  [2_700, /2[.,]7\s*kB/i],
  [1_000_000, /1\s*MB/i],
  [2_450_000, /2[.,]5\s*MB/i],
] as const)("formats document sizes for %s bytes", (bytes, expected) => {
  expect(formatDocumentSize(bytes)).toMatch(expected);
});

it("keeps shared cloud identities apart from same-byte Capture and private OCR text",()=>{
 const base={...row("capture","application/pdf"),sha256:"b".repeat(64),byteCount:500};
 const shared={...base,id:"shared",visibility:"GROUP" as const,cloud:{contentVersion:1,receipt:"a",revision:1,owner:false,retainedSource:false}};
 const captured={...base,origin:"CAPTURE" as const,retainedText:"private notes"};
 expect(mergeDocumentRows([shared],[captured])).toEqual([shared,captured]);
 expect(searchDocumentRows([shared,captured],"private notes")).toEqual([[captured]]);
});
