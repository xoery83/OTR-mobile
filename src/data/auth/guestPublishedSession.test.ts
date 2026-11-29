import { beforeEach, expect, it, vi } from "vitest";
import { fixture } from "../../../backend/src/guestAdoptionCompositePlan.fixture";
import { preparePublishedGuestSession } from "./guestPublishedSession";
const mocks = vi.hoisted(() => ({
  principal: vi.fn(),
  inspect: vi.fn(),
  open: vi.fn(),
  transport: vi.fn(),
  restore: vi.fn(),
  capture: vi.fn(),
  restoreCapture: vi.fn(),
}));
vi.mock("./authRepository", () => ({ requireCommittedGuestPrincipal: mocks.principal }));
vi.mock("../db/database", () => ({ openDatabase: mocks.open }));
vi.mock("./guestAdoptionRecovery", () => ({
  openGuestAdoptionRecovery: async () => ({
    inspectPendingAttempts: async () => ({
      legacy: await mocks.inspect(),
      capture: await mocks.capture(),
    }),
  }),
}));
vi.mock("./guestAdoptionTransport", () => ({
  createGuestAdoptionTransport: mocks.transport,
}));
vi.mock("./guestAdoptionRestore", () => ({ restoreGuestAdoption: mocks.restore }));
vi.mock("./guestCaptureLoginRecovery", () => ({
  preparePublishedGuestCaptureLogin: mocks.restoreCapture,
}));
beforeEach(() => {
  vi.resetAllMocks();
  mocks.capture.mockResolvedValue(null);
  mocks.inspect.mockResolvedValue([]);
});
it("resumes the sole durable target attempt through the canonical Account database and owning restore", async () => {
  const f = fixture(),
    checkpoint = await f.source();
  const preparation = JSON.parse(checkpoint.canonicalText),
    qualifyLocalCache = vi.fn();
  mocks.principal.mockResolvedValue({
    kind: "GUEST",
    localId: f.grant.sourceGuestLocalId,
  });
  mocks.inspect.mockResolvedValue([
    { preparation, preparationSha256: checkpoint.sha256, nextAction: "QUERY_SERVER_STATUS" },
  ]);
  const accountDatabase = {},
    transport = {};
  mocks.open.mockResolvedValue(accountDatabase);
  mocks.transport.mockReturnValue(transport);
  mocks.restore.mockResolvedValue({ qualifyLocalCache });
  const result = await preparePublishedGuestSession(
    f.grant.sourceGuestLocalId,
    f.user.id,
  );
  expect(mocks.restore).toHaveBeenCalledWith(
    accountDatabase,
    transport,
    {
      contractVersion: 1,
      sourceGuestLocalId: f.grant.sourceGuestLocalId,
      targetAccountId: f.user.id,
      adoptionId: f.grant.adoptionId,
      inventorySha256: f.grant.inventorySha256,
    },
    checkpoint,
  );
  expect(result.qualifyLocalCache).toBe(qualifyLocalCache);
  expect(result.binding.targetAccountId).toBe(f.user.id);
});
it.each(["none", "foreign", "duplicate"])(
  "does not open any Account database for %s target attempts",
  async (mode) => {
    const f = fixture(),
      checkpoint = await f.source(),
      preparation = JSON.parse(checkpoint.canonicalText);
    mocks.principal.mockResolvedValue({
      kind: "GUEST",
      localId: f.grant.sourceGuestLocalId,
    });
    const attempt = { preparation, preparationSha256: checkpoint.sha256, nextAction: "QUERY_SERVER_STATUS" };
    mocks.inspect.mockResolvedValue(
      mode === "none"
        ? []
        : mode === "duplicate"
          ? [attempt, attempt]
          : [
              {
                ...attempt,
                preparation: {
                  ...preparation,
                  targetAccountId: f.grant.sourceGuestLocalId,
                },
              },
            ],
    );
    await expect(
      preparePublishedGuestSession(f.grant.sourceGuestLocalId, f.user.id),
    ).rejects.toThrow("PREFLIGHT_REQUIRED");
    expect(mocks.open).not.toHaveBeenCalled();
    expect(mocks.restore).not.toHaveBeenCalled();
  },
);

it.each(["restored", "unknown", "foreign"])(
  "routes the original v2 marker through normal login preparation without a legacy fallback (%s)",
  async (mode) => {
    const f = fixture();
    const binding = {
      sourceGuestLocalId: f.grant.sourceGuestLocalId,
      targetAccountId: f.user.id,
      adoptionId: f.grant.adoptionId,
    };
    mocks.principal.mockResolvedValue({ kind: "GUEST", localId: binding.sourceGuestLocalId });
    const signal = new AbortController().signal;
    const prepare = () => preparePublishedGuestSession(binding.sourceGuestLocalId, binding.targetAccountId, signal);
    const restored = { binding, qualifyLocalCache: vi.fn() };
    if (mode === "foreign") {
      mocks.capture.mockResolvedValue({ binding: { ...binding, targetAccountId: binding.sourceGuestLocalId }, publicationRequested: true });
      await expect(prepare()).rejects.toThrow("RECOVERY_SCOPE");
      expect(mocks.restoreCapture).not.toHaveBeenCalled();
    } else {
      mocks.capture.mockResolvedValue({ binding, publicationRequested: true });
      if (mode === "unknown") {
        mocks.restoreCapture.mockRejectedValue(Error("GUEST_ADOPTION_PUBLICATION_OUTCOME_UNKNOWN"));
        await expect(prepare()).rejects.toThrow("OUTCOME_UNKNOWN");
      } else {
        mocks.restoreCapture.mockResolvedValue(restored);
        await expect(prepare()).resolves.toBe(restored);
      }
      expect(mocks.restoreCapture).toHaveBeenCalledExactlyOnceWith(binding, signal);
    }
    expect(mocks.inspect).toHaveBeenCalledOnce();
    expect(mocks.restore).not.toHaveBeenCalled();
  },
);
