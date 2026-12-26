import { guestTripDraftInventory } from "@/data/auth/guestTripDraftInventory";
import { readLocalTripPrincipal } from "@/data/auth/localTripAccess";
import { readLocalSession, readCommittedLocalSession } from "@/data/auth/authRepository";
import { createElement, type ReactNode } from "react";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { migrations } from "@/data/db/migrations";
import { createTripPersonRepository } from "@/data/repositories/tripPersonRepository";
import { beforeEach, expect, it, vi } from "vitest";
import type { TripHomeWidget } from "@/features/trip/TripHomeWidgetHost";
import type { Trip } from "@/domain/trip/types";
import type { TripRepository } from "@/data/repositories/tripRepository";
import {
  advanceAccountGeneration,
  getAccountGeneration,
} from "@/data/auth/accountGeneration";
import { LocalTripWorkspace } from "./LocalTripWorkspace";
import { router } from "expo-router";
import { launchImageLibraryAsync } from "expo-image-picker";
import { readPersonalTripCoverSheet } from "./tripCoverSheet";
vi.mock("@/components/SheetRoutePanel", () => ({
  SheetRoutePanel: (panel: { title: string; action: unknown; children: ReactNode }) => {
    state.nodes.push({ hostedTripCreate: panel.action });
    return createElement("section", null, panel.children);
  },
}));
vi.mock("./TripCreatePickerFields", () => ({ TripCreatePickerFields: "trip-create-picker-fields" }));
const restore = vi.hoisted(() => ({
  observation: null as any,
  refresh: vi.fn(),
  listeners: new Set<(event: any) => void>(),
}));
vi.mock("@/data/sync/tripDownstreamCoordinator", () => ({
  readTripDiscoveryReadObservation: (scope: any) =>
    restore.observation?.scope.accountId === scope.accountId &&
    restore.observation?.scope.generation === scope.generation
      ? restore.observation
      : null,
  subscribeTripDiscoveryReadObservation: (listener: (event: any) => void) => {
    restore.listeners.add(listener);
    return () => restore.listeners.delete(listener);
  },
  refreshAccountTripReads: () => restore.refresh(),
}));
const guestCurrency = vi.hoisted(() => ({ readSetup: vi.fn() }));
vi.mock("@/data/repositories/guestTripCurrencyRepository", () => ({
  readGuestTripCurrencyRepository: async () => ({ readSetup: guestCurrency.readSetup }),
}));
vi.mock("@/data/auth/guestTripDraftInventory", async (original) => {
  const m = await original<typeof import("@/data/auth/guestTripDraftInventory")>();
  return {
    ...m,
    guestTripDraftInventory: m.createGuestTripDraftInventory(async () => {}),
  };
});
vi.mock("./CreateTripDestinations", () => ({
  CreateTripDestinations: (props: any) => {
    state.nodes.push({ destinations: props });
    return null;
  },
}));
vi.mock("./CreateTripV2Fields", () => ({
  CreateTripV2Fields: (props: any) => {
    state.nodes.push(
      { createFields: props },
      {
        accessibilityLabel: "createTripV2.name",
        value: props.name,
        onChangeText: props.onName,
      },
    );
    return props.destinationEntry;
  },
}));
vi.mock("./ManualItineraryContent", () => ({
  ManualItineraryContent: (props: any) => {
    state.nodes.push({ manualEntry: props });
    return null;
  },
}));
vi.mock("./MyTripsListSkeleton", () => ({
  MyTripsListSkeleton: () => createElement("div", { "data-my-trips-skeleton": true }),
}));
vi.mock("@/features/ledger/CurrencySettingsScreen", () => ({
  CurrencySettingsScreen: (props: any) => {
    state.nodes.push({ currencyScreen: props });
    return null;
  },
}));
vi.mock("./TripCalendarRangeField", () => ({
  TripCalendarRangeField: (props: any) => {
    state.nodes.push({ calendarRange: props });
    return null;
  },
  tripRangeLabel: () => "range",
}));
vi.mock("./P1PlanEditor", () => ({
  P1PlanEditor: (props: any) => {
    state.nodes.push({ planEditor: props });
    return null;
  },
}));
vi.mock("./P3StayEditor", () => ({
  P3StayEditor: (props: any) => {
    state.nodes.push({ stayEditor: props });
    return null;
  },
}));
vi.mock("./P4RentalEditor", () => ({
  P4RentalEditor: (props: any) => {
    state.nodes.push({ rentalEditor: props });
    return null;
  },
}));
vi.mock("./P5TransportEditor", () => ({
  P5TransportEditor: (props: any) => {
    state.nodes.push({ transportEditor: props });
    return null;
  },
}));
vi.mock("./useTripPreparationWidget", () => ({
  useTripPreparationWidget: (props: any) => {
    state.preparation = props;
    return props.tripId ? state.preparationWidget : null;
  },
}));
vi.mock("./TripMembersSheet", () => ({
  TripMembersSheet: (props: any) => {
    state.nodes.push({ membersSheet: props });
    return null;
  },
}));
vi.mock("@/features/people/ServerParentTripPeople", () => ({
  useServerParentTripPeople: (props: any) => {
    state.nodes.push({ serverParentPeople: props });
    return { onAddTraveler: props.setup ? state.serverParentAdd : undefined };
  },
}));

vi.mock("@/features/trip/TripHomeFrame", () => ({
  TripHomeFrame: (p: any) => {
    state.nodes.push({ frameWidgets: p.widgets ?? [], frame: p });
    if (p.canChooseCover && p.onChooseCover)
      state.nodes.push({ label: "myTrips.chooseCover", onPress: p.onChooseCover });
    if (p.onEdit) state.nodes.push({ label: "tripHome.edit", onPress: p.onEdit });
    if (p.onBack) state.nodes.push({ label: "dayFeed.myTrips", onPress: p.onBack });
    return createElement(
      "div",
      { "data-trip-home-frame": p.title },
      p.title,
      ...p.metadata,
      p.notice,
      p.modules,
    );
  },
}));
vi.mock("@/features/trip/TripHomeImportsWidget", () => ({ useTripHomeImportsWidget: () => null }));
vi.mock("@/features/trip/TripHomeMembersWidget", () => ({ useTripHomeMembersWidget: () => null }));
vi.mock("@/features/ledger/TripHomeFinanceWidget", () => ({
  useTripHomeFinanceWidget: () => state.finance,
}));
const { renderToStaticMarkup } = createRequire(import.meta.url)("react-dom/server") as {
  renderToStaticMarkup(node: ReactNode): string;
};
// Same scoped hook/SSR technique as render.test.ts. A changed React key unmounts
// the old content before mounting fresh hooks; keep the old cleanup/closures live
// so deferred repository completion exercises the real component save callback.
const state = vi.hoisted(() => ({
  serverParentAdd: vi.fn(async () => undefined),
  hooks: [] as unknown[],
  refs: [] as { current: unknown }[],
  cursor: 0,
  refCursor: 0,
  effects: [] as (() => void | (() => void))[],
  cleanups: [] as (() => void)[],
  nodes: [] as Record<string, any>[],
  mount: false,
  repo: vi.fn(),
  saveTraveler: vi.fn(),
  discovery: vi.fn(),
  realTripList: false,
  serial: 0,
  alert: vi.fn(),
  publish: vi.fn(),
  parentMetadataRead: vi.fn(),
  parentMetadataSave: vi.fn(),
  forceEffects: false,
  focused: true,
  blur: null as null | (() => void),
  hostedMetadata: false,
  hostedCover: false,
  routeView: "home",
  coverAboveHome: false,
  focusReturned: false,
  foreground: null as null | ((state: string) => void),
  finance: null as TripHomeWidget | null,
  preparation: null as any,
  preparationWidget: null as TripHomeWidget | null,
  personal: { selection: null as any, open: vi.fn(), select: vi.fn() },
}));
vi.mock("@/data/repositories/tripPersonCloudCreateRepository", async (original) => ({
  ...(await original<
    typeof import("@/data/repositories/tripPersonCloudCreateRepository")
  >()),
  saveAuthoredTripTraveler: state.saveTraveler,
}));
vi.mock("@/data/repositories/tripMetadataRepository", async (original) => ({
  ...(await original<typeof import("@/data/repositories/tripMetadataRepository")>()),
  readServerParentMetadataEditBase: state.parentMetadataRead,
  saveServerParentTripMetadata: state.parentMetadataSave,
}));
vi.mock("./useTripPersonalCover", () => ({ useTripPersonalCover: () => state.personal }));
vi.mock("./tripMetadataSheet", async (original) => ({
  ...(await original<typeof import("./tripMetadataSheet")>()),
  get hostedTripMetadataEnabled() { return state.hostedMetadata; },
}));
vi.mock("./tripCoverSheet", async original => ({
  ...(await original<typeof import("./tripCoverSheet")>()),
  get hostedTripCoverEnabled() { return state.hostedCover; },
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useSyncExternalStore: (_: unknown, snapshot: () => unknown) => snapshot(),
  useCallback: (callback: unknown) => callback,
  useEffect: (callback: () => void | (() => void)) => {
    if (state.mount || state.forceEffects) state.effects.push(callback);
  },
  useLayoutEffect: (callback: () => void | (() => void), deps?: readonly unknown[]) => {
    if (state.mount || deps === undefined) {
      const cleanup = callback();
      if (cleanup) state.cleanups.push(cleanup);
    }
  },
  useState: (initial: unknown) => {
    const i = state.cursor++,
      hooks = state.hooks;
    if (!(i in hooks)) hooks[i] = typeof initial === "function" ? initial() : initial;
    return [
      hooks[i],
      (next: unknown) => {
        hooks[i] = typeof next === "function" ? next(hooks[i]) : next;
      },
    ];
  },
  useRef: (initial: unknown) => (state.refs[state.refCursor++] ??= { current: initial }),
}));
vi.mock("expo-image-picker", () => ({ launchImageLibraryAsync: vi.fn() }));
vi.mock("@/data/files/tripPhotoFileStore", () => ({
  retainTripPhoto: vi.fn(),
  resolveRetainedTripPhoto: vi.fn(),
  discardRetainedTripPhoto: vi.fn(),
}));
vi.mock("react-native", () => ({
  useWindowDimensions: () => ({ width: 402, height: 874, fontScale: 1 }),
  KeyboardAvoidingView: (p: any) => createElement("div", null, p.children),
  Platform: { OS: "ios" },
  Pressable: (p: any) => {
    state.nodes.push(p);
    return createElement("button", { disabled: p.disabled }, p.children);
  },
  Alert: { alert: (...args: any[]) => state.alert(...args) },
  Modal: (p: any) => {
    if (p.visible) state.nodes.push({ modal: p });
    return p.visible ? createElement("div", null, p.children) : null;
  },
  ScrollView: (p: any) => createElement("div", null, p.children),
  View: (p: any) => createElement("div", p.accessibilityRole === "progressbar"
    ? { role: p.accessibilityRole, "aria-label": p.accessibilityLabel } : null, p.children),
  Text: (p: any) => createElement("span", null, p.children),
  StyleSheet: { create: (styles: unknown) => styles },
  AppState: {
    addEventListener: (_event: string, listener: (state: string) => void) => {
      state.foreground = listener;
      return { remove: vi.fn() };
    },
  },
}));
vi.mock("@/ui/controls", () => ({
  UiText: (p: any) => createElement("span", null, p.children),
  UiButton: (p: any) => {
    state.nodes.push(p);
    return createElement("button", { disabled: p.disabled }, p.label);
  },
  UiSection: (p: any) => createElement("section", null, p.title, p.children),
}));
vi.mock("@/ui/forms", () => ({
  UiTextInput: (p: any) => {
    state.nodes.push(p);
    return createElement("input", { value: p.value, readOnly: true });
  },
  UiFormRow: (p: any) => {
    state.nodes.push(p);
    return null;
  },
  UiDatePicker: (p: any) => {
    state.nodes.push(p);
    return null;
  },
  UiChoiceChip: () => null,
}));
vi.mock("@/ui/locale", () => ({
  t: (key: string, params?: Record<string, unknown>) =>
    params?.number ? `${key}:${params.number}` : key,
  formatUiDate: (date: Date) => date.toISOString().slice(0, 10),
  formatUiNumber: String,
}));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: () => "en" }));
vi.mock("@/ui/theme", () => ({
  useThemedStyles: () => ({}),
  useUiTheme: () => ({ textSecondary: "currentColor" }),
}));
vi.mock("@/components/AppIcon", () => ({ AppIcon: () => null }));
vi.mock("@/domain/localId", async (original) => ({
  ...(await original<typeof import("@/domain/localId")>()),
  createUuid: () =>
    `00000000-0000-4000-8000-${(++state.serial).toString(16).padStart(12, "0")}`,
}));
vi.mock("@/data/sync/ledgerOperationalSync", () => ({
  kickLedgerOperationalSync: vi.fn(),
}));
vi.mock("@/data/db/database", () => ({ readInitializedDatabase: vi.fn() }));
vi.mock("@/data/auth/authRepository", () => ({
  clearLocalSession: vi.fn(),
  writeLocalSession: vi.fn(),
  requireActiveUserId: vi.fn(),
  requireAdoptedUserId: vi.fn(async () => "10000000-0000-4000-8000-000000000001"),
  readLocalSession: vi.fn(),
  readCommittedLocalSession: vi.fn(),
}));
vi.mock("@/data/repositories/tripRepository", () => ({
  readLocalTripRepository: () => state.repo(),
}));
vi.mock("@/data/repositories/tripDiscoveryRepository", () => ({
  readLocalTripDiscoveryRepository: () => state.discovery(),
}));
vi.mock("@/data/repositories/tripDayFeedRepository", () => ({
  readTripDayFeed: vi.fn(),
}));
vi.mock("./MyTripsList", async (original) => {
  const actual = await original<typeof import("./MyTripsList")>();
  return {
    MyTripsList: (p: any) => {
      if (state.realTripList) return createElement(actual.MyTripsList, p);
      state.nodes.push({ tripList: p });
      return createElement(
        "div",
        null,
        p.trips.map((trip: Trip) => {
          const node = { label: trip.name, onPress: () => p.onOpen(trip.id) };
          state.nodes.push(node);
          return createElement("button", { key: trip.id }, trip.name);
        }),
        p.remoteTrips.map((trip: { id: string; name: string }) => {
          const node = { label: trip.name, onPress: () => p.onOpen(trip.id) };
          state.nodes.push(node);
          return createElement("button", { key: trip.id }, trip.name);
        }),
      );
    },
  };
});
vi.mock("./LocalTripPhotos", () => ({
  LocalTripPhotos: (p: { tripId: string; readOnly?: boolean; onOpenGallery?(): void }) => {
    state.nodes.push({ openTripGallery: p.onOpenGallery });
    return createElement("div", {
      "data-trip-photos": p.tripId,
      "data-read-only": p.readOnly,
    });
  },
}));
vi.mock("./TripCoverPicker", () => ({
  TripCoverPicker: (p: any) => {
    state.nodes.push({ coverPicker: p });
    return null;
  },
}));
vi.mock("./TripCoverVisual", () => ({ TripCoverVisual: () => null }));
vi.mock("./tripCovers", () => ({
  tripCoverSource: () => 1,
  builtInTripCoverSource: () => 1,
  tripCoverId: () => "coast",
}));

