import { beforeEach, expect, it, vi } from "vitest";
import { TripMemberManagement } from "./TripMemberManagement";
import { readPersonManagementContext, savePersonManagement } from "@/data/repositories/tripPersonManagementRepository";

const f = vi.hoisted(() => ({
  generation: 7,
  state: [] as unknown[],
  refs: [] as { current: unknown }[],
  effects: [] as (() => unknown)[],
  stateIndex: 0,
  refIndex: 0,
  alert: vi.fn(),
  hasPending: vi.fn(),
  readActions: vi.fn(),
  recover: vi.fn(),
  archive: vi.fn(),
  execute: vi.fn(),
  refresh: vi.fn(),
  close: vi.fn(),
}));
vi.mock("react", () => ({
  useRef: (value: unknown) => (f.refs[f.refIndex++] ??= { current: value }),
  useState: (initial: unknown) => {
    const index = f.stateIndex++;
    if (index >= f.state.length)
      f.state[index] = typeof initial === "function" ? initial() : initial;
    return [f.state[index], (value: unknown) => { f.state[index] = value; }];
  },
  useEffect: (effect: () => unknown) => f.effects.push(effect),
}));
vi.mock("react-native", () => ({ Alert: { alert: f.alert } }));
vi.mock("./PersonActionSheet", () => ({ PersonActionSheet: "Sheet", ActionSheetRow: "ActionRow" }));
vi.mock("@/ui/controls", () => ({ UiButton: "Button", UiText: "Text" }));
vi.mock("@/ui/locale", () => ({ t: (key: string) => key }));
vi.mock("@/ui/forms", () => ({ UiTextInput: "TextInput" }));
vi.mock("@/data/repositories/tripPersonManagementRepository", () => ({
  readPersonManagementContext: vi.fn(),
  savePersonManagement: vi.fn(),
}));
vi.mock("./useOutgoingPersonInvitations", () => ({ executeOutgoingPersonInvitation: vi.fn() }));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: () => {} }));
vi.mock("@/ui/theme", () => ({ useUiTheme: () => ({ textSecondary: "theme-secondary" }) }));
vi.mock("@/data/auth/accountGeneration", () => ({ getAccountGeneration: () => f.generation }));
vi.mock("@/data/auth/accountRequestContext", () => ({
  captureAccountRequestContext: async (tripId: string) => ({
    tripId, accountId: "owner", generation: f.generation,
  }),
}));
vi.mock("@/data/auth/authRepository", () => ({
  readNativeDirectedInvitePorts: async () => ({ memberAccess: {
    hasPending: f.hasPending, readActions: f.readActions, recover: f.recover, archive: f.archive,
    invalidateTrip: f.refresh,
  } }),
}));
vi.mock("@/domain/localId", () => ({ createUuid: () => "original-operation" }));

type SheetProps = Parameters<typeof TripMemberManagement>[0];
const member = { personId: "member", displayName: "Traveler", connection: "CONNECTED" as const, isCurrentActor: false };
const unlinked = { ...member, connection: "NOT_CONNECTED" as const };
const context = { tripId: "trip", personId: unlinked.personId, displayName: "Traveler",
  generation: 7, canRemove: true, actorAccountId: "owner", epoch: "epoch", accessRevision: 3,
  personUpdatedAt: "2026-12-05T00:00:00.000000Z" };

type Node = { props: { children?: unknown; label?: string; onPress?: () => void; style?: unknown } };
function nodes(value: unknown): Node[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (!value || typeof value !== "object" || !("props" in value)) return [];
  const node = value as Node;
  return [node, ...nodes(node.props.children)];
}
function render(person: SheetProps["person"] = member, overrides: Partial<SheetProps> = {}) {
  f.stateIndex = f.refIndex = 0;
  f.effects = [];
  return nodes(TripMemberManagement({
    tripId: "trip", person, canManageLinkedMembers: true, isCurrent: () => true, onClose: f.close, ...overrides,
  }));
}
const action = (label: string, person: typeof member | null = member) =>
  render(person).find(node => node.props.label === label);
const waitForAction = (label: string, person: typeof member | null = member) =>
  vi.waitFor(() => expect(action(label, person)).toBeDefined());

beforeEach(() => {
  vi.resetAllMocks();
  f.generation = 7;
  f.state = [];
  f.refs = [];
  f.hasPending.mockResolvedValue(false);
  f.execute.mockResolvedValue({ operationId: "original-operation", outcome: "APPLIED" });
});

