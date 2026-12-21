import { createHash, randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import type { CaptureJobReadModel } from "@/domain/capture/captureSubmission";
import type { UniversalV3Manifest } from "../api/universalV3Contracts";
import { captureAccountRequestContext } from "../auth/accountRequestContext";
import { localImportDocumentId } from "@/domain/trip/universalImportIdentity";
import { ApiClientError } from "../api/client";
import { createUniversalImportTransport } from "../api/universalImportTransport";
import { stageLocalFirstCapture, validateLocalFirstCaptureFormats } from "./universalV3Capture";

const mock = vi.hoisted(() => ({
  getForSourceHandoff: vi.fn(),
  retain: vi.fn(),
  read: vi.fn(),
  photoDecision: vi.fn(() => {
    throw Error("HISTORICAL_PHOTO_DECISION_MISSING");
  }),
}));
vi.mock("expo/fetch", () => ({ fetch: vi.fn() }));
vi.mock("../auth/sessionAccessToken", () => ({ sessionAccessToken: vi.fn() }));
vi.mock("../repositories/defaultLocalCaptureInboxRepository", () => ({
  getDefaultLocalCaptureInboxRepository: async () => mock,
}));
vi.mock("../files/importOriginalFileStore", () => ({
  retainImportOriginal: mock.retain,
  readImportOriginal: mock.read,
}));
vi.mock("./defaultUniversalPhotoConsent", () => ({
  assertDefaultUniversalV3PhotoConsent: mock.photoDecision,
}));

it.each(["image/jpeg", "image/heic"] as const)(
  "stages the selected V3 batch through the existing file contract with %s",
  async (secondType) => {
    vi.clearAllMocks();
    const accountId = randomUUID(),
      tripId = randomUUID(),
      batchId = randomUUID();
    const getAccount = async () => accountId;
    const context = await captureAccountRequestContext(tripId, getAccount);
    const captures = ["image/png", secondType].map((declaredContentType, index) => {
      const bytes =
        declaredContentType === "image/png"
          ? Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10, 1)
          : declaredContentType === "image/jpeg"
            ? Uint8Array.of(255, 216, 255, 1)
            : Uint8Array.of(1, 2, 3);
      return {
        bytes,
        capture: {
          accountId,
          tripId,
          id: randomUUID(),
          payloadId: randomUUID(),
          kind: "IMAGE",
          declaredContentType,
          sha256: createHash("sha256").update(bytes).digest("hex"),
          byteCount: bytes.length,
        },
      };
    });
    mock.getForSourceHandoff.mockImplementation(async (id) =>
      captures.find(({ capture }) => capture.id === id),
    );
    mock.read.mockImplementation(
      async (_accountId, sha) =>
        captures.find(({ capture }) => capture.sha256 === sha)?.bytes,
    );
    const inputs = captures.map(({ capture }) => ({
      id: randomUUID(),
      captureId: capture.id,
      payloadId: capture.payloadId,
      kind: "IMAGE",
      state: "ACCEPTED",
      contentSha256: capture.sha256,
      contentByteCount: capture.byteCount,
    }));
    const model = {
      batch: { accountId, batchId, context: { tripPrior: { id: tripId } } },
      inputs,
    } as unknown as CaptureJobReadModel;
    const startLocalFirst = vi.fn(
      async (_context, analysisId, manifest: UniversalV3Manifest) => ({
        analysisId,
        missingFiles: manifest.files.map(({ fileId }) => fileId),
      }),
    );
    const uploadLocalFirst = vi.fn(async () => {});
    const readLocalFirst = vi.fn(async () => ({ analysisId: batchId, missingFiles: [] }));
    const start = () =>
      stageLocalFirstCapture(context, model, {
        accountId: getAccount,
        assertCurrent() {},
        transport: { startLocalFirst, uploadLocalFirst, readLocalFirst },
      });

    const formatCheck = validateLocalFirstCaptureFormats(context, model, getAccount);
    if (secondType === "image/heic") {
      await expect(formatCheck).rejects.toThrow("UNIVERSAL_V3_FILE_FORMAT");
      expect(mock.retain).not.toHaveBeenCalled();
      await expect(start()).rejects.toThrow();
      expect(startLocalFirst).not.toHaveBeenCalled();
      expect(uploadLocalFirst).not.toHaveBeenCalled();
    } else {
      await expect(formatCheck).resolves.toBeUndefined();
      expect(mock.retain).not.toHaveBeenCalled();
      await expect(start()).resolves.toEqual({ analysisId: batchId, missingFiles: [] });
      expect(startLocalFirst).toHaveBeenCalledOnce();
      expect(startLocalFirst.mock.calls[0][1]).toBe(batchId);
      expect(startLocalFirst.mock.calls[0][2].requestTimeZone).toBe(
        Intl.DateTimeFormat().resolvedOptions().timeZone,
      );
      expect(
        startLocalFirst.mock.calls[0][2].files.map(({ mediaType }) => mediaType),
      ).toEqual(["image/png", "image/jpeg"]);
      expect(uploadLocalFirst).toHaveBeenCalledTimes(2);
      for (const [index, { bytes }] of captures.entries())
        expect(uploadLocalFirst).toHaveBeenNthCalledWith(
          index + 1,
          context,
          batchId,
          inputs[index].id,
          bytes,
        );
    }
    expect(mock.photoDecision).not.toHaveBeenCalled();
  },
);