const trip = (id: string, name: string): Trip => ({
  id,
  selectedCoverAssetId: null,
  selectedCoverAssetIdRaw: null,
  name,
  destination: null,
  startDate: null,
  endDate: null,
  baseCurrency: null,
  ownerPersonId: null,
  serverId: null,
  syncStatus: "PENDING_CREATE",
  syncVersion: 0,
  createdAt: "2026-10-13T00:00:00Z",
  updatedAt: "2026-10-13T00:00:00Z",
  deletedAt: null,
});
const repository = (list: Trip[] = []): TripRepository => ({
  enrollUnsentStructuredTrips: vi.fn(async () => 0),
  listTrips: vi.fn(async () => list),
  getTrip: vi.fn(async (id) => list.find((t) => t.id === id) ?? null),
  readDeferredMetadataEditBase: vi.fn(),
  deferMetadataUpdate: vi.fn(),
  materializeDeferredMetadata: vi.fn(),
  readRetainedServerParentEditBase: vi.fn().mockResolvedValue(null),
  readMetadataEditBase: vi.fn(async () => ({ confirmed: null, pendingOperationIds: [] })),
  retainMetadataSnapshot: vi.fn(async () => {}),
  canUpdateMetadata: vi.fn(async () => true),
  updateMetadata: vi.fn(async () => {}),
  acceptMetadataUpdate: vi.fn(async () => {}),
  resumeMetadataUpdates: vi.fn(async () => {}),
  selectBuiltInCover: vi.fn(async () => {}),
  createTrip: vi.fn(async (input) => trip(input.tripId, input.name)),
  addItem: vi.fn(async (_tripId, input) => ({
    localStatus: "PENDING" as const,
    itemId: input.itemId,
    operationId: input.operationId,
  })),
  pendingItems: vi.fn(async () => []),
  acceptCreate: vi.fn(async (result) => trip(result.tripId, result.name)),
  resumeCreateTrips: vi.fn(async () => {}),
  initializeLocalLedger: vi.fn(async () => {}),
});
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};
const retainedTrip = vi.hoisted(() => ({ list: vi.fn(), read: vi.fn(), dismiss: vi.fn() }));
vi.mock("@/data/repositories/adoptedEditorDraftRepository", () => ({
  openAdoptedEditorDraftRepository: async () => ({
    listTripCreates: retainedTrip.list,
    readTripCreate: retainedTrip.read,
    dismiss: retainedTrip.dismiss,
  }),
}));
const flush = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve();
};
let key: string | null;
const props = {
  serverParentPeopleEnabled: false,
  homeSnapshotRead: true,
  tripId: null as string | null,
  mode: "LIST" as "LIST" | "CREATE",
  hostedCreate: undefined as Parameters<typeof LocalTripWorkspace>[0]["hostedCreate"],
  onOpen: vi.fn(),
  onCreate: vi.fn(),
  onMyTripsSignIn: vi.fn(),
  onOpenToday: vi.fn(),
  onKnownTrip: vi.fn(),
  onTripMetadataSaved: vi.fn(),
  onBackToTrips: vi.fn(),
  widgetsForHome: vi.fn(
    (_id: string, _lifecycle: string): readonly TripHomeWidget[] => [],
  ),
};
function render() {
  const element = LocalTripWorkspace(props);
  const next = String(element.key);
  state.mount = next !== key;
  if (state.mount) {
    state.cleanups.forEach((cleanup) => cleanup());
    state.cleanups = [];
    state.hooks = [];
    state.refs = [];
    key = next;
  }
  state.cursor = 0;
  state.refCursor = 0;
  state.nodes = [];
  const html = renderToStaticMarkup(element);
  for (const effect of state.effects.splice(0)) {
    const cleanup = effect();
    if (cleanup) state.cleanups.push(cleanup);
  }
  state.mount = false;
  return html;
}
const button = (label: string) => state.nodes.find((node) => node.label === label)!;
function input(label: string, value: string) {
  state.nodes.find((node) => node.accessibilityLabel === label)!.onChangeText(value);
}
beforeEach(() => {
  retainedTrip.list.mockReset().mockResolvedValue([]);
  retainedTrip.read.mockReset();
  retainedTrip.dismiss.mockReset().mockResolvedValue(undefined);
  restore.observation = null;
  restore.refresh.mockReset().mockResolvedValue(undefined);
  restore.listeners.clear();
  state.preparationWidget = null;
  guestCurrency.readSetup.mockReset().mockResolvedValue(null);
  vi.mocked(readLocalTripPrincipal)
    .mockReset()
    .mockResolvedValue({ kind: "ACCOUNT", accountId: "10000000-0000-4000-8000-000000000001" });
  vi.unstubAllEnvs();
  vi.mocked(readLocalSession).mockReset();
  vi.mocked(readCommittedLocalSession)
    .mockReset()
    .mockImplementation(
      async () =>
        (await readLocalSession()) ??
        ({
          identity: {
            userId: "10000000-0000-4000-8000-000000000001",
            displayName: "Account",
          },
        } as never),
    );
  state.cleanups.forEach((cleanup) => cleanup());
  state.cleanups = [];
  state.effects = [];
  state.hooks = [];
  state.refs = [];
  key = null;
  state.publish.mockReset();
  state.parentMetadataRead.mockReset();
  state.parentMetadataSave.mockReset().mockResolvedValue(undefined);
  state.alert.mockReset();
  state.forceEffects = false;
  state.focused = true;
  state.blur = null;
  state.hostedMetadata = false;
  state.hostedCover = false;
  state.routeView = "home";
  state.coverAboveHome = false;
  state.focusReturned = false;
  state.repo.mockReset();
  state.saveTraveler.mockReset();
  state.realTripList = false;
  state.discovery.mockReset();
  state.discovery.mockResolvedValue({
    readMerged: async () => ({ cachedAt: null, trips: [] }),
    readRevokedTripIds: async () => new Set(),
  });
  state.finance = null;
  state.personal.selection = null;
  state.personal.open.mockReset().mockResolvedValue(false);
  state.personal.select.mockReset().mockResolvedValue(undefined);
  props.homeSnapshotRead = true;
  props.widgetsForHome.mockReset();
  props.widgetsForHome.mockReturnValue([]);
  props.tripId = null;
  props.mode = "LIST";
  props.hostedCreate = undefined;
  props.serverParentPeopleEnabled = false;
  props.onOpen.mockReset();
  props.onKnownTrip.mockClear();
  props.onTripMetadataSaved.mockReset();
  props.onBackToTrips.mockClear();
  props.onMyTripsSignIn.mockClear();
  advanceAccountGeneration();
});


it("fences a deferred A save before mutation, clears stale account UI, and lets B save", async () => {
  const a = repository([trip("a-old", "Account A old trip")]),
    b = repository();
  state.repo.mockResolvedValue(a);
  render();
  await flush();
  expect(render()).toContain("Account A old trip");
  props.mode = "CREATE";
  render();
  await flush();
  render();
  input("createTripV2.name", "A private draft");
  render();
  const old = deferred<TripRepository>();
  state.repo.mockImplementationOnce(() => old.promise);
  button("createTripV2.create").onPress();
  render();
  expect(button("createTripV2.create").disabled).toBe(true);
  const oldKey = key;
  advanceAccountGeneration();
  state.repo.mockResolvedValue(b);
  const immediate = render();
  expect(key).not.toBe(oldKey);
  expect(immediate).not.toContain("Account A old trip");
  expect(immediate).not.toContain("A private draft");
  await flush();
  render();
  input("createTripV2.name", "B own draft");
  render();
  const bSave = deferred<TripRepository>();
  state.repo.mockImplementationOnce(() => bSave.promise);
  button("createTripV2.create").onPress();
  render();
  old.resolve(b);
  await flush();
  render();
  expect(b.createTrip).not.toHaveBeenCalled();
  expect(button("createTripV2.create").disabled).toBe(true);
  bSave.resolve(b);
  await flush();
  render();
  expect(b.createTrip).toHaveBeenCalledOnce();
  expect(b.createTrip).toHaveBeenCalledWith(
    expect.objectContaining({ name: "B own draft" }),
  );
  expect(button("createTripV2.create").disabled).toBe(false);
  expect(props.onOpen).toHaveBeenCalledOnce();
});

it("remounts when navigation leaves a trip and rejects a late typed Stay save", async () => {
  const repo = repository([trip("local-a", "Local pending trip")]);
  state.repo.mockResolvedValue(repo);
  props.tripId = "local-a";
  render();
  await flush();
  expect(render()).toContain("Local pending trip");
  props.onBackToTrips();
  expect(props.onBackToTrips).toHaveBeenCalledOnce();
  state.forceEffects = true;
  render();
  state.forceEffects = false;
  state.publish.mock.calls
    .find((call) => call[0]?.tripId === "local-a")![0]
    .itinerary(null);
  render();
  const stayEditor = state.nodes.find((node) => node.manualEntry)?.manualEntry;
  expect(stayEditor).toMatchObject({ tripId: "local-a" });
  const generation = getAccountGeneration(),
    oldKey = key;
  props.tripId = null;
  render();
  expect(getAccountGeneration()).toBe(generation);
  expect(key).not.toBe(oldKey);
  stayEditor.onSaved("old-stay");
  await flush();
  render();
  expect(repo.addItem).not.toHaveBeenCalled();
  expect(button("Local pending trip")).toBeDefined();
  button("Local pending trip").onPress();
  expect(props.onOpen).toHaveBeenCalledWith("local-a");
});

it("shows an accepted local Trip without calling its creation pending", async () => {
  const accepted = {
    ...trip("accepted-local", "Accepted Trip"),
    syncStatus: "SYNCED" as const,
  };
  state.repo.mockResolvedValue(repository([accepted]));
  props.tripId = accepted.id;
  render();
  await flush();
  const html = render();
  expect(html).not.toContain("tripCreate.acceptedTrip");
  expect(html).not.toContain("tripCreate.pendingItems");
  expect(html).not.toContain("tripCreate.pendingTrip");
});

it("opens a cached remote-only summary without local write controls and clears it on account switch", async () => {
  const local = trip("local-a", "Local pending Trip");
  const remote = {
    id: "remote-b",
    name: "Cached shared Trip",
    destination: "Wellington",
    startDate: "invalid-date",
    endDate: null,
    createdAt: null,
    localStatus: null,
    selectedCoverAssetId: null,
    remoteListed: true,
  };
  state.repo.mockResolvedValue(repository([local]));
  state.discovery.mockResolvedValue({
    readMerged: async () => ({ cachedAt: "2026-10-13T00:00:00Z", trips: [remote] }),
  });
  render();
  await flush();
  expect(render()).toContain("Local pending Trip");
  expect(render()).toContain("Cached shared Trip");
  button("Cached shared Trip").onPress();
  expect(props.onOpen).toHaveBeenCalledWith("remote-b");
  props.tripId = "remote-b";
  render();
  await flush();
  const summary = render();
  expect(summary).toContain("Cached shared Trip");
  expect(summary).toContain("tripHome.metadataEditUnavailable");
  expect(summary).not.toContain("data-trip-photos");
  expect(summary).not.toContain("tripCreate.addItem");
  expect(summary).not.toContain("myTrips.chooseCover");
  expect(props.onKnownTrip).toHaveBeenLastCalledWith("CACHED");
  advanceAccountGeneration();
  state.repo.mockResolvedValue(repository());
  state.discovery.mockResolvedValue({
    readMerged: async () => ({ cachedAt: null, trips: [] }),
  });
  expect(render()).not.toContain("Cached shared Trip");
});

it("scopes the shared People authoring reader to the selected remote Trip", async () => {
  const remote = {
    id: "remote-people",
    name: "Remote People",
    destination: null,
    startDate: null,
    endDate: null,
    createdAt: null,
    localStatus: null,
    selectedCoverAssetId: null,
    remoteListed: true,
  };
  state.repo.mockResolvedValue(repository());
  state.discovery.mockResolvedValue({
    readMerged: async () => ({ cachedAt: null, trips: [remote] }),
  });
  props.tripId = remote.id;
  props.serverParentPeopleEnabled = true;
  render();
  await flush();
  render();
  const adapter = state.nodes.find((node) => node.serverParentPeople)!.serverParentPeople;
  expect(adapter.tripId).toBe(remote.id);
  expect(adapter.generation).toBe(getAccountGeneration());
  expect(adapter.setup).toBeNull();
  props.serverParentPeopleEnabled = false;
  render();
  expect(state.nodes.find((node) => node.serverParentPeople)?.serverParentPeople.setup).toBeNull();
});

it("scopes authorized Photos to the currently selected Trip", async () => {
  state.personal.selection = { raw: "coast" };
  state.repo.mockResolvedValue(
    repository([trip("local-a", "Local A"), trip("local-b", "Local B")]),
  );
  props.tripId = "local-a";
  render();
  await flush();
  expect(render()).toContain('data-trip-photos="local-a"');
  props.tripId = "local-b";
  render();
  await flush();
  const next = render();
  expect(next).toContain('data-trip-photos="local-b"');
  expect(next).not.toContain('data-trip-photos="local-a"');
});

it("opens exact Trip Documents and uses the same authority for More Settings as the Hero", async () => {
  const repo = repository([trip("local-a", "Local A")]);
  state.repo.mockResolvedValue(repo);
  props.tripId = "local-a";
  render();
  await flush();
  render();
  vi.mocked(router.push).mockClear();
  button("importDocuments.trip").onPress();
  expect(router.push).toHaveBeenCalledExactlyOnceWith({
    pathname: "/documents",
    params: { tripId: "local-a", scope: "TRIP", fromTripHome: "1" },
  });
  expect(button("tripHome.settings").onPress).toBe(button("tripHome.edit").onPress);
  const staleOpen = button("importDocuments.trip").onPress;
  advanceAccountGeneration();
  staleOpen();
  expect(router.push).toHaveBeenCalledTimes(1);
});

it("withholds account Documents and Photos from Guest but retains local Trip Settings", async () => {
  vi.mocked(readLocalTripPrincipal).mockResolvedValue({
    kind: "GUEST",
    localId: "guest-local",
  });
  state.personal.selection = { raw: "coast" };
  state.repo.mockResolvedValue(repository([trip("local-a", "Local A")]));
  props.tripId = "local-a";
  render();
  await flush();
  expect(render()).not.toContain("data-trip-photos");
  expect(button("importDocuments.trip")).toBeUndefined();
  expect(button("tripHome.settings").onPress).toBe(button("tripHome.edit").onPress);
});

it("opens a remote member chooser only through the independent owning capability", async () => {
  const repo = repository();
  state.repo.mockResolvedValue(repo);
  state.discovery.mockResolvedValue({
    readMerged: async () => ({
      cachedAt: null,
      trips: [
        {
          id: "remote-b",
          name: "Shared Trip",
          destination: null,
          startDate: null,
          endDate: null,
          createdAt: null,
          localStatus: null,
          remoteListed: true,
          selectedCoverAssetId: null,
        },
      ],
    }),
  });
  state.personal.selection = { raw: "coast" };
  state.personal.open.mockResolvedValue(true);
  props.tripId = "remote-b";
  render();
  await flush();
  render();
  const frame = state.nodes.find((node) => node.frame)!.frame;
  expect(frame.canChooseCover).toBe(true);
  expect(frame.onEdit).toBeUndefined();
  expect(repo.canUpdateMetadata).not.toHaveBeenCalled();
  await button("myTrips.chooseCover").onPress();
  render();
  const picker = state.nodes.find((node) => node.coverPicker)!.coverPicker;
  expect(picker.presentation).toBe("standalone");
  await picker.onSelect(null);
  expect(state.personal.select).toHaveBeenCalledExactlyOnceWith(null);
  expect(repo.createTrip).not.toHaveBeenCalled();
  expect(repo.updateMetadata).not.toHaveBeenCalled();
  expect(repo.selectBuiltInCover).not.toHaveBeenCalled();
});

it("waits for the complete Past widget set before seeding the first presentation", async () => {
  state.repo.mockResolvedValue(
    repository([
      { ...trip("past", "Past"), startDate: "2026-01-01", endDate: "2026-01-02" },
    ]),
  );
  props.tripId = "past";
  props.widgetsForHome.mockReturnValue([
    { id: "journey-snapshot", title: "Snapshot", content: null },
  ]);
  state.finance = { id: "ledger-finance", title: "Spending", content: null };
  props.homeSnapshotRead = false;
  render();
  await flush();
  render();
  expect(state.nodes.find(node => node.frameWidgets)?.frameWidgets.map((page: TripHomeWidget) => page.id))
    .toEqual([]);
  props.homeSnapshotRead = true;
  state.preparation.onSetup(null);
  render();
  expect(
    state.nodes
      .find((node) => node.frameWidgets)
      ?.frameWidgets.map((page: TripHomeWidget) => page.id),
  ).toEqual(["journey-snapshot", "ledger-finance"]);
  state.finance = null;
  state.personal.selection = null;
  state.personal.open.mockReset().mockResolvedValue(false);
  state.personal.select.mockReset().mockResolvedValue(undefined);
  render();
  expect(
    state.nodes
      .find((node) => node.frameWidgets)
      ?.frameWidgets.map((page: TripHomeWidget) => page.id),
  ).toEqual(["journey-snapshot"]);
});

it("unknown and Upcoming lifecycles do not invent a Past Snapshot or empty Finance page", async () => {
  state.repo.mockResolvedValue(
    repository([
      { ...trip("future", "Future"), startDate: "9999-01-01", endDate: "9999-01-02" },
      trip("undated", "Undated"),
    ]),
  );
  props.widgetsForHome.mockImplementation((_id: string, lifecycle: string) =>
    lifecycle === "Past"
      ? [{ id: "journey-snapshot", title: "Snapshot", content: null }]
      : [],
  );
  for (const id of ["future", "undated"]) {
    props.tripId = id;
    render();
    await flush();
    render();
    expect(state.nodes.find((node) => node.frameWidgets)?.frameWidgets).toEqual([]);
  }
  expect(props.widgetsForHome).toHaveBeenLastCalledWith("undated", "Undated", null);
});

it("the mounted local Quick Add opens the shared chooser with explicit Day context", async () => {
  const repo = repository([trip("local-a", "Local A")]);
  state.repo.mockResolvedValue(repo);
  props.tripId = "local-a";
  render();
  await flush();
  state.forceEffects = true;
  render();
  state.forceEffects = false;
  const actions = state.publish.mock.calls.find(
    (call) => call[0]?.tripId === "local-a",
  )![0];
  expect(actions.photos).toBeUndefined();
  actions.itinerary("2027-01-02");
  render();
  const editor = state.nodes.find((node) => node.manualEntry)?.manualEntry;
  expect(editor).toMatchObject({ tripId: "local-a", initialDate: "2027-01-02" });
  editor.onSaved("item-a");
  expect(render()).toContain("actionIsland.savedLocally");
  expect(repo.addItem).not.toHaveBeenCalled();
});

