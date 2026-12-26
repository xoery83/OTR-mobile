import { createElement, type ReactNode } from "react";
import { createRequire } from "node:module";
import { beforeEach, expect, it, vi } from "vitest";
import { P1Detail } from "./P1Detail";
import { P4Detail } from "./P4Detail";
import { P5Detail } from "./P5Detail";
import { P6Detail } from "./P6Detail";
import { lightPalette } from "@/ui/palette";
import { t } from "@/ui/locale";

const state = vi.hoisted(() => ({
  hooks: [] as unknown[],
  cursor: 0,
  generation: 5,
  importJobId: undefined as string | undefined,
  back: vi.fn(),
  returnAction: null as null | (() => void),
  focus: null as null | (() => () => void),
  principal: vi.fn(),
  read: vi.fn(),
  repository: vi.fn(),
  openHosted: vi.fn(),
  participantPress: undefined as (() => void) | undefined,
}));
vi.mock("./ItineraryItemDelete", () => ({
  ItineraryDetailActions: () => null,
  useFinishItineraryItemDelete: () => vi.fn(),
}));
vi.mock("./DirectParticipantsEditor", () => ({ DirectParticipantsEditor: () => null }));
vi.mock("./useHostedDetailItineraryEdit", () => ({ useHostedDetailItineraryEdit: () => state.openHosted }));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => {
    const index = state.cursor++;
    if (!(index in state.hooks)) state.hooks[index] = initial;
    return [
      state.hooks[index],
      (next: unknown) => {
        state.hooks[index] =
          typeof next === "function"
            ? (next as (value: unknown) => unknown)(state.hooks[index])
            : next;
      },
    ];
  },
  useCallback: (callback: unknown) => callback,
  useSyncExternalStore: () => state.generation,
}));
vi.mock("react-native", () => ({
  View: (p: any) => createElement("div", null, p.children),
  ScrollView: (p: any) => createElement("div", null, p.children),
  Pressable: (p: any) => {
    if (p.accessibilityLabel === t("tripCreate.planParticipants")) state.participantPress = p.onPress;
    return createElement("button", null, p.children);
  },
  useWindowDimensions: () => ({ fontScale: 1 }),
  StyleSheet: { create: (s: any) => s, hairlineWidth: 1 },
}));
const tripId = "b15408f3-5bda-4a09-a95c-37b9f475871f";
const itemId = "ba095b25-e4ee-4b4c-8bf8-065065df6bce";
vi.mock("expo-router", () => ({
  router: { push: vi.fn(), back: state.back },
  useLocalSearchParams: () => ({ tripId, itemId, importJobId: state.importJobId }),
  useFocusEffect: (callback: () => () => void) => {
    state.focus = callback;
  },
  Stack: {
    Screen: () => null,
    Toolbar: Object.assign((p: any) => createElement("div", null, p.children), {
      Button: (p: any) => {
        if (p.accessibilityLabel !== "Back") return null;
        state.returnAction = p.onPress;
        return createElement("button", null, p.accessibilityLabel);
      },
    }),
  },
}));
vi.mock("@/components/navigationChrome", () => ({
  NavigationContentFrame: (p: any) => p.children,
}));
vi.mock("@/components/AppIcon", () => ({ AppIcon: () => null }));
vi.mock("@/components/SheetHeader", () => ({ SheetHeader: () => null }));
vi.mock("./ImmersiveActions", () => ({ ImmersiveActions: () => null }));
vi.mock("./P1PlanEditor", () => ({ P1PlanEditor: () => null }));
vi.mock("./P4RentalEditor", () => ({ P4RentalEditor: () => null }));
vi.mock("./P5TransportEditor", () => ({ P5TransportEditor: () => null }));
vi.mock("./P6ActivityEditor", () => ({ P6ActivityEditor: () => null }));
vi.mock("./DayReadSkeleton", () => ({ DayReadSkeleton: () => null }));
vi.mock("./TripCalendarField", () => ({ calendarDate: () => "2026-11-05" }));
vi.mock("./useMinuteClock", () => ({
  useMinuteClock: () => ({ instant: Date.parse("2026-11-05T08:00:00Z") }),
}));
vi.mock("./RentalRow", () => ({
  RentalContent: ({ pending }: { pending: boolean }) =>
    createElement("span", null, pending ? "detail-sync-pending" : "detail-ready"),
}));
vi.mock("./ScheduledTransportRow", () => ({
  ScheduledTransportContent: ({ facts }: { facts: { pending: boolean } }) =>
    createElement("span", null, facts.pending ? "detail-sync-pending" : "detail-ready"),
}));
vi.mock("./TicketedActivityRow", () => ({
  TicketedActivityContent: ({ facts }: { facts: { pending: boolean } }) =>
    createElement("span", null, facts.pending ? "detail-sync-pending" : "detail-ready"),
}));
vi.mock("@/data/repositories/manualRentalRepository", () => ({
  createDefaultManualRentalRepository: () => state.repository(),
}));
vi.mock("@/data/repositories/manualTransportRepository", () => ({
  createDefaultManualTransportRepository: () => state.repository(),
}));
vi.mock("@/data/repositories/manualActivityRepository", () => ({
  createDefaultManualActivityRepository: () => state.repository(),
}));
vi.mock("./P1DocumentLinkPicker", () => ({
  useItemDocumentLinks: () => ({ open: undefined, pending: null, dialog: null }),
}));
vi.mock("./LinkedItemExpenses", () => ({ LinkedItemExpenses: () => null }));
vi.mock("./LocalItemImportOriginals", () => ({ LocalItemImportOriginals: () => null }));
vi.mock("./useDetailCloudRefresh", () => ({ useDetailCloudRefresh: () => undefined }));
vi.mock("./TripViewContext", () => ({
  useTripView: () => ({ reportManualOutcome: vi.fn() }),
}));
vi.mock("@/data/auth/accountGeneration", () => ({
  getAccountGeneration: () => state.generation,
  subscribeAccountGeneration: () => () => undefined,
}));
vi.mock("@/data/auth/localTripAccess", () => ({
  readLocalTripPrincipal: () => state.principal(),
  readTripDayFeed: async () => ({ trip: state.read }),
  createDefaultManualPlanRepository: () => state.repository(),
}));
vi.mock("@/data/repositories/tripDayFeedRepository", () => ({
  readCertifiedPlanAfterJournalMismatch: vi.fn(),
  readTripDayFeed: () => { throw new Error("The account reader does not own the Guest partition"); },
}));
vi.mock("@/ui/controls", () => ({
  UiSection: (p: any) => p.children,
  UiText: (p: any) => createElement("span", null, p.children),
  UiButton: (p: any) => createElement("button", null, p.label),
}));
vi.mock("@/ui/theme", () => ({
  useUiTheme: () => lightPalette,
  useThemedStyles: (fn: any) => fn(lightPalette),
}));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: () => "en" }));
const { renderToStaticMarkup } = createRequire(import.meta.url)("react-dom/server") as {
  renderToStaticMarkup(node: ReactNode): string;
};
function render(Detail = P1Detail) {
  state.cursor = 0;
  return renderToStaticMarkup(createElement(Detail));
}
async function settle() {
  for (let i = 0; i < 16; i++) await Promise.resolve();
}
function record() {
  return {
    itemId,
    tripId,
    itemRevision: 2,
    family: "P1",
    hidden: false,
    status: "planned",
    localState: "PENDING",
    title: "Guest saved plan",
    description: "Retained note",
    schedule: {
      start: {
        localDate: "2026-11-05",
        localTime: "07:00",
        quality: "ESTIMATED",
        comparable: false,
      },
    },
    place: { authoredLabel: "Garden" },
    participation: { mode: "WHOLE_GROUP", personIds: [] },
    documentSummaries: [],
  };
}
beforeEach(() => {
  state.importJobId = undefined;
  state.returnAction = null;
  state.hooks = [];
  state.cursor = 0;
  state.generation = 5;
  state.focus = null;
  state.principal
    .mockReset()
    .mockResolvedValue({ kind: "ACCOUNT", accountId: "account" });
  const scope = { accountId: "account", tripId, generation: 5 };
  state.read.mockReset().mockResolvedValue({
    scope,
    observed: null,
    localManual: { scope, items: [record()] },
  });
  state.openHosted.mockReset();
  state.participantPress = undefined;
  state.repository.mockReset().mockRejectedValue(Error("read only"));
});
it("normal Guest P1 detail renders retained pending facts without a cloud-waiting dot", async () => {
  state.principal.mockResolvedValue({ kind: "GUEST", localId: "account" });
  const source = await state.read();
  const before = JSON.stringify(source);
  render();
  state.focus!();
  await settle();
  const html = render();
  expect(html).toContain("Guest saved plan");
  expect(html).not.toContain("●");
  expect(JSON.stringify(source)).toBe(before);
  expect(source.localManual.items[0].localState).toBe("PENDING");
});
it.each([
  { family: "P4", Detail: P4Detail },
  { family: "P5", Detail: P5Detail },
  { family: "P6", Detail: P6Detail },
])("$family reads the current local partition and shows pending only for the Account", async ({ family, Detail }) => {
  const scope = { accountId: "account", tripId, generation: 5 };
  const time = record().schedule.start;
  const schedule = family === "P5"
    ? { origin: { time }, destination: { time } }
    : { start: time, end: time };
  state.read.mockResolvedValue({
    scope,
    observed: null,
    localManual: { scope, items: [{ ...record(), family, schedule, details: {}, bookingSummaries: [] }] },
  });
  state.principal.mockResolvedValue({ kind: "GUEST", localId: scope.accountId });
  render(Detail);
  state.focus!();
  await settle();
  expect(state.read).toHaveBeenCalledWith(tripId);
  expect(render(Detail)).toContain("detail-ready");

  state.principal.mockResolvedValue({ kind: "ACCOUNT", accountId: scope.accountId });
  state.focus!();
  await settle();
  expect(render(Detail)).toContain("detail-sync-pending");
});
it.each(["ACCOUNT", "UNKNOWN", "OTHER_GUEST"])(
  "%s principal never receives Guest-only pending suppression",
  async (kind) => {
    if (kind === "UNKNOWN") state.principal.mockResolvedValue(null);
    if (kind === "OTHER_GUEST")
      state.principal.mockResolvedValue({ kind: "GUEST", localId: "different-guest" });
    render();
    state.focus!();
    await settle();
    expect(render()).toContain("●");
  },
);
it("a deferred old Guest principal cannot publish detail after a generation change", async () => {
  let resolve!: (value: unknown) => void;
  state.principal.mockImplementation(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  render();
  const close = state.focus!();
  state.generation = 6;
  resolve?.({ kind: "GUEST", localId: "account" });
  await settle();
  expect(render()).not.toContain("Guest saved plan");
  close();
});

it("a retired Guest read cannot hide the next Account's pending detail", async () => {
  let resolve!: (value: unknown) => void;
  state.principal.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  render();
  const close = state.focus!();
  close();
  state.generation = 6;
  const scope = { accountId: "next-account", tripId, generation: 6 };
  state.read.mockResolvedValue({
    scope,
    observed: null,
    localManual: { scope, items: [{ ...record(), title: "Account pending plan" }] },
  });
  render();
  state.focus!();
  await settle();
  expect(render()).toContain("Account pending plan");
  expect(render()).toContain("●");
  resolve({ kind: "GUEST", localId: "account" });
  await settle();
  expect(render()).toContain("Account pending plan");
  expect(render()).toContain("●");
});

it("keeps principal recovery errors unavailable rather than treating them as Guest", async () => {
  state.principal.mockRejectedValue(Error("LOCAL_PRINCIPAL_RECOVERY_REQUIRED"));
  render();
  state.focus!();
  await settle();
  const html = render();
  expect(html).not.toContain("Guest saved plan");
  expect(html).toContain(t("dayFeed.unavailable"));
  expect(state.read).not.toHaveBeenCalled();
});

it("Import Results gets an explicit native return action without changing normal detail entry", () => {
  state.importJobId = "original-job";
  expect(render()).toContain("Back");
  expect(state.returnAction).toBeTypeOf("function");
  state.returnAction!();
  expect(state.back).toHaveBeenCalled();
});

it("the Immersive Participants card opens the direct picker only with its admitted draft", async () => {
  render();
  state.focus!();
  await settle();
  render();
  expect(state.participantPress).toBeUndefined();

  const draft = {
    itemId,
    fields: { participation: { mode: "WHOLE_GROUP", people: [], selfPersonId: null } },
    participantOptions: [],
  };
  const save = vi.fn();
  state.repository.mockResolvedValue({ read: vi.fn().mockResolvedValue(draft), saveParticipation: save });
  state.focus!();
  await settle();
  render();
  state.participantPress?.();
  expect(state.openHosted).toHaveBeenCalledOnce();
  const [editor] = state.openHosted.mock.calls[0];
  const element = editor({ embedded: true, onClose: vi.fn(), onSaved: vi.fn() });
  expect(element.props.selection.value).toEqual(draft.fields.participation);
  expect(save).not.toHaveBeenCalled();
});
