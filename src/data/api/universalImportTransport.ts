import { z } from "zod";
import {
  universalV3Manifest,
  universalV3RelativeInputHeader,
  universalV3TimeZoneHeader,
  universalV3IntakeStatus,
  universalV3Capability,
  universalV3Form,
  universalV3FormCapability,
  type UniversalV3Form,
  universalV3ExecutionStatus,
  universalV3TaskBindingQuery,
  type UniversalV3Manifest,
} from "./universalV3Contracts";
import { fetch as expoFetch } from "expo/fetch";
import { sha256 } from "@noble/hashes/sha256";
import { ApiClientError, createApiClient } from "./client";
import { sessionAccessToken } from "../auth/sessionAccessToken";
import {
  assertAccountRequestContext,
  assertAccountRequestGeneration,
  type AccountRequestContext,
} from "../auth/accountRequestContext";
import {
  universalMaterialReadySchema,
  universalBatchPrepareSchema,
  universalRetainedOriginalPrepareSchema,
  universalTaskResumeSchema,
  universalBatchPreparedSchema,
  universalMaterialIntakeSchema,
  type UniversalRetainedOriginalPrepare,
  type UniversalBatchPrepare,
  universalContextSchema,
  universalResultSchema,
  type UniversalExecutionContext,
} from "./universalImportContracts";

