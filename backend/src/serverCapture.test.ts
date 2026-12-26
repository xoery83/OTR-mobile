import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  custody: vi.fn(),
  trip: vi.fn(),
  metadata: vi.fn(),
  universal: vi.fn(),
  continuous: vi.fn(),
  originals: vi.fn(),
  start: vi.fn(),
  server: { once: vi.fn(), close: vi.fn() },
}));
vi.mock("./captureCustodyRuntime", () => ({ loadDevCaptureCustody: mocks.custody }));
vi.mock("./tripCreateRuntime", () => ({ loadDevTripCreateRuntime: mocks.trip }));
vi.mock("./tripMetadataRuntime", () => ({
  loadDevTripMetadataV2Runtime: mocks.metadata,
}));
vi.mock("./serverStartup", () => ({ startDevBackend: mocks.start }));
vi.mock("./universalContinuousRuntime", () => ({
  loadDevUniversalContinuousRuntime: mocks.continuous,
}));
vi.mock("./universalFiniteRuntime", () => ({ loadDevUniversalRuntime: mocks.universal }));
vi.mock("./universalOriginalSourceRuntime", () => ({
  loadDevUniversalOriginalSourceRuntime: mocks.originals,
}));
beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  mocks.custody.mockResolvedValue(undefined);
  mocks.trip.mockResolvedValue(undefined);
  mocks.metadata.mockResolvedValue(undefined);
  mocks.universal.mockResolvedValue(undefined);
  mocks.continuous.mockResolvedValue(undefined);
  mocks.originals.mockResolvedValue(undefined);
  mocks.start.mockReturnValue(mocks.server);
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(process, "once").mockImplementation(() => process);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
it.each(["expired", "malformed", "permission denied", "missing"])(
  "optional custody %s leaves ordinary Backend available without a custody or Trip/Metadata port",
  async (reason) => {
    if (reason !== "missing")
      mocks.custody.mockRejectedValueOnce(
        new Error(reason + " private-diagnostic-secret"),
      );
    await import("./serverCapture");
    await vi.waitFor(() =>
      expect(mocks.start).toHaveBeenCalledWith({
        captureMaterialCustody: undefined,
        tripCreatePort: undefined,
        tripMetadataV2Port: undefined,
        universalImportPort: undefined,
        publicationCatalogConnection: undefined,
      }),
    );
    expect(console.error).not.toHaveBeenCalled();
    if (reason !== "missing")
      expect(console.info).toHaveBeenCalledWith("CAPTURE_RUNTIME_CLOSED");
    expect(JSON.stringify(vi.mocked(console.info).mock.calls)).not.toContain(
      "private-diagnostic-secret",
    );
  },
);
it("valid custody remains available and all acquired finite resources close with the server", async () => {
  const custody = {
      captureMaterialCustody: { read: vi.fn(), put: vi.fn() },
      close: vi.fn(),
    },
    trip = { tripCreatePort: {}, close: vi.fn() },
    metadata = { tripMetadataV2Port: {}, close: vi.fn() };
  mocks.custody.mockResolvedValue(custody);
  mocks.trip.mockResolvedValue(trip);
  mocks.metadata.mockResolvedValue(metadata);
  await import("./serverCapture");
  await vi.waitFor(() =>
    expect(mocks.server.once).toHaveBeenCalledWith("close", expect.any(Function)),
  );
  expect(mocks.start).toHaveBeenCalledWith({
    captureMaterialCustody: custody.captureMaterialCustody,
    tripCreatePort: trip.tripCreatePort,
    tripMetadataV2Port: metadata.tripMetadataV2Port,
    universalImportPort: undefined,
  });
  mocks.server.once.mock.calls[0][1]();
  expect(custody.close).toHaveBeenCalledOnce();
  expect(trip.close).toHaveBeenCalledOnce();
  expect(metadata.close).toHaveBeenCalledOnce();
});
it("unavailable Trip and Metadata still fail closed independently", async () => {
  mocks.trip.mockRejectedValue(new Error("bad trip"));
  mocks.metadata.mockRejectedValue(new Error("bad metadata"));
  await import("./serverCapture");
  await vi.waitFor(() => expect(mocks.start).toHaveBeenCalled());
  expect(mocks.start).toHaveBeenCalledWith({
    captureMaterialCustody: undefined,
    tripCreatePort: undefined,
    tripMetadataV2Port: undefined,
    universalImportPort: undefined,
  });
});

