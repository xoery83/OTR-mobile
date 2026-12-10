import { beforeEach, expect, it, vi } from "vitest";
import { CaptureContent } from "./CaptureContent";
import { TripSignInPrompt } from "@/features/auth/TripSignInPrompt";
import CaptureRoute from "../../../app/(tabs)/capture";
import {
  advanceAccountGeneration,
  getAccountGeneration,
} from "@/data/auth/accountGeneration";
import {
  beginAccountTransition,
  endAccountTransition,
  withAccountApplyGate,
} from "@/data/auth/accountRequestContext";
import { createCaptureStaging } from "./captureStaging";
import type { CaptureStagingSnapshot } from "./captureStaging";

// Existing hook/event harness pattern: execute the production lifecycle without a new renderer.
const ui = vi.hoisted(() => ({
  slots: [] as unknown[],
  cursor: 0,
  effect: null as null | (() => (() => void) | void),
  mounted: false,
  pendingEffects: new Map<number, {
    setup: () => (() => void) | void;
    deps: unknown[] | undefined;
    cleanup?: (() => void) | void;
    dirty: boolean;
  }>(),
  cleanup: null as null | (() => void),
  focus: null as null | (() => (() => void) | void),
  focusCleanup: null as null | (() => void),
  files: vi.fn(),
  photos: vi.fn(),
  session: vi.fn(),
  navigate: vi.fn(),
  back: vi.fn(),
  canGoBack: vi.fn(),
  setParams: vi.fn(),
  focused: true,
  signedOut: false,
  origin: undefined as string | undefined,
  originGeneration: undefined as string | undefined,
  importOriginRouteKey: undefined as string | undefined,
  jobId: undefined as string | undefined,
  tripId: undefined as string | undefined,
  priorRead: vi.fn(),
  targetsRead: vi.fn(),
  reopen: vi.fn(),
  submit: vi.fn(),
  createSession: vi.fn(),
  createRecovery: vi.fn(),
}));
vi.mock("@/data/operations/defaultCaptureSubmission", () => ({
  reopenDefaultCaptureJob: ui.reopen,
  createDefaultCaptureSubmissionSession: ui.createSession,
  createDefaultCaptureRecoveryAction: ui.createRecovery,
}));
function flushEffects() {
  for (const effect of ui.pendingEffects.values()) {
    if (!effect.dirty) continue;
    effect.cleanup?.();
    effect.cleanup = effect.setup();
    effect.dirty = false;
  }
}
function scheduleEffect(setup: () => (() => void) | void, deps?: unknown[]) {
  const index = ui.cursor++;
  const previous = ui.pendingEffects.get(index);
  if (!previous || !deps || deps.length !== previous.deps?.length ||
      deps.some((dep, position) => !Object.is(dep, previous.deps?.[position]))) {
    ui.pendingEffects.set(index, { setup, deps, cleanup: previous?.cleanup, dirty: true });
  }
  ui.effect = () => {
    ui.mounted = true;
    flushEffects();
    return () => {
      ui.mounted = false;
      for (const effect of ui.pendingEffects.values()) {
        effect.cleanup?.();
        effect.cleanup = undefined;
        effect.dirty = true;
      }
    };
  };
  if (ui.mounted) queueMicrotask(() => { if (ui.mounted) flushEffects(); });
}
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useRef(initial: unknown) {
    const index = ui.cursor++;
    if (!(index in ui.slots)) ui.slots[index] = { current: initial };
    return ui.slots[index];
  },
  useState(initial: unknown) {
    const index = ui.cursor++;
    if (!(index in ui.slots))
      ui.slots[index] = typeof initial === "function" ? initial() : initial;
    return [
      ui.slots[index],
      (value: unknown) => {
        ui.slots[index] = typeof value === "function" ? value(ui.slots[index]) : value;
      },
    ];
  },
  useEffect: scheduleEffect,
  useLayoutEffect: scheduleEffect,
  useSyncExternalStore(_subscribe: unknown, snapshot: () => unknown) {
    return snapshot();
  },
  useMemo(factory: () => unknown, deps: unknown[]) {
    const index = ui.cursor++;
    const prior = ui.slots[index] as { value: unknown; deps: unknown[] } | undefined;
    if (prior && deps.every((dep, i) => Object.is(dep, prior.deps[i]))) return prior.value;
    const value = factory();
    ui.slots[index] = { value, deps };
    return value;
  },
  useCallback(callback: unknown, deps: unknown[]) {
    const index = ui.cursor++;
    const prior = ui.slots[index] as { callback: unknown; deps: unknown[] } | undefined;
    if (!prior || deps.some((dep, i) => dep !== prior.deps[i]))
      ui.slots[index] = { callback, deps };
    return (ui.slots[index] as { callback: unknown }).callback;
  },
}));
const navigation = {
  setParams: ui.setParams,
  isFocused: () => ui.focused,
  getParent: () => undefined,
  getState: () => ({
    routes: [{ key: "capture-test", name: "capture" }, { key: "other-test", name: "other" }],
    index: ui.focused ? 0 : 1,
  }),
};
vi.mock("expo-router", () => ({
  useNavigation: () => navigation,
  useIsFocused: () => ui.focused,
  useLocalSearchParams: () => ({
    jobId: ui.jobId, tripId: ui.tripId, origin: ui.origin, originGeneration: ui.originGeneration,
    importOriginRouteKey: ui.importOriginRouteKey,
  }),
  router: {
    navigate: ui.navigate,
    push: vi.fn(),
    back: ui.back,
    canGoBack: ui.canGoBack,
  },
  useFocusEffect(callback: () => (() => void) | void) {
    if (ui.focus !== callback) {
      ui.focusCleanup?.();
      ui.focus = callback;
      ui.focusCleanup = callback() ?? null;
    }
  },
}));
vi.mock("@/data/operations/ledgerActivity", () => ({
  subscribeLedgerOperationalSyncCompletion: () => () => undefined,
}));
vi.mock("@/data/repositories/tripDiscoveryRepository", () => ({
  readLocalTripDiscoveryRepository: async () => ({ readRevokedTripIds: async () => new Set() }),
}));
vi.mock("react-native", () => ({
  ScrollView: "main",
  View: "div",
  Text: "span",
  StyleSheet: { create: (v: unknown) => v },
}));
vi.mock("react-native-safe-area-context", () => ({ SafeAreaView: "div" }));
vi.mock("@/ui/theme", () => ({ useThemedStyles: () => ({}) }));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: () => "en" }));
vi.mock("@/ui/controls", () => ({ UiButton: "button", UiSection: "section", UiText: "span" }));
vi.mock("@/data/auth/authRepository", () => ({
  readLocalSession: ui.session,
  readCommittedLocalPrincipal: () => withAccountApplyGate(async () => {
    const session = await ui.session();
    if (ui.signedOut) return { kind: "SIGNED_OUT" };
    return session?.identity?.userId ? { kind: "ACCOUNT", accountId: session.identity.userId } : null;
  }),
}));
vi.mock("expo", () => ({ requireOptionalNativeModule: () => null }));
// The Node harness renders route logic and reads props, without mounting native chrome.
vi.mock("@/components/SheetRoutePanel", () => ({ SheetRoutePanel: "SheetRoutePanel" }));
vi.mock("expo-router/react-navigation", () => ({ useRoute: () => ({ key: "capture-test" }) }));
vi.mock("./CaptureActivity", () => ({ CaptureActivity: function CaptureActivity() { return null; }, captureJobTitle: vi.fn() }));
vi.mock("./CaptureProgress", () => ({ CaptureProgress: function CaptureProgress() { return null; } }));
vi.mock("@/features/day-feed/LocalItemImportOriginals", () => ({
  LocalItemImportOriginals: () => null,
}));
vi.mock("@/features/documents/ImportDocumentsPanel", () => ({
  ImportDocumentsPanel: () => null,
}));
vi.mock("expo-document-picker", () => ({ getDocumentAsync: ui.files }));
vi.mock("expo-image-picker", () => ({ launchImageLibraryAsync: ui.photos }));
const selected = { canceled: false, assets: [{ name: "one.pdf", uri: "temp://one" }] };
function renderContent(tripName = "Japan", isCurrent = () => true, jobId?: string) {
  ui.cursor = 0;
  return CaptureContent({ tripName, isCurrent, onCancel: ui.navigate, jobId }).props as {
    snapshot: CaptureStagingSnapshot;
    tripName: string;
    onFiles(): void;
    onCancel(): void;
    onSubmit(): void;
    onAddMore(): void;
    onRecover(id: string): void;
    onActivity(): void;
    onOpenJob(id: string): void;
    reading: boolean;
    readError: boolean;
    busy: boolean;
    locked: boolean;
    model: import("@/domain/capture/captureSubmission").CaptureJobReadModel | null;
  };
}
function renderRoute() {
  ui.cursor = 0;
  return CaptureRoute().props.children;
}
beforeEach(() => {
  ui.cleanup?.();
  ui.focusCleanup?.();
  ui.slots = [];
  ui.pendingEffects.clear();
  ui.cursor = 0;
  ui.effect = null;
  ui.mounted = false;
  ui.cleanup = null;
  ui.focus = null;
  ui.focusCleanup = null;
  vi.resetAllMocks();
  advanceAccountGeneration();
  ui.focused = true;
  ui.jobId = undefined;
  ui.signedOut = false;
  ui.origin = undefined;
  ui.originGeneration = undefined;
  ui.importOriginRouteKey = undefined;
  ui.tripId = undefined;
  ui.priorRead.mockResolvedValue(null);
  ui.targetsRead.mockReset();
  ui.files.mockResolvedValue(selected);
  ui.createSession.mockResolvedValue({ submit: ui.submit, recover: async () => null });
});
it("StrictMode setup/cleanup/setup reuses a working store, rejects prior picker result and later unmount", async () => {
  let resolve!: (value: unknown) => void;
  ui.files
    .mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    )
    .mockResolvedValue(selected);
  const first = renderContent();
  ui.cleanup = ui.effect!() ?? null;
  first.onFiles();
  ui.cleanup!();
  ui.cleanup = ui.effect!() ?? null;
  resolve(selected);
  await Promise.resolve();
  await Promise.resolve();
  expect(renderContent().snapshot.items).toEqual([]);
  renderContent().onFiles();
  await vi.waitFor(() => expect(renderContent().snapshot.items).toHaveLength(1));
  ui.cleanup!();
  expect(renderContent().snapshot.items).toEqual([]);
});
it("pins initial Trip prior during host rerenders; cancellation discards and calls host", async () => {
  renderContent().onFiles();
  await vi.waitFor(() => expect(renderContent().snapshot.items).toHaveLength(1));
  const changed = renderContent("Korea");
  expect(changed.tripName).toBe("Japan");
  expect(changed.snapshot.items).toHaveLength(1);
  changed.onCancel();
  expect(renderContent().snapshot.items).toEqual([]);
  expect(ui.navigate).toHaveBeenCalledOnce();
});
it("Account transition hides A immediately, waits for gate release, then admits offline B without refocus", async () => {
  ui.session.mockResolvedValue({ identity: { userId: "A" }, accessToken: null });
  renderRoute();
  await vi.waitFor(() => expect(renderRoute().type).toBe(CaptureContent));
  const a = renderRoute();
  const lease = await beginAccountTransition();
  ui.session.mockClear();
  renderRoute();
  await Promise.resolve();
  expect(ui.session).not.toHaveBeenCalled();
  expect(renderRoute().type).not.toBe(CaptureContent);
  expect(a.props.isCurrent()).toBe(false);
  ui.session.mockResolvedValue({ identity: { userId: "B" }, accessToken: null });
  endAccountTransition(lease);
  await vi.waitFor(() => expect(renderRoute().type).toBe(CaptureContent));
  const b = renderRoute();
  expect(b.key).toBe(`${getAccountGeneration()}:`);
  expect(b.props.isCurrent()).toBe(true);
  advanceAccountGeneration();
  expect(b.props.isCurrent()).toBe(false);
});
it("switches from checking the account to opening the draft while a local Trip read is pending", async () => {
  ui.tripId = "trip";
  ui.session.mockResolvedValue({ identity: { userId: "A" } });
  let resolve!: (value: { id: string; name: string }) => void;
  ui.priorRead.mockImplementation(() => new Promise((done) => { resolve = done; }));
  const message = () => renderRoute().props.children;

  expect(message()).toBe("Checking the account on this device…");
  await vi.waitFor(() => expect(ui.priorRead).toHaveBeenCalledOnce());
  expect(message()).toBe("Opening the Import draft…");
  resolve({ id: "trip", name: "Trip" });
  await vi.waitFor(() => expect(renderRoute().type).toBe(CaptureContent));
});