export function createUniversalImportTransport(
  getAccountId: () => Promise<string>,
  options: {
    baseUrl: string;
    fetchImplementation?: typeof fetch;
    tokenProvider?: typeof sessionAccessToken;
    assertCurrent?: () => void;
    signal?: AbortSignal;
  },
) {
  const origin = new URL(options.baseUrl);
  if (
    origin.origin !== options.baseUrl ||
    origin.protocol !== "https:" ||
    origin.username ||
    origin.password
  )
    throw Error("UNIVERSAL_ORIGIN_INVALID");
  async function scoped<T>(
    context: AccountRequestContext,
    work: (api: ReturnType<typeof createApiClient>) => Promise<T>,
    timeoutMs = 90_000,
  ) {
    const check = () => {
      options.assertCurrent?.();
      assertAccountRequestGeneration(context);
    };
    const current = async () => {
      check();
      await assertAccountRequestContext(context, getAccountId);
      check();
    };
    await current();
    const api = createApiClient({
      baseUrl: origin.origin,
      fetchImplementation: options.fetchImplementation ?? expoFetch,
      signal: options.signal,
      timeoutMs,
      maxResponseBytes: 2097152,
      assertRequestCurrent: check,
      accessTokenProvider: async (forceRefresh, rejectedToken) => {
        await current();
        const session = await (options.tokenProvider ?? sessionAccessToken)({
          expectedUserId: context.accountId,
          forceRefresh,
          rejectedToken,
        });
        if (session.userId !== context.accountId)
          throw Error("UNIVERSAL_ACCOUNT_CHANGED");
        await current();
        return session.token;
      },
    });
    const result = await work(api);
    await current();
    return result;
  }
  async function read<T>(
    context: AccountRequestContext,
    batchId: string,
    phase: "CONTEXT" | "RESULTS",
    work: (api: ReturnType<typeof createApiClient>) => Promise<T>,
  ) {
    try {
      return await scoped(context, work);
    } catch (error) {
      try {
        const failure = error instanceof ApiClientError ? error : undefined;
        const requestId = universalContextSchema.shape.batchId.safeParse(
          failure?.requestId,
        );
        const category =
          failure?.kind === "http"
            ? failure.status === 503
              ? "HTTP_UNAVAILABLE"
              : "HTTP_FAILURE"
            : failure?.kind === "network"
              ? "NETWORK"
              : failure?.kind === "timeout"
                ? "TIMEOUT"
                : failure?.kind === "validation"
                  ? "VALIDATION"
                  : "UNKNOWN";
        const status = failure?.status;
        console.info(
          JSON.stringify({
            event: "universal_import_read_failed",
            method: "GET",
            phase,
            category,
            ...(typeof status === "number" &&
            Number.isInteger(status) &&
            status >= 100 &&
            status <= 599
              ? { status }
              : {}),
            ...(requestId.success ? { requestId: requestId.data } : {}),
            batchCorrelation: Array.from(
              sha256(
                new TextEncoder().encode(
                  `otr.import.batch-diagnostic/1\0${batchId.toLowerCase()}`,
                ),
              ),
              (byte) => byte.toString(16).padStart(2, "0"),
            ).join(""),
          }),
        );
      } catch {
        // Hashing/logging must not change the owning error or recovery decision.
      }
      throw error;
    }
  }
  function pin(context: AccountRequestContext, raw: UniversalExecutionContext) {
    const binding = universalContextSchema.parse(raw);
    if (
      binding.accountId !== context.accountId ||
      binding.actorId !== context.accountId ||
      binding.tripId !== context.tripId
    )
      throw Error("UNIVERSAL_CONTEXT_MISMATCH");
    return binding;
  }
  function assertIntakeScope(
    context: AccountRequestContext,
    batchId: string,
    result: import("zod").infer<typeof universalMaterialIntakeSchema>,
  ) {
    const binding = result.status === "WAITING_MATERIALS" ? result : pin(context, result.context);
    if (binding.accountId !== context.accountId || binding.tripId !== context.tripId ||
        binding.batchId !== batchId)
      throw Error("UNIVERSAL_CONTEXT_MISMATCH");
  }
  const path = (batchId: string) => `/v2/import-batches/${batchId}/interpretations`;
  function intakePath(context: AccountRequestContext, rawAnalysisId: string, file?: string) {
    const id = z.uuid().parse(rawAnalysisId);
    return `${path(id)}/intake${file ? `/files/${z.uuid().parse(file)}` : ""}?tripId=${encodeURIComponent(context.tripId)}`;
  }
  return {
    async localFirstCapability(context: AccountRequestContext, analysisId: string) {
      return scoped(context, async (api) => {
        const id = z.uuid().parse(analysisId);
        try {
          return await api.get(
            `${path(id)}/intake/capability?tripId=${encodeURIComponent(context.tripId)}`,
            universalV3Capability,
          );
        } catch (error) {
          // The older router's missing endpoint is distinct from a private Trip denial.
          if (error instanceof ApiClientError && error.status === 404 && error.code === "NOT_FOUND")
            return { localFirst: false, existing: null, legacyEndpointMissing: true } as const;
          throw error;
        }
      });
    },
    async localFirstFormCapability(context: AccountRequestContext, analysisId: string, form: UniversalV3Form) {
      return scoped(context, async (api) => {
        try {
          return await api.get(
            `${path(z.uuid().parse(analysisId))}/intake/capability?tripId=${context.tripId}&form=${encodeURIComponent(JSON.stringify(universalV3Form.parse(form)))}`,
            universalV3FormCapability,
          );
        } catch (error) {
          if (error instanceof ApiClientError && (error.status === 404 || error.status === 400 || error.code === "INVALID_RESPONSE"))
            return { available: false };
          throw error;
        }
      });
    },
    async readLocalFirstExecution(
      context: AccountRequestContext, analysisId: string, form?: UniversalV3Form, timeoutMs?: number,
    ) {
      return scoped(context, async (api) => {
        try {
          const binding = form ? "&form=" + encodeURIComponent(JSON.stringify(universalV3Form.parse(form))) : "";
          return await api.get(`${intakePath(context, analysisId)}&execution=1&${universalV3TaskBindingQuery}=1${binding}`, universalV3ExecutionStatus);
        } catch (error) {
          if (error instanceof ApiClientError && error.status === 404 &&
              error.code === "UNIVERSAL_V3_INTAKE_UNAVAILABLE") return null;
          throw error;
        }
      }, timeoutMs);
    },
    async startLocalFirst(context: AccountRequestContext, analysisId: string, input: UniversalV3Manifest) {
      const manifest = universalV3Manifest.parse(input);
      if (manifest.tripId !== context.tripId) throw Error("UNIVERSAL_CONTEXT_MISMATCH");
      const { requestTimeZone, relativeDateInputId, ...body } = manifest;
      return scoped(context, async (api) => {
        const result = await api.post(intakePath(context, analysisId), body,
          universalV3IntakeStatus, {
            "Idempotency-Key": analysisId,
            ...(requestTimeZone && { [universalV3TimeZoneHeader]: requestTimeZone }),
            ...(relativeDateInputId && { [universalV3RelativeInputHeader]: relativeDateInputId }),
          });
        if (result.analysisId !== analysisId) throw Error("UNIVERSAL_CONTEXT_MISMATCH");
        return result;
      });
    },
    async readLocalFirst(context: AccountRequestContext, analysisId: string) {
      return scoped(context, async (api) => {
        const result = await api.get(intakePath(context, analysisId), universalV3IntakeStatus);
        if (result.analysisId !== analysisId) throw Error("UNIVERSAL_CONTEXT_MISMATCH");
        return result;
      });
    },
    async uploadLocalFirst(context: AccountRequestContext, analysisId: string, fileId: string,
      bytes: Uint8Array<ArrayBuffer>) {
      await scoped(context, (api) => api.put(
        intakePath(context, analysisId, fileId), bytes, z.void(),
        { "Content-Type": "application/octet-stream" },
      ));
    },
    async prepare(
      context: AccountRequestContext,
      raw: UniversalBatchPrepare | import("./universalImportContracts").UniversalRetainedOriginalPrepare,
    ) {
      const input = "retainedOriginals" in raw
        ? universalRetainedOriginalPrepareSchema.parse(raw)
        : universalBatchPrepareSchema.parse(raw);
      if (input.tripId !== context.tripId) throw Error("UNIVERSAL_CONTEXT_MISMATCH");
      return scoped(context, async (api) => {
        const result = await api.post(
          `${path(input.batchId)}/prepare`,
          input,
          universalBatchPreparedSchema,
          { "Idempotency-Key": input.batchId },
        );
        const b = pin(context, result.context);
        if (b.batchId !== input.batchId) throw Error("UNIVERSAL_CONTEXT_MISMATCH");
        return result;
      });
    },
    async prepareRetained(context: AccountRequestContext, raw: UniversalRetainedOriginalPrepare) {
      const input = universalRetainedOriginalPrepareSchema.parse({ ...raw, deferMaterials: true });
      if (input.tripId !== context.tripId) throw Error("UNIVERSAL_CONTEXT_MISMATCH");
      return scoped(context, async (api) => {
        const result = await api.post(
          `${path(input.batchId)}/prepare`,
          input,
          universalMaterialIntakeSchema,
          { "Idempotency-Key": input.batchId },
        );
        assertIntakeScope(context, input.batchId, result);
        return result;
      });
    },
    async materialIntake(context: AccountRequestContext, rawBatchId: string) {
      const batchId = universalContextSchema.shape.batchId.parse(rawBatchId);
      return scoped(context, async (api) => {
        const result = await api.get(
          `${path(batchId)}?tripId=${encodeURIComponent(context.tripId)}&materialIntake=1`,
          universalMaterialIntakeSchema,
        );
        assertIntakeScope(context, batchId, result);
        return result;
      });
    },
    async resume(context: AccountRequestContext, raw: UniversalExecutionContext) {
      const b = pin(context, raw);
      return scoped(context, async (api) => {
        const result = await api.post(
          `${path(b.batchId)}/prepare`,
          universalTaskResumeSchema.parse({
            version: "otr.backend.universal-resume/1",
            tripId: b.tripId,
            batchId: b.batchId,
            taskId: b.taskId,
          }),
          universalBatchPreparedSchema,
          { "Idempotency-Key": b.taskId },
        );
        const accepted = pin(context, result.context);
        if (
          result.status !== "EXISTING" ||
          accepted.batchId !== b.batchId ||
          accepted.taskId !== b.taskId
        )
          throw Error("UNIVERSAL_CONTEXT_MISMATCH");
        return result;
      });
    },
    async context(context: AccountRequestContext, batchId: string) {
      // UUID validation before constructing a route; Native never authors a Task ID.
      const id = universalContextSchema.shape.batchId.parse(batchId);
      return read(context, id, "CONTEXT", async (api) => {
        const binding = pin(
          context,
          await api.get(
            `${path(id)}?tripId=${encodeURIComponent(context.tripId)}`,
            universalContextSchema,
          ),
        );
        if (binding.batchId !== id) throw Error("UNIVERSAL_CONTEXT_MISMATCH");
        return binding;
      });
    },
    async materialReady(context: AccountRequestContext, batchId: string) {
      const id = universalContextSchema.shape.batchId.parse(batchId);
      return read(context, id, "CONTEXT", async (api) => {
        const response = await api.get(
          `${path(id)}?tripId=${encodeURIComponent(context.tripId)}&materialReady=1`,
          universalMaterialReadySchema,
        );
        if (
          response.accountId !== context.accountId ||
          response.actorId !== context.accountId ||
          response.prepare.tripId !== context.tripId ||
          response.prepare.batchId !== id
        )
          throw Error("UNIVERSAL_CONTEXT_MISMATCH");
        return response;
      });
    },
    async result(context: AccountRequestContext, raw: UniversalExecutionContext) {
      const b = pin(context, raw);
      return read(context, b.batchId, "RESULTS", async (api) => {
        const r = await api.get(
          `${path(b.batchId)}/${b.taskId}?tripId=${b.tripId}`,
          universalResultSchema,
        );
        if (
          r.actorId !== b.actorId ||
          r.accountId !== b.accountId ||
          r.tripId !== b.tripId ||
          r.batchId !== b.batchId ||
          r.taskId !== b.taskId
        )
          throw Error("UNIVERSAL_RESULT_MISMATCH");
        return r;
      });
    },
    async execute(context: AccountRequestContext, raw: UniversalExecutionContext) {
      const b = pin(context, raw);
      return scoped(context, async (api) => {
        const r = await api.post(
          path(b.batchId),
          {
            version: "otr.backend.universal-interpretation/1",
            tripId: b.tripId,
            taskId: b.taskId,
          },
          universalResultSchema,
          { "Idempotency-Key": b.taskId },
        );
        if (
          r.actorId !== b.actorId ||
          r.accountId !== b.accountId ||
          r.tripId !== b.tripId ||
          r.batchId !== b.batchId ||
          r.taskId !== b.taskId
        )
          throw Error("UNIVERSAL_RESULT_MISMATCH");
        return r;
      });
    },
  };
}
