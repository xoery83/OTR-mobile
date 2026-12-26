import type { ReactElement } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { DocumentFileSummary } from "./DocumentFileSummary";
import { DocumentActions } from "./CoreDocumentDetail";
import { ImportDocumentsPanel } from "./ImportDocumentsPanel";
import { ImportDocumentsList, ImportDocumentDetail } from "./ImportDocuments";
import type { ImportDocument } from "@/data/repositories/importDocumentsRepository";
vi.mock("@/ui/controls", () => ({
  UiText: () => null,
  UiSection: () => null,
  UiButton: () => null,
}));
vi.mock("@/ui/theme", () => ({ useUiTheme: () => ({ textPrimary: "themed-primary", textSecondary: "themed-secondary" }) }));
vi.mock("react-native", () => ({ ScrollView: "viewer" }));
vi.mock("./DocumentFileSummary", () => ({ DocumentFileSummary: () => null }));
vi.mock("./CoreDocumentDetail", () => ({ DocumentActions: () => null }));
const h = vi.hoisted(() => ({
  slots: [] as unknown[],
  cursor: 0,
  effects: [] as (() => void)[],
  mounted: false,
  generation: 1,
  accountId: "qa",
  list: vi.fn(),
  read: vi.fn(),
  readBatchMaterial: vi.fn(),
  original: vi.fn(),
  associations: vi.fn(),
  preview: vi.fn(),
  share: vi.fn(),
}));
vi.mock("react", () => ({
  useState(initial: unknown) {
    const i = h.cursor++;
    if (!(i in h.slots)) h.slots[i] = initial;
    return [
      h.slots[i],
      (value: unknown) => {
        h.slots[i] = typeof value === "function" ? value(h.slots[i]) : value;
      },
    ];
  },
  useRef(initial: unknown) {
    const i = h.cursor++;
    if (!(i in h.slots)) h.slots[i] = { current: initial };
    return h.slots[i];
  },
  useLayoutEffect(effect: () => void) {
    h.cursor++;
    effect();
  },
  useEffect(effect: () => void | (() => void), deps: unknown[]) {
    const i = h.cursor++;
    const old = h.slots[i] as { deps: unknown[]; cleanup?: () => void } | undefined;
    if (!old || deps.some((dep, j) => !Object.is(dep, old.deps[j])))
      h.effects.push(() => {
        old?.cleanup?.();
        h.slots[i] = { deps, cleanup: effect() };
      });
  },
}));
vi.mock("@/data/operations/importDocumentItems", () => ({
  readDefaultImportDocumentItems: h.associations,
}));
vi.mock("@/native/importOriginalPreview", () => ({
  isImportOriginalPreviewAvailable: () => true,
  previewImportOriginal: h.preview,
  shareImportOriginal: h.share,
}));
vi.mock("./ImportDocuments", () => ({
  ImportDocumentsList: vi.fn(),
  ImportDocumentDetail: vi.fn(),
}));
vi.mock("@/data/auth/accountGeneration", () => ({
  getAccountGeneration: () => h.generation,
}));
vi.mock("@/data/auth/authRepository", () => ({
  requireActiveUserId: async () => h.accountId,
}));
vi.mock("@/data/operations/defaultImportDocuments", () => ({
  getDefaultImportDocumentsRepository: async () => ({
    list: h.list,
    read: h.read,
    readBatchMaterial: h.readBatchMaterial,
    original: h.original,
  }),
}));
const doc = {
  captureId: "capture-a",
  batchId: "batch-a",
  accountId: "qa",
  tripId: null,
  kind: "TEXT",
  sha256: "a".repeat(64),
  recordedAt: "2026-10-28T00:00:00Z",
} as ImportDocument;
function Harness(
  captureId?: string,
  isCurrent = () => true,
  scope: "TRIP" | "PERSONAL_INBOX" = "PERSONAL_INBOX",
  showHistoricalLinks = true,
  originalBatchId?: string,
  onOriginalDismiss?: () => void,
  informationOnly = false,
  previewInitially?: () => boolean,
) {
  h.cursor = 0;
  h.effects = [];
  const element = ImportDocumentsPanel({
    accountId: "qa",
    tripId: scope === "TRIP" ? "trip-a" : null,
    scope,
    captureId,
    showHistoricalLinks,
    originalBatchId,
    onOriginalDismiss,
    informationOnly,
    detailActions: informationOnly || Boolean(previewInitially),
    claimInitialPreview: previewInitially,
    isCurrent,
    onOpenDocument: vi.fn(),
    onOpenActivity: vi.fn(),
  });
  const Component = element.type as (
    props: unknown,
  ) => ReactElement<Record<string, unknown>>;
  const output = Component(element.props);
  h.effects.forEach((effect) => effect());
  h.mounted = true;
  return output;
}
const settle = async () => {
  await new Promise<void>((resolve) => setImmediate(resolve));
  for (let i = 0; i < 12; i++) await Promise.resolve();
};
beforeEach(() => {
  vi.clearAllMocks();
  h.slots = [];
  h.mounted = false;
  h.generation = 1;
  h.accountId = "qa";
  h.list.mockResolvedValue([doc]);
  h.read.mockResolvedValue(doc);
  h.readBatchMaterial.mockResolvedValue(doc);
  h.associations.mockReset().mockResolvedValue([]);
  h.share.mockReset().mockResolvedValue(undefined);
  h.preview.mockReset().mockRejectedValue(Error("IMPORT_PREVIEW_UNAVAILABLE"));
  h.original.mockResolvedValue({
    document: doc,
    bytes: new TextEncoder().encode("retained original"),
  });
});
it("loads a private list and opens verified retained text through the repository", async () => {
  Harness();
  await settle();
  const list = Harness();
  expect(list.type).toBe(ImportDocumentsList);
  expect(list.props.documents).toEqual([doc]);
  expect(h.original).not.toHaveBeenCalled();
  h.slots = [];
  h.mounted = false;
  Harness(doc.captureId);
  await settle();
  const detail = Harness(doc.captureId);
  expect(detail.type).toBe(ImportDocumentDetail);
  (detail.props.onOpenOriginal as (id: string) => void)(doc.captureId);
  await settle();
  expect(Harness(doc.captureId).props.original).toEqual({
    captureId: doc.captureId,
    sha256: doc.sha256,
    text: "retained original",
  });
});
it("discards an original that completes after Account scope is invalidated", async () => {
  Harness(doc.captureId);
  await settle();
  let finish!: (value: unknown) => void;
  h.original.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  (Harness(doc.captureId).props.onOpenOriginal as (id: string) => void)(doc.captureId);
  await settle();
  h.generation++;
  finish({ document: doc, bytes: new TextEncoder().encode("private old account") });
  await settle();
  expect(Harness(doc.captureId).props.original).toBeNull();
});
it("does not decode a PDF as text or pretend a viewer exists", async () => {
  const pdf = {
    ...doc,
    kind: "FILE",
    declaredContentType: "application/pdf",
    originalFilename: "source.pdf",
  };
  h.read.mockResolvedValue(pdf);
  h.original.mockResolvedValue({
    document: pdf,
    bytes: new TextEncoder().encode("%PDF-1.7"),
  });
  Harness(doc.captureId);
  await settle();
  (Harness(doc.captureId).props.onOpenOriginal as (id: string) => void)(doc.captureId);
  await settle();
  const detail = Harness(doc.captureId);
  expect(detail.props.original).toBeNull();
  await vi.waitFor(() => expect(Harness(doc.captureId).props.error).toBe(true));
});

