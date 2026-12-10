import { beforeEach, expect, it, vi } from "vitest";
import ImportAiConnectionsRoute from "../../../app/import-plans/ai-connections";

const state = vi.hoisted(() => ({
  focused: true,
  back: vi.fn(),
  closing: { current: false },
  register: vi.fn(),
  unregister: vi.fn(),
  cleanup: undefined as undefined | (() => void),
}));
vi.mock("react", async original => ({
  ...(await original<typeof import("react")>()),
  useCallback: (callback: unknown) => callback,
  useRef: () => state.closing,
  useContext: () => ({ registerChildClose: state.register }),
}));
vi.mock("expo-router", () => ({
  router: { canGoBack: () => true, back: state.back },
  useNavigation: () => ({ isFocused: () => state.focused }),
  useFocusEffect: (effect: () => void | (() => void)) => { state.cleanup = effect() ?? undefined; },
}));
vi.mock("@/components/SheetRoutePanel", () => ({ SheetRoutePanel: "panel" }));
vi.mock("@/features/capture/CaptureConnections", () => ({ CaptureConnections: "connections" }));
vi.mock("@/features/day-feed/hostedManualItinerary", () => ({ ManualItineraryExitContext: {} }));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: () => "en" }));

beforeEach(() => {
  state.focused = true;
  state.back.mockReset();
  state.register.mockReset().mockReturnValue(state.unregister);
  state.unregister.mockReset();
});

it("returns to the originating Add sheet on Back or the sheet's dismissal gesture", () => {
  const sheet = ImportAiConnectionsRoute();
  const dismiss = state.register.mock.calls[0][0];
  expect(dismiss).toBe(sheet.props.onBack);
  dismiss();
  sheet.props.onBack();
  expect(state.back).toHaveBeenCalledOnce();
  state.cleanup?.();
  expect(state.unregister).toHaveBeenCalledOnce();
});

it("ignores a dismissal after another screen has taken focus", () => {
  ImportAiConnectionsRoute();
  state.focused = false;
  state.register.mock.calls[0][0]();
  expect(state.back).not.toHaveBeenCalled();
});