it.each([
  { organizer: false, label: "people.appointOrganizer", intent: "APPOINT_ORGANIZER", hidden: "people.demoteOrganizer" },
  { organizer: true, label: "people.demoteOrganizer", intent: "DEMOTE_ORGANIZER", hidden: "people.appointOrganizer" },
])("executes the authorized $intent independently of removal", async ({ organizer, label, intent, hidden }) => {
  f.readActions.mockResolvedValue({
    canRemove: true, canAppointOrganizer: !organizer, canDemoteOrganizer: organizer, execute: f.execute,
  });
  render();
  f.effects.forEach(effect => effect());
  await waitForAction(label);
  expect(action(hidden)).toBeUndefined();
  action(label)?.props.onPress?.();
  await vi.waitFor(() => expect(f.close).toHaveBeenCalledOnce());
  expect(f.execute).toHaveBeenCalledExactlyOnceWith("original-operation", intent);
  expect(f.alert).not.toHaveBeenCalled();
  expect(f.archive).toHaveBeenCalledOnce();
});

it("requires explicit destructive confirmation and fences a stale account", async () => {
  f.readActions.mockResolvedValue({ canRemove: true, execute: f.execute });
  render();
  f.effects.forEach(effect => effect());
  await waitForAction("people.removeMember");
  action("people.removeMember")?.props.onPress?.();
  expect(f.execute).not.toHaveBeenCalled();
  const buttons = f.alert.mock.calls[0][2];
  expect(buttons[0].style).toBe("cancel");
  expect(buttons[1].style).toBe("destructive");
  f.generation++;
  buttons[1].onPress();
  expect(f.execute).not.toHaveBeenCalled();
});

it("submits removal once after the confirmed Owner action", async () => {
  f.readActions.mockResolvedValue({ canRemove: true, execute: f.execute });
  render();
  f.effects.forEach(effect => effect());
  await waitForAction("people.removeMember");
  action("people.removeMember")?.props.onPress?.();
  const confirm = f.alert.mock.calls[0][2][1].onPress;
  confirm();
  confirm();
  await vi.waitFor(() => expect(f.close).toHaveBeenCalledOnce());
  expect(f.execute).toHaveBeenCalledExactlyOnceWith("original-operation", "REMOVE");
  expect(f.archive).toHaveBeenCalledExactlyOnceWith(
    { tripId: "trip", accountId: "owner", generation: 7 }, "original-operation",
  );
});

it("checks a pending operation through the original receipt path", async () => {
  f.hasPending.mockResolvedValue(true);
  f.recover.mockResolvedValue(null);
  render(null);
  f.effects.forEach(effect => effect());
  await waitForAction("people.checkMemberChange", null);
  action("people.checkMemberChange", null)?.props.onPress?.();
  await vi.waitFor(() => expect(f.recover).toHaveBeenCalledOnce());
  expect(f.readActions).not.toHaveBeenCalled();
  expect(f.execute).not.toHaveBeenCalled();
});


it("confirms eligible unconnected deletion and updates the roster through the local repository", async () => {
  vi.mocked(readPersonManagementContext).mockResolvedValue(context);
  vi.mocked(savePersonManagement).mockResolvedValue({ operationId: "original-operation" });
  const props = { canEditUnlinked: true, onPeopleChanged: f.refresh, onInvite: vi.fn() };
  const item = (label: string) => render(unlinked, props).find(node => node.props.label === label);
  render(unlinked, props);
  f.effects.forEach(effect => effect());
  await vi.waitFor(() => expect(item("people.deletePerson")).toBeDefined());
  expect(item("people.editPerson")).toBeDefined();
  expect(item("people.inviteToTrip")).toBeDefined();
  expect(item("people.removeMember")).toBeUndefined();
  item("people.deletePerson")?.props.onPress?.();
  expect(savePersonManagement).not.toHaveBeenCalled();
  f.alert.mock.calls[0][2].find((button: { style: string }) => button.style === "destructive").onPress();
  await vi.waitFor(() => expect(f.refresh).toHaveBeenCalledOnce());
  expect(savePersonManagement).toHaveBeenCalledExactlyOnceWith(context, { command: "REMOVE" });
});

it("offers edit and pending invite actions while protecting active references", async () => {
  vi.mocked(readPersonManagementContext).mockResolvedValue({ ...context, canRemove: false });
  const props = { canEditUnlinked: true, onInvite: vi.fn(), outgoing: [{
    personId: unlinked.personId, inviteId: "invite", status: "PENDING" as const, canCancel: true,
    expiresAt: "2026-12-10T00:00:00Z",
  }] };
  const person = { ...unlinked, invitation: "PENDING" as const };
  render(person, props);
  f.effects.forEach(effect => effect());
  await vi.waitFor(() => {
    const contents = render(person, props);
    const labels = contents.map(node => node.props.label);
    expect(contents.find(node => node.props.children === "people.personRemovalProtected")?.props.style)
      .toEqual({ color: "theme-secondary" });
    expect(labels).toEqual(expect.arrayContaining(["people.editPerson", "people.shareInvitation", "people.cancelInvitation"]));
    expect(labels).not.toContain("people.deletePerson");
    expect(labels).not.toContain("people.inviteToTrip");
  });
});
