import { beforeEach, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import DocumentDetailScreen from "./DocumentDetailScreen";
import DocumentFileInfoLayout from "../../../app/document-file-info/_layout";
import { ImportDocumentsPanel } from "./ImportDocumentsPanel";
import { publishQualifiedFileInfo } from "./documentFileInfoReadback";

const state = vi.hoisted(() => ({
  focused: false,
  preview: undefined as string | undefined,
  jobId: undefined as string | undefined,
  memo: undefined as { dependencies: readonly unknown[]; value: unknown } | undefined,
  previewScope: { current: null as string | null },
  generation: 2,
  documentId: "test-pdf",
  foreground: "document-file-info",
  laggingForeground: undefined as string | undefined,
  previousKey: "detail",
  routeKey: "detail",
  originRouteKey: undefined as string | undefined,
  tripId: "",
  deniedScope: { current: undefined as string | undefined },
  loadedRemoved: false,
  stop: undefined as (() => void) | undefined,
  completion: undefined as ((event: { accountId: string; generation: number; journeyIds: string[] }) => void) | undefined,
  readRevoked: vi.fn(),
}));

function routeState(foreground = state.foreground) {
  return {
    index: 1,
    routes: [
      { key: state.previousKey },
      { key: "file-info", name: foreground },
    ],
  };
}

vi.mock("react", async (load) => ({
  ...await load<typeof import("react")>(),
  useCallback: (callback: unknown) => callback,
  useEffect: () => {},
  useMemo: (compute: () => unknown, dependencies: readonly unknown[]) => {
    if (!state.memo || dependencies.some((dependency, index) => !Object.is(dependency, state.memo?.dependencies[index]))) {
      state.memo = { dependencies, value: compute() };
    }
    return state.memo.value;
  },
  useLayoutEffect: (register: () => (() => void) | undefined) => {
    state.stop?.();
    state.stop = register();
  },
  useRef: (current: unknown) => current === undefined ? state.deniedScope
    : current === null ? state.previewScope : { current },
  useState: (initial: unknown) => [
    initial === null && !state.loadedRemoved ? {
      scope: JSON.stringify([2, state.tripId, "test-pdf", "CAPTURE", undefined]),
      entry: { origin: "CAPTURE" },
      accountId: "qa",
    } : initial,
    (value: unknown) => {
      if (initial === null && value === null) state.loadedRemoved = true;
    },
  ],
  useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
}));
vi.mock("react-native", () => ({
  View: "view",
  StyleSheet: { create: (value: unknown) => value },
}));
vi.mock("expo-router", () => ({
  Stack: { Screen: "screen" },
  router: { push: vi.fn() },
  useFocusEffect: () => {},
  useIsFocused: () => state.focused,
  useLocalSearchParams: () => ({ tripId: state.tripId, documentId: state.documentId, origin: "CAPTURE", originRouteKey: state.originRouteKey, preview: state.preview, jobId: state.jobId }),
  useNavigation: () => ({ isFocused: () => state.focused, getState: () => routeState() }),
}));
vi.mock("expo-router/react-navigation", () => ({
  useRoute: () => ({ key: state.routeKey }),
  useNavigationState: (select: (value: unknown) => unknown) =>
    select(routeState(state.laggingForeground)),
}));
vi.mock("@/data/auth/accountGeneration", () => ({
  getAccountGeneration: () => state.generation,
  subscribeAccountGeneration: vi.fn(),
}));
vi.mock("@/data/auth/authRepository", () => ({ requireActiveUserId: async () => "qa" }));
vi.mock("@/data/auth/accountRequestContext", () => ({}));
vi.mock("@/data/operations/ledgerActivity", () => ({
  subscribeLedgerOperationalSyncCompletion: (listener: typeof state.completion) => {
    state.completion = listener;
    return () => { state.completion = undefined; };
  },
}));
vi.mock("@/data/repositories/tripDiscoveryRepository", () => ({
  readLocalTripDiscoveryRepository: async () => ({ readRevokedTripIds: state.readRevoked }),
}));
vi.mock("@/data/operations/localItemImportOriginals", () => ({}));
vi.mock("@/data/operations/defaultImportDocuments", () => ({}));
vi.mock("@/ui/controls", () => ({ UiText: "text" }));
vi.mock("@/ui/locale", () => ({ t: (key: string) => key }));
vi.mock("@/ui/theme", () => ({ useUiTheme: () => ({ background: "background" }) }));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: () => "en" }));
vi.mock("@/components/SheetRouteLayout", () => ({ SheetRouteLayout: "sheet" }));
vi.mock("./openHostedDocumentInformation", () => ({ openHostedDocumentInformation: vi.fn() }));
vi.mock("./CoreDocumentDetail", () => ({ CoreDocumentDetail: vi.fn() }));
vi.mock("./ImportDocumentsPanel", () => ({ ImportDocumentsPanel: vi.fn() }));