it.each(["magic_input", "files"] as const)(
  "only marks an inline text note as eligible for resolving relative dates (%s)",
  async (acquisitionSource) => {
    const accountId = randomUUID(), tripId = randomUUID(), analysisId = randomUUID();
    const inputId = randomUUID(), account = async () => accountId;
    const context = await captureAccountRequestContext(tripId, account);
    const bytes = new TextEncoder().encode("Tomorrow at 4 PM");
    const capture = {
      accountId, tripId, id: randomUUID(), payloadId: randomUUID(), kind: "TEXT",
      declaredContentType: "text/plain", sha256: createHash("sha256").update(bytes).digest("hex"),
      byteCount: bytes.length,
    };
    mock.getForSourceHandoff.mockResolvedValue({ capture, bytes });
    const model = {
      batch: { accountId, batchId: analysisId, context: { tripPrior: { id: tripId } } },
      inputs: [{ id: inputId, kind: "TEXT", acquisitionSource, state: "ACCEPTED",
        captureId: capture.id, payloadId: capture.payloadId, contentSha256: capture.sha256,
        contentByteCount: capture.byteCount }],
    } as unknown as CaptureJobReadModel;
    const startLocalFirst = vi.fn(async (_ctx: unknown, id: string, _manifest: UniversalV3Manifest) => ({
      analysisId: id, missingFiles: [],
    }));
    await stageLocalFirstCapture(context, model, {
      accountId: account, assertCurrent() {},
      transport: { startLocalFirst, uploadLocalFirst: vi.fn(),
        readLocalFirst: vi.fn(async () => ({ analysisId, missingFiles: [] })) },
    });
    expect(startLocalFirst.mock.calls[0][1]).toBe(analysisId);
    expect(startLocalFirst.mock.calls[0][2]).toMatchObject({
      relativeDateInputId: acquisitionSource === "magic_input" ? inputId : undefined,
    });
  },
);

function mixedBatch() {
  const accountId = randomUUID(), tripId = randomUUID(), batchId = randomUUID();
  const account = async () => accountId;
  const materials = ([
    { kind: "TEXT", declaredContentType: "text/plain", bytes: new TextEncoder().encode("Pickup at 4 PM") },
    { kind: "IMAGE", declaredContentType: "image/png", bytes: Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10, 1) },
    { kind: "DOCUMENT", declaredContentType: "application/pdf", bytes: new TextEncoder().encode("%PDF-1.7\nOriginal\n") },
  ] as const).map(({ bytes, ...input }) => ({
    bytes,
    capture: {
      ...input, accountId, tripId, id: randomUUID(), payloadId: randomUUID(),
      sha256: createHash("sha256").update(bytes).digest("hex"), byteCount: bytes.length,
    },
  }));
  const inputs = materials.map(({ capture }) => ({
    id: randomUUID(), kind: capture.kind, state: "ACCEPTED",
    captureId: capture.id, payloadId: capture.payloadId,
    contentSha256: capture.sha256, contentByteCount: capture.byteCount,
  }));
  const model = {
    batch: { accountId, batchId, context: { tripPrior: { id: tripId } } }, inputs,
  } as unknown as CaptureJobReadModel;
  return { accountId, tripId, batchId, account, materials, inputs, model };
}

