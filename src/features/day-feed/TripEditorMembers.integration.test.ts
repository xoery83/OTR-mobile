import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { migrations } from "@/data/db/migrations";
import {
  advanceAccountGeneration,
  getAccountGeneration,
} from "@/data/auth/accountGeneration";
import { createTripRepository } from "@/data/repositories/tripRepository";
import {
  createTripPreparationSetupRepository,
  type TripPreparationSetup,
} from "@/data/repositories/tripPreparationSetupRepository";
import type { Trip } from "@/domain/trip/types";
import { UiText } from "@/ui/controls";
import { UiFormRow } from "@/ui/forms";
import { Modal } from "react-native";
import { SheetHeader } from "@/components/SheetHeader";
import { TripBasicEditor } from "./TripBasicEditor";
import { TripMetadataFields } from "./TripMetadataFields";
import { TripCoverPicker } from "./TripCoverPicker";
import { TripMembersSummary } from "./TripSetupRows";
import { TripMembersRoster, TripMembersSheet } from "./TripMembersSheet";
import { PersonAvatar, PersonIdentity, PersonRow, PersonStatus } from "@/features/people/PersonRow";

vi.mock("@/components/AppIcon", () => ({ AppIcon: "AppIcon" }));
vi.mock("expo-router", () => ({ router: { push: vi.fn() } }));

const sync = vi.hoisted(() => ({
  callback: undefined as undefined | ((event: {accountId: string; generation: number; journeyIds: string[]}) => void),
  read: vi.fn(),
  readTravelerAuthority: vi.fn(),
}));
vi.mock("@/data/repositories/tripPersonManagementRepository", () => ({
  listPersonManagementOverlay: vi.fn().mockResolvedValue([]),
}));
vi.mock("@/data/repositories/tripPersonCloudCreateRepository", () => ({
  readExistingTravelerAuthority: sync.readTravelerAuthority,
}));
vi.mock("@/data/operations/ledgerActivity", () => ({
  subscribeLedgerOperationalSyncCompletion: (callback: typeof sync.callback) => {
    sync.callback = callback;
    return () => { sync.callback = undefined; };
  },
}));
const hooks = vi.hoisted(() => ({
  values: [] as any[],
  refs: [] as any[],
  cursor: 0,
  refCursor: 0,
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useEffect: (effect: () => void) => { effect(); },
  useLayoutEffect: (effect: () => void) => { effect(); },
  useCallback: (callback: unknown) => callback,
  useState: (initial: any) => {
    const i = hooks.cursor++;
    if (!(i in hooks.values))
      hooks.values[i] = typeof initial === "function" ? initial() : initial;
    const values = hooks.values;
    return [
      values[i],
      (value: any) => {
        values[i] = typeof value === "function" ? value(values[i]) : value;
      },
    ];
  },
  useRef: (initial: any) => (hooks.refs[hooks.refCursor++] ??= { current: initial }),
}));
vi.mock("expo-image-picker", () => ({ launchImageLibraryAsync: vi.fn() }));
vi.mock("@/features/people/AddTravelerSheet", () => ({
  AddTravelerSheet: "AddTravelerSheet",
}));
vi.mock("@/data/files/tripPhotoFileStore", () => ({
  retainTripPhoto: vi.fn(),
  resolveRetainedTripPhoto: vi.fn(),
  discardRetainedTripPhoto: vi.fn(),
}));
vi.mock("react-native", () => ({
  View: "View",
  Pressable: "Pressable",
  Modal: "Modal",
  ScrollView: "ScrollView",
  Alert: { alert: vi.fn() },
  StyleSheet: { create: (s: any) => s },
}));
vi.mock("react-native-safe-area-context", () => ({ SafeAreaView: "SafeAreaView" }));
vi.mock("@/features/ledger/CurrencySettingsScreen", () => ({
  CurrencySettingsScreen: "CurrencySettingsScreen",
}));
vi.mock("@/components/SheetHeader", () => ({ SheetHeader: "SheetHeader" }));
vi.mock("@/ui/controls", () => ({
  UiText: "UiText",
  UiButton: "UiButton",
  UiSection: "UiSection",
}));
vi.mock("@/ui/forms", () => ({ UiFormRow: "UiFormRow" }));
vi.mock("@/ui/theme", () => ({ useThemedStyles: () => ({}), useUiTheme: () => ({}) }));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: () => "en" }));
vi.mock("@/ui/locale", () => ({
  t: (key: string, params: any = {}) => [key, ...Object.values(params)].join(":"),
  formatUiNumber: String,
}));
vi.mock("./CreateTripDestinations", () => ({
  CreateTripDestinations: "CreateTripDestinations",
}));
vi.mock("./TripMetadataFields", () => ({ TripMetadataFields: "TripMetadataFields" }));
vi.mock("./TripCoverPicker", () => ({ TripCoverPicker: "TripCoverPicker" }));
vi.mock("./TripCoverVisual", () => ({ TripCoverVisual: "TripCoverVisual" }));
vi.mock("./tripCovers", () => ({ tripCoverSource: () => 1 }));
vi.mock("./TripCalendarRangeField", () => ({ tripRangeLabel: () => "range" }));
vi.mock("@/data/db/database", () => ({ readInitializedDatabase: vi.fn() }));
vi.mock("@/data/auth/authRepository", () => ({
  requireActiveUserId: vi.fn(),
  readCommittedLocalPrincipal: vi.fn(),
  readLocalSession: vi.fn(),
}));

