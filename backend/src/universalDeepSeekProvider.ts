import { recordSourcePdfTiming } from "./sourcePdfTiming";
import { FLIGHT_MODEL_CONFORMANCE } from "./flightHostProtocol";
import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import { z } from "zod";
import { DEEPSEEK_FLIGHT_DESTINATION, mapDeepSeekFlightUsage } from "./deepSeekFlight";
import { createFlightHttpsSend } from "./flightHttpsTransport";
import { calculateScheduledCost } from "./externalIntegrationPersistence";
import { buildUniversalDeepSeekRequest, type UniversalRequestProfile, type UniversalStructuredContext } from "./universalProviderRequest";
import type { UniversalProvider } from "./universalImport";

type Input = Parameters<UniversalProvider["interpret"]>[0];
export type UniversalProviderCustody = {
  // Existing trusted Backend host must supply a scoped, expiring credential and permission.
  acquire(input: {
    actorId: string;
    accountId: string;
    tripId: string;
    batchId: string;
    taskId: string;
    requestSha256: string;
  }): Promise<{
    secret: string;
    assertCurrent(): Promise<void>;
  } | null>;
  retainResponse(input: {
    accountId: string;
    taskId: string;
    requestSha256: string;
    httpStatus: number;
    responseSha256: string;
    bytes: Uint8Array;
  }): Promise<void>;
  settle(input: {
    accountId: string;
    taskId: string;
    requestSha256: string;
    responseSha256: string;
    providerRequestId: string;
    usage: ReturnType<typeof mapDeepSeekFlightUsage>;
    costNanos: string | null;
  }): Promise<void>;
};
export type UniversalPriceSchedule = {
  currency: "USD";
  inputNanosPerMillion: string;
  cachedInputNanosPerMillion: string;
  outputNanosPerMillion: string;
};
type Send = ReturnType<typeof createFlightHttpsSend>;
const sha = (v: Uint8Array | string) => createHash("sha256").update(v).digest("hex");
const completion = z.object({
  id: z.string().min(1).max(200),
  model: z.string().min(1).max(200),
  choices: z
    .array(
      z.object({
        finish_reason: z.literal("stop"),
        message: z.object({ content: z.string().min(1).max(131072) }),
      }),
    )
    .length(1),
  usage: z.unknown(),
});
const ordinaryCompletion = completion.partial({ usage: true });
const structuredCompletion = completion.extend({
  choices: z.array(z.object({
    finish_reason: z.string().min(1).max(64),
    message: z.object({ content: z.string().max(131072).nullable().optional() }),
  })).length(1),
});

export function decodeUniversalDeepSeekResponse(
  bytes: Uint8Array,
  priceSchedule?: UniversalPriceSchedule,
  allowMissingUsage = false,
  structured = false,
) {
  const buffer = Buffer.from(bytes);
  if (buffer.byteLength > 131072) throw Error("UNIVERSAL_RESPONSE_BOUND");
  let raw: unknown;
  try {
    raw = JSON.parse(buffer.toString("utf8"));
  } catch {
    throw new Error("UNIVERSAL_PROVIDER_JSON_INVALID");
  }
  const codec = structured ? (allowMissingUsage ? structuredCompletion.partial({ usage: true }) : structuredCompletion)
    : allowMissingUsage ? ordinaryCompletion : completion;
  const parsed = codec.safeParse(raw);
  if (!parsed.success) throw new Error("UNIVERSAL_PROVIDER_COMPLETION_INVALID");
  // Official alias version revalidated 2026-11-04: api-docs.deepseek.com/quick_start/pricing/.
  if (
    !(FLIGHT_MODEL_CONFORMANCE.accepted_returned_models as readonly string[]).includes(
      parsed.data.model,
    ) &&
    parsed.data.model !== "DeepSeek-V4.1-Flash-1017"
  )
    throw new Error("UNIVERSAL_PROVIDER_MODEL_UNRESOLVED");
  const usage = mapDeepSeekFlightUsage(parsed.data.usage);
  let output: unknown;
  const candidate = parsed.data.choices[0];
  try {
    if (candidate.finish_reason === "stop") output = JSON.parse(candidate.message.content ?? "");
  } catch {
    if (!structured) throw new Error("UNIVERSAL_PROVIDER_OUTPUT_INVALID");
    // Usage can be settled even when JSON mode returns empty or invalid content.
  }
  const schedule = priceSchedule;
  const n = (value: string) => (/^\d+$/.test(value) ? value : null);
  const costNanos =
    schedule &&
    n(schedule.inputNanosPerMillion) !== null &&
    n(schedule.cachedInputNanosPerMillion) !== null &&
    n(schedule.outputNanosPerMillion) !== null &&
    usage.usage_quality === "ACTUAL_REPORTED" &&
    usage.cached_input_tokens !== null &&
    usage.input_tokens !== null &&
    usage.output_tokens !== null
      ? calculateScheduledCost([
          {
            quantity: BigInt(usage.input_tokens - usage.cached_input_tokens),
            quantityPerRate: 1000000n,
            rate: schedule.inputNanosPerMillion,
            relationship: "DISJOINT",
            billable: true,
          },
          {
            quantity: BigInt(usage.cached_input_tokens),
            quantityPerRate: 1000000n,
            rate: schedule.cachedInputNanosPerMillion,
            relationship: "DISJOINT",
            billable: true,
          },
          {
            quantity: BigInt(usage.output_tokens),
            quantityPerRate: 1000000n,
            rate: schedule.outputNanosPerMillion,
            relationship: "DISJOINT",
            billable: true,
          },
        ])
      : null;
  return { output, usage, costNanos, providerRequestId: parsed.data.id };
}