it("clears busy state when an original finishes hidden, then retries on the same mounted view", async () => {
  let visible = true;
  const current = () => visible;
  Harness(doc.captureId, current);
  await settle();
  let finish!: (value: unknown) => void;
  h.original.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  (Harness(doc.captureId, current).props.onOpenOriginal as (id: string) => void)(
    doc.captureId,
  );
  await settle();
  visible = false;
  finish({ document: doc, bytes: new TextEncoder().encode("hidden original") });
  await settle();
  visible = true;
  const reopened = Harness(doc.captureId, current);
  expect(reopened.props.opening).toBe(false);
  expect(reopened.props.original).toBeNull();
  (reopened.props.onOpenOriginal as (id: string) => void)(doc.captureId);
  await settle();
  expect(Harness(doc.captureId, current).props.original).toEqual({
    captureId: doc.captureId,
    sha256: doc.sha256,
    text: "retained original",
  });
});

it("reloads list after a hidden GET completes on the same mounted view", async () => {
  let visible = true;
  const current = () => visible;
  let finish!: (value: ImportDocument[]) => void;
  h.list.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  Harness(undefined, current);
  await settle();
  visible = false;
  Harness(undefined, current);
  finish([doc]);
  await settle();
  visible = true;
  expect(Harness(undefined, current).props.loading).toBe(false);
  await settle();
  expect(Harness(undefined, current).props.documents).toEqual([doc]);
  expect(h.list).toHaveBeenCalledTimes(2);
});

