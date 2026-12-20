import { beforeEach, expect, it, vi } from "vitest";
import { JoinTripAccountCard, joinTripAccountLabel, JoinTripPreview } from "./JoinTripPreview";
import { PendingClaimSubmissionScreen } from "./PendingClaimSubmissionScreen";
const run = vi.hoisted(() => ({
  generation: 3,
  state: null as any,
  cleanup: [] as (() => void)[],
  push: vi.fn(),
  refresh: vi.fn(),
  refs: [] as { current: unknown }[],
  cursor: 0,
}));
vi.mock("react", () => ({
  useEffect: (f: () => void) => f(),
  useSyncExternalStore: (_s: unknown, get: () => unknown) => get(),
  useRef: (value: unknown) => (run.refs[run.cursor++] ??= { current: value }),
  useLayoutEffect: (f: () => () => void) => run.cleanup.push(f()),
}));
vi.mock("react-native", () => ({ ScrollView: "ScrollView", View: "View", Image: "Image", StyleSheet: { create: (value: unknown) => value } }));
vi.mock("@/features/trip-cover/tripCoverSources", () => ({ tripCoverSources: { city: 1, coast: 2, mountain: 3 } }));
vi.mock("@/components/AppIcon", () => ({ AppIcon: "AppIcon" }));
vi.mock("./PersonRow", () => ({ PersonAvatar: "PersonAvatar" }));
vi.mock("@/ui/theme", () => ({ useUiTheme: () => ({}), useThemedStyles: () => ({}) }));
vi.mock("@/data/operations/tripInvitations", () => ({ refreshTripInvitationsAfterClaim: run.refresh }));
vi.mock("expo-router", () => ({ router: { push: run.push } }));
vi.mock("@/data/auth/accountGeneration", () => ({
  getAccountGeneration: () => run.generation,
  subscribeAccountGeneration: () => () => {},
}));
vi.mock("@/ui/controls", () => ({
  UiSection: "Section",
  UiText: "Text",
  UiButton: "Button",
}));
vi.mock("@/ui/locale", () => ({
  t: (key: string, params?: Record<string, string>) => params ? [key, ...Object.values(params)].join(" ") : key,
  formatUiDate: (date: Date) => date.toISOString().slice(0, 10),
  formatUiNumber: String,
}));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: vi.fn() }));
const nodes = (n: any): any[] =>
  Array.isArray(n) ? n.flatMap(nodes) : n?.props ? [n, ...nodes(n.props.children)] : [];
function setup(phase = "READY") {
  run.state = {
    phase,
    invitation: { tripName: "Authorized Trip", personName: "授权成员" },
    preview: { requestId: "preview-request" },
    requestId: "real-request",
    operationId: null,
  };
  const c = {
    context: { accountId: "account", tripId: "trip", generation: 3 },
    getSnapshot: () => run.state,
    subscribe: () => () => {},
    submit: vi.fn(),
    checkOriginal: vi.fn(),
  };
  return {
    c,
    render: () => nodes(PendingClaimSubmissionScreen({ controller: c as never })),
  };
}
beforeEach(() => {
  run.generation = 3;
  run.cleanup = [];
  run.push.mockReset();
  run.refresh.mockReset();
  run.refs = [];
  run.cursor = 0;
});
it("shows only authorized detail labels and requires explicit submission", () => {
  const s = setup();
  const tree = s.render();
  expect(s.c.submit).not.toHaveBeenCalled();
  expect(tree.some((n) => n.props.children === "授权成员")).toBe(true);
  tree.find((n) => n.props.label === "people.pendingClaim.submit").props.onPress();
  expect(s.c.submit).toHaveBeenCalledOnce();
  expect(run.push).not.toHaveBeenCalled();
});
it.each(["LOADING", "BUSY", "UNAVAILABLE", "NOT_VISIBLE"])(
  "%s cannot submit or invent a request navigation",
  (phase) => {
    const s = setup(phase);
    const tree = s.render();
    expect(tree.some((n) => n.props.label === "people.pendingClaim.submit")).toBe(false);
    expect(tree.some((n) => n.props.label === "people.pendingClaim.review")).toBe(false);
    expect(s.c.submit).not.toHaveBeenCalled();
  },
);
it("UNKNOWN only checks the original, never resubmits or navigates", () => {
  const s = setup("UNKNOWN");
  const tree = s.render();
  tree.find((n) => n.props.label === "people.claimResolution.check").props.onPress();
  expect(s.c.checkOriginal).toHaveBeenCalledOnce();
  expect(s.c.submit).not.toHaveBeenCalled();
  expect(run.push).not.toHaveBeenCalled();
  expect(tree.filter((n) => n.type === "Button")).toHaveLength(1);
});
it("RECORDED stays awaiting review and refreshes the shared inbox", () => {
  const s = setup("RECORDED");
  const tree = s.render();
  expect(tree.some((n) => n.props.children === "people.pendingClaim.recorded")).toBe(
    true,
  );
  expect(tree.some((n) => n.props.label === "people.pendingClaim.review")).toBe(false);
  expect(run.refresh).toHaveBeenCalledWith(3);
  expect(run.push).not.toHaveBeenCalled();
  expect(s.c.submit).not.toHaveBeenCalled();
});
it("a changed navigation callback does not refresh a recorded Claim again", () => {
  const { c } = setup("RECORDED");
  PendingClaimSubmissionScreen({ controller: c as never, onJoined: vi.fn() });
  run.cursor = 0;
  PendingClaimSubmissionScreen({ controller: c as never, onJoined: vi.fn() });
  expect(run.refresh).toHaveBeenCalledExactlyOnceWith(3);
});

