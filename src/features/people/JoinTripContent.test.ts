import { expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { JoinTripContent } from "./JoinTripContent";

vi.mock("react-native", () => ({ View: "div", StyleSheet: { create: (s: object) => s } }));
vi.mock("@/components/AppIcon", () => ({ AppIcon: () => null }));
vi.mock("@/ui/theme", () => ({ useThemedStyles: () => ({}), useUiTheme: () => ({}) }));
vi.mock("@/ui/controls", () => ({ UiSection: "section", UiText: "span", UiButton: ({ label }: { label: string }) => createElement("button", null, label) }));
vi.mock("@/ui/locale", () => ({ t: (key: string) => key, formatUiDate: (date: Date) => date.toISOString().slice(0, 10) }));

const controls = { canSwitch: true, canRecover: false, joined: false, hasPrevious: false,
  onAccept: vi.fn(), onSwitch: vi.fn(), onRetry: vi.fn(), onDiscard: vi.fn(), onOpenTrip: vi.fn() };

it("shows the real limited trip summary and accepted-account card, with discard available only on conflict", () => {
  const preview = { status: "VALID" as const, tripName: "Authorized Trip", destination: "Nelson", startDate: "2026-12-14", people: 4 };
  const account = { name: "Test Traveler", identifier: "t•••@example.com" };
  const render = (hasPrevious: boolean) => renderToStaticMarkup(createElement(JoinTripContent, { ...controls, preview, account, hasPrevious }));
  expect(render(false)).toContain("Authorized Trip");
  expect(render(false)).toContain("t•••@example.com");
  expect(render(false)).toContain("people.joinTrip.accept");
  expect(render(false)).not.toContain("people.pendingClaim.discardLink");
  expect(render(true)).toContain("people.pendingClaim.discardLink");
});

it("keeps Guest sign-in, invalid invitation and original recovery actions distinct", () => {
  const render = (props: Partial<Parameters<typeof JoinTripContent>[0]>) => renderToStaticMarkup(createElement(JoinTripContent, { ...controls, preview: { status: "VALID", tripName: "Authorized Trip" }, ...props }));
  expect(render({})).toContain("people.pendingClaim.signIn");
  expect(render({ preview: { status: "EXPIRED" } })).not.toContain("people.pendingClaim.signIn");
  expect(render({ preview: { status: "UNAVAILABLE" } })).not.toContain("Authorized Trip");
  expect(render({ preview: { status: "TEMPORARY" }, canRecover: true, account: {} })).toContain("people.joinTrip.continueOriginal");
  expect(render({ joined: true, account: {} })).toContain("people.claimResolution.openTrip");
  expect(render({ joined: true, account: {} })).not.toContain("people.joinTrip.accept");
});