it("releases an old original request after hide, show and a newer list read", async () => {
  let visible = true;
  const current = () => visible;
  Harness(doc.captureId, current);
  await settle();
  let finish!: (value: unknown) => void;
  h.original.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  (Harness(doc.captureId, current).props.onOpenOriginal as (id: string) => void)(
    doc.captureId,
  );
  await settle();
  visible = false;
  Harness(doc.captureId, current);
  visible = true;
  Harness(doc.captureId, current);
  await settle();
  finish({ document: doc, bytes: new TextEncoder().encode("stale original") });
  await settle();
  const reopened = Harness(doc.captureId, current);
  expect(reopened.props.opening).toBe(false);
  expect(reopened.props.original).toBeNull();
  (reopened.props.onOpenOriginal as (id: string) => void)(doc.captureId);
  await settle();
  expect(Harness(doc.captureId, current).props.original).toEqual({
    captureId: doc.captureId,
    sha256: doc.sha256,
    text: "retained original",
  });
});

it("hiding a document discards a late Source association without disabling original access", async () => {
  const tripDoc = { ...doc, tripId: "trip-a" };
  h.read.mockResolvedValue(tripDoc);
  let finish!: (items: unknown[]) => void;
  h.associations.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  let visible = true;
  const current = () => visible;
  Harness(doc.captureId, current, "TRIP");
  await settle();
  Harness(doc.captureId, current, "TRIP");
  await settle();
  expect(h.associations).toHaveBeenCalledOnce();
  visible = false;
  Harness(doc.captureId, current, "TRIP");
  finish([{ itemId: "item" }]);
  await settle();
  expect(Harness(doc.captureId, current, "TRIP").props.linkedItems).toBeNull();
});
it("a Source link lookup failure leaves the retained original reader usable", async () => {
  const tripDoc = { ...doc, tripId: "trip-a" };
  h.read.mockResolvedValue(tripDoc);
  h.original.mockResolvedValue({
    document: tripDoc,
    bytes: new TextEncoder().encode("retained original"),
  });
  h.associations.mockRejectedValueOnce(Error("SOURCE_LOOKUP_UNAVAILABLE"));
  Harness(doc.captureId, () => true, "TRIP");
  await settle();
  Harness(doc.captureId, () => true, "TRIP");
  await settle();
  let detail = Harness(doc.captureId, () => true, "TRIP");
  expect(detail.props.linksUnavailable).toBe(true);
  expect(detail.props.error).toBe(false);
  (detail.props.onOpenOriginal as (id: string) => void)(doc.captureId);
  await settle();
  detail = Harness(doc.captureId, () => true, "TRIP");
  expect(detail.props.original).toMatchObject({ text: "retained original" });
  expect(detail.props.error).toBe(false);
});