it.each(["missing", "already complete", "unknown file", "intake unavailable"] as const)(
  "resumes a retained mixed Batch from its owning intake (%s)",
  async (status) => {
    vi.clearAllMocks();
    const { tripId, batchId, account, materials, inputs, model } = mixedBatch();
    const context = await captureAccountRequestContext(tripId, account);
    const wanted = materials[2], missingId = inputs[2].id;
    mock.getForSourceHandoff.mockImplementation(async (id: string) => {
      if (id !== wanted.capture.id) throw Error("ALREADY_UPLOADED_SOURCE_UNAVAILABLE");
      return wanted;
    });
    mock.read.mockResolvedValue(wanted.bytes);
    const readLocalFirst = vi.fn();
    const transport = {
      startLocalFirst: vi.fn(async () => { throw Error("RETAINED_INTAKE_MUST_NOT_RESTART"); }),
      uploadLocalFirst: vi.fn(),
      readLocalFirst,
    };
    if (status === "intake unavailable")
      readLocalFirst.mockRejectedValueOnce(new ApiClientError("Intake unavailable", "http", 404));
    else
      readLocalFirst.mockResolvedValueOnce({
        analysisId: batchId,
        missingFiles: status === "missing" ? [missingId] : status === "unknown file" ? [randomUUID()] : [],
      }).mockResolvedValueOnce({ analysisId: batchId, missingFiles: [] });
    const result = stageLocalFirstCapture(context, model, {
      accountId: account, assertCurrent() {}, transport, resumeRetained: true,
    });
    if (status === "unknown file") await expect(result).rejects.toThrow("UNIVERSAL_V3_CAPTURE_SCOPE");
    else if (status === "intake unavailable") await expect(result).rejects.toMatchObject({ status: 404 });
    else await expect(result).resolves.toEqual({ analysisId: batchId, missingFiles: [] });
    expect(transport.startLocalFirst).not.toHaveBeenCalled();
    if (status === "missing") {
      expect(mock.getForSourceHandoff).toHaveBeenCalledExactlyOnceWith(wanted.capture.id);
      expect(transport.uploadLocalFirst).toHaveBeenCalledExactlyOnceWith(
        context, batchId, missingId, wanted.bytes,
      );
    } else {
      expect(mock.getForSourceHandoff).not.toHaveBeenCalled();
      expect(transport.uploadLocalFirst).not.toHaveBeenCalled();
    }
    expect(transport.readLocalFirst.mock.calls).toEqual(
      Array(status === "missing" ? 2 : 1).fill([context, batchId]),
    );
  },
);

it("continues the same retained text, PNG and PDF intake through the real HTTP boundary", async () => {
  vi.clearAllMocks();
  const { accountId, tripId, batchId, account, materials, inputs, model } = mixedBatch();
  const { DatabaseSync } = await import("node:sqlite");
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const { createUniversalV3Intake, universalV3IntakeBoundary } =
    await import("../../../backend/src/universalV3Intake");
  const { initializeUniversalTaskDatabase } = await import("../../../backend/src/universalTaskBootstrap");
  const root = await mkdtemp(join(tmpdir(), "otr-mixed-intake-recovery-"));
  const sql = new DatabaseSync(":memory:");
  try {
    const intake = createUniversalV3Intake(initializeUniversalTaskDatabase(sql), root);
    const fetcher = vi.fn((url: string, init?: RequestInit) => {
      const request = new Request(url, init);
      expect(request.headers.get("authorization")).toBe("Bearer synthetic");
      const sameScope = async (a: string, t: string) => a === accountId && t === tripId;
      return universalV3IntakeBoundary(request, accountId, sameScope, intake, undefined, sameScope);
    });
    const transport = createUniversalImportTransport(account, {
      baseUrl: "https://api.example",
      fetchImplementation: fetcher as typeof fetch,
      tokenProvider: async () => ({ userId: accountId, token: "synthetic" }),
    });
    const context = await captureAccountRequestContext(tripId, account);
    const files = materials.map(({ capture }, index) => ({
      fileId: inputs[index].id,
      documentId: localImportDocumentId(accountId, tripId, capture.sha256),
      sha256: capture.sha256, length: capture.byteCount, mediaType: capture.declaredContentType,
    }));
    await transport.startLocalFirst(context, batchId, {
      version: "otr.import.local-first/1", mode: "UNIVERSAL", tripId,
      requestTimeZone: "Pacific/Auckland", files,
    });
    for (const [index, material] of materials.slice(0, 2).entries())
      await transport.uploadLocalFirst(context, batchId, files[index].fileId, material.bytes);
    const readIntake = () => sql.prepare(
      "SELECT manifest_sha256,v3_accepted_at,v3_manifest_json FROM universal_material_intake",
    ).all();
    const preimage = readIntake();
    fetcher.mockClear();
    mock.getForSourceHandoff.mockImplementation(async (id: string) => {
      if (id !== materials[2].capture.id) throw Error("ALREADY_UPLOADED_SOURCE_UNAVAILABLE");
      return materials[2];
    });
    mock.read.mockResolvedValue(materials[2].bytes);

    await expect(stageLocalFirstCapture(context, model, {
      accountId: account, transport, resumeRetained: true, assertCurrent() {},
    })).resolves.toEqual({ analysisId: batchId, missingFiles: [] });
    expect(fetcher.mock.calls.map(([, init]) => init?.method)).toEqual(["GET", "PUT", "GET"]);
    expect(fetcher.mock.calls.every(([url]) => url.includes(`/import-batches/${batchId}/`))).toBe(true);
    const [uploadUrl, upload] = fetcher.mock.calls[1];
    expect(new URL(uploadUrl).pathname.endsWith("/files/" + files[2].fileId)).toBe(true);
    expect(upload?.body).toEqual(materials[2].bytes);
    expect(readIntake()).toEqual(preimage);
    expect(preimage).toHaveLength(1);
  } finally {
    sql.close();
    await rm(root, { recursive: true, force: true });
  }
});
