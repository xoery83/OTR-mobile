import { beforeEach, expect, it, vi } from "vitest";
import { awaitInvitationPhotosForeground } from "./invitationPhotosForeground";

const app = vi.hoisted(() => ({
  currentState: "active",
  listener: undefined as ((state: string) => void) | undefined,
  remove: vi.fn(),
}));

vi.mock("react-native", () => ({
  AppState: {
    get currentState() { return app.currentState; },
    addEventListener(_event: string, listener: (state: string) => void) {
      app.listener = listener;
      return { remove: app.remove };
    },
  },
}));

beforeEach(() => {
  app.currentState = "active";
  app.listener = undefined;
  app.remove.mockClear();
});

it("continues an explicit Photos request only after the permission alert returns to active", async () => {
  app.currentState = "inactive";
  const resumed = awaitInvitationPhotosForeground(new AbortController().signal);
  expect(app.listener).toBeDefined();
  app.listener?.("active");
  await expect(resumed).resolves.toBe(true);
  expect(app.remove).toHaveBeenCalledOnce();
});

it("does not resume the save after actual backgrounding", async () => {
  app.currentState = "inactive";
  const resumed = awaitInvitationPhotosForeground(new AbortController().signal);
  app.listener?.("background");
  await expect(resumed).resolves.toBe(false);
  expect(app.remove).toHaveBeenCalledOnce();
});

it("cancels a prompt continuation when its invitation presentation retires", async () => {
  app.currentState = "inactive";
  const presentation = new AbortController();
  const resumed = awaitInvitationPhotosForeground(presentation.signal);
  presentation.abort();
  await expect(resumed).resolves.toBe(false);
  expect(app.remove).toHaveBeenCalledOnce();
});