it("opens the shared chooser from local Quick Add with the same Day context", async () => {
  const repo = repository([trip("local-a", "Local A")]);
  state.repo.mockResolvedValue(repo);
  props.tripId = "local-a";
  render();
  await flush();
  state.forceEffects = true;
  render();
  state.forceEffects = false;
  const actions = state.publish.mock.calls.find(
    (call) => call[0]?.tripId === "local-a",
  )![0];
  actions.itinerary("2027-01-02");
  render();
  const stayEditor = state.nodes.find((node) => node.manualEntry)?.manualEntry;
  expect(stayEditor).toMatchObject({ tripId: "local-a", initialDate: "2027-01-02" });
  stayEditor.onSaved("stay-a");
  expect(render()).toContain("actionIsland.savedLocally");
  expect(repo.addItem).not.toHaveBeenCalled();
});

it("opens the shared chooser and refreshes the same Trip", async () => {
  const repo = repository([trip("local-a", "Local A")]);
  state.repo.mockResolvedValue(repo);
  props.tripId = "local-a";
  render();
  await flush();
  state.forceEffects = true;
  render();
  state.forceEffects = false;
  const actions = state.publish.mock.calls.find(
    (call) => call[0]?.tripId === "local-a",
  )![0];
  actions.itinerary("2027-01-02");
  render();
  const rental = state.nodes.find((entry) => entry.manualEntry)?.manualEntry;
  expect(rental).toMatchObject({ tripId: "local-a", initialDate: "2027-01-02" });
  rental.onSaved("rental-a");
  expect(render()).toContain("actionIsland.savedLocally");
  expect(repo.addItem).not.toHaveBeenCalled();
});

it("opens the shared chooser with the same Day context", async () => {
  const repo = repository([trip("local-a", "Local A")]);
  state.repo.mockResolvedValue(repo);
  props.tripId = "local-a";
  render();
  await flush();
  state.forceEffects = true;
  render();
  state.forceEffects = false;
  const actions = state.publish.mock.calls.find(
    (call) => call[0]?.tripId === "local-a",
  )![0];
  actions.itinerary("2027-01-02");
  render();
  const transport = state.nodes.find((entry) => entry.manualEntry)?.manualEntry;
  expect(transport).toMatchObject({ tripId: "local-a", initialDate: "2027-01-02" });
  transport.onSaved("transport-a");
  expect(render()).toContain("actionIsland.savedLocally");
  expect(repo.addItem).not.toHaveBeenCalled();
});

it("non-Creator Home opens the independent preference Gallery without metadata authority", async () => {
  const repo = repository([trip("local-a", "Local A")]);
  vi.mocked(repo.canUpdateMetadata).mockResolvedValue(false);
  state.personal.selection = { raw: "coast" };
  state.personal.open.mockResolvedValue(true);
  state.repo.mockResolvedValue(repo);
  props.tripId = "local-a";
  render();
  await flush();
  render();
  expect(state.nodes.some((node) => node.label === "tripHome.edit")).toBe(false);
  expect(button("tripHome.settings")).toBeUndefined();
  expect(button("importDocuments.trip")).toBeDefined();
  expect(state.nodes.find((node) => node.frame)!.frame.rawCoverSelection).toBe("coast");
  state.forceEffects = true;
  render();
  state.forceEffects = false;
  expect(
    state.publish.mock.calls.find(([actions]) => actions?.tripId === "local-a")?.[0]
      .editTrip,
  ).toBeUndefined();
  await button("myTrips.chooseCover").onPress();
  render();
  const picker = state.nodes.find((node) => node.coverPicker)!.coverPicker;
  expect(picker.presentation).toBe("standalone");
  await picker.onSelect("city");
  expect(state.personal.select).toHaveBeenCalledWith("city");
  expect(repo.selectBuiltInCover).not.toHaveBeenCalled();
  expect(repo.updateMetadata).not.toHaveBeenCalled();
  picker.onClose();
  render();
  expect(state.nodes.some((node) => node.coverPicker)).toBe(false);
});

it("keeps pending cover admission and late Photos completion on the original Home", async () => {
  state.hostedCover = true;
  vi.mocked(router.push).mockClear();
  state.repo.mockResolvedValue(repository([trip("local-a", "Local A")]));
  state.personal.selection = { raw: "coast" };
  const read = deferred<boolean>();
  state.personal.open.mockReturnValueOnce(read.promise).mockResolvedValue(true);
  props.tripId = "local-a";
  render();
  await flush();
  render();
  const refused = button("myTrips.chooseCover").onPress();
  state.routeView = "day";
  read.resolve(true);
  await refused;
  expect(router.push).not.toHaveBeenCalled();

  state.routeView = "home";
  render();
  await button("myTrips.chooseCover").onPress();
  const invocation = vi.mocked(router.push).mock.lastCall?.[0];
  expect(invocation).toMatchObject({ pathname: "/trip-cover-picker" });
  const id = typeof invocation === "object" ? invocation.params?.invocation as string : undefined;
  state.coverAboveHome = true;
  const cover = readPersonalTripCoverSheet(id);
  expect(cover).toMatchObject({ trip: { id: "local-a" }, selectedRaw: "coast" });
  const photo = deferred<Awaited<ReturnType<typeof launchImageLibraryAsync>>>();
  vi.mocked(launchImageLibraryAsync).mockReturnValueOnce(photo.promise);
  const processing = vi.fn();
  const result = cover!.onChoosePhoto!(processing);
  await flush();
  expect(launchImageLibraryAsync).toHaveBeenCalled();
  state.routeView = "day";
  photo.resolve({ canceled: false, assets: [{ uri: "file://late.jpg", width: 10, height: 10 }] });
  await expect(result).resolves.toBe(false);
  expect(processing).not.toHaveBeenCalled();
  expect(state.personal.select).not.toHaveBeenCalled();
});

it("normal Home Hero action opens the same Editor and saves through the owning metadata repository", async () => {
  const current = trip("local-a", "Original"),
    repo = repository([current]);
  state.repo.mockResolvedValue(repo);
  props.tripId = current.id;
  render();
  await flush();
  state.forceEffects = true;
  render();
  state.forceEffects = false;
  const action = state.publish.mock.calls.find(
    (call) => call[0]?.tripId === current.id,
  )![0];
  action.editTrip();
  render();
  input("tripCreate.name", "Updated");
  render();
  const commit = button("ui.save").onPress;
  commit();
  commit();
  await flush();
  const html = render();
  expect(html).toContain("Updated");
  expect(state.nodes.some((node) => node.coverPicker)).toBe(false);
  expect(repo.updateMetadata).toHaveBeenCalledOnce();
  expect(repo.updateMetadata).toHaveBeenCalledWith(
    expect.objectContaining({
      tripId: current.id,
      before: { name: current.name, destination: null, startDate: null, endDate: null },
      after: { name: "Updated", destination: null, startDate: null, endDate: null },
    }),
    undefined,
    undefined,
  );
  expect(repo.getTrip).toHaveBeenCalledWith(current.id);
});

it("an unfocused retained Workspace cannot publish actions over another Trip", async () => {
  props.tripId = "trip-a";
  state.repo.mockResolvedValue(repository([trip("trip-a", "Trip A")]));
  render();
  await flush();
  render();
  state.publish.mockClear();
  state.focused = false;
  state.forceEffects = true;
  render();
  expect(state.publish).not.toHaveBeenCalled();
  state.focused = true;
  render();
  expect(state.publish.mock.calls.some(([actions]) => actions?.tripId === "trip-a")).toBe(
    true,
  );
});

it("Create is one native sheet, Cancel writes nothing, and immediate double tap saves one undated Trip", async () => {
  const repo = repository();
  state.repo.mockResolvedValue(repo);
  props.mode = "CREATE";
  render();
  await flush();
  render();
  expect(
    state.nodes.filter((node) => node.modal).map((node) => node.modal.presentationStyle),
  ).toEqual(["pageSheet"]);
  expect(
    state.nodes.some((node) => node.accessibilityLabel === "tripCreate.baseCurrency"),
  ).toBe(false);
  button("common.cancel").onPress();
  expect(props.onBackToTrips).toHaveBeenCalledOnce();
  expect(repo.createTrip).not.toHaveBeenCalled();
  input("createTripV2.name", "Name only");
  render();
  const pending = deferred<Trip>();
  vi.mocked(repo.createTrip).mockImplementationOnce(() => pending.promise);
  const create = button("createTripV2.create");
  create.onPress();
  create.onPress();
  await flush();
  expect(repo.createTrip).toHaveBeenCalledTimes(1);
  const payload = vi.mocked(repo.createTrip).mock.calls[0][0];
  expect(payload).toMatchObject({ name: "Name only", startDate: null, endDate: null });
  expect(payload).not.toHaveProperty("travelers");
  expect(payload).not.toHaveProperty("currency");
  expect(payload).not.toHaveProperty("cover");
  button("common.cancel").onPress();
  expect(props.onBackToTrips).toHaveBeenCalledTimes(1);
  pending.resolve(trip(payload.tripId, payload.name));
  await flush();
  expect(props.onOpen).toHaveBeenCalledExactlyOnceWith(payload.tripId);
});

it("sends seven slots with three nonblank names through the real atomic Trip Repository and reads four distinct Persons", async () => {
  const sql = new DatabaseSync(":memory:");
  try {
    for (const migration of migrations) sql.exec(migration.sql);
    const database = {
      async getFirstAsync<T>(query: string, ...args: unknown[]) {
        return (sql.prepare(query).get(...(args as never[])) ?? null) as T | null;
      },
      async getAllAsync<T>(query: string, ...args: unknown[]) {
        return sql.prepare(query).all(...(args as never[])) as T[];
      },
      async runAsync(query: string, ...args: unknown[]) {
        return sql.prepare(query).run(...(args as never[])) as never;
      },
      async withTransactionAsync(work: () => Promise<void>) {
        sql.exec("BEGIN");
        try {
          await work();
          sql.exec("COMMIT");
        } catch (error) {
          sql.exec("ROLLBACK");
          throw error;
        }
      },
    };
    const { createTripRepository } = await vi.importActual<
      typeof import("@/data/repositories/tripRepository")
    >("@/data/repositories/tripRepository");
    const account = randomUUID();
    const identity = async () => account;
    const repo = createTripRepository(
      database,
      identity,
      { captureContext: vi.fn(), enqueue: vi.fn(), pending: vi.fn() },
      () => "2026-10-17T09:00:00Z",
      async () => "Account creator",
    );
    const create = vi.spyOn(repo, "createTrip");
    state.repo.mockResolvedValue(repo);
    props.mode = "CREATE";
    render();
    await vi.waitFor(() => expect(props.onKnownTrip).toHaveBeenCalledWith("NONE"));
    render();
    input("createTripV2.name", "Local Travelers");
    const slots = Array.from({ length: 7 }, (_, index) => ({
      personId: randomUUID(),
      operationId: randomUUID(),
      displayName:
        index === 0 ? " Tina " : index === 2 ? "同行者" : index === 6 ? "Tina" : "",
    }));
    state.nodes.find((node) => node.createFields)!.createFields.onTravelers(slots);
    render();
    props.onOpen.mockImplementationOnce(() => {
      throw new Error("navigation");
    });
    button("createTripV2.create").onPress();
    await vi.waitFor(() => expect(props.onOpen).toHaveBeenCalledOnce());
    const payload = create.mock.calls[0][0];
    expect(payload.travelers?.map((slot) => slot.displayName)).toEqual([
      "Tina",
      "同行者",
      "Tina",
    ]);
    const people = await createTripPersonRepository(database, identity).listTripPersons(
      payload.tripId,
    );
    expect(people).toHaveLength(4);
    expect(people.filter((person) => person.localState === "LOCAL_PENDING")).toHaveLength(
      3,
    );
    expect(
      people.filter((person) => person.displayName === "Account creator"),
    ).toHaveLength(1);
    render();
    button("createTripV2.create").onPress();
    await vi.waitFor(() => expect(props.onOpen).toHaveBeenCalledTimes(2));
    expect(create.mock.calls[1][0]).toEqual(payload);
    expect(
      await createTripPersonRepository(database, identity).listTripPersons(
        payload.tripId,
      ),
    ).toEqual(people);
    const proof = JSON.parse(
      String(
        sql
          .prepare("SELECT payload_json p FROM sync_operations WHERE id=?")
          .get(payload.operationId)?.p,
      ),
    );
    expect(proof).not.toHaveProperty("travelers");
  } finally {
    sql.close();
  }
});

it("preserves additional names and stable intent IDs on retry without a count stepper", async () => {
  const repo = repository();
  vi.mocked(repo.createTrip).mockRejectedValueOnce(new Error("disk"));
  state.repo.mockResolvedValue(repo);
  props.mode = "CREATE";
  render();
  await flush();
  render();
  input("createTripV2.name", "Retry trip");
  state.nodes
    .find((node) => node.createFields)!
    .createFields.onTravelers([
      { personId: randomUUID(), operationId: randomUUID(), displayName: "Last traveler" },
    ]);
  render();
  button("createTripV2.create").onPress();
  await flush();
  render();
  const first = vi.mocked(repo.createTrip).mock.calls[0][0];
  expect(first.travelers?.[0].displayName).toBe("Last traveler");
  button("createTripV2.create").onPress();
  await flush();
  expect(vi.mocked(repo.createTrip).mock.calls[1][0]).toEqual(first);
});

it("maps You nickname only to the lawful creator display field", async () => {
  const repo = repository();
  state.repo.mockResolvedValue(repo);
  props.mode = "CREATE";
  render();
  await flush();
  render();
  input("createTripV2.name", "Name only");
  state.nodes.find((node) => node.createFields)!.createFields.onSelfNickname("Trip AKA");
  render();
  button("createTripV2.create").onPress();
  await flush();
  expect(repo.createTrip).toHaveBeenCalledWith(
    expect.objectContaining({ creatorDisplayName: "Trip AKA" }),
  );
  expect(vi.mocked(repo.createTrip).mock.calls[0][0].travelers).toBeUndefined();
});

it("clears private Traveler names and allocates new intent after account generation changes", async () => {
  const a = repository(),
    b = repository();
  vi.mocked(a.createTrip).mockRejectedValueOnce(new Error("disk"));
  state.repo.mockResolvedValue(a);
  props.mode = "CREATE";
  render();
  await flush();
  render();
  input("createTripV2.name", "A trip");
  const oldPerson = {
    personId: randomUUID(),
    operationId: randomUUID(),
    displayName: "A private name",
  };
  state.nodes.find((node) => node.createFields)!.createFields.onTravelers([oldPerson]);
  render();
  button("createTripV2.create").onPress();
  await flush();
  const old = vi.mocked(a.createTrip).mock.calls[0][0];
  advanceAccountGeneration();
  state.repo.mockResolvedValue(b);
  render();
  await flush();
  render();
  expect(state.nodes.find((node) => node.createFields)!.createFields.travelers).toEqual(
    [],
  );
  input("createTripV2.name", "B trip");
  state.nodes
    .find((node) => node.createFields)!
    .createFields.onTravelers([
      { personId: randomUUID(), operationId: randomUUID(), displayName: "B friend" },
    ]);
  render();
  button("createTripV2.create").onPress();
  await flush();
  const fresh = vi.mocked(b.createTrip).mock.calls[0][0];
  expect(fresh.tripId).not.toBe(old.tripId);
  expect(fresh.travelers?.[0].personId).not.toBe(old.travelers?.[0].personId);
});

it("Close confirms meaningful new Trip edits and never submits a create", async () => {
  const repo = repository();
  state.repo.mockResolvedValue(repo);
  props.mode = "CREATE";
  render();
  await flush();
  render();
  input("createTripV2.name", "Unsaved trip");
  render();
  button("common.cancel").onPress();
  expect(props.onBackToTrips).not.toHaveBeenCalled();
  state.alert.mock.lastCall![2][1].onPress();
  expect(props.onBackToTrips).toHaveBeenCalledOnce();
  expect(repo.createTrip).not.toHaveBeenCalled();
});

