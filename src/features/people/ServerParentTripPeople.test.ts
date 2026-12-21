import { randomUUID } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
import type { TripPreparationSetup } from "@/data/repositories/tripPreparationSetupRepository";
import { useServerParentTripPeople } from "./ServerParentTripPeople";

const state = vi.hoisted(() => ({
  generation: 5,
  refs: [] as any[],
  refCursor: 0,
  mounted: false,
  callback: undefined as any,
  memo: undefined as undefined | { deps: unknown[]; value: unknown },
  cleanups: [] as (() => void)[],
  read: vi.fn(),
  save: vi.fn(),
  savePending: vi.fn(),
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useRef: (value: unknown) => (state.refs[state.refCursor++] ??= { current: value }),
  useCallback: (fn: unknown) => (state.callback ??= fn),
  useMemo: (fn: () => unknown, deps: unknown[]) => {
    if (!state.memo || deps.some((value, index) => value !== state.memo!.deps[index]))
      state.memo = { deps, value: fn() };
    return state.memo.value;
  },
  useLayoutEffect: (effect: () => void | (() => void), deps: unknown[]) => {
    if (deps.length || !state.mounted) {
      const cleanup = effect();
      if (cleanup) state.cleanups.push(cleanup);
    }
  },
}));
vi.mock("@/data/auth/accountGeneration", () => ({
  getAccountGeneration: () => state.generation,
}));
vi.mock("@/data/repositories/tripPersonCloudCreateRepository", () => ({
  saveExistingTripTravelerLocally: async () => null,
  readServerParentPeopleContext: state.read,
  saveServerParentTripTraveler: state.save,
  saveLocalCreatorTripTraveler: state.savePending,
}));
let props: Parameters<typeof useServerParentTripPeople>[0];
const setup = (): TripPreparationSetup => ({
  context: {
    accountId: randomUUID(),
    tripId: randomUUID(),
    generation: state.generation,
  },
  currency: { state: "UNKNOWN" },
  invitations: "UNKNOWN",
  connections: "UNKNOWN",
  members: {
    state: "AVAILABLE",
    canManageTravelers: true,
    people: [{ personId: randomUUID(), displayName: "", isCurrentActor: true }],
  },
});
function render() {
  state.refCursor = 0;
  // The React hooks are mocked here so the same fixture can drive account-generation changes.
  // eslint-disable-next-line react-hooks/rules-of-hooks
  const result = useServerParentTripPeople(props);
  state.mounted = true;
  return result;
}
const owner = () =>
  props.setup!.members.state === "AVAILABLE"
    ? props.setup!.members.people[0].personId
    : "";
const proof = () => ({ context: { ...props.setup!.context }, ownerPersonId: owner() });
const input = () => ({
  operationId: randomUUID(),
  personId: randomUUID(),
  displayName: "同行人 林",
});
beforeEach(() => {
  state.cleanups.splice(0).forEach((cleanup) => cleanup());
  state.generation = 5;
  state.refs = [];
  state.callback = undefined;
  state.memo = undefined;
  state.mounted = false;
  state.read.mockReset();
  state.savePending.mockReset().mockResolvedValue({ people: [] });
  state.save.mockReset().mockImplementation(async (_scope, _input, qualify) => {
    await qualify();
    return { people: [] };
  });
  const current = setup();
  props = {
    tripId: current.context.tripId,
    generation: 5,
    setup: current,
    onSetup: vi.fn(),
  };
  state.read.mockImplementation(async () => proof());
});

it("offers Add immediately from the scoped cache and reads the owning contract only on Save", async () => {
  const save = render().onAddTraveler;
  expect(save).toBeTypeOf("function");
  expect(state.read).not.toHaveBeenCalled();
  const request = input();
  state.save.mockImplementationOnce(async (_scope, _input, qualify) => {
    await qualify();
    return { people: [{ personId: owner(), displayName: "" },
      { personId: request.personId, displayName: request.displayName, localState: "LOCAL_PENDING" }] };
  });
  await save!(request);
  expect(state.read).toHaveBeenCalledExactlyOnceWith(props.setup!.context, true);
  expect(state.save).toHaveBeenCalledExactlyOnceWith(props.setup!.context, request, expect.any(Function), true);
  expect(props.onSetup).toHaveBeenCalledWith(expect.objectContaining({
    members: { state: "AVAILABLE", canManageTravelers: true, people: [
      { personId: owner(), displayName: "", isCurrentActor: true },
      { personId: request.personId, displayName: request.displayName, localState: "LOCAL_PENDING", isCurrentActor: false },
    ] },
  }));
});