it("shows an unavailable original without logging the underlying error", async () => {
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  try {
    h.original.mockRejectedValue(Error("PRIVATE_ORIGINAL_NAME"));
    Harness(doc.captureId);
    await settle();
    (Harness(doc.captureId).props.onOpenOriginal as (id: string) => void)(doc.captureId);
    await settle();
    expect(Harness(doc.captureId).props.error).toBe(true);
    expect(Harness(doc.captureId).props.opening).toBe(false);
    expect(info).not.toHaveBeenCalled();
  } finally {
    info.mockRestore();
  }
});


it("carries the scoped original filename to native display, never a temporary ID", async () => {
  const pdf = {
    ...doc,
    kind: "FILE",
    declaredContentType: "application/pdf",
    originalFilename: "synthetic-roundtrip.pdf",
  };
  h.read.mockResolvedValue(pdf);
  h.original.mockResolvedValue({
    document: pdf,
    bytes: new TextEncoder().encode("%PDF"),
  });
  h.preview.mockResolvedValue(undefined);
  Harness(doc.captureId);
  await settle();
  (Harness(doc.captureId).props.onOpenOriginal as (id: string) => void)(doc.captureId);
  await settle();
  expect(h.preview.mock.calls[0][2]).toBe("synthetic-roundtrip.pdf");
});

it("shows pending links and retries only their readonly lookup on the same document", async () => {
  h.read.mockResolvedValue({ ...doc, tripId: "trip-a" });
  let finish!: (items: unknown[]) => void;
  h.associations.mockRejectedValueOnce(Error("SOURCE_LOOKUP_UNAVAILABLE"));
  Harness(doc.captureId, () => true, "TRIP");
  await settle();
  Harness(doc.captureId, () => true, "TRIP");
  await settle();
  const failed = Harness(doc.captureId, () => true, "TRIP");
  expect(failed.props.linksUnavailable).toBe(true);
  h.associations.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  (failed.props.onRetryLinks as () => void)();
  Harness(doc.captureId, () => true, "TRIP");
  await settle();
  const pending = Harness(doc.captureId, () => true, "TRIP");
  expect(pending.props.linksLoading).toBe(true);
  expect(pending.props.linksUnavailable).toBe(false);
  finish([{ itemId: "same-owning-item" }]);
  await settle();
  const recovered = Harness(doc.captureId, () => true, "TRIP");
  expect(recovered.props.linkedItems).toBe(1);
  expect(recovered.props.linksLoading).toBe(false);
  expect(h.associations).toHaveBeenCalledTimes(2);
  expect(h.read).toHaveBeenCalledOnce();
  expect(h.original).not.toHaveBeenCalled();
});

it.each(["onMore", "onRefresh"] as const)(
  "ignores stale Documents %s captured before a refreshed inventory",
  async (action) => {
    const old = { ...doc, captureId: "old-page", recordedAt: "2026-10-27T00:00:00Z" };
    const fresh = { ...doc, captureId: "fresh-page" };
    h.list.mockResolvedValueOnce([old]);
    Harness();
    await settle();
    const stale = Harness().props[action] as () => void;
    h.list.mockResolvedValueOnce([fresh]);
    (Harness().props.onRefresh as () => void)();
    await settle();
    expect(Harness().props.documents).toEqual([fresh]);
    const reads = h.list.mock.calls.length;
    h.list.mockResolvedValue([{ ...old, captureId: "obsolete-older-page" }]);
    stale();
    await settle();
    expect(h.list).toHaveBeenCalledTimes(reads);
    expect(Harness().props.documents).toEqual([fresh]);
  },
);

it("keeps current Documents pagination on the current cursor and deduplicates rows", async () => {
  const first = Array.from({ length: 30 }, (_, i) => ({
    ...doc,
    captureId: `page-${i}`,
  }));
  h.list.mockResolvedValueOnce(first);
  Harness();
  await settle();
  expect(Harness().props.hasMore).toBe(true);
  const added = { ...doc, captureId: "next-page" };
  h.list.mockResolvedValueOnce([first[29], added]);
  (Harness().props.onMore as () => void)();
  await settle();
  expect(h.list).toHaveBeenLastCalledWith(
    expect.objectContaining({ accountId: "qa" }),
    "PERSONAL_INBOX",
    {
      before: { recordedAt: first[29].recordedAt, captureId: first[29].captureId },
    },
  );
  expect(Harness().props.documents).toEqual([...first, added]);
  expect(Harness().props.hasMore).toBe(false);
});