it("guards hosted Create, then locks an already saved draft if the Sheet stays open", async () => {
  const repo = repository();
  state.repo.mockResolvedValue(repo);
  const registerClose = vi.fn<(guard: () => boolean | Promise<boolean>) => () => void>(() => () => {});
  props.mode = "CREATE";
  props.hostedCreate = { registerClose, isCurrent: () => true, onSignIn: vi.fn() };
  render();
  await flush();
  render();
  input("createTripV2.name", "QA hosted trip");
  render();
  const decide = registerClose.mock.lastCall![0]();
  state.alert.mock.lastCall![2][0].onPress();
  await expect(decide).resolves.toBe(false);
  expect(repo.createTrip).not.toHaveBeenCalled();

  const create = state.nodes.find(node => node.hostedTripCreate)!.hostedTripCreate;
  expect(create.disabled).toBe(false);
  create.onPress();
  await flush();
  render();
  expect(repo.createTrip).toHaveBeenCalledTimes(1);
  expect(props.onOpen).toHaveBeenCalledTimes(1);
  expect(state.nodes.find(node => node.hostedTripCreate)!.hostedTripCreate.disabled).toBe(true);
  create.onPress();
  await flush();
  expect(repo.createTrip).toHaveBeenCalledTimes(1);
  await expect(registerClose.mock.lastCall![0]()).resolves.toBe(true);
});

it("Creator Close discards staged cover without an independent write and cannot dismiss an in-flight atomic save", async () => {
  const current = trip("local-a", "Original"),
    repo = repository([current]);
  state.repo.mockResolvedValue(repo);
  props.tripId = current.id;
  render();
  await flush();
  render();
  button("tripHome.edit").onPress();
  render();
  await state.nodes.find((node) => node.coverPicker)!.coverPicker.onSelect("coast");
  // This harness normally suppresses update effects; flush the new child guard registration.
  state.forceEffects = true;
  render();
  state.forceEffects = false;
  render();
  const host = state.nodes.find(
    (node) => node.modal?.presentationStyle === "pageSheet" && node.modal.visible,
  )!.modal;
  expect(host.allowSwipeDismissal).toBe(false);
  host.onRequestClose();
  render();
  expect(state.nodes.some((node) => node.coverPicker)).toBe(true);
  state.alert.mock.lastCall![2][1].onPress();
  render();
  expect(state.nodes.some((node) => node.coverPicker)).toBe(false);
  expect(repo.updateMetadata).not.toHaveBeenCalled();
  expect(repo.selectBuiltInCover).not.toHaveBeenCalled();
  button("tripHome.edit").onPress();
  render();
  input("tripCreate.name", "Saved name");
  render();
  const pending = deferred<void>();
  vi.mocked(repo.updateMetadata).mockReturnValueOnce(pending.promise);
  button("ui.save").onPress();
  await flush();
  render();
  button("common.cancel").onPress();
  render();
  expect(state.nodes.some((node) => node.coverPicker)).toBe(true);
  expect(
    state.nodes.find((node) => node.modal?.presentationStyle === "pageSheet" && node.modal.visible)!.modal
      .allowSwipeDismissal,
  ).toBe(false);
  pending.resolve();
  await flush();
});

it("keeps an Editor draft after local failure and never closes a different Trip on late commit", async () => {
  const a = trip("local-a", "A"),
    b = trip("local-b", "B"),
    repo = repository([a, b]);
  state.repo.mockResolvedValue(repo);
  props.tripId = a.id;
  render();
  await flush();
  render();
  button("tripHome.edit").onPress();
  render();
  input("tripCreate.name", "Keep draft");
  render();
  vi.mocked(repo.updateMetadata).mockRejectedValueOnce(new Error("disk"));
  button("ui.save").onPress();
  await flush();
  let html = render();
  expect(html).toContain("tripCreate.saveFailed");
  expect(
    state.nodes.find((node) => node.accessibilityLabel === "tripCreate.name")!.value,
  ).toBe("Keep draft");
  const pending = deferred<void>();
  vi.mocked(repo.updateMetadata).mockReturnValueOnce(pending.promise);
  button("ui.save").onPress();
  await flush();
  props.tripId = b.id;
  render();
  await flush();
  render();
  button("tripHome.edit").onPress();
  render();
  pending.resolve();
  await flush();
  html = render();
  expect(html).toContain("B");
  expect(state.nodes.some((node) => node.coverPicker)).toBe(true);
});

it("opens the existing Members sheet from a scoped local menu only when real setup facts are available", async () => {
  const repo = repository([{ ...trip("local-a", "Local A"), serverId: "local-a" }]);
  state.repo.mockResolvedValue(repo);
  props.tripId = "local-a";
  props.serverParentPeopleEnabled = true;
  render();
  await flush();
  state.forceEffects = true;
  render();
  state.preparation.onSetup({
    context: {
      accountId: "actor",
      tripId: "local-a",
      generation: getAccountGeneration(),
    },
    currency: { state: "UNAVAILABLE" },
    members: {
      state: "AVAILABLE",
      people: [
        {
          personId: "person-a",
          displayName: "Local Name",
          isCurrentActor: true,
          localState: "LOCAL_PENDING",
        },
      ],
    },
    invitations: "UNKNOWN",
    connections: "UNKNOWN",
  });
  render();
  const action = state.publish.mock.calls
    .filter(([actions]: any[]) => actions?.members)
    .at(-1)?.[0];
  expect(action).toBeDefined();
  action.members();
  render();
  const sheets = state.nodes.filter((node) => node.membersSheet?.visible);
  expect(sheets).toHaveLength(1);
  const sheet = sheets[0].membersSheet;
  expect(sheet.visible).toBe(true);
  expect(sheet.members.people[0].displayName).toBe("Local Name");
  const input = { operationId: "operation", personId: "person", displayName: "Traveler" };
  await sheet.onAddTraveler(input);
  expect(state.serverParentAdd).toHaveBeenCalledWith(input);
  props.tripId = "other";
  render();
  action.members();
  render();
  expect(state.nodes.some((node) => node.membersSheet?.visible)).toBe(false);
});

it.each([
  "owner",
  "unnamed-owner",
  "guest",
  "different-person",
  "unaccepted",
  "legacy",
] as const)(
  "offers existing Person authoring only with a real opening Owner lineage: %s",
  async (kind) => {
    const local: Trip = {
      ...trip("people-trip", "People"),
      serverId: kind === "unaccepted" ? null : "people-trip",
      ownerPersonId: "owner-person",
      ...(kind === "legacy" ? {} : { syncFormatVersion: 2 }),
    };
    if (kind === "guest")
      vi.mocked(readLocalTripPrincipal).mockResolvedValue({
        kind: "GUEST",
        localId: "guest",
      });
    state.repo.mockResolvedValue(repository([local]));
    props.tripId = local.id;
    render();
    await flush();
    render();
    const context = {
      accountId: "actor",
      tripId: local.id,
      generation: getAccountGeneration(),
    };
    state.preparation.onSetup({
      context,
      currency: { state: "UNKNOWN" },
      members: {
        state: "AVAILABLE",
        ...(kind === "guest" ? {} : { canManageTravelers: true }),
        people: [
          {
            personId: kind === "different-person" ? "another-person" : "owner-person",
            displayName: kind === "unnamed-owner" ? "" : "Owner",
            isCurrentActor: true,
          },
        ],
      },
      invitations: "UNKNOWN",
      connections: "UNKNOWN",
    });
    state.forceEffects = true;
    render();
    state.publish.mock.calls
      .filter(([actions]: any[]) => actions?.members)
      .at(-1)![0]
      .members();
    render();
    const sheet = state.nodes.find((node) => node.membersSheet?.visible)!.membersSheet;
    expect(typeof sheet.onAddTraveler === "function").toBe(
      kind === "owner" || kind === "unnamed-owner",
    );
    if (kind !== "owner" && kind !== "unnamed-owner") return;
    const input = {
      operationId: "new-operation",
      personId: "new-person",
      displayName: "同行人 林",
    };
    state.saveTraveler.mockResolvedValue({
      request: {},
      people: [
        {
          personId: "owner-person",
          displayName: kind === "unnamed-owner" ? "" : "Owner",
        },
        {
          personId: "new-person",
          displayName: input.displayName,
          localState: "LOCAL_PENDING",
        },
      ],
    });
    await sheet.onAddTraveler(input);
    expect(state.saveTraveler).toHaveBeenCalledWith(context, input);
    render();
    const updated = state.nodes.find((node) => node.membersSheet?.visible)!.membersSheet
      .members;
    expect(
      updated.people.find((person: any) => person.personId === "owner-person"),
    ).toMatchObject({
      isCurrentActor: true,
      displayName: kind === "unnamed-owner" ? "" : "Owner",
    });
    expect(updated.people).toHaveLength(2);
    expect(
      updated.people.find((person: any) => person.personId === input.personId),
    ).toMatchObject({
      displayName: input.displayName,
      localState: "LOCAL_PENDING",
      isCurrentActor: false,
    });
  },
);

it("keeps the same Editor mounted beneath same-Trip Currency without saving", async () => {
  const repo = repository([trip("local-a", "Local A")]);
  state.repo.mockResolvedValue(repo);
  props.tripId = "local-a";
  render();
  await flush();
  render();
  state.preparation.onSetup({
    context: {
      accountId: "actor",
      tripId: "local-a",
      generation: getAccountGeneration(),
    },
    currency: {
      state: "AVAILABLE",
      code: "NZD",
      scale: 2,
      permission: "OWNER",
      lock: "NOT_OBSERVED",
    },
    members: { state: "UNKNOWN" },
    invitations: "UNKNOWN",
    connections: "UNKNOWN",
  });
  render();
  button("tripHome.edit").onPress();
  render();
  const currency = state.nodes.find((node) => node.label === "tripForm.currency")!;
  expect(currency.disabled).toBe(false);
  vi.mocked(router.push).mockClear();
  currency.onPress();
  render();
  expect(router.push).not.toHaveBeenCalled();
  expect(state.nodes.some((node) => node.currencyScreen?.journeyId === "local-a")).toBe(
    true,
  );
  expect(state.nodes.some((node) => node.coverPicker)).toBe(true);
  expect(repo.updateMetadata).not.toHaveBeenCalled();
  advanceAccountGeneration();
  render();
  currency.onPress();
  render();
  expect(state.nodes.some((node) => node.currencyScreen)).toBe(false);
  expect(router.push).not.toHaveBeenCalled();
});

it("does not gate an authoritative local Home on unrelated discovery and retains the owning edit check", async () => {
  const repo = repository([trip("local-a", "Local Home")]);
  vi.mocked(repo.canUpdateMetadata).mockResolvedValue(false);
  state.repo.mockResolvedValue(repo);
  state.discovery.mockImplementation(() => new Promise(() => {}));
  props.tripId = "local-a";
  render();
  await flush();
  expect(render()).toContain("Local Home");
  expect(repo.getTrip).toHaveBeenCalledWith("local-a");
  expect(repo.canUpdateMetadata).toHaveBeenCalledWith("local-a");
  expect(state.discovery).not.toHaveBeenCalled();
  expect(state.nodes.some((node) => node.label === "tripHome.edit")).toBe(false);
  expect(state.preparation.onEdit).toBeUndefined();
  expect(repo.updateMetadata).not.toHaveBeenCalled();
});

it("P1 Home passes Trip Start only as picker navigation, not selected date", async () => {
  const repo = repository([{ ...trip("local-a", "Local A"), startDate: "2027-12-30" }]);
  state.repo.mockResolvedValue(repo);
  props.tripId = "local-a";
  render();
  await flush();
  state.forceEffects = true;
  render();
  state.forceEffects = false;
  state.publish.mock.calls
    .find((call) => call[0]?.tripId === "local-a")![0]
    .itinerary(null);
  render();
  expect(state.nodes.find((node) => node.manualEntry)?.manualEntry).toMatchObject({
    tripId: "local-a",
    initialDate: null,
    tripStartDate: "2027-12-30",
  });
  expect(repo.addItem).not.toHaveBeenCalled();
});

it("P1 passes explicit Day context ahead of Trip Start without changing Trip dates", async () => {
  const repo = repository([
    { ...trip("local-a", "Local A"), startDate: "2027-12-30", endDate: "2028-01-03" },
  ]);
  state.repo.mockResolvedValue(repo);
  props.tripId = "local-a";
  render();
  await flush();
  state.forceEffects = true;
  render();
  state.forceEffects = false;
  state.publish.mock.calls
    .find((call) => call[0]?.tripId === "local-a")![0]
    .itinerary("2027-12-29");
  render();
  expect(state.nodes.find((node) => node.manualEntry)?.manualEntry).toMatchObject({
    tripId: "local-a",
    initialDate: "2027-12-29",
    tripStartDate: "2027-12-30",
  });
  expect(repo.addItem).not.toHaveBeenCalled();
  expect(repo.updateMetadata).not.toHaveBeenCalled();
});

it("holds Create while a destination selection resolves and protects unselected query on Close", async () => {
  const repo = repository();
  state.repo.mockResolvedValue(repo);
  props.mode = "CREATE";
  render();
  await flush();
  render();
  input("createTripV2.name", "My trip");
  render();
  const search = state.nodes.find((node) => node.destinations)!.destinations;
  search.onBusy(true);
  search.onQueryDirty(true);
  render();
  expect(button("createTripV2.create").disabled).toBe(true);
  button("createTripV2.create").onPress();
  await flush();
  expect(repo.createTrip).not.toHaveBeenCalled();
  button("common.cancel").onPress();
  expect(state.alert).toHaveBeenCalled();
  expect(props.onBackToTrips).not.toHaveBeenCalled();
});

it("submits ordered destination identities and creator nickname without flattening into legacy destination", async () => {
  const repo = repository();
  state.repo.mockResolvedValue(repo);
  props.mode = "CREATE";
  render();
  await flush();
  render();
  input("createTripV2.name", "Japan trip");
  render();
  const destinations = [
    { localId: randomUUID(), text: "Tokyo", source: "MANUAL" },
    {
      localId: randomUUID(),
      text: "Kyoto",
      source: "APPLE",
      match: {
        provider: "apple",
        providerPlaceId: "real-kyoto-id",
        title: "Kyoto",
        secondary: "Japan",
        point: { latitude: 35, longitude: 135 },
      },
    },
  ];
  state.nodes.find((node) => node.destinations)!.destinations.onChange(destinations);
  render();
  button("createTripV2.create").onPress();
  await flush();
  const payload = vi.mocked(repo.createTrip).mock.calls[0][0];
  expect(payload.destination).toBeUndefined();
  expect(payload.destinations).toEqual([
    { destinationId: destinations[0].localId, displayLabel: "Tokyo", source: "MANUAL" },
    {
      destinationId: destinations[1].localId,
      displayLabel: "Kyoto",
      source: "APPLE_PLACE_ID",
      provider: "apple",
      providerPlaceId: "real-kyoto-id",
    },
  ]);
});

it("captures the confirmed ordered-list baseline on opening, never rebases revision at Save", async () => {
  const { current, confirmed } = structuredFixture();
  const repo = repository([current]);
  vi.mocked(repo.readMetadataEditBase).mockResolvedValue({
    confirmed,
    pendingOperationIds: [],
  });
  state.repo.mockResolvedValue(repo);
  props.tripId = current.id;
  render();
  await flush();
  render();
  button("tripHome.edit").onPress();
  await flush();
  render();
  vi.mocked(repo.readMetadataEditBase).mockResolvedValue({
    confirmed: { ...confirmed, metadataRevision: 8 },
    pendingOperationIds: [],
  });
  input("tripCreate.name", "Updated");
  render();
  button("ui.save").onPress();
  await flush();
  render();
  expect(repo.readMetadataEditBase).toHaveBeenCalledTimes(1);
  expect(repo.updateMetadata).toHaveBeenCalledWith(
    expect.objectContaining({
      formatVersion: 3,
      tripId: current.id,
      expectedMetadataRevision: 7,
      before: confirmed.metadata,
      after: { ...confirmed.metadata, name: "Updated" },
    }),
    undefined,
  );
});

it.each(["another route", "Day on the same route", "legacy roster", "roster before the qualified editor renders", "Trip gallery"])(
  "retires a hosted Settings attempt covered by %s",
  async (cover) => {
    state.hostedMetadata = true;
    vi.mocked(router.push).mockClear();
    const { current, confirmed } = structuredFixture();
    const repo = repository([current]);
    const read = deferred<Awaited<ReturnType<typeof repo.readMetadataEditBase>>>();
    vi.mocked(repo.readMetadataEditBase).mockReturnValue(read.promise);
    state.repo.mockResolvedValue(repo);
    props.tripId = current.id;
    render();
    await flush();
    state.forceEffects = true;
    render();
    state.preparation.onSetup({
      context: { accountId: "actor", tripId: current.id, generation: getAccountGeneration() },
      currency: { state: "UNAVAILABLE" },
      members: { state: "AVAILABLE", people: [] },
      invitations: "UNKNOWN",
      connections: "UNKNOWN",
    });
    render();
    button("tripHome.edit").onPress();
    await flush();
    expect(repo.readMetadataEditBase).toHaveBeenCalledTimes(1);
    if (cover === "roster before the qualified editor renders") {
      read.resolve({ confirmed, pendingOperationIds: [] });
      await flush();
    }
    if (cover === "another route") {
      state.focused = false;
      state.blur?.();
      state.focused = true;
    } else if (cover === "Day on the same route") {
      state.routeView = "day";
    } else if (cover === "Trip gallery") {
      state.nodes.find(node => node.openTripGallery)!.openTripGallery();
    } else {
      const actions = state.publish.mock.calls.filter(([action]) => action?.members).at(-1)?.[0];
      actions.members();
    }
    read.resolve({ confirmed, pendingOperationIds: [] });
    await flush();
    render();
    expect(router.push).not.toHaveBeenCalled();
    if (cover === "Day on the same route") state.routeView = "home";
    if (cover.includes("roster")) {
      const roster = state.nodes.find((node) => node.membersSheet?.visible);
      expect(roster).toBeDefined();
      roster!.membersSheet.onClose();
    }
    render();
    button("tripHome.edit").onPress();
    await flush();
    render();
    expect(router.push).toHaveBeenCalledExactlyOnceWith({
      pathname: "/trip-metadata-sheet",
      params: { invocation: expect.any(String) },
    });
  },
);