type Node = ReactElement<any>;
function nodes(node: ReactNode): Node[] {
  return isValidElement(node)
    ? [node as Node, ...Children.toArray((node as Node).props.children).flatMap(nodes)]
    : [];
}
function rosterNodes(props: Parameters<typeof TripMembersRoster>[0]) {
  const elements = nodes(TripMembersRoster(props));
  for (const row of elements.filter(element => element.type === PersonRow)) {
    const contents = nodes(PersonRow(row.props as Parameters<typeof PersonRow>[0]));
    elements.push(...contents);
    for (const identity of contents.filter(element => element.type === PersonIdentity)) {
      const details = nodes(PersonIdentity(identity.props as Parameters<typeof PersonIdentity>[0]));
      elements.push(...details);
      for (const status of details.filter(element => element.type === PersonStatus)) {
        elements.push(...nodes(PersonStatus(status.props as Parameters<typeof PersonStatus>[0])));
      }
    }
  }
  return elements;
}
function membersBody(props: Parameters<typeof TripMembersSheet>[0]) {
  hooks.cursor = hooks.refCursor = 0;
  // Exercise the standalone roster here; the hosted owner is covered by hostedTripMembers.test.ts.
  const mounted = TripMembersSheet({ ...props, tripId: undefined });
  if (!mounted) return [];
  const shell = nodes((mounted.type as any)(mounted.props));
  const roster = shell.find((node) => node.type === TripMembersRoster);
  return roster ? [...shell, ...rosterNodes(roster.props)] : shell;
}
function remount() {
  hooks.values = [];
  hooks.refs = [];
  hooks.cursor = hooks.refCursor = 0;
}
beforeEach(remount);
const connections: DatabaseSync[] = [],
  folders: string[] = [];