it("blur during a local session read prevents late admission and refocus checks freshly", async () => {
  let resolve!: (value: unknown) => void;
  ui.session.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  renderRoute();
  await vi.waitFor(() => expect(ui.session).toHaveBeenCalledOnce());
  ui.focusCleanup!();
  resolve({ identity: { userId: "A" } });
  await Promise.resolve();
  await Promise.resolve();
  expect(renderRoute().type).not.toBe(CaptureContent);
  ui.focus = null;
  ui.session.mockResolvedValue({ identity: { userId: "A" } });
  renderRoute();
  await vi.waitFor(() => expect(renderRoute().type).toBe(CaptureContent));
});

it("reopened Job Add more unlocks a fresh volatile roster without creating another Job until Add", async () => {
  const model = {
    batch: {
      jobId: "same-job",
      batchId: "same-job",
      accountId: "A",
      context: { tripPrior: null },
    },
    inputs: [],
    counts: { selected: 1, accepted: 0, failed: 0, pending: 1 },
    availableActions: { canAddMore: true, reacquireInputIds: [] },
  };
  ui.reopen.mockResolvedValue(model);
  renderContent("Japan", () => true, "same-job");
  ui.cleanup = ui.effect!() ?? null;
  await vi.waitFor(() =>
    expect(renderContent("Japan", () => true, "same-job").model).toEqual(model),
  );
  expect(renderContent("Japan", () => true, "same-job").locked).toBe(true);
  expect(renderContent("Japan", () => true, "same-job").tripName).toBeUndefined();
  renderContent("Japan", () => true, "same-job").onAddMore();
  expect(renderContent("Japan", () => true, "same-job").locked).toBe(false);
  expect(renderContent("Japan", () => true, "same-job").tripName).toBe("Japan");
  renderContent("Japan", () => true, "same-job").onFiles();
  await vi.waitFor(() =>
    expect(renderContent("Japan", () => true, "same-job").snapshot.items).toHaveLength(1),
  );
  expect(ui.createSession).not.toHaveBeenCalled();
});
it("double taps share submit; Hide during work permits completion and never auto-closes again", async () => {
  renderContent();
  ui.cleanup = ui.effect!() ?? null;
  renderContent().onFiles();
  await vi.waitFor(() => expect(renderContent().snapshot.items).toHaveLength(1));
  let finish!: () => void;
  ui.submit.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const tray = renderContent();
  tray.onSubmit();
  tray.onSubmit();
  await vi.waitFor(() => expect(ui.submit).toHaveBeenCalledOnce());
  expect(ui.createSession).toHaveBeenCalledOnce();
  expect(renderContent().busy).toBe(true);
  renderContent().onCancel();
  ui.cleanup!();
  finish();
  await vi.waitFor(() => expect(ui.navigate).toHaveBeenCalledOnce());
  expect(ui.submit).toHaveBeenCalledOnce();
});