it.each(["missing", "pending", "different-local-list"])(
  "never falls back to scalar edit for %s structured baseline",
  async (kind) => {
    const { current, confirmed } = structuredFixture();
    const repo = repository([current]);
    vi.mocked(repo.readMetadataEditBase).mockResolvedValue({
      confirmed:
        kind === "missing"
          ? null
          : kind === "different-local-list"
            ? { ...confirmed, metadata: { ...confirmed.metadata, destinations: [] } }
            : confirmed,
      pendingOperationIds: kind === "pending" ? ["old-operation"] : [],
    });
    state.repo.mockResolvedValue(repo);
    props.tripId = current.id;
    render();
    await flush();
    render();
    button("tripHome.edit").onPress();
    await flush();
    const html = render();
    expect(html).toContain("tripMetadata.confirmedBaseUnavailable");
    expect(state.nodes.find((node) => node.label === "ui.save")).toBeUndefined();
    expect(repo.updateMetadata).not.toHaveBeenCalled();
  },
);

it("opts new Native QA Create into the complete structured wire format without flattening", async () => {
  const accountId = "10000000-0000-4000-8000-000000000001";
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "dev");
  vi.stubEnv(
    "EXPO_PUBLIC_OTR_NATIVE_QA_SCOPE",
    JSON.stringify({
      version: 1,
      accountId,
      startsAt: "2026-10-23T03:00:00Z",
      expiresAt: "2026-10-23T03:15:00Z",
      creates: [],
      edits: [],
    }),
  );
  vi.mocked(readLocalSession).mockResolvedValue({
    identity: { userId: accountId, displayName: "QA" },
  } as never);
  const repo = repository();
  state.repo.mockResolvedValue(repo);
  props.mode = "CREATE";
  render();
  await flush();
  render();
  input("createTripV2.name", "QA cloud trip");
  render();
  state.nodes
    .find((node) => node.destinations)!
    .destinations.onChange([
      {
        localId: "10000000-0000-4000-8000-000000000005",
        text: "Tokyo",
        source: "MANUAL",
      },
    ]);
  render();
  button("createTripV2.create").onPress();
  await flush();
  expect(repo.createTrip).toHaveBeenCalledWith(
    expect.objectContaining({
      syncFormatVersion: 2,
      destinations: [
        {
          destinationId: "10000000-0000-4000-8000-000000000005",
          displayLabel: "Tokyo",
          source: "MANUAL",
        },
      ],
    }),
  );
  expect(vi.mocked(repo.createTrip).mock.calls[0][0].destination).toBeUndefined();
});

it.each(["missing", "pending"])(
  "uses one deferred local Save for %s confirmation, preserving ordered destinations",
  async (kind) => {
    const { current, confirmed } = structuredFixture();
    const repo = repository([current]);
    vi.mocked(repo.readMetadataEditBase).mockResolvedValue({
      confirmed: kind === "missing" ? null : confirmed,
      pendingOperationIds: kind === "pending" ? ["old-op"] : [],
    });
    vi.mocked(repo.readDeferredMetadataEditBase).mockResolvedValue({
      createOperationId: "create-parent",
      metadata: confirmed.metadata,
    });
    state.repo.mockResolvedValue(repo);
    props.tripId = current.id;
    render();
    await flush();
    render();
    button("tripHome.edit").onPress();
    await flush();
    render();
    input("tripCreate.name", "Offline newer");
    render();
    button("ui.save").onPress();
    await flush();
    render();
    expect(repo.deferMetadataUpdate).toHaveBeenCalledTimes(1);
    expect(repo.deferMetadataUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        localActionVersion: 1,
        tripId: current.id,
        before: confirmed.metadata,
        after: { ...confirmed.metadata, name: "Offline newer" },
      }),
    );
    expect(repo.updateMetadata).not.toHaveBeenCalled();
  },
);

it("authors current Add Traveler slots explicitly as shared only for sustained v2 scope", async () => {
  const accountId = "10000000-0000-4000-8000-000000000001";
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "dev");
  vi.stubEnv("EXPO_PUBLIC_OTR_API_BASE_URL", "https://api-dev.xoery.art");
  vi.stubEnv(
    "EXPO_PUBLIC_OTR_NATIVE_QA_SCOPE",
    JSON.stringify({
      version: 2,
      accountId,
      normal: { newTripsFrom: "2026-10-24T00:00:00.000Z" },
    }),
  );
  vi.mocked(readLocalSession).mockResolvedValue({
    identity: { userId: accountId, displayName: "QA" },
  } as never);
  const repo = repository();
  state.repo.mockResolvedValue(repo);
  props.mode = "CREATE";
  render();
  await flush();
  render();
  input("createTripV2.name", "Current authored");
  render();
  const slot = {
    operationId: "10000000-0000-4000-8000-000000000006",
    personId: "10000000-0000-4000-8000-000000000007",
    displayName: "  New Traveler  ",
  };
  state.nodes.find((node) => node.createFields)!.createFields.onTravelers([slot]);
  render();
  button("createTripV2.create").onPress();
  await flush();
  const inputValue = vi.mocked(repo.createTrip).mock.calls[0][0];
  expect(inputValue).toMatchObject({
    syncFormatVersion: 2,
    cloudTravelers: {
      dataOwnership: "CLOUD_SHARED_AUTHORED",
      slots: [{ ...slot, displayName: "New Traveler" }],
    },
  });
  expect(inputValue).not.toHaveProperty("travelers");
});

it("forwards the saved-item revision to Preparation without remounting the workspace", async () => {
  const repo = repository([trip("local-a", "Local A")]);
  state.repo.mockResolvedValue(repo);
  props.tripId = "local-a";
  render();
  await flush();
  render();
  expect(state.preparation.refreshKey).toBe(0);
  const initial = state.refs;
  (props as any).refreshKey = 1;
  render();
  expect(state.preparation.refreshKey).toBe(1);
  expect(state.refs).toBe(initial);
  delete (props as any).refreshKey;
});

it("waits for the account apply snapshot before opening the new account Trip repository", async () => {
  let finish!: (value: any) => void;
  vi.mocked(readCommittedLocalSession).mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const repo = repository();
  state.repo.mockResolvedValue(repo);
  render();
  await flush();
  expect(state.repo).not.toHaveBeenCalled();
  finish({ identity: { userId: "b", displayName: "B" } });
  await flush();
  expect(repo.listTrips).toHaveBeenCalledOnce();
  expect(render()).not.toContain("localTrip.unavailable");
});

it("signed-out My Trips does not open account repositories or retain the previous account list", async () => {
  const repo = repository([trip("old-a", "Private Account A Trip")]);
  state.repo.mockResolvedValue(repo);
  render();
  await flush();
  expect(render()).toContain("Private Account A Trip");
  state.repo.mockClear();
  state.discovery.mockClear();
  vi.mocked(readCommittedLocalSession).mockResolvedValue(null);
  advanceAccountGeneration();
  render();
  await flush();
  expect(state.repo).not.toHaveBeenCalled();
  expect(state.discovery).not.toHaveBeenCalled();
  expect(render()).not.toContain("Private Account A Trip");
  expect(props.onKnownTrip).toHaveBeenLastCalledWith("NONE");
});

it("a signed-out direct Trip route cannot read the previous account cache", async () => {
  vi.mocked(readCommittedLocalSession).mockResolvedValue(null);
  props.tripId = "old-a";
  render();
  await flush();
  expect(state.repo).not.toHaveBeenCalled();
  expect(state.discovery).not.toHaveBeenCalled();
  expect(props.onKnownTrip).toHaveBeenLastCalledWith("NONE");
});

it("opens a genuine Guest principal without a formal Session and skips Account discovery and modules", async () => {
  vi.mocked(readLocalTripPrincipal).mockResolvedValue({
    kind: "GUEST",
    localId: "00000000-0000-4000-8000-000000000001",
  });
  vi.mocked(readCommittedLocalSession).mockResolvedValue(null);
  vi.mocked(readLocalSession).mockResolvedValue(null);
  const local = trip("guest-trip", "Guest local trip");
  state.repo.mockResolvedValue(repository([local]));
  props.tripId = local.id;
  render();
  await flush();
  const html = render();
  expect(props.onKnownTrip).toHaveBeenCalledWith("LOCAL");
  expect(state.discovery).not.toHaveBeenCalled();
  expect(state.preparation.tripId).toBe(local.id);
  expect(html).not.toContain("data-trip-photos");
  expect(state.nodes.find((node) => node.frame)?.frame.title).toBe("Guest local trip");
});

it.each([true, false])(
  "signed-out Create offers a working sign-in action without opening the form (hosted %s)",
  async (hosted) => {
    vi.mocked(readLocalTripPrincipal).mockResolvedValue({ kind: "SIGNED_OUT" });
    vi.mocked(readCommittedLocalSession).mockResolvedValue(null);
    const repo = repository();
    state.repo.mockResolvedValue(repo);
    props.mode = "CREATE";
    if (hosted)
      props.hostedCreate = { registerClose: () => () => {}, isCurrent: () => true, onSignIn: vi.fn() };

    vi.mocked(router.push).mockClear();
    vi.mocked(router.replace).mockClear();
    expect(render()).not.toContain("createTripV2.name");
    await flush();
    state.forceEffects = true;
    expect(render()).toContain("tripCreate.returningCreate");
    expect(render()).not.toContain("createTripV2.name");
    button("navigation.signIn").onPress();
    if (hosted) expect(props.hostedCreate?.onSignIn).toHaveBeenCalledOnce();
    else expect(props.onMyTripsSignIn).toHaveBeenCalledExactlyOnceWith("CREATE");
    expect(router.push).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
    expect(props.onBackToTrips).toHaveBeenCalledTimes(hosted ? 0 : 1);
    expect(button("createTripV2.create")).toBeUndefined();
    state.forceEffects = false;
    expect(repo.createTrip).not.toHaveBeenCalled();
  },
);

it("allows Create with a committed offline Account and no fresh network sign-in", async () => {
  const accountId = "10000000-0000-4000-8000-000000000001";
  vi.mocked(readLocalTripPrincipal).mockResolvedValue({ kind: "ACCOUNT", accountId });
  vi.mocked(readCommittedLocalSession).mockResolvedValue({
    accessToken: "expired",
    accessTokenExpiresAt: "2020-01-01T00:00:00Z",
    identity: { userId: accountId, displayName: "Offline Account" },
  } as never);
  vi.mocked(router.push).mockClear();
  const repo = repository();
  state.repo.mockResolvedValue(repo);
  props.mode = "CREATE";
  render();
  await flush();
  render();
  input("createTripV2.name", "Offline trip");
  render();
  button("createTripV2.create").onPress();
  await flush();
  expect(repo.createTrip).toHaveBeenCalledOnce();
  expect(router.push).not.toHaveBeenCalled();
});

it("Guest normal Create retains a structured local intent without borrowing an Account QA format", async () => {
  vi.mocked(readLocalTripPrincipal).mockResolvedValue({
    kind: "GUEST",
    localId: "00000000-0000-4000-8000-000000000001",
  });
  vi.mocked(readCommittedLocalSession).mockResolvedValue(null);
  vi.mocked(readLocalSession).mockResolvedValue(null);
  const repo = repository();
  state.repo.mockResolvedValue(repo);
  props.mode = "CREATE";
  render();
  await flush();
  render();
  input("createTripV2.name", "Guest created Trip");
  render();
  button("createTripV2.create").onPress();
  await flush();
  expect(repo.createTrip).toHaveBeenCalledOnce();
  expect(vi.mocked(repo.createTrip).mock.calls[0][0]).toMatchObject({
    name: "Guest created Trip",
    syncFormatVersion: 2,
  });
  expect(state.discovery).not.toHaveBeenCalled();
});

it.each(["GUEST_INVENTORY_FROZEN", "GUEST_PUBLICATION_STATUS_REQUIRED"])(
  "retains the same Guest Trip presentation on foreground fence %s",
  async (code) => {
    const principal = {
      kind: "GUEST" as const,
      localId: "00000000-0000-4000-8000-000000000001",
    };
    vi.mocked(readLocalTripPrincipal).mockResolvedValue(principal);
    vi.mocked(readCommittedLocalSession).mockResolvedValue(null);
    const local = trip("guest-trip", "Guest draft host");
    state.repo.mockResolvedValue(repository([local]));
    props.tripId = local.id;
    render();
    await flush();
    render();
    props.onKnownTrip.mockClear();
    state.repo.mockRejectedValue(Error(code));
    state.foreground!("active");
    await flush();
    render();
    expect(state.nodes.find((node) => node.frame)?.frame.title).toBe(local.name);
    expect(props.onKnownTrip).not.toHaveBeenCalledWith("NONE");
  },
);

it.each(["ordinary error", "different Guest", "Account"])(
  "does not preserve Guest presentation for %s",
  async (scenario) => {
    const principal = {
      kind: "GUEST" as const,
      localId: "00000000-0000-4000-8000-000000000001",
    };
    vi.mocked(readLocalTripPrincipal).mockResolvedValue(principal);
    vi.mocked(readCommittedLocalSession).mockResolvedValue(null);
    const local = trip("guest-trip", "Guest draft host");
    state.repo.mockResolvedValue(repository([local]));
    props.tripId = local.id;
    render();
    await flush();
    render();
    state.repo.mockImplementation(async () => {
      if (scenario === "different Guest")
        vi.mocked(readLocalTripPrincipal).mockResolvedValue({
          ...principal,
          localId: "00000000-0000-4000-8000-000000000002",
        });
      if (scenario === "Account")
        vi.mocked(readLocalTripPrincipal).mockResolvedValue({
          kind: "ACCOUNT",
          accountId: "account-b",
        });
      throw Error(
        scenario === "ordinary error" ? "READ_FAILED" : "GUEST_INVENTORY_FROZEN",
      );
    });
    state.foreground!("active");
    await flush();
    const html = render();
    expect(html).not.toContain(local.name);
    expect(props.onKnownTrip).toHaveBeenLastCalledWith("NONE");
  },
);

it("does not hide an initial Guest publication fence behind indefinite loading", async () => {
  vi.mocked(readLocalTripPrincipal).mockResolvedValue({
    kind: "GUEST",
    localId: "00000000-0000-4000-8000-000000000001",
  });
  vi.mocked(readCommittedLocalSession).mockResolvedValue(null);
  state.repo.mockRejectedValue(Error("GUEST_PUBLICATION_STATUS_REQUIRED"));
  props.mode = "CREATE";
  render();
  await flush();
  expect(render()).toContain("tripCreate.unavailable");
  expect(props.onKnownTrip).toHaveBeenLastCalledWith("NONE");
});

it("freezes actual raw Trip Create fields and resumes the same operation after stale input/save/close callbacks", async () => {
  const fields = await mountGuestCreateDraft();
  fields.onName("  未保存旅程  ");
  fields.onRange({ start: "2026-11-01", end: "" });
  fields.onSelfNickname("原文昵称");
  fields.onTravelers([
    {
      personId: "00000000-0000-4000-8000-000000000011",
      operationId: "00000000-0000-4000-8000-000000000012",
      displayName: "同行人",
    },
  ]);
  render();
  const staleSave = button("createTripV2.create").onPress;
  const staleClose = button("common.cancel").onPress;
  const lease = await guestTripDraftInventory.freeze(guestDraftScope());
  const snapshot = JSON.parse(lease.entries[0].canonicalText);
  expect(snapshot).toMatchObject({
    mode: "CREATE",
    value: {
      name: "  未保存旅程  ",
      selfNickname: "原文昵称",
      travelers: [{ displayName: "同行人" }],
    },
  });
  fields.onName("must not replace raw draft");
  staleSave();
  staleClose();
  await flush();
  render();
  expect(state.nodes.find((node) => node.createFields)?.createFields.disabled).toBe(true);
  expect((await state.repo.mock.results[0].value).createTrip).not.toHaveBeenCalled();
  expect(props.onBackToTrips).not.toHaveBeenCalled();
  await lease.assertCurrent();
  await lease.resume();
  render();
  expect(state.nodes.find((node) => node.createFields)?.createFields.name).toBe(
    "  未保存旅程  ",
  );
  const resumed = await guestTripDraftInventory.freeze(guestDraftScope());
  expect(JSON.parse(resumed.entries[0].canonicalText)).toEqual(snapshot);
  await resumed.resume();
});