afterEach(() => {
  for (const sql of connections.splice(0)) {
    try {
      sql.close();
    } catch {}
  }
  for (const folder of folders.splice(0))
    rmSync(folder, { recursive: true, force: true });
});
function fixture(path = ":memory:", originalAccount = randomUUID(), initialize = true) {
  const sql = new DatabaseSync(path);
  connections.push(sql);
  if (initialize) for (const migration of migrations) sql.exec(migration.sql);
  let account = originalAccount,
    failQueue = false;
  const database = {
    async getFirstAsync<T>(query: string, ...args: unknown[]) {
      return (sql.prepare(query).get(...(args as never[])) ?? null) as T | null;
    },
    async getAllAsync<T>(query: string, ...args: unknown[]) {
      return sql.prepare(query).all(...(args as never[])) as T[];
    },
    async runAsync(query: string, ...args: unknown[]) {
      if (failQueue && query.startsWith("INSERT INTO sync_operations")) {
        failQueue = false;
        throw new Error("QUEUE_WRITE_FAILED");
      }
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
  const identity = async () => account;
  const repo = createTripRepository(
    database,
    identity,
    { captureContext: vi.fn(), enqueue: vi.fn(), pending: vi.fn() },
    () => "2026-10-17T10:00:00Z",
    async () => "Creator",
  );
  return {
    sql,
    database,
    repo,
    originalAccount,
    setup: createTripPreparationSetupRepository(database, identity),
    failNextQueue: () => {
      failQueue = true;
    },
    switchAccount: () => {
      account = randomUUID();
      advanceAccountGeneration();
    },
  };
}
function editor(f: ReturnType<typeof fixture>, trip: Trip) {
  const legacy = vi.fn();
  const apply = vi.fn<Parameters<typeof TripBasicEditor>[0]["onSaveMetadata"]>(
    async (before, after, cover, operationId) => {
      await f.repo.updateMetadata({ operationId, tripId: trip.id, before, after }, cover);
    },
  );
  const render = () => {
    hooks.cursor = hooks.refCursor = 0;
    return nodes(
      TripBasicEditor({
        trip,
        metadataEditable: true,
        onSaveMetadata: apply,
        onSelectCover: legacy,
      }),
    );
  };
  const fields = () => render().find((n) => n.type === TripMetadataFields)!.props;
  const select = (id: string) =>
    render()
      .find((n) => n.type === TripCoverPicker)!
      .props.onSelect(id);
  const save = () =>
    render()
      .find((n) => n.type === SheetHeader)!
      .props.onRight();
  const settled = () =>
    vi.waitFor(() =>
      expect(render().some((n) => n.props.children === "actionIsland.savedLocally")).toBe(
        true,
      ),
    );
  return { render, fields, select, save, settled, apply, legacy };
}
const create = () => ({
  operationId: randomUUID(),
  tripId: randomUUID(),
  name: "Original",
  destination: null,
  startDate: null,
  endDate: null,
});

it("keeps canceled cover/name drafts out of SQLite, saves both once, and reopens a cover-only change without a Hosted metadata intent", async () => {
  const folder = mkdtempSync(join(tmpdir(), "otr-editor-ui-"));
  folders.push(folder);
  const path = join(folder, "trip.db"),
    f = fixture(path);
  const trip = await f.repo.createTrip(create());
  let ui = editor(f, trip);
  ui.fields().onName("Canceled name");
  await ui.select("coast");
  expect(await f.repo.getTrip(trip.id)).toMatchObject({
    name: "Original",
    selectedCoverAssetId: null,
  });
  expect(ui.apply).not.toHaveBeenCalled();
  expect(ui.legacy).not.toHaveBeenCalled();
  // Parent conditionally unmounts Editor on Close; reopening gets fresh saved props.
  remount();
  ui = editor(f, (await f.repo.getTrip(trip.id))!);
  expect(ui.fields().name).toBe("Original");
  expect(
    ui.render().find((n) => n.type === TripCoverPicker)!.props.selectedRaw,
  ).toBeNull();
  ui.fields().onName("Saved name");
  await ui.select("coast");
  ui.save();
  ui.save();
  await ui.settled();
  expect(ui.apply).toHaveBeenCalledTimes(1);
  expect(ui.apply.mock.calls[0][2]).toEqual({ before: null, after: "coast" });
  expect(await f.repo.getTrip(trip.id)).toMatchObject({
    name: "Saved name",
    selectedCoverAssetId: "coast",
  });
  await ui.select("city");
  ui.save();
  await ui.settled();
  expect(ui.apply.mock.calls[1][2]).toEqual({ before: "coast", after: "city" });
  const metadata = f.sql
    .prepare(
      "SELECT payload_json FROM sync_operations WHERE operation_type='UPDATE_TRIP_METADATA'",
    )
    .all();
  expect(metadata).toHaveLength(1);
  expect(String(metadata[0].payload_json)).not.toContain("cover");
  expect(
    f.sql
      .prepare(
        "SELECT count(*) n FROM sync_operations WHERE operation_type='TRIP_COVER_LOCAL_SAVE'",
      )
      .get()?.n,
  ).toBe(1);
  f.sql.close();
  const cold = fixture(path, f.originalAccount, false);
  expect(await cold.repo.getTrip(trip.id)).toMatchObject({
    name: "Saved name",
    selectedCoverAssetId: "city",
  });
});

it("retains both failed drafts and reuses the original atomic operation identity on retry", async () => {
  const f = fixture(),
    trip = await f.repo.createTrip(create()),
    ui = editor(f, trip);
  ui.fields().onName("Keep draft");
  await ui.select("mountain");
  f.failNextQueue();
  ui.save();
  await vi.waitFor(() =>
    expect(ui.render().some((n) => n.props.children === "tripCreate.saveFailed")).toBe(
      true,
    ),
  );
  expect(await f.repo.getTrip(trip.id)).toMatchObject({
    name: "Original",
    selectedCoverAssetId: null,
  });
  expect(ui.fields().name).toBe("Keep draft");
  expect(ui.render().find((n) => n.type === TripCoverPicker)!.props.selectedRaw).toBe(
    "mountain",
  );
  ui.save();
  await ui.settled();
  expect(ui.apply.mock.calls[1]).toEqual(ui.apply.mock.calls[0]);
  expect(await f.repo.getTrip(trip.id)).toMatchObject({
    name: "Keep draft",
    selectedCoverAssetId: "mountain",
  });
});

it("opens a real actor plus three local named people and clears the sheet on account or Trip context replacement", async () => {
  const f = fixture();
  const trip = await f.repo.createTrip({
    ...create(),
    travelers: ["One", "", "Two", "", "Three", "", ""].map((displayName) => ({
      operationId: randomUUID(),
      personId: randomUUID(),
      displayName,
    })),
  });
  const setup = await f.setup.read(trip.id);
  if (setup.members.state !== "AVAILABLE") throw new Error("missing real roster");
  expect(setup.members.people).toHaveLength(4);
  expect(setup.members.people.filter((p) => p.isCurrentActor)).toHaveLength(1);
  let mounted: string | null = null;
  function summary(value: TripPreparationSetup | null, id = trip.id) {
    const scoped = TripMembersSummary({
      setup: value,
      tripId: id,
      generation: getAccountGeneration(),
      showInvitation: true,
    });
    if (mounted !== scoped.key) {
      mounted = scoped.key;
      remount();
    }
    hooks.cursor = hooks.refCursor = 0;
    return nodes((scoped.type as any)(scoped.props));
  }
  summary(setup)
    .find((n) => n.type === UiFormRow)!
    .props.onPress();
  let sheet = summary(setup).find((n) => n.type === TripMembersSheet)!;
  expect(sheet.props.visible).toBe(true);
  expect(sheet.props.members).toBe(setup.members);
  const close = vi.fn();
  const body = membersBody({ ...sheet.props, onClose: close });
  const labels = body.filter((n) => n.type === UiText).map((n) => n.props.children);
  expect(labels).toContain("Creator");
  expect(labels).toEqual(expect.arrayContaining(["One", "Two", "Three"]));
  expect(labels.filter((s) => s === "tripMembers.waitingToSync")).toHaveLength(3);

  expect(body.find((n) => n.type === Modal)!.props.presentationStyle).toBe("pageSheet");
  body.find((n) => n.type === SheetHeader)!.props.onLeft();
  expect(close).toHaveBeenCalledOnce();
  sheet = summary(setup, randomUUID()).find((n) => n.type === TripMembersSheet)!;
  expect(sheet.props.visible).toBe(false);
  expect(sheet.props.members).toBeNull();
  summary(setup)
    .find((n) => n.type === UiFormRow)!
    .props.onPress();
  f.switchAccount();
  sheet = summary(setup).find((n) => n.type === TripMembersSheet)!;
  expect(sheet.props.visible).toBe(false);
  expect(sheet.props.members).toBeNull();
  const unknown = await f.setup.read(trip.id);
  expect(unknown.members.state).toBe("UNKNOWN");
  const unknownLabels = membersBody({
    visible: true,
    members: unknown.members,
    onClose: close,
  })
    .filter((n) => n.type === UiText)
    .map((n) => n.props.children);
  expect(unknownLabels).toContain("tripForm.membersUnknown");
  expect(unknownLabels).not.toContain("tripForm.peopleCount.many:0");
  expect(unknownLabels).not.toContain("Creator");
});

it("uses the private Account Display Name for the current traveler only when the trip name is empty", () => {
  const roster = rosterNodes({
    members: { state: "AVAILABLE", selfDisplayName: "Zoë", people: [
      { personId: randomUUID(), displayName: "", isCurrentActor: true },
      { personId: randomUUID(), displayName: "Rina", isCurrentActor: false },
    ] },
  });
  const names = roster.filter(node => node.type === UiText).map(node => node.props.children);
  expect(names).toEqual(expect.arrayContaining(["Zoë", "Rina"]));
  const initials = roster.filter(node => node.type === PersonAvatar)
    .flatMap(node => nodes(PersonAvatar(node.props as Parameters<typeof PersonAvatar>[0])))
    .filter(node => node.type === UiText).map(node => node.props.children);
  expect(initials).toEqual(["ZO", "RI"]);
  expect(names).not.toContain("ui.you");
  expect(names.filter(name => name === "people.rosterSelf")).toHaveLength(1);
});

it("preserves the claimed traveler name ahead of their private Account Display Name", () => {
  const ownPerson = randomUUID();
  const roster = rosterNodes({
    members: { state: "AVAILABLE", selfDisplayName: "Account Name", people: [
      { personId: ownPerson, displayName: "iPad Guest", isCurrentActor: true, connection: "CONNECTED" },
      { personId: randomUUID(), displayName: "", isCurrentActor: false, role: "owner", connection: "CONNECTED" },
    ] },
  });
  const rows = roster.filter(node => node.type === PersonRow);
  expect(rows.find(node => node.props.person.personId === ownPerson)?.props.person.displayName).toBe("iPad Guest");
  expect(rows.find(node => node.props.person.role === "owner")?.props.person.displayName).toBe("");
  expect(roster.filter(node => node.type === UiText).map(node => node.props.children)).not.toContain("Account Name");
});

it("uses the Profile fallback for joined companions without replacing an assigned Trip name", () => {
  const owner = randomUUID(), named = randomUUID(), pending = randomUUID();
  const roster = rosterNodes({
    members: { state: "AVAILABLE", people: [
      { personId: owner, displayName: "", isCurrentActor: false, role: "owner", connection: "CONNECTED" },
      { personId: named, displayName: "iPad Guest", isCurrentActor: false, connection: "CONNECTED" },
      { personId: pending, displayName: "", isCurrentActor: false, connection: "NOT_CONNECTED" },
    ] },
    profileDisplayNames: new Map([[owner, "Organizer display"], [named, "Profile name"], [pending, "Private name"]]),
  });
  expect(roster.filter(node => node.type === PersonRow).map(node => node.props.person.displayName))
    .toEqual(["Organizer display", "iPad Guest", ""]);
});

it.each([true, undefined] as const)("makes the connected person row actionable only for a current linked member manager (%s)", canManageLinkedMembers => {
  const connected = randomUUID();
  const manage = vi.fn();
  const roster = rosterNodes({
    members: { state: "AVAILABLE", canManageLinkedMembers, people: [
      { personId: connected, displayName: "Joined", isCurrentActor: false, connection: "CONNECTED" },
      { personId: randomUUID(), displayName: "Unlinked", isCurrentActor: false, connection: "NOT_CONNECTED" },
    ] },
    onSelect: manage,
    canSelect: person => Boolean(canManageLinkedMembers && person.connection === "CONNECTED"),
  });
  const buttons = roster.filter(node => node.type === PersonRow && node.props.onActions);
  expect(buttons).toHaveLength(canManageLinkedMembers ? 1 : 0);
  buttons[0]?.props.onActions();
  if (canManageLinkedMembers) expect(manage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ personId: connected }));
});