it("acknowledged pinned mismatch releases old action so exact original can be selected again", async () => {
  const model = {
    batch: {
      jobId: "same-job",
      batchId: "same-job",
      accountId: "A",
      context: { tripPrior: null },
    },
    inputs: [{ id: "input", revision: 3, contentSha256: "pin", state: "FAILED" }],
    counts: { selected: 1, accepted: 0, failed: 1, pending: 0 },
    availableActions: { canAddMore: true, reacquireInputIds: ["input"] },
  };
  ui.reopen.mockResolvedValue(model);
  ui.createRecovery.mockImplementation(async () => ({
    run: async () => ({ ...model, inputs: [{ ...model.inputs[0], revision: 4 }] }),
    recover: async () => null,
  }));
  renderContent("Japan", () => true, "same-job");
  ui.cleanup = ui.effect!() ?? null;
  await vi.waitFor(() =>
    expect(renderContent("Japan", () => true, "same-job").model).toEqual(model),
  );
  renderContent("Japan", () => true, "same-job").onRecover("input");
  await vi.waitFor(() =>
    expect(renderContent("Japan", () => true, "same-job").busy).toBe(false),
  );
  renderContent("Japan", () => true, "same-job").onRecover("input");
  await vi.waitFor(() => expect(ui.createRecovery).toHaveBeenCalledTimes(2));
  expect(ui.createRecovery).toHaveBeenLastCalledWith("same-job", "input", 4);
});