it("mounts the explicit normal Trip ports without loading a second Metadata runtime", async () => {
  const trip = {
    tripCreatePort: {},
    tripMetadataV2Port: {},
    coreConnection: {},
    guestAdoptionRuntime: { ports: { v2: vi.fn(), readStatus: vi.fn(), readReceipt: vi.fn(), cancel: vi.fn() } },
    close: vi.fn(),
  };
  mocks.trip.mockResolvedValue(trip);
  await import("./serverCapture");
  await vi.waitFor(() => expect(mocks.start).toHaveBeenCalled());
  expect(mocks.metadata).not.toHaveBeenCalled();
  expect(mocks.start).toHaveBeenCalledWith(
    expect.objectContaining({
      tripCreatePort: trip.tripCreatePort,
      tripMetadataV2Port: trip.tripMetadataV2Port,
      coreConnection: trip.coreConnection,
      guestAdoptionRuntime: trip.guestAdoptionRuntime,
    }),
  );
  mocks.server.once.mock.calls[0][1]();
  expect(trip.close).toHaveBeenCalledOnce();
});
it("mounts Source-only custody without inventing a Task or losing the normal Trip ports", async () => {
  const trip = {
    tripCreatePort: {},
    tripMetadataV2Port: {},
    coreConnection: {},
    close: vi.fn(),
  };
  const originals = {
    universalOriginalSourcePort: {},
    catalogConnection: {},
    close: vi.fn(),
  };
  mocks.trip.mockResolvedValue(trip);
  mocks.originals.mockResolvedValue(originals);
  await import("./serverCapture");
  await vi.waitFor(() => expect(mocks.start).toHaveBeenCalled());
  expect(mocks.start).toHaveBeenCalledWith(
    expect.objectContaining({
      tripCreatePort: trip.tripCreatePort,
      coreConnection: trip.coreConnection,
      universalImportPort: undefined,
      universalOriginalSourcePort: originals.universalOriginalSourcePort,
      publicationCatalogConnection: originals.catalogConnection,
    }),
  );
  mocks.server.once.mock.calls[0][1]();
  expect(trip.close).toHaveBeenCalledOnce();
  expect(originals.close).toHaveBeenCalledOnce();
});
it("closes all acquired resources when shared startup fails and logs no private failure", async () => {
  const trip = {
    tripCreatePort: {},
    tripMetadataV2Port: {},
    coreConnection: {},
    close: vi.fn(),
  };
  const originals = {
    universalOriginalSourcePort: {},
    catalogConnection: {},
    close: vi.fn(),
  };
  const universal = { universalImportPort: {}, catalogConnection: {}, close: vi.fn() };
  mocks.trip.mockResolvedValue(trip);
  mocks.originals.mockResolvedValue(originals);
  mocks.universal.mockResolvedValue(universal);
  mocks.start.mockImplementation(() => {
    throw Error("private-startup-value");
  });
  const before = process.exitCode;
  try {
    await import("./serverCapture");
    await vi.waitFor(() =>
      expect(console.error).toHaveBeenCalledWith("CAPTURE_RUNTIME_UNAVAILABLE"),
    );
    expect(mocks.originals).toHaveBeenCalledWith(
      process.env,
      universal.catalogConnection,
    );
    expect(trip.close).toHaveBeenCalledOnce();
    expect(originals.close).toHaveBeenCalledOnce();
    expect(universal.close).toHaveBeenCalledOnce();
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(
      "private-startup-value",
    );
  } finally {
    process.exitCode = before;
  }
});