it("makes only a confirmed unconnected traveler row actionable for an invitation", () => {
  const invite = vi.fn();
  const connected = randomUUID(), unconnected = randomUUID(), pending = randomUUID();
  const roster = rosterNodes({
    members: { state: "AVAILABLE", people: [
      { personId: connected, displayName: "A", isCurrentActor: false, connection: "CONNECTED" },
      { personId: unconnected, displayName: "B", isCurrentActor: false, connection: "NOT_CONNECTED" },
      { personId: pending, displayName: "C", isCurrentActor: false, localState: "LOCAL_PENDING" },
      { personId: randomUUID(), displayName: "D", isCurrentActor: false, localState: "LOCAL_SYNC_BLOCKED" },
    ] },
    onSelect: invite,
    canSelect: person => !person.localState && person.connection === "NOT_CONNECTED",
  });
  const buttons = roster.filter(node => node.type === PersonRow && node.props.onActions);
  expect(buttons).toHaveLength(1);
  buttons[0].props.onActions();
  expect(invite).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ personId: unconnected }));
  expect(roster.filter(node => node.type === UiText).map(node => node.props.children))
    .toEqual(expect.arrayContaining(["tripMembers.connected", "tripMembers.notConnected", "tripMembers.waitingToSync", "tripMembers.syncNeedsAttention"]));
});