it("Activity entry opens the exact retained Job; failed read stays truthful and allows Activity retry", async () => {
  renderContent();
  ui.cleanup = ui.effect!() ?? null;
  renderContent().onActivity();
  ui.cursor = 0;
  const activity = CaptureContent({ isCurrent: () => true, onCancel: ui.navigate }).props;
  const model = { batch: { jobId: "retained-uuid" } };
  ui.reopen.mockResolvedValueOnce(model);
  activity.onOpenJob("retained-uuid");
  await vi.waitFor(() => expect(renderContent().model).toEqual(model));
  expect(ui.reopen).toHaveBeenCalledWith("retained-uuid");
  expect(ui.createSession).not.toHaveBeenCalled();
  ui.reopen.mockRejectedValueOnce(new Error("revoked"));
  renderContent().onOpenJob("missing-uuid");
  await vi.waitFor(() => expect(renderContent().readError).toBe(true));
  expect(renderContent().model).toBeNull();
  expect(renderContent().reading).toBe(false);
  renderContent().onActivity();
  ui.cursor = 0;
  expect(CaptureContent({ isCurrent: () => true, onCancel: ui.navigate }).type.name).toBe(
    "CaptureActivity",
  );
});
it("late reopen cannot replace newer Job, expose after Account/Trip invalidation, Hide or effect replay", async () => {
  for (const boundary of ["newer", "account", "trip", "hide", "replay"] as const) {
    ui.cleanup?.();
    ui.slots = [];
    ui.pendingEffects.clear();
    ui.cursor = 0;
    let valid = true;
    const scope = () => valid;
    let resolve!: (value: unknown) => void;
    ui.reopen.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    renderContent("Japan", scope, "old-job");
    ui.cleanup = ui.effect!() ?? null;
    await vi.waitFor(() => expect(resolve).toBeTypeOf("function"));
    if (boundary === "newer") {
      ui.reopen.mockResolvedValueOnce({ batch: { jobId: "new-job" } });
      renderContent("Japan", scope).onOpenJob("new-job");
      await vi.waitFor(() =>
        expect(renderContent("Japan", scope).model?.batch.jobId).toBe("new-job"),
      );
    } else if (boundary === "account" || boundary === "trip") valid = false;
    else if (boundary === "hide") renderContent("Japan", scope).onCancel();
    else {
      ui.cleanup!();
      ui.reopen.mockResolvedValueOnce({ batch: { jobId: "current-job" } });
      ui.cleanup = ui.effect!() ?? null;
      await vi.waitFor(() =>
        expect(renderContent("Japan", scope).model?.batch.jobId).toBe("current-job"),
      );
    }
    resolve({ batch: { jobId: "old-job" } });
    await new Promise((done) => setTimeout(done, 0));
    expect(renderContent("Japan", scope).model?.batch.jobId).not.toBe("old-job");
  }
});
it("route blur clears historical deep-link params; next ordinary focus opens a fresh tray", async () => {
  ui.jobId = "retained-uuid";
  ui.session.mockResolvedValue({ identity: { userId: "A" } });
  renderRoute();
  await vi.waitFor(() => expect(renderRoute().type).toBe(CaptureContent));
  expect(renderRoute().props.jobId).toBe("retained-uuid");
  ui.focused = false;
  ui.focusCleanup!();
  expect(ui.setParams).toHaveBeenCalledWith({ jobId: undefined });
  ui.jobId = undefined;
  ui.focused = true;
  ui.focus = null;
  renderRoute();
  await vi.waitFor(() => expect(renderRoute().type).toBe(CaptureContent));
  expect(renderRoute().props.jobId).toBeUndefined();
});

vi.mock("./CaptureCustodyDevAction", () => ({ CaptureCustodyDevAction: () => null }));
vi.mock("./CaptureComposer", () => ({ CaptureComposer: () => null }));

it("mounted retained composer includes editor once, blocks unsupported submission, and Close restores the same authenticated draft", async () => {
  const owner = { accountId: "synthetic-admitted", tripPrior: null };
  const staging = createCaptureStaging(
    async () => [],
    () => true,
    owner,
  );
  const draw = () => {
    ui.cursor = 0;
    return CaptureContent({
      isCurrent: () => true,
      onCancel: ui.navigate,
      draftStaging: staging,
      accountId: owner.accountId,
    }).props as any;
  };
  let composer = draw();
  ui.cleanup = ui.effect?.() ?? null;
  composer = draw();
  composer.onText("Original travel note");
  composer = draw();
  expect(composer.count).toBe(1);
  composer.onSubmit();
  await Promise.resolve();
  expect(ui.createSession).not.toHaveBeenCalled();
  expect(composer.snapshot.editorText).toBe("Original travel note");
  expect(composer.snapshot.items).toHaveLength(0);
  expect(staging.prepareSubmit()).toMatchObject([{ source: "magic_input", text: "Original travel note" }]);
  const staleClear = composer.onClear;
  composer.onClose();
  ui.cleanup?.();
  ui.cleanup = null;
  expect(staging.getDraftSnapshot().items).toHaveLength(0);
  expect(staging.resume({ accountId: "other", tripPrior: null }, () => true)).toBe(false);
  expect(staging.resume(owner, () => true)).toBe(true);
  ui.slots = [];
  ui.pendingEffects.clear();
  composer = draw();
  ui.cleanup = ui.effect?.() ?? null;
  expect(draw().count).toBe(1);
  staleClear();
  expect(draw().count).toBe(1);
  composer.onClear();
  expect(draw().count).toBe(0);
  expect(ui.navigate).toHaveBeenCalledOnce();
});