export function createUniversalDeepSeekExecution(deps: {
  custody: UniversalProviderCustody;
  send: Send;
  priceSchedule?: UniversalPriceSchedule;
  costGuardDisabled?: boolean;
  allowMissingUsage?: boolean;
  requestProfile?: UniversalRequestProfile;
  structuredContext?: UniversalStructuredContext;
  beforeRemoteSend?(): Promise<{ readCurrentClaim(): Promise<() => void> }>;
}) {
  return {
    async interpret(input: Input) {
      let phase = "ACQUIRE";
      let transportStarted: number | undefined;
      function logTransport(
        stage: "DISPATCH" | "RESPONSE" | "ERROR",
        elapsedMs?: number,
      ) {
        try {
          console.info(
            JSON.stringify({
              event: "universal_provider_transport",
              taskId: input.taskId,
              stage,
              at: new Date().toISOString(),
              ...(elapsedMs === undefined ? {} : { elapsedMs: Math.round(elapsedMs) }),
            }),
          );
        } catch {
          // Diagnostics must never change the result of the owning attempt.
        }
      }
      try {
        const request = buildUniversalDeepSeekRequest(input, deps.requestProfile, deps.structuredContext);
        const credential = await deps.custody.acquire({
          actorId: input.actorId,
          accountId: input.accountId,
          tripId: input.tripId,
          batchId: input.batchId,
          taskId: input.taskId,
          requestSha256: request.requestSha256,
        });
        if (!credential) throw new Error("UNIVERSAL_PROVIDER_CLOSED");
        if (
          !credential.secret ||
          credential.secret.trim() !== credential.secret ||
          !/^[\x21-\x7e]{1,8192}$/.test(credential.secret)
        )
          throw new Error("UNIVERSAL_PROVIDER_CREDENTIAL_INVALID");
        const sourceFence = deps.beforeRemoteSend && (await deps.beforeRemoteSend());
        await credential.assertCurrent();
        if (sourceFence) (await sourceFence.readCurrentClaim())();
        const signal = AbortSignal.timeout(60000);
        phase = "SEND";
        if (deps.costGuardDisabled)
          console.info(
            JSON.stringify({
              event: "ai_provider_cost_guard_disabled",
              internalBudgetControl: "OFF",
              providerChargesMayApply: true,
              taskId: input.taskId,
              requestSha256: request.requestSha256,
            }),
          );
        transportStarted = performance.now();
        logTransport("DISPATCH");
        const response = await deps.send({
          url: DEEPSEEK_FLIGHT_DESTINATION,
          method: "POST",
          redirect: "error",
          headers: {
            Authorization: `Bearer ${credential.secret}`,
            "Content-Type": "application/json",
          },
          body: request.body,
          signal,
          max_response_bytes: 131072,
        });
        phase = "BODY";
        const chunks: Uint8Array[] = [];
        let length = 0;
        for await (const chunk of response.body) {
          length += chunk.byteLength;
          if (length > 131072) throw new Error("UNIVERSAL_RESPONSE_BOUND");
          chunks.push(chunk);
        }
        logTransport("RESPONSE", performance.now() - transportStarted);
        recordSourcePdfTiming("provider_http", transportStarted);
        transportStarted = undefined;
        const bytes = Buffer.concat(chunks);
        phase = "RETAIN";
        await credential.assertCurrent();
        await deps.custody.retainResponse({
          accountId: input.accountId,
          taskId: input.taskId,
          requestSha256: request.requestSha256,
          httpStatus: response.status,
          responseSha256: sha(bytes),
          bytes,
        });
        await credential.assertCurrent();
        if (response.status !== 200 || response.redirected)
          throw new Error("UNIVERSAL_PROVIDER_HTTP_FAILURE");
        phase = "DECODE";
        const { output, usage, costNanos, providerRequestId } =
          decodeUniversalDeepSeekResponse(
            bytes,
            deps.priceSchedule,
            deps.allowMissingUsage,
            deps.requestProfile === "local-first-structured" ||
              deps.requestProfile === "local-first-rental-evidence",
          );
        await credential.assertCurrent();
        phase = "SETTLE";
        await deps.custody.settle({
          accountId: input.accountId,
          taskId: input.taskId,
          requestSha256: request.requestSha256,
          responseSha256: sha(bytes),
          providerRequestId,
          usage,
          costNanos,
        });
        await credential.assertCurrent();
        phase = "COMPLETE";
        return {
          output,
          providerReceipt: {
            requestId: providerRequestId,
            requestSha256: request.requestSha256,
            responseSha256: sha(bytes),
            usage,
            costNanos,
          },
        };
      } catch (error) {
        if (transportStarted !== undefined) {
          logTransport("ERROR", performance.now() - transportStarted);
          recordSourcePdfTiming("provider_http", transportStarted, error ?? true);
        }
        const failure =
          error instanceof Error ? error : new Error("UNIVERSAL_PROVIDER_FAILURE");
        const kind =
          failure.name === "TimeoutError"
            ? "TIMEOUT"
            : failure.name === "AbortError"
              ? "ABORTED"
              : "FAILED";
        // Queue diagnostics retain a fixed stage code, never provider messages or material.
        throw Object.assign(new Error(failure.message, { cause: error }), {
          name: failure.name,
          code: `UNIVERSAL_PROVIDER_${phase}_${kind}`,
        });
      }
    },
  };
}

export function createUniversalDeepSeekProvider(
  deps: Parameters<typeof createUniversalDeepSeekExecution>[0],
): UniversalProvider {
  const execution = createUniversalDeepSeekExecution(deps);
  return {
    mode: "HOSTED",
    async interpret(input) {
      const result = await execution.interpret(input);
      return {
        ...result,
        providerReceipt: { ...result.providerReceipt, outcome: "SETTLED" },
      };
    },
  };
}