it("new Documents surface can open retained metadata without invoking historical Source link readers", async () => {
  Harness(doc.captureId, () => true, "TRIP", false);
  await settle();
  const view = Harness(doc.captureId, () => true, "TRIP", false);
  expect(h.associations).not.toHaveBeenCalled();
  expect(view.props.linksLoading).toBe(false);
});

it("opens same-Batch private text directly and never renders File Information", async () => {
  const viewer = () => Harness(doc.captureId, undefined, "TRIP", false, "batch-a");
  expect(viewer().type).toBe("viewer");
  await vi.waitFor(() => {
    const section = viewer().props.children as ReactElement<{
      children: ReactElement<{ children: string }>;
    }>;
    expect(section.props.children.props.children).toBe("retained original");
  });
  expect(h.read).not.toHaveBeenCalled();
  expect(h.original).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ accountId: "qa", tripId: "trip-a" }),
    "PERSONAL_INBOX",
    doc.captureId,
  );
  expect(h.readBatchMaterial).toHaveBeenCalledTimes(2);
});

it("does not expose original bytes for a different Batch", async () => {
  Harness(doc.captureId, undefined, "TRIP", false, "batch-other");
  await vi.waitFor(() => expect(h.readBatchMaterial).toHaveBeenCalled());
  await settle();
  expect(h.original).not.toHaveBeenCalled();
});

it("keeps a Batch original closed if its association changes while loading bytes", async () => {
  const original = {
    document: {
      ...doc,
      batchId: "batch-other",
      kind: "FILE",
      declaredContentType: "application/pdf",
      originalFilename: "source.pdf",
    },
    bytes: new TextEncoder().encode("%PDF-1.7"),
  };
  let resolveOriginal!: (value: typeof original) => void;
  h.original.mockImplementationOnce(
    () =>
      new Promise<typeof original>((resolve) => {
        resolveOriginal = resolve;
      }),
  );
  h.readBatchMaterial.mockResolvedValueOnce({ ...original.document, batchId: doc.batchId });
  h.readBatchMaterial.mockResolvedValueOnce(original.document);
  const back = vi.fn();
  Harness(doc.captureId, undefined, "TRIP", false, "batch-a", back);
  await vi.waitFor(() => expect(h.original).toHaveBeenCalledTimes(1));
  expect(h.readBatchMaterial).toHaveBeenCalledTimes(1);

  resolveOriginal(original);
  await vi.waitFor(() => expect(h.readBatchMaterial).toHaveBeenCalledTimes(2));
  await settle();
  expect(h.preview).not.toHaveBeenCalled();
  expect(back).not.toHaveBeenCalled();
});

it("opens the native viewer once for Batch media and returns only after dismissal", async () => {
  const pdf = {
    ...doc,
    kind: "FILE",
    declaredContentType: "application/pdf",
    originalFilename: "source.pdf",
  };
  h.readBatchMaterial.mockResolvedValue(pdf);
  h.original.mockResolvedValue({
    document: pdf,
    bytes: new TextEncoder().encode("%PDF-1.7"),
  });
  let dismiss!: () => void;
  h.preview.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        dismiss = resolve;
      }),
  );
  const back = vi.fn();
  Harness(doc.captureId, undefined, "TRIP", false, "batch-a", back);
  await vi.waitFor(() => expect(h.preview).toHaveBeenCalledTimes(1));
  expect(back).not.toHaveBeenCalled();
  dismiss();
  await vi.waitFor(() => expect(back).toHaveBeenCalledTimes(1));
  expect(h.read).not.toHaveBeenCalled();
});