it("normal route rechecks auth and restores the same unassigned draft after blur without adopting another account", async () => {
  ui.session.mockResolvedValue({ identity: { userId: "A" } });
  renderRoute();
  await vi.waitFor(() => expect(renderRoute().type).toBe(CaptureContent));
  const first = renderRoute().props.draftStaging;
  ui.canGoBack.mockReturnValue(true);
  renderRoute().props.onCancel();
  expect(ui.back).toHaveBeenCalledOnce();
  expect(ui.navigate).not.toHaveBeenCalled();
  first.setEditorText("Account A draft");
  first.hide();
  ui.focusCleanup!();
  ui.focus = null;
  renderRoute();
  await vi.waitFor(() => expect(renderRoute().type).toBe(CaptureContent));
  expect(renderRoute().props.draftStaging).toBe(first);
  expect(first.getDraftSnapshot().editorText).toBe("Account A draft");
  const transition = await beginAccountTransition();
  ui.session.mockResolvedValue({ identity: { userId: "B" } });
  renderRoute();
  endAccountTransition(transition);
  await vi.waitFor(() => expect(renderRoute().type).toBe(CaptureContent));
  const second = renderRoute().props.draftStaging;
  expect(second).not.toBe(first);
  expect(second.getDraftSnapshot().editorText).toBe("");
  expect(second.getDraftSnapshot().items).toHaveLength(0);
});

it("opening a saved Job uses the existing route invocation without clearing the retained pre-submit draft", () => {
  const staging = createCaptureStaging(
    async () => [],
    () => true,
    { accountId: "A", tripPrior: null },
  );
  const open = vi.fn();
  const draw = () => {
    ui.cursor = 0;
    return CaptureContent({
      isCurrent: () => true,
      onCancel: ui.navigate,
      draftStaging: staging,
      onReopenJob: open,
    }).props as any;
  };
  draw();
  ui.cleanup = ui.effect?.() ?? null;
  staging.setEditorText("Keep original draft");
  draw().onActivity();
  draw().onOpenJob("saved-job");
  expect(open).toHaveBeenCalledWith("saved-job");
  expect(staging.getDraftSnapshot().editorText).toBe("Keep original draft");
  expect(ui.reopen).not.toHaveBeenCalled();
});

it("a normal Capture tab keeps a new Submit in live progress instead of opening history", async () => {
  ui.session.mockResolvedValue({ identity: { userId: "A" } });
  ui.setParams.mockImplementation(({ jobId }) => { ui.jobId = jobId; });
  renderRoute();
  await vi.waitFor(() => expect(renderRoute().type).toBe(CaptureContent));
  const route = renderRoute();
  expect(route.props.onReopenJob).toBeTypeOf("function");
  route.props.draftStaging.setEditorText("Original Submit from the normal tab");
  const routeSlots = ui.slots;
  ui.slots = [];
  const draw = () => {
    ui.cursor = 0;
    return CaptureContent(route.props).props;
  };
  const model = { allInputsAccepted: true, batch: { jobId: "new-job", context: {} }, inputs: [] };
  ui.submit.mockImplementation(async (_selected, publish) => {
    publish(model);
    return model;
  });
  draw();
  ui.cleanup = ui.effect?.() ?? null;
  draw().onSubmit();
  await vi.waitFor(() => expect(draw().content.props).toMatchObject({ model, historical: false }));
  expect(ui.setParams).not.toHaveBeenCalled();
  ui.slots = routeSlots;
  expect(renderRoute().key).toBe(route.key);
});

it("reviewer: a submitted Files roster is not restored as a new unsubmitted draft after Close", async () => {
  const owner = { accountId: "A", tripPrior: null };
  const staging = createCaptureStaging(
    async () => [
      {
        source: "files" as const,
        temporaryUri: "file://selected.pdf",
        name: "selected.pdf",
        typeHint: "application/pdf",
      },
    ],
    () => true,
    owner,
  );
  const draw = () => {
    ui.cursor = 0;
    return CaptureContent({
      isCurrent: () => true,
      onCancel: ui.navigate,
      draftStaging: staging,
      accountId: owner.accountId,
    }).props as any;
  };
  const model = {
    allInputsAccepted: true,
    batch: {
      jobId: "existing-owning-job",
      batchId: "existing-owning-job",
      accountId: "A",
      context: { tripPrior: null },
    },
    inputs: [],
    counts: { selected: 1, accepted: 1, failed: 0, pending: 0 },
    availableActions: { canAddMore: true, reacquireInputIds: [] },
  };
  ui.submit.mockImplementation(
    async (_items: unknown, progress: (m: unknown) => void) => {
      progress(model);
      return model;
    },
  );
  draw();
  ui.cleanup = ui.effect!() ?? null;
  draw().onFiles();
  await vi.waitFor(() => expect(draw().count).toBe(1));
  draw().onSubmit();
  await vi.waitFor(() => expect(draw().content?.props.model).toEqual(model));
  expect(ui.createSession).toHaveBeenCalledOnce();
  draw().onClose();
  ui.cleanup?.();
  ui.cleanup = null;
  expect(staging.resume(owner, () => true)).toBe(true);
  ui.slots = [];
  ui.pendingEffects.clear();
  draw();
  ui.cleanup = ui.effect!() ?? null;
  expect(draw().count).toBe(0);
});

