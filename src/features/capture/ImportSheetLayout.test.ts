import { beforeEach, expect, it, vi } from "vitest";
import ImportSheetLayout from "../../../app/import-plans/_layout";

const route = vi.hoisted(() => ({
  pathname: "/import-plans",
  jobId: undefined as string | undefined,
  family: undefined as string | undefined,
  detail: undefined as string | undefined,
}));
vi.mock("expo-router", () => ({
  Stack: "Stack",
  useLocalSearchParams: () => ({ jobId: route.jobId }),
  useGlobalSearchParams: () => ({ family: route.family, detail: route.detail }),
  usePathname: () => route.pathname,
}));
vi.mock("expo-router/react-navigation", () => ({ useRoute: () => ({ key: "import" }) }));
vi.mock("@/ui/theme", () => ({ useUiTheme: () => ({ background: "page-background" }) }));
vi.mock("@/components/SheetRouteLayout", () => ({ SheetRouteLayout: "SheetRouteLayout" }));

beforeEach(() => {
  route.pathname = "/import-plans";
  route.jobId = undefined;
  route.family = undefined;
  route.detail = undefined;
});

it("uses the short hosted layout on the fresh Import route", () => {
  expect(ImportSheetLayout().props.immersive).toBe(false);
});

it("uses the near-top hosted layout for a retained batch and its review", () => {
  route.jobId = "original-job";
  expect(ImportSheetLayout().props.immersive).toBe(true);
  route.jobId = undefined;
  route.pathname = "/import-plans/review";
  expect(ImportSheetLayout().props.immersive).toBe(true);
});

it("matches the bottom safe area to the Import Details background", () => {
  expect(ImportSheetLayout().props.safeAreaBackgroundColor).toBeUndefined();
  route.jobId = "original-job";
  expect(ImportSheetLayout().props.safeAreaBackgroundColor).toBe("page-background");
  route.pathname = "/import-plans/composer";
  expect(ImportSheetLayout().props.safeAreaBackgroundColor).toBe("page-background");
  route.pathname = "/import-plans/review";
  expect(ImportSheetLayout().props.safeAreaBackgroundColor).toBeUndefined();
});


it("fits New Flight to its content and keeps existing item edits immersive", () => {
  route.pathname = "/import-plans/quick-add-edit";
  route.family = "P2";
  expect(ImportSheetLayout().props).toMatchObject({
    immersive: false, fitToContent: true, dismissOnBackdrop: false,
  });
  route.detail = "1";
  expect(ImportSheetLayout().props).toMatchObject({
    immersive: true, fitToContent: false, dismissOnBackdrop: false,
  });
});

it.each(["P1", "P2", "P3", "P4", "P5", "P6"])("does not dismiss the %s editor from a backdrop tap", (family) => {
  route.pathname = "/import-plans/quick-add-edit";
  route.family = family;
  expect(ImportSheetLayout().props.dismissOnBackdrop).toBe(false);
  route.pathname = "/import-plans/quick-add-itinerary";
  expect(ImportSheetLayout().props.dismissOnBackdrop).toBe(true);
});