it("shows a compact File Info and hands a verified GPX original to the system with its filename", async () => {
  const gpx = {
    ...doc,
    kind: "FILE",
    originalFilename: "route.gpx",
    declaredContentType: "application/gpx+xml",
    localAvailable: true,
  };
  const retained = { document: gpx, bytes: new TextEncoder().encode("<gpx/>") };
  h.read.mockResolvedValue(gpx);
  h.original.mockResolvedValue(retained);
  Harness(doc.captureId, undefined, undefined, false, undefined, undefined, true);
  await settle();
  const result = Harness(doc.captureId, undefined, undefined, false, undefined, undefined, true);
  const [actions] = result.props.children as ReactElement<{
    children: unknown;
    onOpenOriginal(): void;
  }>[];
  expect(actions.type).toBe(DocumentActions);
  const [summary] = actions.props.children as ReactElement<{ entry: object }>[];
  expect(summary.type).toBe(DocumentFileSummary);
  expect(summary.props.entry).toMatchObject({ title: "route.gpx", localAvailable: true });
  actions.props.onOpenOriginal();
  actions.props.onOpenOriginal();
  await vi.waitFor(() => expect(h.share).toHaveBeenCalledExactlyOnceWith(retained, expect.any(Function), "route.gpx"));
  expect(h.preview).not.toHaveBeenCalled();
});

it.each([
  ["confirmation.pdf", "application/pdf"],
  ["confirmation.jpeg", "image/jpeg"],
  ["confirmation.PNG", "image/png"],
  ["confirmation.HEIC", "image/heic"],
])("previews the scoped %s and shares a copy only through the separate action", async (filename, mediaType) => {
  const media = {
    ...doc,
    kind: "FILE",
    originalFilename: filename,
    declaredContentType: mediaType,
    localAvailable: true,
  };
  const retained = { document: media, bytes: new TextEncoder().encode("%PDF-1.7") };
  h.read.mockResolvedValue(media);
  h.original.mockResolvedValue(retained);
  const render = () => Harness(doc.captureId, undefined, undefined, false, undefined, undefined, true);
  render();
  await settle();
  const [actions] = render().props.children as ReactElement<{
    onOpenOriginal(): void;
    onShareCopy(): void;
  }>[];
  actions.props.onOpenOriginal();
  await vi.waitFor(() => expect(h.preview).toHaveBeenCalledExactlyOnceWith(retained, expect.any(Function), filename));
  expect(h.share).not.toHaveBeenCalled();
  actions.props.onShareCopy();
  await vi.waitFor(() => expect(h.share).toHaveBeenCalledExactlyOnceWith(retained, expect.any(Function), filename));
  expect(h.preview).toHaveBeenCalledTimes(1);
});

it("uses the theme text color when File Info cannot be read", async () => {
  h.slots = [];
  h.read.mockRejectedValueOnce(Error("DOCUMENTS_TRIP_ACCESS"));
  Harness(doc.captureId, undefined, undefined, false, undefined, undefined, true);
  await settle();
  const unavailable = Harness(doc.captureId, undefined, undefined, false, undefined, undefined, true);
  expect(unavailable.props.accessibilityRole).toBe("alert");
  expect(unavailable.props.style).toEqual({ color: "themed-primary" });
});


it("opens a scoped, available widget original in preview only once", async () => {
  const tripDoc = { ...doc, tripId: "trip-a", localAvailable: true, originalFilename: "booking.txt" };
  h.read.mockResolvedValue(tripDoc);
  h.original.mockResolvedValue({ document: tripDoc, bytes: new TextEncoder().encode("retained original") });
  h.preview.mockResolvedValue(undefined);
  const claimInitialPreview = vi.fn().mockReturnValueOnce(true).mockReturnValue(false);
  const draw = () => Harness(doc.captureId, () => true, "TRIP", false, undefined, undefined, false, claimInitialPreview);
  draw();
  await settle();
  draw();
  await settle();
  draw();
  await settle();
  expect(h.original).toHaveBeenCalledOnce();
  expect(h.preview).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ document: tripDoc }), expect.any(Function), "booking.txt");
  expect(h.share).not.toHaveBeenCalled();
});