it("retained C3 failed acknowledgement retries the same owning session, while cleanup cannot reoffer its roster as a fresh batch", async () => {
  const owner = { accountId: "A", tripPrior: null };
  const staging = createCaptureStaging(
    async () => [
      {
        source: "files" as const,
        temporaryUri: "file://one",
        name: "one.pdf",
        typeHint: "application/pdf",
      },
    ],
    () => true,
    owner,
  );
  const draw = () => {
    ui.cursor = 0;
    return CaptureContent({
      isCurrent: () => true,
      onCancel: ui.navigate,
      draftStaging: staging,
      accountId: owner.accountId,
    }).props as any;
  };
  ui.submit
    .mockRejectedValueOnce(new Error("SYNTHETIC_UNKNOWN_ACK"))
    .mockResolvedValueOnce({
      allInputsAccepted: true,
      batch: { jobId: "ack-job", accountId: "A", context: { tripPrior: null } },
    });
  draw();
  ui.cleanup = ui.effect!() ?? null;
  draw().onFiles();
  await vi.waitFor(() => expect(draw().count).toBe(1));
  draw().onSubmit();
  await vi.waitFor(() => expect(draw().content?.props.error).toBe(true));
  expect(staging.getSnapshot().items).toHaveLength(1);
  expect(draw().snapshot.items).toHaveLength(1);
  expect(draw().content.props.canRetry).toBe(true);
  draw().content.props.onRetry();
  await vi.waitFor(() => expect(ui.submit).toHaveBeenCalledTimes(2));
  await vi.waitFor(() => expect(draw().content?.props.busy).toBe(false));
  expect(ui.createSession).toHaveBeenCalledOnce();
  expect(ui.submit.mock.calls[1][0]).toEqual(ui.submit.mock.calls[0][0]);
  ui.cleanup!();
  ui.cleanup = null;
  expect(staging.resume(owner, () => true)).toBe(true);
  ui.slots = [];
  ui.pendingEffects.clear();
  draw();
  ui.cleanup = ui.effect!() ?? null;
  expect(draw().count).toBe(0);
  expect(ui.createSession).toHaveBeenCalledOnce();
});

it("authenticated Submit transforms the same sheet into one Job, and explicit New Import creates a separate owning session", async () => {
  const owner = { accountId: "A", tripPrior: null };
  const staging = createCaptureStaging(
    async () => [
      {
        source: "files" as const,
        temporaryUri: "file://selected",
        name: "input.pdf",
        typeHint: "application/pdf",
      },
    ],
    () => true,
    owner,
  );
  const draw = () => {
    ui.cursor = 0;
    return CaptureContent({
      isCurrent: () => true,
      onCancel: ui.navigate,
      draftStaging: staging,
      accountId: owner.accountId,
    });
  };
  const model = (id: string) => ({
    allInputsAccepted: true,
    batch: { jobId: id, batchId: id, accountId: "A", context: { tripPrior: null } },
    inputs: [],
    counts: { selected: 1, accepted: 1, failed: 0, pending: 0 },
    availableActions: { canAddMore: true, reacquireInputIds: [] },
  });
  ui.submit
    .mockImplementationOnce(async (_selected: any, progress: any) => {
      progress(model("one-job"));
      return model("one-job");
    })
    .mockImplementationOnce(async (_selected: any, progress: any) => {
      progress(model("two-job"));
      return model("two-job");
    });
  const first = draw();
  ui.cleanup = ui.effect!() ?? null;
  (draw().props as any).onFiles();
  await vi.waitFor(() => expect((draw().props as any).count).toBe(1));
  (draw().props as any).onSubmit();
  await vi.waitFor(() =>
    expect((draw().props as any).content?.props.model?.batch.jobId).toBe("one-job"),
  );
  expect(draw().type).toBe(first.type);
  expect((draw().props as any).content.type.name).toBe("CaptureProgress");
  await vi.waitFor(() => expect((draw().props as any).content.props.busy).toBe(false));
  (draw().props as any).content.props.onNewImport();
  expect((draw().props as any).content).toBeUndefined();
  (draw().props as any).onFiles();
  await vi.waitFor(() => expect((draw().props as any).count).toBe(1));
  (draw().props as any).onSubmit();
  await vi.waitFor(() =>
    expect((draw().props as any).content?.props.model?.batch.jobId).toBe("two-job"),
  );
  expect(ui.createSession).toHaveBeenCalledTimes(2);
  expect(draw().type).toBe(first.type);
  expect(ui.navigate).not.toHaveBeenCalled();
});
it("same-sheet Active Imports inspection preserves the unsubmitted composer draft", async () => {
  const staging = createCaptureStaging(
    async () => [],
    () => true,
    { accountId: "A", tripPrior: null },
  );
  const draw = () => {
    ui.cursor = 0;
    return CaptureContent({
      isCurrent: () => true,
      onCancel: ui.navigate,
      draftStaging: staging,
      accountId: "A",
    });
  };
  // A reopened history Job keeps the actual Progress mounted inside the history viewport.
  const progress = () => (draw().props as any).content?.props.children?.[0]?.props.children;
  const initial = draw();
  ui.cleanup = ui.effect!() ?? null;
  staging.setEditorText("Keep this original draft");
  (draw().props as any).onActivity();
  expect(draw().type).toBe(initial.type);
  ui.reopen.mockResolvedValue({
    batch: {
      jobId: "history-job",
      batchId: "history-job",
      accountId: "A",
      context: { tripPrior: null },
    },
  });
  (draw().props as any).content.props.onOpenJob("history-job");
  await vi.waitFor(() =>
    expect(progress()?.props.model?.batch.jobId).toBe("history-job"),
  );
  expect(staging.getDraftSnapshot().editorText).toBe("Keep this original draft");
  expect(progress().type.name).toBe("CaptureProgress");
  progress().props.onNewImport();
  expect((draw().props as any).snapshot.editorText).toBe("Keep this original draft");
  expect(ui.createSession).not.toHaveBeenCalled();
});
it("fresh Trip prior is revalidated before C3 handoff and frozen retry keeps its hint", async () => {
  const prior = "40000000-0000-4000-8000-000000000001",
    validate = vi.fn().mockResolvedValue(true);
  const staging = createCaptureStaging(
    async () => [
      {
        source: "files" as const,
        temporaryUri: "file://prior.pdf",
        name: "prior.pdf",
        typeHint: "application/pdf",
      },
    ],
    () => true,
    { accountId: "A", tripPrior: prior },
  );
  const draw = () => {
    ui.cursor = 0;
    return CaptureContent({
      isCurrent: () => true,
      onCancel: ui.navigate,
      draftStaging: staging,
      tripPrior: prior,
      validateTripPrior: validate,
    }).props as any;
  };
  draw();
  ui.cleanup = ui.effect!() ?? null;
  draw().onFiles();
  await vi.waitFor(() => expect(draw().count).toBe(1));
  ui.submit.mockRejectedValue(new Error("unknown acknowledgement"));
  draw().onSubmit();
  await vi.waitFor(() => expect(ui.submit).toHaveBeenCalledOnce());
  expect(validate).toHaveBeenCalledOnce();
  expect(ui.submit.mock.calls[0][2]).toBe(prior);
  await vi.waitFor(() => expect(draw().submitError).toBe(true));
  validate.mockResolvedValue(false);
  draw().onSubmit();
  await vi.waitFor(() => expect(ui.submit).toHaveBeenCalledTimes(2));
  expect(validate).toHaveBeenCalledOnce();
  expect(ui.submit.mock.calls[1][2]).toBe(prior);
});
it("denied fresh Trip prior keeps the unsubmitted draft and never creates a C3 session", async () => {
  const prior = "40000000-0000-4000-8000-000000000001";
  const staging = createCaptureStaging(
    async () => [
      {
        source: "files" as const,
        temporaryUri: "file://prior.pdf",
        name: "prior.pdf",
        typeHint: "application/pdf",
      },
    ],
    () => true,
    { accountId: "A", tripPrior: prior },
  );
  const draw = () => {
    ui.cursor = 0;
    return CaptureContent({
      isCurrent: () => true,
      onCancel: ui.navigate,
      draftStaging: staging,
      tripPrior: prior,
      validateTripPrior: async () => false,
    }).props as any;
  };
  draw();
  ui.cleanup = ui.effect!() ?? null;
  draw().onFiles();
  await vi.waitFor(() => expect(draw().count).toBe(1));
  draw().onSubmit();
  await vi.waitFor(() => expect(draw().errorMessage).toBeDefined());
  expect(ui.createSession).not.toHaveBeenCalled();
  expect(ui.submit).not.toHaveBeenCalled();
  expect(staging.getDraftSnapshot().items).toHaveLength(1);
});