it.each([true, undefined] as const)("uses the cached management permission for the Invite affordance: %s", (canManageTravelers) => {
  const invite = vi.fn();
  const unconnected = randomUUID();
  const props = {
    visible: true,
    tripId: randomUUID(),
    members: {
      state: "AVAILABLE" as const,
      canManageTravelers,
      people: [{ personId: unconnected, displayName: "B", isCurrentActor: false, connection: "NOT_CONNECTED" as const }],
    },
    onInvitePerson: invite,
    onClose: vi.fn(),
  };
  const buttons = membersBody(props).filter(node => node.type === PersonRow && node.props.onActions);
  expect(buttons).toHaveLength(canManageTravelers ? 1 : 0);
  buttons[0]?.props.onActions();
  expect(invite).not.toHaveBeenCalled();
  if (canManageTravelers) {
    const row = membersBody(props).find(node => node.props.label === "people.inviteToTrip");
    expect(row).toBeDefined();
    row?.props.onPress();
    expect(invite).toHaveBeenCalledExactlyOnceWith(unconnected);
  }
});

it("refreshes open People actions only for synchronization of this account and Trip", async () => {
  const f = fixture();
  const trip = await f.repo.createTrip(create());
  const tripId = trip.id, accountId = f.originalAccount, generation = getAccountGeneration();
  const onSetup = vi.fn();
  const { readInitializedDatabase } = await import("@/data/db/database");
  const { requireActiveUserId } = await import("@/data/auth/authRepository");
  vi.mocked(requireActiveUserId).mockResolvedValue(accountId);
  vi.mocked(readInitializedDatabase).mockImplementation(sync.read);
  sync.read.mockResolvedValue(f.database);
  f.sql.prepare("UPDATE ledger_members SET status='linked' WHERE journey_id=?").run(tripId);
  const before = await f.setup.read(tripId);
  expect(before.members).toMatchObject({ canManageTravelers: true });
  TripMembersSheet({ visible: true, tripId, accountId, members: before.members, onSetup, onClose: vi.fn() });
  f.sql.prepare("INSERT INTO trip_core_scopes(account_id,trip_id,refresh_generation,access_revision,revoked) VALUES(?,?,1,2,1)")
    .run(accountId, tripId);
  expect(sync.callback).toBeTypeOf("function");
  sync.callback?.({ accountId: "other", journeyIds: [tripId], generation });
  sync.callback?.({ accountId, journeyIds: [randomUUID()], generation });
  expect(sync.read).not.toHaveBeenCalled();
  sync.callback?.({ accountId, journeyIds: [tripId], generation });
  await vi.waitFor(() => expect(onSetup).toHaveBeenCalledOnce());
  expect(onSetup.mock.calls[0][0].members).not.toHaveProperty("canManageTravelers");
  sync.read.mockReset();
});