it("keeps a retired Person out of the immediate roster after creating another traveler", async () => {
  const members = props.setup!.members;
  if (members.state !== "AVAILABLE") throw Error("Expected a roster");
  const actor = { ...members.people[0], role: "owner" as const, connection: "CONNECTED" as const };
  const active = { personId: randomUUID(), displayName: "Active Traveler", isCurrentActor: false };
  const retired = { personId: randomUUID(), displayName: "Retired Traveler" };
  members.people = [actor, active];
  const request = input();
  const newPerson = { personId: request.personId, displayName: request.displayName,
    localState: "LOCAL_PENDING" as const };
  state.save.mockImplementationOnce(async (_scope, _input, qualify) => {
    await qualify();
    return { people: [actor, active, retired, newPerson] };
  });

  await render().onAddTraveler!(request);

  expect(props.onSetup).toHaveBeenCalledExactlyOnceWith({
    ...props.setup,
    members: { ...members, people: [actor, active, { ...newPerson, isCurrentActor: false }] },
  });
});

it("preserves a connected Traveler while a different Person waits to sync", async () => {
  const members = props.setup!.members;
  if (members.state !== "AVAILABLE") throw Error("Expected a roster");
  const connected = {
    personId: randomUUID(),
    displayName: "Connected Traveler",
    role: "traveler" as const,
    connection: "CONNECTED" as const,
    isCurrentActor: false,
  };
  members.people.push(connected);
  const request = input();
  const newPerson = {
    personId: request.personId,
    displayName: request.displayName,
    localState: "LOCAL_PENDING" as const,
  };
  state.save.mockImplementationOnce(async (_scope, _input, qualify) => {
    await qualify();
    return { people: [
      { personId: owner(), displayName: "" },
      { personId: connected.personId, displayName: connected.displayName, connection: "NOT_CONNECTED" },
      newPerson,
    ] };
  });

  await render().onAddTraveler!(request);

  expect(props.onSetup).toHaveBeenCalledExactlyOnceWith({
    ...props.setup,
    members: { ...members, people: [...members.people, { ...newPerson, isCurrentActor: false }] },
  });
});

it("opens Add from the pending local creator proof without consulting the server", async () => {
  const current = props.setup!;
  if (current.members.state !== "AVAILABLE") throw Error("Expected a roster");
  current.members.canManageTravelers = undefined;
  current.members.canAddTravelersOffline = true;
  const request = input();
  const add = render().onAddTraveler;
  expect(add).toBeTypeOf("function");
  await add!(request);
  expect(state.savePending).toHaveBeenCalledExactlyOnceWith(current.context, request);
  expect(state.read).not.toHaveBeenCalled();
  expect(state.save).not.toHaveBeenCalled();
});

it.each(["closed", "owner", "account", "trip", "generation"])(
  "rejects an invalid save proof without queueing: %s",
  async (kind) => {
    const p = proof();
    if (kind === "owner") p.ownerPersonId = randomUUID();
    if (kind === "account") p.context.accountId = randomUUID();
    if (kind === "trip") p.context.tripId = randomUUID();
    if (kind === "generation") p.context.generation += 1;
    state.read.mockImplementation(async () => {
      if (kind === "closed") throw Error("CLOSED");
      return p;
    });
    const { onAddTraveler } = render();
    expect(state.read).not.toHaveBeenCalled();
    await expect(onAddTraveler!(input())).rejects.toThrow(
      kind === "closed" ? "CLOSED" : "PEOPLE_CONTEXT_CHANGED",
    );
    expect(props.onSetup).not.toHaveBeenCalled();
  },
);

it("rejects an old Add callback after an Account change", async () => {
  render();
  const old = render().onAddTraveler!;
  state.generation += 1;
  const next = setup();
  props = {
    ...props,
    generation: state.generation,
    tripId: next.context.tripId,
    setup: next,
  };
  render();
  await expect(old(input())).rejects.toThrow("PEOPLE_CONTEXT_CHANGED");
  expect(state.save).not.toHaveBeenCalled();
});

it("updates Add when normal synchronization supplies or clears the cached role", async () => {
  const authorized = props.setup!;
  props = { ...props, setup: { ...authorized, members: { state: "UNKNOWN" } } };
  expect(render().onAddTraveler).toBeUndefined();
  props = { ...props, setup: authorized };
  const add = render().onAddTraveler!;
  expect(add).toBeTypeOf("function");
  if (authorized.members.state !== "AVAILABLE") throw Error("Expected a roster");
  props = { ...props, setup: { ...authorized, members: { ...authorized.members, canManageTravelers: undefined } } };
  expect(render().onAddTraveler).toBeUndefined();
  await expect(add(input())).rejects.toThrow("PEOPLE_CONTEXT_CHANGED");
  expect(state.read).not.toHaveBeenCalled();
});

it("rejects a retained callback after unmount", async () => {
  render();
  const old = render().onAddTraveler!;
  state.cleanups.splice(0).forEach((cleanup) => cleanup());
  await expect(old(input())).rejects.toThrow("PEOPLE_CONTEXT_CHANGED");
  expect(state.save).not.toHaveBeenCalled();
});