it.each(["calendar", "name editor", "destination query"])(
  "blocks Guest Trip handoff while %s retains uncommitted child state",
  async (open) => {
    const fields = await mountGuestCreateDraft();
    if (open === "calendar") fields.onCalendarOpenChange(true);
    if (open === "name editor") fields.onNameEditorOpenChange(true);
    if (open === "destination query") {
      state.nodes.find((node) => node.destinations)!.destinations.onQueryDirty(true);
      render();
    }
    await expect(guestTripDraftInventory.freeze(guestDraftScope())).rejects.toThrow(
      "GUEST_TRIP_CREATE_DRAFT_NOT_READY",
    );
  },
);

it("collects the latest Trip Create keystroke before React renders and fences stale Discard", async () => {
  const fields = await mountGuestCreateDraft();
  fields.onName("Latest unsaved input");
  render();
  button("common.cancel").onPress();
  const discard = state.alert.mock.calls
    .at(-1)![2]
    .find((action: any) => action.style === "destructive").onPress;
  fields.onName("  最后一个字符  ");
  fields.onRange({ start: "2026-12-01", end: "" });
  const lease = await guestTripDraftInventory.freeze(guestDraftScope());
  expect(JSON.parse(lease.entries[0].canonicalText).value).toMatchObject({
    name: "  最后一个字符  ",
    start: "2026-12-01",
    end: "",
  });
  discard();
  expect(props.onBackToTrips).not.toHaveBeenCalled();
  await lease.resume();
});

it("rejects old Create field callbacks after an invalid-generation resume", async () => {
  const fields = await mountGuestCreateDraft();
  const lease = await guestTripDraftInventory.freeze(guestDraftScope());
  advanceAccountGeneration();
  await expect(lease.resume()).rejects.toThrow("GUEST_DRAFT_HANDOFF_CHANGED");
  const previous = JSON.stringify(state.hooks);
  fields.onName("old callback");
  fields.onRange({ start: "2026-11-01", end: "2026-11-02" });
  fields.onSelfNickname("old nickname");
  fields.onTravelers([]);
  expect(JSON.stringify(state.hooks)).toBe(previous);
});

it.each(["onQueryDirty", "onBusy"])(
  "blocks Create handoff synchronously on destination %s",
  async (callback) => {
    await mountGuestCreateDraft();
    state.nodes.find((node) => node.destinations)!.destinations[callback](true);
    await expect(guestTripDraftInventory.freeze(guestDraftScope())).rejects.toThrow(
      "GUEST_TRIP_CREATE_DRAFT_NOT_READY",
    );
  },
);

it("renders newly confirmed remote Trip dates as soon as the owning read finishes", async () => {
  const tripId = "20000000-0000-4000-8000-000000000001";
  const accountId = "10000000-0000-4000-8000-000000000001";
  const context = { accountId, tripId, generation: getAccountGeneration() };
  const metadata = {
    name: "Shared Trip", destination: null, destinations: [],
    startDate: "2026-12-10", endDate: "2026-12-13",
  };
  const previous = {
    formatVersion: 3 as const, actorAccountId: accountId, tripId,
    metadataRevision: 1, metadata,
  };
  const current = {
    context,
    snapshot: { ...previous, metadataRevision: 2, metadata: { ...metadata, endDate: "2026-12-14" } },
  };
  const held = deferred<typeof current>();
  state.repo.mockResolvedValue(repository());
  const remoteTrip = {
    ...metadata, id: tripId, createdAt: null, localStatus: null,
    selectedCoverAssetId: null, remoteListed: true,
  };
  const readMerged = vi.fn(async () => ({ cachedAt: null, trips: [remoteTrip] }));
  state.discovery.mockResolvedValue({ readMerged });
  state.parentMetadataRead.mockReturnValue(held.promise);
  props.tripId = tripId;
  props.serverParentPeopleEnabled = true;
  render();
  await vi.dynamicImportSettled();
  await flush();
  render();
  expect(state.preparation.metadata.endDate).toBe("2026-12-13");
  const discoveryReads = readMerged.mock.calls.length;

  readMerged.mockResolvedValueOnce({
    cachedAt: null, trips: [{ ...remoteTrip, ...current.snapshot.metadata }],
  });
  held.resolve(current);
  await flush();
  render();
  expect(state.preparation.metadata.endDate).toBe("2026-12-14");
  expect(readMerged).toHaveBeenCalledTimes(discoveryReads + 1);
});

it.each(["success", "pending", "cover", "revoked", "switched"])(
  "server-parent Details preserves formal CAS and stale-response isolation: %s",
  async (mode) => {
    const tripId = "20000000-0000-4000-8000-000000000001";
    const repo = repository();
    state.repo.mockResolvedValue(repo);
    state.discovery.mockResolvedValue({
      readMerged: async () => ({
        cachedAt: null,
        trips: [
          {
            id: tripId,
            name: "Cached name",
            destination: null,
            startDate: null,
            endDate: null,
            createdAt: null,
            localStatus: null,
            selectedCoverAssetId: null,
            remoteListed: true,
          },
        ],
      }),
    });
    props.tripId = tripId;
    props.serverParentPeopleEnabled = true;
    const context = {
      accountId: "10000000-0000-4000-8000-000000000001",
      tripId,
      generation: getAccountGeneration(),
    };
    const metadata = {
      name: "Confirmed name",
      destination: null,
      startDate: null,
      endDate: null,
      destinations: [],
    };
    const editMetadata = mode === "pending" ? { ...metadata, name: "Locally queued name" } : metadata;
    const base = {
      context,
      editMetadata,
      predecessorOperationId: mode === "pending" ? "20000000-0000-4000-8000-000000000002" : null,
      pendingOperationIds: mode === "pending" ? ["20000000-0000-4000-8000-000000000002"] : [],
      snapshot: {
        formatVersion: 3,
        actorAccountId: context.accountId,
        tripId,
        metadataRevision: 7,
        metadata,
      },
    };
    const held = deferred<typeof base>();
    if (mode === "switched") state.parentMetadataRead.mockReturnValue(held.promise);
    else if (mode === "revoked")
      state.parentMetadataRead.mockRejectedValue(Error("REVOKED"));
    else state.parentMetadataRead.mockResolvedValue(base);
    render();
    await vi.dynamicImportSettled();
    await flush();
    state.forceEffects = true;
    render();
    state.forceEffects = false;
    await vi.dynamicImportSettled();
    await flush();
    render();
    if (mode === "switched") {
      advanceAccountGeneration();
      state.discovery.mockResolvedValue({
        readMerged: async () => ({ cachedAt: null, trips: [] }),
      });
      render();
      held.resolve(base);
      await flush();
      const html = render();
      expect(html).not.toContain("Confirmed name");
      expect(state.parentMetadataSave).not.toHaveBeenCalled();
      return;
    }
    if (mode === "revoked") {
      const html = render();
      expect(html).toContain("Cached name");
      expect(html).not.toContain("tripMetadata.confirmedBaseUnavailable");
      expect(state.nodes.some((node) => node.label === "tripHome.edit")).toBe(false);
      expect(state.parentMetadataSave).not.toHaveBeenCalled();
      return;
    }
    const actions = state.publish.mock.calls.find(
      (call) => call[0]?.tripId === tripId,
    )?.[0];
    expect(actions?.editTrip).toBeTypeOf("function");
    expect(actions?.itinerary).toBeUndefined();
    expect(render()).not.toContain("tripHome.metadataEditUnavailable");
    state.preparation.onSetup({
      context,
      currency: { state: "AVAILABLE", code: "NZD", scale: 2, permission: "OWNER", lock: "NOT_OBSERVED" },
      members: { state: "UNKNOWN" }, invitations: "UNKNOWN", connections: "UNKNOWN",
    });
    state.personal.selection = { raw: null };
    render();
    if (mode === "success") {
      const refresh = deferred<typeof base>();
      state.parentMetadataRead.mockReturnValueOnce(refresh.promise);
      state.forceEffects = true; render(); state.forceEffects = false;
      await flush();
      expect(render()).not.toContain("tripHome.metadataEditUnavailable");
      expect(state.publish.mock.calls.at(-1)?.[0]?.editTrip).toBeTypeOf("function");
      refresh.resolve(base); await vi.dynamicImportSettled(); await flush(); render();
    }
    const readsBeforeOpen = state.parentMetadataRead.mock.calls.length;
    await button("tripHome.edit").onPress();
    await vi.dynamicImportSettled();
    await flush();
    render();
    expect(state.parentMetadataRead).toHaveBeenCalledTimes(readsBeforeOpen);
    const currency = state.nodes.find((node) => node.label === "tripForm.currency")!;
    expect(currency.disabled).toBe(false);
    currency.onPress();
    render();
    expect(state.nodes.some((node) => node.currencyScreen?.journeyId === tripId)).toBe(true);
    const picker = state.nodes.find((node) => node.coverPicker)!.coverPicker;
    if (mode === "cover") {
      await picker.onSelect("wc-142191115");
      render();
      button("ui.save").onPress();
      await flush();
      expect(state.personal.select).toHaveBeenCalledWith("wc-142191115");
      expect(state.parentMetadataSave).not.toHaveBeenCalled();
      expect(repo.updateMetadata).not.toHaveBeenCalled();
      return;
    }
    input("tripCreate.name", "Updated remote");
    render();
    button("ui.save").onPress();
    await flush();
    expect(state.parentMetadataSave).toHaveBeenCalledWith(
      context,
      expect.objectContaining({
        formatVersion: 3,
        tripId,
        expectedMetadataRevision: 7,
        before: editMetadata,
        after: { ...editMetadata, name: "Updated remote" },
      }),
      undefined,
      base.predecessorOperationId ?? undefined,
    );
    expect(props.onTripMetadataSaved).toHaveBeenCalledExactlyOnceWith(tripId, context.generation);
    expect(repo.updateMetadata).not.toHaveBeenCalled();
    expect(repo.createTrip).not.toHaveBeenCalled();
  },
);

it.each([null, "2026-10-01"])(
  "rereads durable local dates when returning to retained My Trips (previous start %s), without waiting for cloud",
  async (initialStart) => {
    const initial = {
      ...trip("local-dates", "Local dates"),
      startDate: initialStart,
      endDate: initialStart,
    };
    const repo = repository([initial]);
    state.repo.mockResolvedValue(repo);
    render();
    await flush();
    render();
    expect(state.nodes.find((n) => n.tripList)?.tripList.trips[0].startDate).toBe(
      initialStart,
    );

    state.focused = false;
    render();
    // SQLite has committed the edit; Cloud is still pending, with an older discovery snapshot.
    const committed = {
      ...initial,
      startDate: "2026-11-03",
      endDate: "2026-11-10",
      metadataPending: true,
    };
    vi.mocked(repo.listTrips).mockResolvedValue([committed]);
    state.discovery.mockResolvedValue({
      readMerged: async () => ({
        cachedAt: null,
        trips: [{ ...initial, localStatus: null }],
      }),
    });
    state.focused = true;
    state.focusReturned = true;
    render();
    state.focusReturned = false;
    await flush();
    render();
    expect(state.nodes.find((n) => n.tripList)?.tripList.trips).toEqual([committed]);
    expect(repo.listTrips).toHaveBeenCalledTimes(2);
    expect(repo.updateMetadata).not.toHaveBeenCalled();
  },
);

it("shows list skeleton before the first local read, not loading copy or an empty list", async () => {
  state.repo.mockImplementation(() => new Promise(() => {}));
  const html = render();
  expect(html).toContain("data-my-trips-skeleton");
  expect(html).not.toContain("dayFeed.loading");
  expect(state.nodes.some((n) => n.tripList)).toBe(false);
});

it("opens the original Account recovery when a cold Guest list is held", async () => {
  vi.mocked(readLocalTripPrincipal).mockResolvedValue({
    kind: "GUEST",
    localId: "00000000-0000-4000-8000-000000000001",
  });
  vi.mocked(readCommittedLocalSession).mockResolvedValue(null);
  state.repo.mockRejectedValue(Error("GUEST_PUBLICATION_STATUS_REQUIRED"));
  render();
  await flush();
  const html = render();
  expect(html).toContain("auth.adoptionPending");
  expect(html).not.toContain("myTrips.loadFailed");
  expect(state.nodes.some((node) => node.tripList)).toBe(false);
  vi.mocked(router.push).mockClear();
  const openRecovery = button("auth.adoptionRetry").onPress;
  openRecovery();
  expect(router.push).toHaveBeenCalledExactlyOnceWith("/account");
  state.focused = false;
  openRecovery();
  expect(router.push).toHaveBeenCalledOnce();
  expect(state.repo).toHaveBeenCalledOnce();
  expect(state.discovery).not.toHaveBeenCalled();
});

it("recovers a failed first list read with an explicit retry", async () => {
  state.repo.mockRejectedValueOnce(Error("READ_FAILED"));
  render();
  await flush();
  let html = render();
  expect(html).toContain("myTrips.loadFailed");
  expect(html).not.toContain("data-my-trips-skeleton");
  state.repo.mockResolvedValue(repository([trip("retry-trip", "Recovered trip")]));
  button("common.tryAgain").onPress();
  expect(render()).toContain("data-my-trips-skeleton");
  await flush();
  html = render();
  expect(html).toContain("Recovered trip");
  expect(html).not.toContain("myTrips.loadFailed");
});

it("keeps the same Account list on refresh failure with separate recovery", async () => {
  vi.mocked(readLocalTripPrincipal).mockResolvedValue({
    kind: "ACCOUNT",
    accountId: "10000000-0000-4000-8000-000000000001",
  });
  state.repo.mockResolvedValue(repository([trip("kept-trip", "Existing trip")]));
  render();
  await flush();
  expect(render()).toContain("Existing trip");
  state.repo.mockRejectedValue(Error("READ_FAILED"));
  state.foreground!("active");
  await flush();
  const html = render();
  expect(html).toContain("Existing trip");
  expect(html).toContain("myTrips.loadFailed");
  expect(button("common.tryAgain")).toBeTruthy();
});

it.each(["Guest", "Account"])(
  "does not retain the old Guest list after a failed read detects another %s",
  async (next) => {
    const principal = {
      kind: "GUEST" as const,
      localId: "00000000-0000-4000-8000-000000000001",
    };
    vi.mocked(readLocalTripPrincipal).mockResolvedValue(principal);
    vi.mocked(readCommittedLocalSession).mockResolvedValue(null);
    state.repo.mockResolvedValue(
      repository([trip("guest-list", "Private old Guest trip")]),
    );
    render();
    await flush();
    expect(render()).toContain("Private old Guest trip");
    state.repo.mockImplementation(async () => {
      vi.mocked(readLocalTripPrincipal).mockResolvedValue(
        next === "Guest"
          ? { ...principal, localId: "00000000-0000-4000-8000-000000000002" }
          : { kind: "ACCOUNT", accountId: "account-b" },
      );
      throw Error("GUEST_INVENTORY_FROZEN");
    });
    state.foreground!("active");
    await flush();
    expect(render()).not.toContain("Private old Guest trip");
  },
);

it.each([
  ["city", false, false],
  [null, false, false],
  ["photo-00000000-0000-4000-8000-000000000123", false, false],
  ["city", true, false],
  ["city", true, true],
] as const)(
  "stages Guest Cover %s (metadata %s, retry %s) through the local preference",
  async (choice, metadataEdit, retry) => {
    vi.mocked(readLocalTripPrincipal).mockResolvedValue({
      kind: "GUEST",
      localId: "00000000-0000-4000-8000-000000000001",
    });
    vi.mocked(readCommittedLocalSession).mockResolvedValue(null);
    const local = {
      ...trip("guest-cover", "Guest Cover"),
      syncFormatVersion: 2 as const,
      selectedCoverAssetIdRaw: "coast",
      selectedCoverAssetId: "coast" as const,
    };
    const repo = repository([local]);
    const metadata = {
      name: local.name,
      destination: null,
      startDate: null,
      endDate: null,
      destinations: [],
    };
    vi.mocked(repo.readDeferredMetadataEditBase).mockResolvedValue({ metadata } as any);
    state.personal.selection = { raw: "coast" };
    state.repo.mockResolvedValue(repo);
    props.tripId = local.id;
    render();
    await flush();
    render();
    await button("tripHome.edit").onPress();
    await flush();
    render();
    const picker = state.nodes.find((n) => n.coverPicker)!.coverPicker;
    await picker.onSelect(choice);
    render();
    expect(state.personal.select).not.toHaveBeenCalled();
    expect(repo.deferMetadataUpdate).not.toHaveBeenCalled();
    if (metadataEdit) {
      input("tripCreate.name", "Guest renamed");
      render();
    }
    if (retry) state.personal.select.mockRejectedValueOnce(Error("LOCAL_COVER_FAILED"));
    button("ui.save").onPress();
    await flush();
    const failed = render();
    if (retry) {
      expect(failed).toContain("tripCreate.saveFailed");
      expect(state.nodes.some((n) => n.coverPicker)).toBe(true);
      button("ui.save").onPress();
      await flush();
      render();
      expect(vi.mocked(repo.deferMetadataUpdate).mock.calls[1][0]).toEqual(
        vi.mocked(repo.deferMetadataUpdate).mock.calls[0][0],
      );
    }
    if (metadataEdit) {
      expect(repo.deferMetadataUpdate).toHaveBeenCalledTimes(retry ? 2 : 1);
      expect(vi.mocked(repo.deferMetadataUpdate).mock.calls[0][0]).not.toHaveProperty(
        "cover",
      );
    } else expect(repo.deferMetadataUpdate).not.toHaveBeenCalled();
    expect(state.personal.select).toHaveBeenCalledTimes(retry ? 2 : 1);
    expect(state.personal.select).toHaveBeenLastCalledWith(choice);
    expect(state.discovery).not.toHaveBeenCalled();
  },
);