function render() {
  return DocumentDetailScreen().props as {
    accessibilityElementsHidden: boolean;
    pointerEvents: string;
    style: (false | { display?: string })[];
    children: [
      ReactElement<{ options: { headerShown: boolean; headerBackVisible: boolean; title: string } }>,
      ReactElement<{ isCurrent: () => boolean; claimInitialPreview?: () => boolean }> | null,
    ];
  };
}

beforeEach(() => {
  state.stop?.();
  state.stop = undefined;
  state.focused = false;
  state.preview = undefined;
  state.jobId = undefined;
  state.memo = undefined;
  state.previewScope.current = null;
  state.generation = 2;
  state.documentId = "test-pdf";
  state.foreground = "document-file-info";
  state.laggingForeground = undefined;
  state.previousKey = "detail";
  state.routeKey = "detail";
  state.originRouteKey = undefined;
  state.tripId = "";
  state.deniedScope.current = undefined;
  state.loadedRemoved = false;
  state.readRevoked.mockReset().mockResolvedValue(new Set());
});

const scope = (id: string, owner = "detail") => JSON.stringify([owner, 2, state.tripId, id, "CAPTURE", undefined]);

it("retires an open Trip document and its File Information backdrop only after confirmed access loss", async () => {
  state.tripId = "test-trip";
  state.focused = true;
  const original = render().children[1];
  expect(original?.type).toBe(ImportDocumentsPanel);
  expect(original?.props.isCurrent()).toBe(true);
  const event = { accountId: "qa", generation: 2, journeyIds: [state.tripId] };
  state.completion?.({ ...event, accountId: "other-account" });
  state.completion?.({ ...event, journeyIds: ["other-trip"] });
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(state.readRevoked).not.toHaveBeenCalled();

  state.readRevoked.mockRejectedValueOnce(Error("local reader unavailable"));
  state.completion?.(event);
  await vi.waitFor(() => expect(state.readRevoked).toHaveBeenCalledWith({ accountId: "qa", generation: 2 }));
  expect(original?.props.isCurrent()).toBe(true);

  state.focused = false;
  const release = publishQualifiedFileInfo("file-info", scope("test-pdf"));
  try {
    expect(render().style).not.toContainEqual({ display: "none" });
    state.readRevoked.mockResolvedValue(new Set([state.tripId]));
    state.completion?.(event);
    await vi.waitFor(() => expect(state.loadedRemoved).toBe(true));
    const denied = render();
    expect(denied.style).toContainEqual({ display: "none" });
    expect(denied.children[1]).toBeNull();
    state.focused = true;
    expect(original?.props.isCurrent()).toBe(false);
    expect(render().children[1]?.type).not.toBe(ImportDocumentsPanel);
  } finally {
    release();
  }
});

it("keeps the owning detail visible and inert after authorized File Info reads it", () => {
  const release = publishQualifiedFileInfo("file-info", scope("test-pdf"));
  const covered = render();
  release();
  expect(covered.style).not.toContainEqual({ display: "none" });
  expect(covered.accessibilityElementsHidden).toBe(true);
  expect(covered.pointerEvents).toBe("none");
  const backdrop = covered.children[1];
  expect(backdrop?.type).toBe(ImportDocumentsPanel);
  expect(backdrop?.props.isCurrent()).toBe(false);

  state.focused = true;
  state.foreground = "document-detail";
  const active = render();
  expect(active.pointerEvents).toBe("auto");
  expect(active.children[1]?.key).toBe(backdrop?.key);
  expect(active.children[1]?.props.isCurrent()).toBe(true);
});

it("keeps the backdrop hidden while reading, after denial, or when a different file was authorized", () => {
  expect(render().style).toContainEqual({ display: "none" });
  const releaseOther = publishQualifiedFileInfo("file-info", scope("other"));
  expect(render().style).toContainEqual({ display: "none" });
  releaseOther();
  const release = publishQualifiedFileInfo("file-info", scope("test-pdf"));
  expect(render().style).not.toContainEqual({ display: "none" });
  release();
  expect(render().style).toContainEqual({ display: "none" });
});

it("keeps the loaded Detail mounted when focus changes before the stack observer", () => {
  state.laggingForeground = "document-detail";
  const pending = render();
  expect(pending.style).toContainEqual({ display: "none" });
  expect(pending.children[1]?.type).toBe(ImportDocumentsPanel);
  const release = publishQualifiedFileInfo("file-info", scope("test-pdf"));
  try {
    expect(render().style).not.toContainEqual({ display: "none" });
    state.foreground = "unrelated";
    state.laggingForeground = "document-file-info";
    const unrelated = render();
    expect(unrelated.style).toContainEqual({ display: "none" });
    expect(unrelated.children[1]).toBeNull();
  } finally {
    release();
  }
});