it("keeps Add mounted across a fresh setup/context object for the same identity", async () => {
  render();
  expect(render().onAddTraveler).toBeTypeOf("function");
  props = { ...props, setup: { ...props.setup!, context: { ...props.setup!.context } } };
  expect(render().onAddTraveler).toBeTypeOf("function");
  expect(render().onAddTraveler).toBeTypeOf("function");
  expect(state.read).not.toHaveBeenCalled();
});

it("keeps the latest setup when a refresh already includes the newly saved Person", async () => {
  render();
  const save = render().onAddTraveler!;
  let done!: (value: unknown) => void;
  state.save.mockImplementation(
    () =>
      new Promise((resolve) => {
        done = resolve;
      }),
  );
  const request = input();
  const saving = save(request);
  await Promise.resolve();
  const members = props.setup!.members;
  if (members.state !== "AVAILABLE") throw Error("Expected a roster");
  const created = {
    personId: request.personId,
    displayName: request.displayName,
    connection: "NOT_CONNECTED" as const,
    isCurrentActor: false,
  };
  const refreshedMembers = { ...members, people: [...members.people, created] };
  const currency = {
    state: "AVAILABLE" as const,
    code: "NZD",
    scale: 2,
    permission: "READ_ONLY" as const,
    lock: "UNKNOWN" as const,
  };
  props = {
    ...props,
    setup: { ...props.setup!, context: { ...props.setup!.context }, currency, members: refreshedMembers },
  };
  expect(render().onAddTraveler).toBeTypeOf("function");
  done({ people: [
    { personId: owner(), displayName: "" },
    { personId: request.personId, displayName: request.displayName, localState: "LOCAL_PENDING" },
  ] });
  await saving;
  expect(props.onSetup).toHaveBeenCalledWith(
    expect.objectContaining({ currency, context: props.setup!.context, members: refreshedMembers }),
  );
  expect(state.read).not.toHaveBeenCalled();
});

it("does not reactivate old qualification after Actor changes away and back while the reader is closed", async () => {
  render();
  const old = render().onAddTraveler!;
  const original = props.setup!;
  state.read.mockRejectedValue(Error("CLOSED"));
  props = {
    ...props,
    setup: {
      ...original,
      members: {
        state: "AVAILABLE",
        people: [{ personId: randomUUID(), displayName: "", isCurrentActor: true }],
      },
    },
  };
  render();
  render();
  props = { ...props, setup: original };
  render();
  expect(render().onAddTraveler).toBeTypeOf("function");
  await expect(old(input())).rejects.toThrow("PEOPLE_CONTEXT_CHANGED");
  expect(state.save).not.toHaveBeenCalled();
});

it("withholds a late saved roster after Trip change and never reports it into the new Trip", async () => {
  render();
  const old = render().onAddTraveler!;
  let done!: (value: unknown) => void;
  state.save.mockImplementation(
    () =>
      new Promise((resolve) => {
        done = resolve;
      }),
  );
  const saving = old(input());
  await Promise.resolve();
  const next = setup();
  next.context = { ...next.context, accountId: props.setup!.context.accountId };
  props = { ...props, tripId: next.context.tripId, setup: next };
  render();
  done({ people: [] });
  await expect(saving).rejects.toThrow("PEOPLE_CONTEXT_CHANGED");
  expect(props.onSetup).not.toHaveBeenCalled();
});

it.each(["AVAILABLE", "UNKNOWN"] as const)("preserves local Save success on a same-Trip %s refresh", async (stateAfterRefresh) => {
  render();
  const add = render().onAddTraveler!;
  let complete!: (value: unknown) => void;
  state.save.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
  const request = input();
  const saving = add(request);
  await Promise.resolve();
  props = {
    ...props,
    setup: stateAfterRefresh === "AVAILABLE" ? props.setup : {
      ...props.setup!, members: { state: "UNKNOWN" },
    },
  };
  render();
  complete({ people: [{ personId: request.personId, displayName: request.displayName }] });
  await expect(saving).resolves.toBeUndefined();
  if (stateAfterRefresh === "AVAILABLE")
    expect(props.onSetup).toHaveBeenCalledWith(expect.objectContaining({ context: props.setup!.context }));
  else expect(props.onSetup).not.toHaveBeenCalled();
});

it("propagates save failure and keeps the current roster without confirmed local success", async () => {
  render();
  const ui = render();
  state.save.mockRejectedValue(Error("PERSON_PARENT_CONTEXT_CHANGED"));
  await expect(ui.onAddTraveler!(input())).rejects.toThrow(
    "PERSON_PARENT_CONTEXT_CHANGED",
  );
  expect(props.onSetup).not.toHaveBeenCalled();
});
