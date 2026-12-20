import { beforeEach, expect, it, vi } from "vitest";
import DocumentsSheetDetail from "../../../app/documents/detail";
import DocumentDetailScreen from "./DocumentDetailScreen";

const state = vi.hoisted(() => ({
  origin: "CAPTURE",
  tripId: "",
  originGeneration: "4",
  presentedChild: "detail",
  precedingRoot: "documents-root",
  documentsKey: "documents-root" as string | undefined,
  subscribe: vi.fn(),
}));

vi.mock("react", async (load) => ({
  ...(await load<typeof import("react")>()),
  useCallback: (callback: unknown) => callback,
  useContext: () => state.documentsKey,
  useSyncExternalStore: (subscribe: (notify: () => void) => void, read: () => unknown) => {
    subscribe(() => {});
    return read();
  },
}));
vi.mock("expo-router", () => ({
  router: {},
  useLocalSearchParams: () => ({ ...state, documentId: "original" }),
  useNavigationContainerRef: () => ({ addListener: state.subscribe }),
  useNavigation: (root?: string) => ({
    getState: () => root ? {
      index: 1,
      routes: [{ key: state.precedingRoot }, { key: "info", name: "document-file-info" }],
    } : { index: 0, routes: [{ key: state.presentedChild }] },
  }),
}));
vi.mock("expo-router/react-navigation", () => ({ useRoute: () => ({ key: "detail" }) }));
vi.mock("@/components/SheetHost", () => ({ useSheetMotion: () => ({ isExitPending: () => false }) }));
vi.mock("@/components/SheetRoutePanel", () => ({ SheetRoutePanel: () => null }));
vi.mock("@/features/documents/DocumentDetailScreen", () => ({ default: () => null }));
vi.mock("@/data/auth/accountGeneration", () => ({ getAccountGeneration: () => 4, subscribeAccountGeneration: vi.fn() }));
vi.mock("@/ui/controls", () => ({ UiText: () => null }));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: () => "en" }));

beforeEach(() => {
  Object.assign(state, {
    origin: "CAPTURE", tripId: "", originGeneration: "4",
    presentedChild: "detail", precedingRoot: "documents-root", documentsKey: "documents-root",
  });
});

it("recognizes only File Information over this Documents root and current child", () => {
  const render = () => DocumentsSheetDetail().props.children;
  expect(render().type).toBe(DocumentDetailScreen);
  expect(render().props.hosted.fileInfoKey).toBe("info");
  expect(state.subscribe).toHaveBeenCalledWith("state", expect.any(Function));
  state.presentedChild = "another-document";
  expect(render().props.hosted.fileInfoKey).toBeUndefined();
  state.presentedChild = "detail";
  state.precedingRoot = "another-documents-root";
  expect(render().props.hosted.fileInfoKey).toBeUndefined();
});

it.each([
  { origin: "CORE" }, { origin: "UNKNOWN", tripId: "trip" },
  { origin: "CORE", tripId: "trip", originGeneration: "3" }, { documentsKey: undefined },
])("rejects details without a valid source, scope, or invocation: %j", (invalid) => {
  Object.assign(state, invalid);
  expect(DocumentsSheetDetail().props.children.type).not.toBe(DocumentDetailScreen);
});

it.each(["CORE", "CAPTURE"])("keeps a scoped Trip PDF from %s in the Documents stack", (origin) => {
  Object.assign(state, { origin, tripId: "trip" });
  const detail = DocumentsSheetDetail().props.children;
  expect(detail.type).toBe(DocumentDetailScreen);
  expect(detail.props.hosted.fileInfoKey).toBe("info");
});
