import { createApiClient } from "../api/client";
import { sessionAccessToken } from "../auth/sessionAccessToken";
import { requireActiveUserId } from "../auth/authRepository";
import {
  assertAccountRequestContext,
  assertAccountRequestGeneration,
  captureAccountRequestContext,
} from "../auth/accountRequestContext";
import {
  adviceResponse,
  aiFormBodyLimit,
  flightRequest,
  formRequest,
  type FlightRequest,
  type FormRequest,
} from "@/domain/intelligence/aiFormContracts";
import { z } from "zod";

export async function requestFormAdvice(
  tripId: string,
  input: FormRequest | FlightRequest,
  signal: AbortSignal,
  assertCurrent?: () => void,
) {
  assertCurrent?.();
  const scope = await captureAccountRequestContext(
    z.uuid().parse(tripId),
    requireActiveUserId,
  );
  const form = "materials" in input;
  const body = form ? formRequest.parse(input) : flightRequest.parse(input);
  if (new TextEncoder().encode(JSON.stringify(body)).length > aiFormBodyLimit)
    throw Error("AI_FORM_INPUT_LIMIT");
  assertCurrent?.();
  const session = await sessionAccessToken({ expectedUserId: scope.accountId });
  await assertAccountRequestContext(scope, async () => session.userId);
  const family = form ? input.family : "P2";
  const response = await createApiClient({
    accessToken: session.token,
    assertRequestCurrent: () => {
      assertAccountRequestGeneration(scope);
      assertCurrent?.();
    },
    maxResponseBytes: 256 * 1024,
    timeoutMs: 48_000,
    signal,
  }).post(
    `/v2/trips/${scope.tripId}/${form ? "form-assist" : "flight-enrichment"}`,
    body,
    adviceResponse(family, input.binding.mode),
  );
  await assertAccountRequestContext(scope, requireActiveUserId);
  assertCurrent?.();
  const sources = new Set(response.sources.map(({ id }) => id));
  const materials = new Set(form ? input.materials.map(({ id }) => id) : []);
  if (
    response.formId !== input.formId ||
    response.requestId !== input.requestId ||
    sources.size !== response.sources.length ||
    new Set(response.objects.map(({ ref }) => ref)).size !== response.objects.length ||
    response.sources.some(({ id, kind }) =>
      form ? kind === "WEB" || !materials.has(id) : kind !== "WEB",
    ) ||
    response.objects.some(
      (object) =>
        object.sourceIds.some((id) => !sources.has(id)) ||
        object.observations.some(({ sourceIds }) =>
          sourceIds.some((id) => !object.sourceIds.includes(id)),
        ) ||
        object.quotes?.some(({ sourceId }) => !object.sourceIds.includes(sourceId)),
    )
  )
    throw Error("AI_ADVICE_BINDING_MISMATCH");
  return response;
}