vi.mock("@/features/capture/captureTripPrior", () => ({
  listCaptureTripPriors: (...args: unknown[]) => ui.targetsRead(...args),
  readCaptureTripPrior: (...args: unknown[]) => ui.priorRead(...args),
}));
it("My Trips Import reads the local target list before any remote refresh and revalidates selection", async () => {
  const trip = { id: "cached-trip", name: "Known trip" };
  ui.session.mockResolvedValue({ identity: { userId: "A" } });
  ui.targetsRead.mockImplementation(async (_scope, options) => {
    if (options?.refresh !== false) throw Error("Foreground discovery unavailable");
    return [trip];
  });
  ui.priorRead.mockResolvedValue(trip);
  renderRoute();
  await vi.waitFor(() => expect(renderRoute().type).toBe(CaptureContent));
  const { readTripTargets, validateTripPrior } = renderRoute().props;
  expect(await readTripTargets()).toEqual([trip]);
  expect(await validateTripPrior(trip.id)).toBe(true);
  expect(ui.targetsRead).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ accountId: "A" }),
    { refresh: false },
  );
  expect(ui.submit).not.toHaveBeenCalled();
});

it("the existing Capture host retains separate same-account explicit-Trip drafts and invalidates the previous focus lease", async () => {
  const a = "40000000-0000-4000-8000-000000000001",
    b = "40000000-0000-4000-8000-000000000002";
  ui.session.mockResolvedValue({ identity: { userId: "A" } });
  ui.priorRead.mockImplementation(async (id: string) => ({
    id,
    name: id === a ? "Trip A" : "Trip B",
  }));
  ui.tripId = a;
  renderRoute();
  ui.focusCleanup = ui.focus!() ?? null;
  await vi.waitFor(() => expect(renderRoute().type).toBe(CaptureContent));
  const first = renderRoute();
  expect(first.props.tripPrior).toBe(a);
  first.props.draftStaging.setEditorText("Draft A");
  ui.focusCleanup?.();
  ui.focusCleanup = null;
  expect(first.props.isCurrent()).toBe(false);
  ui.tripId = b;
  renderRoute();
  ui.focusCleanup = ui.focus!() ?? null;
  await vi.waitFor(() => expect(renderRoute().props.tripPrior).toBe(b));
  const second = renderRoute();
  expect(second.props.draftStaging.getDraftSnapshot().editorText).toBe("");
  second.props.draftStaging.setEditorText("Draft B");
  ui.focusCleanup?.();
  ui.focusCleanup = null;
  ui.tripId = a;
  renderRoute();
  ui.focusCleanup = ui.focus!() ?? null;
  await vi.waitFor(() => expect(renderRoute().props.tripPrior).toBe(a));
  expect(renderRoute().props.draftStaging.getDraftSnapshot().editorText).toBe("Draft A");
  expect(second.props.isCurrent()).toBe(false);
  expect(ui.submit).not.toHaveBeenCalled();
});