it("Guest Cover Cancel discards the staged choice without a preference or metadata write", async () => {
  vi.mocked(readLocalTripPrincipal).mockResolvedValue({
    kind: "GUEST",
    localId: "00000000-0000-4000-8000-000000000001",
  });
  vi.mocked(readCommittedLocalSession).mockResolvedValue(null);
  const local = trip("guest-cover-cancel", "Guest Cover Cancel");
  const repo = repository([local]);
  state.repo.mockResolvedValue(repo);
  props.tripId = local.id;
  render();
  await flush();
  render();
  await button("tripHome.edit").onPress();
  await flush();
  render();
  await state.nodes.find((n) => n.coverPicker)!.coverPicker.onSelect("city");
  state.forceEffects = true;
  render();
  state.forceEffects = false;
  render();
  button("common.cancel").onPress();
  state.alert.mock.lastCall![2][1].onPress();
  render();
  expect(state.personal.select).not.toHaveBeenCalled();
  expect(repo.updateMetadata).not.toHaveBeenCalled();
});

it("opens the same Guest Trip local currency without enabling Account preparation modules", async () => {
  const id = "guest-currency";
  vi.mocked(readLocalTripPrincipal).mockResolvedValue({
    kind: "GUEST",
    localId: "00000000-0000-4000-8000-000000000001",
  });
  vi.mocked(readCommittedLocalSession).mockResolvedValue(null);
  const local = { ...trip(id, "Guest currency"), syncFormatVersion: 2 as const };
  const repo = repository([local]);
  vi.mocked(repo.readDeferredMetadataEditBase).mockResolvedValue({
    metadata: {
      name: local.name,
      destination: null,
      startDate: null,
      endDate: null,
      destinations: [],
    },
  } as any);
  state.repo.mockResolvedValue(repo);
  guestCurrency.readSetup.mockResolvedValue({
    context: {
      accountId: "00000000-0000-4000-8000-000000000001",
      tripId: id,
      generation: getAccountGeneration(),
    },
    currency: {
      state: "AVAILABLE",
      code: "NZD",
      scale: 2,
      permission: "OWNER",
      lock: "NOT_OBSERVED",
    },
    members: { state: "UNKNOWN" },
    invitations: "UNKNOWN",
    connections: "UNKNOWN",
  });
  props.tripId = id;
  render();
  await flush();
  render();
  await button("tripHome.edit").onPress();
  await flush();
  render();
  const currency = state.nodes.find((node) => node.label === "tripForm.currency")!;
  expect(currency.disabled).toBe(false);
  currency.onPress();
  render();
  expect(state.nodes.find((node) => node.currencyScreen)?.currencyScreen.journeyId).toBe(
    id,
  );
  expect(state.preparation.tripId).toBe(id);
});

it.each(["Upcoming", "Undated"])(
  "shows existing Guest %s Preparation without Account-only modules",
  async (lifecycle) => {
    const local = {
      ...trip("guest-preparation", "Guest preparation"),
      syncFormatVersion: 2 as const,
      startDate: lifecycle === "Upcoming" ? "2099-11-08" : null,
      endDate: lifecycle === "Upcoming" ? "2099-11-10" : null,
    };
    vi.mocked(readLocalTripPrincipal).mockResolvedValue({
      kind: "GUEST",
      localId: "00000000-0000-4000-8000-000000000001",
    });
    vi.mocked(readCommittedLocalSession).mockResolvedValue(null);
    state.repo.mockResolvedValue(repository([local]));
    state.preparationWidget = {
      id: "preparation",
      title: "Prepare",
      content: createElement("div", null, "Existing preparation"),
    };
    props.tripId = local.id;
    render();
    await flush();
    const html = render();
    expect(state.preparation.tripId).toBe(local.id);
    expect(state.preparation.undated).toBe(lifecycle === "Undated");
    state.preparation.onSetup(null);
    render();
    expect(state.nodes.find((node) => node.frame)?.frame.widgets).toEqual([]);
    state.preparation.onPreparationReady();
    render();
    expect(
      state.nodes
        .find((node) => node.frame)
        ?.frame.widgets.map((widget: TripHomeWidget) => widget.id),
    ).toContain("preparation");
    expect(html).not.toContain("data-trip-photos");
    expect(state.discovery).not.toHaveBeenCalled();
  },
);

it("F02 actual Account caller never shows first-Trip empty while cold history restore is unknown", async () => {
  state.realTripList = true;
  const accountId = "10000000-0000-4000-8000-000000000001";
  vi.mocked(readLocalTripPrincipal).mockResolvedValue({ kind: "ACCOUNT", accountId });
  const local = repository();
  state.repo.mockResolvedValue(local);
  let rows: any[] = [];
  state.discovery.mockResolvedValue({
    readMerged: async () => ({ cachedAt: null, trips: rows }),
  });
  render();
  await flush();
  const unknown = render();
  expect(unknown).not.toContain("myTrips.emptyTitle");
  expect(unknown).toContain("data-my-trips-skeleton");
  rows = [
    { ...trip("history-trip", "Historical Trip"), localStatus: null, remoteListed: true },
  ];
  emitRestore("CONFIRMED");
  await flush();
  const ready = render();
  expect(ready).toContain("Historical Trip");
  expect(ready).not.toContain("myTrips.emptyTitle");
});

it("F02 historical cachedAt and cache-only refresh cannot confirm a cold empty Account", async () => {
  normalRestoreList();
  state.discovery.mockResolvedValue({
    readMerged: async () => ({ cachedAt: "2026-10-31T00:00:00Z", trips: [] }),
  });
  render();
  await flush();
  expect(render()).toContain("data-my-trips-skeleton");
  state.focusReturned = true;
  render();
  state.focusReturned = false;
  await flush();
  expect(render()).not.toContain("myTrips.emptyTitle");
  emitRestore("CONFIRMED");
  await flush();
  expect(render()).toContain("myTrips.emptyTitle");
});

it("F02 confirmed empty Account keeps its entry points during background discovery", async () => {
  normalRestoreList();
  let rows: any[] = [];
  let cachedAt: string | null = null;
  state.discovery.mockResolvedValue({
    readMerged: async () => ({ cachedAt, trips: rows }),
  });
  render();
  await flush();
  emitRestore("CONFIRMED", true);
  await flush();
  expect(render()).not.toContain("myTrips.emptyTitle");
  cachedAt = "2026-12-11T00:00:00Z";
  for (const status of ["CONFIRMED", "RESTORING", "UNAVAILABLE", "RESTORING"] as const) {
    emitRestore(status, true);
    await flush();
    const html = render();
    expect(html).toContain("actionIsland.importPlans");
    expect(html).toContain("actionIsland.createManually");
    expect(html).not.toContain("data-my-trips-skeleton");
  }
  rows = [{ ...trip("new-trip", "New Trip"), localStatus: null, remoteListed: true }];
  emitRestore("CONFIRMED");
  await flush();
  expect(render()).toContain("New Trip");
  expect(render()).not.toContain("myTrips.emptyTitle");
});

it("keeps the welcome hero shared and sends each identity only to its authorized action", async () => {
  normalRestoreList();
  emitRestore("CONFIRMED", true);
  render();
  await flush();
  const account = render();
  expect(account).toContain("data-my-trips-hero");
  expect(account).toContain("myTrips.planWithAi");
  expect(account).not.toContain("myTrips.guestSignIn");
  state.nodes.find((node) => node.accessibilityLabel === "myTrips.planWithAi")!.onPress();
  expect(router.push).toHaveBeenLastCalledWith("/settings-ai-connections");

  advanceAccountGeneration();
  vi.mocked(readLocalTripPrincipal).mockResolvedValue({ kind: "GUEST", localId: "guest-welcome" });
  vi.mocked(readCommittedLocalSession).mockResolvedValue(null);
  render();
  await flush();
  const guest = render();
  expect(guest).toContain("data-my-trips-hero");
  expect(guest).toContain("actionIsland.importPlans");
  expect(guest).toContain("actionIsland.createManually");
  expect(guest).toContain("myTrips.guestSignIn");
  expect(guest).not.toContain("myTrips.planWithAi");
  const priorPushCount = vi.mocked(router.push).mock.calls.length;
  button("myTrips.guestSignIn").onPress();
  expect(props.onMyTripsSignIn).toHaveBeenCalledExactlyOnceWith("SIGN_IN");
  expect(render()).toContain("data-my-trips-hero");
  expect(router.push).toHaveBeenCalledTimes(priorPushCount);
  state.nodes.find((node) => node.accessibilityLabel === "actionIsland.importPlans")!.onPress();
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: "/import-plans",
    params: { origin: "TRIPS", originGeneration: String(getAccountGeneration()), importOriginRouteKey: "workspace" },
  });
});

it("gives an already signed-out iPhone the visitor sign-in block", async () => {
  normalRestoreList();
  vi.mocked(readLocalTripPrincipal).mockResolvedValue({ kind: "SIGNED_OUT" });
  vi.mocked(readCommittedLocalSession).mockResolvedValue(null);
  render();
  await flush();
  const page = render();
  expect(page).toContain("myTrips.importHint");
  expect(page).toContain("myTrips.createHint");
  expect(page).toContain("myTrips.guestSignIn");
  expect(page).not.toContain("myTrips.planWithAi");
  state.nodes.find((node) => node.accessibilityLabel === "actionIsland.importPlans")!.onPress();
  state.nodes.find((node) => node.accessibilityLabel === "actionIsland.createManually")!.onPress();
  expect(props.onMyTripsSignIn.mock.calls).toEqual([["IMPORT"], ["CREATE"]]);
});

it("keeps the visitor sign-in offer without claiming previous sign-in when no principal is stored", async () => {
  normalRestoreList();
  vi.mocked(readLocalTripPrincipal).mockResolvedValue(null);
  vi.mocked(readCommittedLocalSession).mockResolvedValue(null);
  render();
  await flush();
  expect(render()).toContain("myTrips.guestSignIn");
  button("myTrips.guestSignIn").onPress();
  expect(props.onMyTripsSignIn).toHaveBeenCalledExactlyOnceWith("SIGN_IN");
});

it("F02 cached Trips remain visible during unavailable/offline restore", async () => {
  normalRestoreList();
  state.repo.mockResolvedValue(repository([trip("cached", "Offline cached Trip")]));
  emitRestore("UNAVAILABLE");
  render();
  await flush();
  const html = render();
  expect(html).toContain("Offline cached Trip");
  expect(html).not.toContain("myTrips.emptyTitle");
  expect(html).not.toContain("data-my-trips-skeleton");
});

it("F02 restore failure offers the existing retry and invokes account Downstream before reload", async () => {
  normalRestoreList();
  render();
  await flush();
  render();
  emitRestore("UNAVAILABLE");
  await flush();
  const failed = render();
  expect(failed).toContain("myTrips.loadFailed");
  expect(failed).not.toContain("myTrips.emptyTitle");
  restore.refresh.mockImplementation(async () => emitRestore("CONFIRMED"));
  button("common.tryAgain").onPress();
  await flush();
  expect(restore.refresh).toHaveBeenCalledOnce();
  expect(render()).toContain("myTrips.emptyTitle");
});

it("F02 unresolved restore has a bounded wait and does not become first-Trip empty", async () => {
  vi.useFakeTimers();
  try {
    normalRestoreList();
    restore.refresh.mockReturnValue(new Promise(() => {}));
    render();
    await flush();
    state.forceEffects = true;
    render();
    state.forceEffects = false;
    await flush();
    await vi.advanceTimersByTimeAsync(20_001);
    const html = render();
    expect(html).toContain("myTrips.loadFailed");
    expect(html).not.toContain("myTrips.emptyTitle");
    state.cleanups.forEach((cleanup) => cleanup());
    state.cleanups = [];
  } finally {
    vi.useRealTimers();
  }
});

it("F02 old Account confirmation and cached list do not survive a generation switch", async () => {
  normalRestoreList();
  state.repo.mockResolvedValue(repository([trip("a", "Private Account A Trip")]));
  emitRestore("CONFIRMED");
  render();
  await flush();
  expect(render()).toContain("Private Account A Trip");
  advanceAccountGeneration();
  const accountId = "20000000-0000-4000-8000-000000000002";
  vi.mocked(readLocalTripPrincipal).mockResolvedValue({ kind: "ACCOUNT", accountId });
  vi.mocked(readCommittedLocalSession).mockResolvedValue({
    identity: { userId: accountId },
  } as never);
  state.repo.mockResolvedValue(repository());
  render();
  await flush();
  const next = render();
  expect(next).not.toContain("Private Account A Trip");
  expect(next).not.toContain("myTrips.emptyTitle");
  expect(next).toContain("data-my-trips-skeleton");
});

it("F02 a confirmed network checkpoint cannot conceal a failed local discovery cache read", async () => {
  normalRestoreList();
  emitRestore("CONFIRMED");
  state.discovery.mockResolvedValue({
    readMerged: async () => {
      throw Error("CACHE_READ_FAILED");
    },
  });
  render();
  await flush();
  const html = render();
  expect(html).toContain("myTrips.loadFailed");
  expect(html).not.toContain("myTrips.emptyTitle");
});

it("F02 failed refresh of a previously confirmed empty list becomes unavailable, not first-Trip empty", async () => {
  normalRestoreList();
  emitRestore("CONFIRMED");
  const local = repository();
  state.repo.mockResolvedValue(local);
  render();
  await flush();
  expect(render()).toContain("myTrips.emptyTitle");
  vi.mocked(local.listTrips).mockRejectedValue(Error("LOCAL_READ_FAILED"));
  state.focusReturned = true;
  render();
  state.focusReturned = false;
  await flush();
  await vi.waitFor(() => expect(render()).toContain("myTrips.loadFailed"));
  const html = render();
  expect(html).not.toContain("myTrips.emptyTitle");
});

it("F02 discovery completion rereads cache and fences a late earlier empty read", async () => {
  normalRestoreList();
  const earlier = deferred<{ cachedAt: string | null; trips: any[] }>();
  const readMerged = vi
    .fn()
    .mockReturnValueOnce(earlier.promise)
    .mockResolvedValue({
      cachedAt: "2026-11-04T00:00:00Z",
      trips: [
        {
          ...trip("history", "Restored current history"),
          localStatus: null,
          remoteListed: true,
        },
      ],
    });
  state.discovery.mockResolvedValue({ readMerged });
  render();
  await flush();
  expect(readMerged).toHaveBeenCalledOnce();
  emitRestore("CONFIRMED");
  await flush();
  expect(render()).toContain("Restored current history");
  earlier.resolve({ cachedAt: null, trips: [] });
  await flush();
  const html = render();
  expect(html).toContain("Restored current history");
  expect(html).not.toContain("myTrips.emptyTitle");
});

it("F02 same-scope remote-only cache survives a discovery read failure without leaking into a new Account", async () => {
  normalRestoreList();
  const readMerged = vi.fn().mockResolvedValue({
    cachedAt: "2026-11-04T00:00:00Z",
    trips: [
      {
        ...trip("remote-only", "Qualified remote cached Trip"),
        localStatus: null,
        remoteListed: true,
      },
    ],
  });
  state.discovery.mockResolvedValue({ readMerged, readRevokedTripIds: async () => new Set() });
  render();
  await flush();
  expect(render()).toContain("Qualified remote cached Trip");
  readMerged.mockRejectedValue(Error("DISCOVERY_CACHE_READ_FAILED"));
  state.focusReturned = true;
  render();
  state.focusReturned = false;
  await flush();
  await flush(); // The preserved-list path rechecks principal and Session after the failed read.
  const failed = render();
  expect(failed).toContain("Qualified remote cached Trip");
  expect(failed).toContain("myTrips.loadFailed");
  expect(failed).not.toContain("myTrips.emptyTitle");
  advanceAccountGeneration();
  const accountId = "20000000-0000-4000-8000-000000000002";
  vi.mocked(readLocalTripPrincipal).mockResolvedValue({ kind: "ACCOUNT", accountId });
  vi.mocked(readCommittedLocalSession).mockResolvedValue({
    identity: { userId: accountId },
  } as never);
  state.repo.mockResolvedValue(repository([trip("fresh-local", "Fresh local B Trip")]));
  render();
  await flush();
  const next = render();
  expect(next).toContain("Fresh local B Trip");
  expect(next).not.toContain("Qualified remote cached Trip");
  expect(next).not.toContain("myTrips.emptyTitle");
});