it("offers already connected members an explicit Open trip action", () => {
  const { c } = setup("ALREADY_JOINED");
  const onJoined = vi.fn();
  const tree = nodes(PendingClaimSubmissionScreen({ controller: c as never, onJoined }));
  expect(onJoined).not.toHaveBeenCalled();
  expect(tree.some(n => n.props.label === "people.pendingClaim.submit")).toBe(false);
  const openTrip = tree.find(n => n.props.label === "people.claimResolution.openTrip");
  openTrip.props.onPress();
  expect(onJoined).toHaveBeenCalledOnce();
  run.generation++;
  openTrip.props.onPress();
  expect(onJoined).toHaveBeenCalledOnce();
  expect(c.submit).not.toHaveBeenCalled();
});

it.each(["generation", "snapshot", "unmount"])(
  "old callback cannot dispatch after %s",
  (change) => {
    const s = setup();
    const tree = s.render();
    if (change === "generation") run.generation++;
    else if (change === "snapshot") run.state = { ...run.state };
    else run.cleanup.forEach((f) => f());
    tree.find((n) => n.props.label === "people.pendingClaim.submit").props.onPress();
    expect(s.c.submit).not.toHaveBeenCalled();
  },
);
it("missing preview cannot submit", () => {
  const s = setup();
  run.state.preview = null;
  const button = s.render().find((n) => n.props.label === "people.pendingClaim.submit");
  expect(button.props.disabled).toBe(true);
  button.props.onPress();
  expect(s.c.submit).not.toHaveBeenCalled();
});

it("uses the recorded original request reference for the review link", () => {
  const { c } = setup("RECORDED");
  const onReviewRequest = vi.fn();
  const tree = nodes(PendingClaimSubmissionScreen({ controller: c as never, onReviewRequest }));
  const review = tree.find(n => n.props.label === "people.pendingClaim.viewRequest");
  expect(review).toBeDefined();
  review.props.onPress();
  expect(onReviewRequest).toHaveBeenCalledExactlyOnceWith("real-request");
  expect(c.submit).not.toHaveBeenCalled();
  run.generation++;
  review.props.onPress();
  expect(onReviewRequest).toHaveBeenCalledOnce();
});


it("renders only the qualified directed invitation summary and requires explicit acceptance", () => {
  const { c } = setup();
  run.state.preview = { ...run.state.preview, acceptDirectedAccount: true,
    directedAccountSummary: { inviterName: "Leon", destination: "Nelson", startDate: "2026-12-14", endDate: "2026-12-22" } };
  const screen = nodes(PendingClaimSubmissionScreen({
    controller: c as never,
    account: { name: "Alex Account", email: "a•••@example.test" },
  }));
  const content = screen.find(node => typeof node.type === "function");
  const tree = nodes(content.type(content.props));
  tree.push(...tree.filter(node => node.type === JoinTripPreview || node.type === JoinTripAccountCard)
    .flatMap(node => nodes(node.type(node.props))));
  expect(tree.some(node => node.props.children === "people.directedAccountJoin.from Leon")).toBe(true);
  expect(tree.some(node => node.props.children === "Nelson")).toBe(true);
  expect(tree.some(node => node.type === "Image" && [1, 2, 3].includes(node.props.source))).toBe(true);
  expect(tree.some(node => node.props.children === "Alex Account")).toBe(true);
  expect(tree.some(node => node.props.children === "people.directedAccountJoin.joiningAs 授权成员")).toBe(true);
  expect(tree.some(node => node.props.label === "people.pendingClaim.submit")).toBe(false);
  const accept = tree.find(node => node.props.label === "people.directedAccountJoin.accept");
  expect(c.submit).not.toHaveBeenCalled();
  accept.props.onPress();
  expect(c.submit).toHaveBeenCalledOnce();
});

it("keeps private labels hidden for an inaccessible invitation and offers the Account switch", () => {
  const { c } = setup("ACCOUNT_UNAVAILABLE");
  run.state.invitation = null;
  run.state.preview = null;
  const onSwitchAccount = vi.fn();
  const tree = nodes(PendingClaimSubmissionScreen({ controller: c as never, onSwitchAccount }));
  expect(tree.some(node => node.props.children === "Authorized Trip")).toBe(false);
  tree.find(node => node.props.label === "people.directedAccountJoin.switchAccount").props.onPress();
  expect(onSwitchAccount).toHaveBeenCalledOnce();
  expect(c.submit).not.toHaveBeenCalled();
});

it("keeps a real display name and hides fallback email prefixes and internal IDs", () => {
  const email = "otr-qa-12345678-1111-4222-8333-123456789abc@example.test";
  expect(joinTripAccountLabel("Alex Chen", email)).toBe("Alex Chen");
  expect(joinTripAccountLabel(email.split("@")[0], email)).toBe("common.currentAccount");
  expect(joinTripAccountLabel("12345678-1111-4222-8333-123456789abc", email)).toBe("common.currentAccount");
});