it("selects one normal Catalog, lazily binds actual method Trip and wakes only explicit prepare", async () => {
  vi.stubEnv("OTR_DEV_UNIVERSAL_CONTINUOUS_HOST", "enabled");
  const actor = randomUUID(),
    trip = randomUUID(),
    batch = randomUUID(),
    task = randomUUID();
  const context = {
    version: "otr.backend.universal-context/1",
    actorId: actor,
    accountId: actor,
    tripId: trip,
    batchId: batch,
    taskId: task,
  };
  const ports = {
    prepare: vi.fn(async () => ({ status: "QUEUED", context })),
    resume: vi.fn(async () => context),
    drainTargeted: vi.fn(async () => ({ status: "SETTLED" })),
    universalImportPort: {
      read: vi.fn(async () => null),
      readContext: vi.fn(async () => context),
      execute: vi.fn(),
    },
    universalOriginalSourcePort: { acquire: vi.fn(), lookup: vi.fn() },
  };
  const runtime = {
    catalogConnection: {},
    forRequest: vi.fn(async () => ports),
    readPublished: vi.fn(),
    close: vi.fn(),
  };
  mocks.continuous.mockResolvedValue(runtime);
  await import("./serverCapture");
  await vi.waitFor(() => expect(mocks.start).toHaveBeenCalled());
  expect(mocks.universal).not.toHaveBeenCalled();
  expect(mocks.originals).not.toHaveBeenCalled();
  expect(mocks.trip).toHaveBeenCalledWith(process.env, undefined, {
    memberClaim: { mode: "DIRECTED_MANAGEMENT" },
  });
  const options = mocks.start.mock.calls[0][0];
  expect(options.publicationCatalogConnection).toBe(runtime.catalogConnection);
  const request = new Request(
    `https://local/v2/import-batches/${batch}/${task}?tripId=${trip}`,
    { headers: { Authorization: "Bearer current" } },
  );
  const bound = await options.universalRuntimeForRequest(request, actor);
  expect(runtime.forRequest).not.toHaveBeenCalled();
  await bound.universalImportPort.read(actor, batch, task);
  expect(runtime.forRequest).toHaveBeenLastCalledWith(request, actor, trip, undefined);
  expect(ports.drainTargeted).not.toHaveBeenCalled();
  expect(await bound.prepare(trip, { tripId: trip })).toEqual({
    status: "QUEUED",
    context,
  });
  await vi.waitFor(() =>
    expect(ports.drainTargeted).toHaveBeenCalledExactlyOnceWith(batch, task),
  );
  ports.prepare.mockClear();
  ports.drainTargeted.mockClear();
  const resume = {
    version: "otr.backend.universal-resume/1",
    tripId: trip,
    batchId: batch,
    taskId: task,
  };
  expect(await bound.prepare(trip, resume)).toEqual({ status: "EXISTING", context });
  expect(ports.prepare).not.toHaveBeenCalled();
  expect(ports.resume).toHaveBeenCalledExactlyOnceWith(trip, batch, task);
  expect(ports.universalImportPort.readContext).not.toHaveBeenCalled();
  await vi.waitFor(() =>
    expect(ports.drainTargeted).toHaveBeenCalledExactlyOnceWith(batch, task),
  );
  await expect(bound.prepare(trip, { ...resume, taskId: randomUUID() })).rejects.toThrow(
    "UNIVERSAL_CONTEXT_MISMATCH",
  );
  expect(ports.drainTargeted).toHaveBeenCalledOnce();
  mocks.server.once.mock.calls[0][1]();
  expect(runtime.close).toHaveBeenCalledOnce();
});
it("forwards the explicit material-ready read through Capture startup without preparing", async () => {
  vi.stubEnv("OTR_DEV_UNIVERSAL_CONTINUOUS_HOST", "enabled");
  const actor = randomUUID();
  const trip = randomUUID();
  const batch = randomUUID();
  const requestId = randomUUID();
  const ready = { state: "MATERIAL_READY_NO_TASK" };
  const readMaterialReady = vi.fn().mockResolvedValue(ready);
  const prepare = vi.fn();
  const drainTargeted = vi.fn();
  const forRequest = vi.fn().mockResolvedValue({
    universalImportPort: { readMaterialReady },
    prepare,
    drainTargeted,
  });
  mocks.continuous.mockResolvedValue({ forRequest, close: vi.fn() });
  await import("./serverCapture");
  await vi.waitFor(() => expect(mocks.start).toHaveBeenCalled());

  const request = new Request(
    `https://local/v2/import-batches/${batch}/interpretations?tripId=${trip}&materialReady=1`,
  );
  const { universalRuntimeForRequest } = mocks.start.mock.calls[0][0];
  const bound = await universalRuntimeForRequest(request, actor, requestId);
  expect(forRequest).not.toHaveBeenCalled();
  await expect(bound.universalImportPort.readMaterialReady(actor, batch, trip)).resolves.toBe(ready);
  expect(forRequest).toHaveBeenCalledExactlyOnceWith(request, actor, trip, requestId);
  expect(readMaterialReady).toHaveBeenCalledExactlyOnceWith(actor, batch, trip);
  expect(prepare).not.toHaveBeenCalled();
  expect(drainTargeted).not.toHaveBeenCalled();
});
it("a selected continuous loader failure stays closed and never falls through to finite Catalog", async () => {
  vi.stubEnv("OTR_DEV_UNIVERSAL_CONTINUOUS_HOST", "enabled");
  mocks.continuous.mockRejectedValueOnce(Error("private-value"));
  await import("./serverCapture");
  await vi.waitFor(() => expect(mocks.start).toHaveBeenCalled());
  expect(mocks.universal).not.toHaveBeenCalled();
  expect(mocks.originals).not.toHaveBeenCalled();
  expect(mocks.start.mock.calls[0][0].universalRuntimeForRequest).toBeUndefined();
  expect(JSON.stringify(vi.mocked(console.info).mock.calls)).not.toContain(
    "private-value",
  );
});