it("reviewer: changing explicit Trip prior while Capture remains focused must not have old cleanup erase the new route", async () => {
  const a = "40000000-0000-4000-8000-000000000001",
    b = "40000000-0000-4000-8000-000000000002";
  ui.session.mockResolvedValue({ identity: { userId: "A" } });
  ui.priorRead.mockImplementation(async (id: string) => ({ id, name: id }));
  ui.tripId = a;
  renderRoute();
  await vi.waitFor(() => expect(renderRoute().props.tripPrior).toBe(a));
  const old = renderRoute();
  old.props.draftStaging.setEditorText("Keep A");
  ui.setParams.mockImplementation((params) => {
    if (Object.hasOwn(params, "tripId")) ui.tripId = params.tripId;
    if (Object.hasOwn(params, "jobId")) ui.jobId = params.jobId;
  });
  ui.tripId = b;
  renderRoute();
  await vi.waitFor(() => expect(renderRoute().props.tripPrior).toBe(b));
  expect(ui.tripId).toBe(b);
  expect(old.props.isCurrent()).toBe(false);
  expect(renderRoute().props.draftStaging.getDraftSnapshot().editorText).toBe("");
  expect(ui.submit).not.toHaveBeenCalled();
});

it("explicit pre-submit target selection retains material/text and freezes the chosen prior for retries", async () => {
  const staging = createCaptureStaging(
    async () => [
      {
        source: "files",
        temporaryUri: "temp://one",
        name: "one.pdf",
        typeHint: "application/pdf",
      },
    ],
    () => true,
    { accountId: "A", tripPrior: null },
  );
  await staging.pick("files");
  staging.setEditorText("retain this text");
  const validate = vi.fn(async () => true);
  const render = () => {
    ui.cursor = 0;
    return CaptureContent({
      accountId: "A",
      draftStaging: staging,
      isCurrent: () => true,
      onCancel: ui.navigate,
      validateTripPrior: validate,
    }).props;
  };
  render();
  ui.cleanup = ui.effect!() ?? null;
  expect(await render().onTripTarget({ id: "B", name: "Trip B" }, () => true)).toBe(true);
  expect(render().tripName).toBe("Trip B");
  expect(staging.getDraftSnapshot().editorText).toBe("retain this text");
  expect(staging.getDraftSnapshot().items).toHaveLength(1);
  staging.setEditorText("");
  await render().onSubmit();
  expect(validate).toHaveBeenLastCalledWith("B");
  await vi.waitFor(() =>
    expect(ui.submit).toHaveBeenCalledWith(expect.any(Array), expect.any(Function), "B"),
  );
  expect(await render().onTripTarget(null, () => true)).toBe(false);
});
it("late selection from a closed target panel cannot change the draft", async () => {
  const staging = createCaptureStaging(
    async () => [],
    () => true,
    { accountId: "A", tripPrior: null },
  );
  let done!: (value: boolean) => void;
  let panelCurrent = true;
  const render = () => {
    ui.cursor = 0;
    return CaptureContent({
      accountId: "A",
      draftStaging: staging,
      isCurrent: () => true,
      onCancel: ui.navigate,
      validateTripPrior: () =>
        new Promise((resolve) => {
          done = resolve;
        }),
    }).props;
  };
  render();
  ui.cleanup = ui.effect!() ?? null;
  const selecting = render().onTripTarget(
    { id: "B", name: "Trip B" },
    () => panelCurrent,
  );
  panelCurrent = false;
  done(true);
  expect(await selecting).toBe(false);
  expect(staging.getDraftSnapshot().tripTarget).toBeUndefined();
});

it("clipboard-only draft cannot bypass disabled UI and enter file submission", async () => {
  const s = createCaptureStaging(
    async () => [],
    () => true,
    { accountId: "A", tripPrior: null },
  );
  s.stagePastedImages(
    [
      {
        source: "clipboard",
        representation: "item-provider",
        token: "one",
        uri: "file:///tmp/paste.png",
        byteSize: 4,
        mimeType: "image/png",
      },
    ],
    vi.fn(),
  );
  const render = () => {
    ui.cursor = 0;
    return CaptureContent({
      accountId: "A",
      draftStaging: s,
      isCurrent: () => true,
      onCancel: ui.navigate,
    }).props;
  };
  render();
  ui.cleanup = ui.effect!() ?? null;
  render().onSubmit();
  await Promise.resolve();
  expect(ui.createSession).not.toHaveBeenCalled();
  expect(ui.submit).not.toHaveBeenCalled();
  expect(s.getDraftSnapshot().items[0].source).toBe("clipboard");
});

it("popping the root overlay does not dispatch SET_PARAMS to a removed route", async () => {
  ui.session.mockResolvedValue({ identity: { userId: "A" } });
  const render = () => {
    ui.cursor = 0;
    return CaptureRoute({ overlay: true }).props.children;
  };
  render();
  await vi.waitFor(() => expect(render().type).toBe(CaptureContent));
  ui.focused = false;
  ui.setParams.mockClear();
  ui.focusCleanup?.();
  expect(ui.setParams).not.toHaveBeenCalled();
});

it("uses the shared returning sign-in prompt from an authorized My Trips import origin", async () => {
  ui.signedOut = true;
  ui.origin = "TRIPS";
  ui.originGeneration = String(getAccountGeneration());
  ui.importOriginRouteKey = "my-trips";
  const resumeSignIn = vi.fn();
  const render = () => {
    ui.cursor = 0;
    return CaptureRoute({ overlay: true, hosted: true, onReturningTripSignIn: resumeSignIn }).props.children;
  };
  render();
  await vi.waitFor(() => expect(render().type).toBe(TripSignInPrompt));
  const prompt = render();
  expect(prompt.props.message).toBe("You’ve signed in to Trip.XO on this device before. Sign in again to continue importing your plans.");
  prompt.props.onSignIn();
  expect(resumeSignIn).toHaveBeenCalledExactlyOnceWith(getAccountGeneration(), "my-trips");

  advanceAccountGeneration();
  prompt.props.onSignIn();
  expect(resumeSignIn).toHaveBeenCalledOnce();
});