it("updates open People actions from current Core management authority without granting Owner actions", async () => {
  const f = fixture();
  const trip = await f.repo.createTrip(create());
  const tripId = trip.id, accountId = f.originalAccount, generation = getAccountGeneration();
  const onSetup = vi.fn();
  const { readInitializedDatabase } = await import("@/data/db/database");
  const { requireActiveUserId } = await import("@/data/auth/authRepository");
  vi.mocked(requireActiveUserId).mockResolvedValue(accountId);
  vi.mocked(readInitializedDatabase).mockResolvedValue(f.database as never);
  f.sql.prepare("UPDATE ledger_members SET status='linked' WHERE journey_id=?").run(tripId);
  f.sql.prepare("UPDATE ledger_actor_context SET role='group_member' WHERE user_id=? AND journey_id=?")
    .run(accountId, tripId);
  const before = await f.setup.read(tripId);
  expect(before.members).not.toHaveProperty("canManageTravelers");
  const self = before.members.state === "AVAILABLE"
    ? before.members.people.find(person => person.isCurrentActor)
    : null;
  expect(self).toBeDefined();
  expect(self).not.toHaveProperty("role");
  sync.readTravelerAuthority
    .mockImplementationOnce(async (_database, _scope, _account, options) => {
      options.onRosterRoles([{ personId: self!.personId, role: "organizer" }]);
      return { personId: self!.personId };
    })
    .mockImplementationOnce(async (_database, _scope, _account, options) => {
      options.onRosterRoles([{ personId: self!.personId, role: "traveler" }]);
      return null;
    });
  const sheet = TripMembersSheet({ visible: true, tripId, accountId, members: before.members, onSetup, onClose: vi.fn() });
  await vi.waitFor(() => expect(onSetup).toHaveBeenCalledOnce());
  const organizer = onSetup.mock.calls[0][0] as TripPreparationSetup;
  expect(organizer.members).toHaveProperty("canManageTravelers", true);
  expect(organizer.members).not.toHaveProperty("canManageLinkedMembers");
  expect(organizer.members).toMatchObject({ people: expect.arrayContaining([{ ...self, role: "organizer" }]) });
  sync.callback?.({ accountId, journeyIds: [tripId], generation });
  await vi.waitFor(() => expect(onSetup).toHaveBeenCalledTimes(2));
  expect(onSetup.mock.calls[1][0].members).not.toHaveProperty("canManageTravelers");
  expect(onSetup.mock.calls[1][0].members).toMatchObject({ people: expect.arrayContaining([{ ...self, role: "traveler" }]) });

  // The confirmed-name callback can run after an operational sync refresh.
  sync.readTravelerAuthority.mockClear();
  sync.readTravelerAuthority.mockImplementationOnce(async (_database, _scope, _account, options) => {
    options.onRosterRoles([{ personId: self!.personId, role: "traveler" }]);
    return null;
  });
  sheet?.props.onPeopleChanged(true);
  await vi.waitFor(() => expect(onSetup).toHaveBeenCalledTimes(3));
  expect(sync.readTravelerAuthority).toHaveBeenCalledOnce();
  expect(onSetup.mock.calls[2][0].members).toMatchObject({ people: expect.arrayContaining([{ ...self, role: "traveler" }]) });
  expect(onSetup.mock.calls[2][0].members).not.toHaveProperty("canManageTravelers");
});