it("removes confirmed revocations from retained My Trips when discovery is unavailable", async () => {
  normalRestoreList();
  const readMerged = vi.fn().mockResolvedValue({
    cachedAt: "2026-11-04T00:00:00Z",
    trips: [
      { ...trip("removed", "Revoked remote Trip"), localStatus: null, remoteListed: true },
      { ...trip("retained", "Still accessible Trip"), localStatus: null, remoteListed: true },
    ],
  });
  const readRevokedTripIds = vi.fn().mockResolvedValue(new Set(["removed"]));
  state.discovery.mockResolvedValue({ readMerged, readRevokedTripIds });
  render();
  await flush();
  expect(render()).toContain("Revoked remote Trip");

  readMerged.mockRejectedValue(Error("DISCOVERY_CACHE_READ_FAILED"));
  state.focusReturned = true;
  render();
  state.focusReturned = false;
  await flush();
  await flush();
  const failed = render();
  expect(failed).toContain("myTrips.loadFailed");
  expect(failed).toContain("Still accessible Trip");
  expect(failed).not.toContain("Revoked remote Trip");
  expect(readRevokedTripIds).toHaveBeenCalledWith({
    accountId: (await readLocalTripPrincipal() as { accountId: string }).accountId,
    generation: getAccountGeneration(),
  });
});

it("does not offer the empty-state create action when a failed local read removes the final revoked Trip", async () => {
  normalRestoreList();
  const local = repository([trip("revoked-local", "Revoked local Trip")]);
  state.repo.mockResolvedValue(local);
  state.discovery.mockResolvedValue({
    readMerged: async () => ({ cachedAt: null, trips: [] }),
    readRevokedTripIds: async () => new Set(["revoked-local"]),
  });
  render();
  await flush();
  expect(render()).toContain("Revoked local Trip");

  vi.mocked(local.listTrips).mockRejectedValue(Error("LOCAL_LIST_FAILED"));
  state.focusReturned = true;
  render();
  state.focusReturned = false;
  await vi.waitFor(() => expect(render()).toContain("myTrips.loadFailed"));
  const failed = render();
  expect(failed).not.toContain("Revoked local Trip");
  expect(failed).not.toContain("myTrips.emptyTitle");
});

it("F02 mixed cache failure retains same-scope remote Trips while applying fresh local rows and ID deduplication", async () => {
  normalRestoreList();
  const local = repository([trip("local-a", "Original mixed local")]);
  state.repo.mockResolvedValue(local);
  const readMerged = vi
    .fn()
    .mockResolvedValue({
      cachedAt: "2026-11-04T00:00:00Z",
      trips: [
        {
          ...trip("remote-r", "Qualified mixed remote Trip"),
          localStatus: null,
          remoteListed: true,
        },
      ],
    });
  state.discovery.mockResolvedValue({ readMerged, readRevokedTripIds: async () => new Set() });
  render();
  await flush();
  expect(render()).toContain("Qualified mixed remote Trip");
  vi.mocked(local.listTrips).mockResolvedValue([
    trip("local-a", "Fresh mixed local"),
    trip("local-new", "Newly added local"),
  ]);
  readMerged.mockRejectedValue(Error("DISCOVERY_CACHE_READ_FAILED"));
  state.focusReturned = true;
  render();
  state.focusReturned = false;
  await flush();
  await flush(); // Existing failure retention revalidates the current principal and Session.
  const mixed = render();
  expect(mixed).toContain("Qualified mixed remote Trip");
  expect(mixed).toContain("Fresh mixed local");
  expect(mixed).toContain("Newly added local");
  expect(mixed).toContain("myTrips.loadFailed");
  expect(mixed).not.toContain("myTrips.emptyTitle");
  vi.mocked(local.listTrips).mockResolvedValue([
    trip("local-a", "Fresh mixed local"),
    trip("remote-r", "Remote now local"),
  ]);
  state.focusReturned = true;
  render();
  state.focusReturned = false;
  await flush();
  await flush();
  const deduplicated = render();
  expect(deduplicated).toContain("Remote now local");
  expect(deduplicated).not.toContain("Qualified mixed remote Trip");
});

it("notifies the retained parent only after the original Trip dates commit without adding an Item", async () => {
  const current = {
    ...trip("range-trip", "Range Trip"),
    startDate: "2026-11-05",
    endDate: "2026-11-08",
  };
  const repo = repository([current]);
  vi.mocked(repo.updateMetadata).mockImplementation(async (edit) => {
    Object.assign(current, edit.after);
  });
  state.repo.mockResolvedValue(repo);
  props.tripId = current.id;
  render();
  await flush();
  render();
  await button("tripHome.edit").onPress();
  await flush();
  render();
  state.nodes
    .find((node) => node.calendarRange)!
    .calendarRange.onChange({ start: "2026-11-02", end: "2026-11-08" });
  render();
  button("ui.save").onPress();
  await flush();
  render();
  expect(await repo.getTrip(current.id)).toMatchObject({
    startDate: "2026-11-02",
    endDate: "2026-11-08",
  });
  expect(props.onTripMetadataSaved).toHaveBeenCalledExactlyOnceWith(
    current.id,
    getAccountGeneration(),
  );
  expect(repo.addItem).not.toHaveBeenCalled();
});

it("commits date range through real SQLite and notifies before any Item creation or cloud acceptance", async () => {
  const sql = new DatabaseSync(":memory:");
  try {
    for (const migration of migrations) sql.exec(migration.sql);
    const database = {
      async getFirstAsync<T>(query: string, ...args: unknown[]) {
        return (sql.prepare(query).get(...(args as never[])) ?? null) as T | null;
      },
      async getAllAsync<T>(query: string, ...args: unknown[]) {
        return sql.prepare(query).all(...(args as never[])) as T[];
      },
      async runAsync(query: string, ...args: unknown[]) {
        return sql.prepare(query).run(...(args as never[])) as never;
      },
      async withTransactionAsync(work: () => Promise<void>) {
        sql.exec("BEGIN");
        try {
          await work();
          sql.exec("COMMIT");
        } catch (error) {
          sql.exec("ROLLBACK");
          throw error;
        }
      },
    };
    const { createTripRepository } = await vi.importActual<
      typeof import("@/data/repositories/tripRepository")
    >("@/data/repositories/tripRepository");
    const core = { captureContext: vi.fn(), enqueue: vi.fn(), pending: vi.fn() };
    const repo = createTripRepository(
      database,
      async () => account,
      core,
      () => "2026-11-05T00:00:00Z",
      async () => "QA Creator",
    );
    const account = randomUUID();
    const operationId = randomUUID();
    const current = await repo.createTrip({
      tripId: randomUUID(),
      operationId,
      name: "SQLite range",
      startDate: "2026-11-05",
      endDate: "2026-11-08",
    });
    const originalCreate = sql
      .prepare("SELECT payload_json FROM sync_operations WHERE id=?")
      .get(operationId)?.payload_json;
    const addItem = vi.spyOn(repo, "addItem");
    state.repo.mockResolvedValue(repo);
    props.tripId = current.id;
    render();
    await vi.waitFor(() => {
      render();
      expect(button("tripHome.edit")).toBeDefined();
    });
    await button("tripHome.edit").onPress();
    await flush();
    render();
    state.nodes
      .find((node) => node.calendarRange)!
      .calendarRange.onChange({ start: "2026-11-02", end: "2026-11-08" });
    render();
    button("ui.save").onPress();
    await vi.waitFor(() =>
      expect(props.onTripMetadataSaved).toHaveBeenCalledExactlyOnceWith(
        current.id,
        getAccountGeneration(),
      ),
    );
    expect(await repo.getTrip(current.id)).toMatchObject({
      id: current.id,
      startDate: "2026-11-02",
      endDate: "2026-11-08",
      syncStatus: "PENDING_CREATE",
    });
    expect(
      sql.prepare("SELECT payload_json FROM sync_operations WHERE id=?").get(operationId)
        ?.payload_json,
    ).toBe(originalCreate);
    expect(
      sql
        .prepare(
          "SELECT COUNT(*) AS count FROM sync_operations WHERE operation_type='UPDATE_TRIP_METADATA'",
        )
        .get()?.count,
    ).toBe(1);
    expect(addItem).not.toHaveBeenCalled();
    expect(core.enqueue).not.toHaveBeenCalled();
  } finally {
    sql.close();
  }
});

it.each(["cancel", "failure", "generation"])(
  "does not notify a Trip metadata commit on %s",
  async (kind) => {
    const current = {
      ...trip("guarded-range", "Guarded range"),
      startDate: "2026-11-05",
      endDate: "2026-11-08",
    };
    const repo = repository([current]);
    state.repo.mockResolvedValue(repo);
    props.tripId = current.id;
    render();
    await flush();
    render();
    await button("tripHome.edit").onPress();
    await flush();
    render();
    state.nodes
      .find((node) => node.calendarRange)!
      .calendarRange.onChange({ start: "2026-11-02", end: "2026-11-08" });
    render();
    if (kind === "cancel") {
      button("common.cancel").onPress();
      state.alert.mock.lastCall![2][1].onPress();
    } else if (kind === "failure") {
      vi.mocked(repo.updateMetadata).mockRejectedValueOnce(new Error("write rejected"));
      button("ui.save").onPress();
      await flush();
    } else {
      const pending = deferred<void>();
      vi.mocked(repo.updateMetadata).mockImplementationOnce(() => pending.promise);
      button("ui.save").onPress();
      await flush();
      advanceAccountGeneration();
      pending.resolve();
      await flush();
    }
    expect(props.onTripMetadataSaved).not.toHaveBeenCalled();
  },
);

vi.mock("expo-router", () => ({
  router: { push: vi.fn(), replace: vi.fn() },
  useNavigation: () => ({
    isFocused: () => state.focused && !state.coverAboveHome,
    getState: () => ({
      key: "root",
      index: state.coverAboveHome ? 1 : 0,
      routes: [
        { key: "workspace", name: "trip-home", params: { tripId: props.tripId, view: state.routeView } },
        ...(state.coverAboveHome ? [{ key: "cover", name: "trip-cover-picker" }] : []),
      ],
    }),
    getParent: () => undefined,
    addListener: (_event: "blur", callback: () => void) => {
      state.blur = callback;
      return () => { if (state.blur === callback) state.blur = null; };
    },
  }),
  useFocusEffect: (callback: () => void | (() => void)) => {
    if (state.focused && (state.mount || state.forceEffects || state.focusReturned))
      state.effects.push(callback);
  },
}));

vi.mock("expo-router/react-navigation", () => ({
  useRoute: () => ({ key: "workspace", params: { tripId: props.tripId, view: state.routeView } }),
}));

vi.mock("./MyTripsHero", () => ({ MyTripsHero: () => createElement("div", { "data-my-trips-hero": true }) }));

vi.mock("./TripViewContext", () => ({
  useTripView: () => ({ publishQuickActions: state.publish, localOutcome: null }),
}));

vi.mock("@/components/SheetHeader", () => ({
  SheetHeader: (p: any) => {
    state.nodes.push({ label: p.leftLabel ?? "common.close", onPress: p.onLeft });
    if (p.onRight)
      state.nodes.push({
        label: p.rightLabel,
        onPress: p.onRight,
        disabled: p.rightDisabled,
      });
    return null;
  },
}));

vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  SafeAreaProvider: "div",
  SafeAreaView: "div",
}));

const structuredFixture = () => {
  const id = "10000000-0000-4000-8000-000000000002";
  const destination = {
    destinationId: "10000000-0000-4000-8000-000000000005",
    displayLabel: "Tokyo",
    source: "MANUAL" as const,
  };
  const current = {
    ...trip(id, "Original"),
    syncFormatVersion: 2 as const,
    destinations: [{ ...destination, ordinal: 0 }],
  };
  const confirmed = {
    formatVersion: 3 as const,
    actorAccountId: "10000000-0000-4000-8000-000000000001",
    tripId: id,
    metadataRevision: 7,
    metadata: {
      name: "Original",
      destination: null,
      startDate: null,
      endDate: null,
      destinations: [destination],
    },
  };
  return { current, confirmed };
};

vi.mock("@/data/auth/localTripAccess", async () => ({
  readLocalTripPrincipal: vi.fn(async () => ({
    kind: "ACCOUNT",
    accountId: "test-account",
  })),
  ...(await import("@/data/repositories/tripRepository")),
  ...(await import("@/data/repositories/tripDayFeedRepository")),
  kickLocalTripSync: vi.fn(async () => {}),
}));

it("keeps New Trip blank until an exact retained slot is selected and saves its original IDs", async () => {
  const slot = { adoptionId: "original-adoption", id: "original-slot", sha256: "original-hash" };
  const operation = {
    tripId: "00000000-0000-4000-8000-000000000011",
    operationId: "00000000-0000-4000-8000-000000000012",
  };
  const snapshot = {
    draftId: "original-draft",
    value: { operation, name: "Original trip draft", start: "2026-11-27", end: "", destinations: [],
      selfNickname: "Owner", knownSelfName: "", travelers: [] },
  };
  retainedTrip.list.mockResolvedValue([{ slot, snapshot }]);
  retainedTrip.read.mockResolvedValue(snapshot);
  const repo = repository();
  state.repo.mockResolvedValue(repo);
  props.mode = "CREATE";
  render();
  await flush();
  state.forceEffects = true;
  render();
  state.forceEffects = false;
  await flush();
  render();
  expect(state.nodes.find(node => node.createFields)?.createFields.name).toBe("");
  expect(retainedTrip.read).not.toHaveBeenCalled();
  button("tripCreate.resumeDraft").onPress();
  await flush();
  render();
  expect(state.nodes.find(node => node.createFields)?.createFields.name).toBe("Original trip draft");
  expect(retainedTrip.read).toHaveBeenCalledWith(expect.anything(), slot);
  expect(repo.createTrip).not.toHaveBeenCalled();
  button("createTripV2.create").onPress();
  await vi.waitFor(() => expect(repo.createTrip).toHaveBeenCalledWith(expect.objectContaining({
    ...operation, adoptedDraftSlot: slot, name: "Original trip draft",
  })));
  expect(retainedTrip.dismiss).toHaveBeenCalledWith(expect.anything(), slot);
});

async function mountGuestCreateDraft() {
  vi.mocked(readLocalTripPrincipal).mockResolvedValue({
    kind: "GUEST",
    localId: "00000000-0000-4000-8000-000000000001",
  });
  vi.mocked(readCommittedLocalSession).mockResolvedValue(null);
  state.repo.mockResolvedValue(repository());
  props.mode = "CREATE";
  render();
  await flush();
  state.forceEffects = true;
  render();
  state.forceEffects = false;
  await flush();
  render();
  return state.nodes.find((node) => node.createFields)!.createFields;
}

const guestDraftScope = () => ({
  kind: "GUEST" as const,
  localId: "00000000-0000-4000-8000-000000000001",
  generation: getAccountGeneration(),
});

function normalRestoreList() {
  state.realTripList = true;
  vi.mocked(readLocalTripPrincipal).mockResolvedValue({
    kind: "ACCOUNT",
    accountId: "10000000-0000-4000-8000-000000000001",
  });
  state.repo.mockResolvedValue(repository());
  state.discovery.mockResolvedValue({
    readMerged: async () => ({ cachedAt: "2026-12-11T00:00:00Z", trips: [] }),
  });
}

function emitRestore(
  status: "RESTORING" | "CONFIRMED" | "UNAVAILABLE",
  hasConfirmedSnapshot = status === "CONFIRMED",
) {
  restore.observation = {
    scope: {
      accountId: "10000000-0000-4000-8000-000000000001",
      generation: getAccountGeneration(),
    },
    status,
    hasConfirmedSnapshot,
  };
  for (const listener of restore.listeners) listener(restore.observation);
}

it("keeps the Trip Home skeleton until its own workspace metadata resolves", async () => {
  props.tripId = "waiting-trip";
  const request = deferred<ReturnType<typeof repository>>();
  state.repo.mockReturnValue(request.promise);
  expect(render()).toContain('aria-label="dayFeed.loading"');
  await flush();
  expect(render()).toContain('aria-label="dayFeed.loading"');
  request.resolve(repository([trip("waiting-trip", "Verified waiting Trip")]));
  await flush();
  expect(render()).toContain("Verified waiting Trip");
});