it("binds owning published P1 reads only with the explicit Source Review activation selection", async () => {
  vi.stubEnv("OTR_DEV_UNIVERSAL_CONTINUOUS_HOST", "enabled");
  vi.stubEnv("OTR_DEV_UNIVERSAL_P1_SOURCE_REVIEW", "enabled");
  const readPublished = vi.fn();
  mocks.continuous.mockResolvedValue({ readPublished, close: vi.fn() });
  await import("./serverCapture");
  await vi.waitFor(() => expect(mocks.start).toHaveBeenCalled());
  expect(mocks.trip).toHaveBeenCalledWith(process.env, readPublished, {
    memberClaim: { mode: "DIRECTED_MANAGEMENT" },
  });
  expect(readPublished).not.toHaveBeenCalled();
});

it.each([undefined, "0", "1"])("does not require the retired standing membership selectors (%s)", async (value) => {
  for (const flag of ["OTR_DEV_AUTH_DIRECTED_INVITE_READ_ENABLED", "OTR_DEV_AUTH_CLAIM_RESOLUTION_ENABLED", "OTR_DEV_CORE_MEMBER_ACCESS_ENABLED"])
    vi.stubEnv(flag, value);
  vi.stubEnv("OTR_DEV_AUTH_CLAIM_GENERAL_ORIGIN_ENABLED", value);
  await import("./serverCapture");
  await vi.waitFor(() => expect(mocks.start).toHaveBeenCalled());
  expect(mocks.trip).toHaveBeenCalledWith(process.env, undefined, {
    memberClaim: { mode: "DIRECTED_MANAGEMENT" },
  });
});
it("passes the existing general and directed invitation ports without executing them", async () => {
  vi.stubEnv("OTR_DEV_AUTH_CLAIM_GENERAL_ORIGIN_ENABLED", undefined);
  const ports = { directedInviteReadPort: {}, claimResolutionPort: {}, claimOriginPort: {}, generalInvitePort: {} };
  mocks.trip.mockResolvedValue({ ...ports, close: vi.fn() });
  await import("./serverCapture");
  await vi.waitFor(() => expect(mocks.start).toHaveBeenCalled());
  expect(mocks.trip).toHaveBeenCalledWith(process.env, undefined, {
    memberClaim: { mode: "DIRECTED_MANAGEMENT" },
  });
  expect(mocks.start.mock.calls[0][0]).toMatchObject(ports);
});

it("loads only the scoped Trip runtime for an attachment standby", async () => {
  vi.stubEnv("OTR_DEV_BACKEND_ATTACHMENT_STANDBY", "1");
  const tripId = randomUUID();
  const available = {
    attachmentStandbyTrips: [tripId],
    documentUploads: vi.fn(),
    documentOriginalReader: { read: vi.fn() },
    coreConnection: { read: {} },
    close: vi.fn(async () => {}),
  };
  mocks.trip.mockResolvedValue(available);
  await import("./serverCapture");
  await vi.waitFor(() =>
    expect(mocks.start).toHaveBeenCalledWith({
      attachmentStandbyTrips: [tripId],
      documentUploads: available.documentUploads,
      documentOriginalReader: available.documentOriginalReader,
      coreConnection: available.coreConnection,
    }),
  );
  expect(mocks.trip).toHaveBeenCalledOnce();
  expect(mocks.custody).not.toHaveBeenCalled();
  expect(mocks.universal).not.toHaveBeenCalled();
  expect(mocks.continuous).not.toHaveBeenCalled();
  expect(mocks.metadata).not.toHaveBeenCalled();
});