it("uses the outer File Info key and the exact detail origin for a nested reader", () => {
  const releaseLeaf = publishQualifiedFileInfo("index", scope("test-pdf"));
  expect(render().style).toContainEqual({ display: "none" });
  releaseLeaf();
  const releaseOtherOwner = publishQualifiedFileInfo("file-info", scope("test-pdf", "other-detail"));
  expect(render().style).toContainEqual({ display: "none" });
  releaseOtherOwner();
  state.routeKey = "file-info";
  const fileInfoRootKey = DocumentFileInfoLayout().props.value;
  state.routeKey = "index";
  state.originRouteKey = "detail";
  state.focused = true;
  const form = DocumentDetailScreen({ informationOnly: true, fileInfoRootKey }).props.children[1];
  expect(form.type).toBe(ImportDocumentsPanel);
  const cleanup = form.props.onInformationVerified();
  state.routeKey = "detail";
  state.focused = false;
  expect(render().style).not.toContainEqual({ display: "none" });
  cleanup();
  expect(render().style).toContainEqual({ display: "none" });
});

it.each(["generation", "documentId", "foreground", "previousKey"] as const)(
  "hides the cached detail when %s changes",
  (field) => {
    const release = publishQualifiedFileInfo("file-info", scope("test-pdf"));
    if (field === "generation") state.generation++;
    else state[field] = "changed";
    const screen = render();
    release();
    expect(screen.style).toContainEqual({ display: "none" });
    expect(screen.children[1]).toBeNull();
  },
);

it("keeps the qualified Personal Inbox Detail in its owning sheet without another native header", () => {
  state.focused = true;
  const page = DocumentDetailScreen({ hosted: {} }).props;
  expect(page.children[0]).toBeNull();
  expect(page.children[1].type).toBe(ImportDocumentsPanel);
  expect(page.children[1].props).toMatchObject({ scope: "PERSONAL_INBOX", captureId: "test-pdf" });
  expect(page.children[1].props.isCurrent()).toBe(true);
  state.generation += 1;
  expect(page.children[1].props.isCurrent()).toBe(false);
});


it("retains an inert hosted Detail only once its root File Information proves the same original scope", () => {
  const hosted = { fileInfoKey: "hosted-file-info" };
  const waiting = DocumentDetailScreen({ hosted: {} }).props;
  expect(waiting.style).toContainEqual({ display: "none" });
  expect(waiting.children[1].type).toBe(ImportDocumentsPanel);
  expect(waiting.children[1].props.isCurrent()).toBe(false);
  const release = publishQualifiedFileInfo("hosted-file-info", scope("test-pdf"));
  try {
    const covered = DocumentDetailScreen({ hosted }).props;
    expect(covered.style).not.toContainEqual({ display: "none" });
    expect(covered.pointerEvents).toBe("none");
    expect(covered.children[1].props.isCurrent()).toBe(false);
  } finally {
    release();
  }
});

it("consumes the widget preview once across linked-item navigation", () => {
  state.focused = true;
  state.foreground = "document-detail";
  state.preview = "1";
  const route = render().children[1];
  expect(route?.props.claimInitialPreview?.()).toBe(true);

  state.focused = false;
  state.foreground = "p3-detail";
  expect(render().children[1]).toBeNull();

  state.focused = true;
  state.foreground = "document-detail";
  expect(render().children[1]?.props.claimInitialPreview?.()).toBe(false);
});

it("does not spend the initial preview while the document route is covered", () => {
  state.focused = true;
  state.foreground = "document-detail";
  state.preview = "1";
  const route = render().children[1];
  state.focused = false;
  state.foreground = "p3-detail";
  expect(route?.props.claimInitialPreview?.()).toBe(false);
  state.focused = true;
  state.foreground = "document-detail";
  expect(render().children[1]?.props.claimInitialPreview?.()).toBe(true);
});

it("keeps native header options stable while the document preview and navigation state update", () => {
  state.focused = true;
  state.preview = "1";
  const initial = render().children[0].props.options;
  expect(initial).toEqual({
    headerShown: true,
    headerBackVisible: true,
    title: "documents.documentTitle",
  });

  expect(render().children[1]?.props.claimInitialPreview?.()).toBe(true);
  state.focused = false;
  render();
  state.focused = true;
  expect(render().children[0].props.options).toBe(initial);

  state.jobId = "import-batch-job";
  const batch = render().children[0].props.options;
  expect(batch).not.toBe(initial);
  expect(batch.title).toBe("documents.importBatch");
  expect(render().children[0].props.options).toBe(batch);
});
