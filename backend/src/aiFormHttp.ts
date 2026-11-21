import { AiFormError, type AiFormProvider } from "./aiFormProvider";
import {
  aiFlightBodyLimit,
  aiFormBodyLimit,
  flightRequest,
  formRequest,
  type FormRequest,
} from "./aiFormProviderContracts";

export function aiFormFailure(error: AiFormError, requestId?: string) {
  return Response.json(
    {
      error: {
        code: error.code,
        execution: error.execution,
        requestId,
        stage: error.stage,
      },
    },
    {
      status: error.status,
      headers: { "Cache-Control": "private, no-store", Vary: "Authorization" },
    },
  );
}

async function readJson(
  request: Request,
  max: number,
  signal: AbortSignal,
): Promise<unknown> {
  if (Number(request.headers.get("content-length")) > max)
    throw new AiFormError(413, "REQUEST_TOO_LARGE");
  if (
    !request.body ||
    !/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? "")
  )
    throw new AiFormError(400, "JSON_REQUIRED");
  const reader = request.body.getReader();
  const cancel = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const chunks: Uint8Array[] = [];
    let count = 0;
    while (!signal.aborted) {
      const next = await reader.read();
      if (next.done) break;
      count += next.value.byteLength;
      if (count > max) throw new AiFormError(413, "REQUEST_TOO_LARGE");
      chunks.push(next.value);
    }
    if (signal.aborted) throw new AiFormError(408, "REQUEST_ENDED");
    return JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)),
    );
  } catch (error) {
    if (error instanceof AiFormError) throw error;
    throw new AiFormError(400, "INVALID_JSON");
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
    reader.releaseLock();
  }
}

export function createAiFormHttp(provider: AiFormProvider) {
  const active = new Set<string>();
  const recent = new Map<string, { until: number; count: number }>();

  return async (
    request: Request,
    route: string,
    actorId: string,
    authorize: (
      family: FormRequest["family"],
      binding: FormRequest["binding"],
    ) => Promise<void>,
  ) => {
    let requestId: string | undefined;
    try {
      const now = Date.now();
      for (const [actor, entry] of recent) if (entry.until <= now) recent.delete(actor);
      const entry = recent.get(actorId);
      if (
        active.size >= 2 ||
        active.has(actorId) ||
        (entry?.count ?? 0) >= 6 ||
        (!entry && recent.size >= 1024)
      )
        throw new AiFormError(429, "AI_BUSY");
      active.add(actorId);
      recent.set(actorId, {
        until: entry?.until ?? now + 60_000,
        count: (entry?.count ?? 0) + 1,
      });
      try {
        const signal = AbortSignal.any([request.signal, AbortSignal.timeout(45_000)]);
        const flight = route === "flight-enrichment";
        const raw = await readJson(
          request,
          flight ? aiFlightBodyLimit : aiFormBodyLimit,
          signal,
        );
        if (flight) {
          const input = flightRequest.safeParse(raw);
          if (!input.success) throw new AiFormError(400, "AI_REQUEST_INVALID");
          requestId = input.data.requestId;
          const check = () => authorize("P2", input.data.binding);
          return Response.json(await provider.flight(input.data, signal, check), {
            headers: { "Cache-Control": "private, no-store", Vary: "Authorization" },
          });
        }
        const input = formRequest.safeParse(raw);
        if (!input.success) throw new AiFormError(400, "AI_REQUEST_INVALID");
        requestId = input.data.requestId;
        const check = () => authorize(input.data.family, input.data.binding);
        return Response.json(await provider.form(input.data, signal, check), {
          headers: { "Cache-Control": "private, no-store", Vary: "Authorization" },
        });
      } finally {
        active.delete(actorId);
      }
    } catch (error) {
      return aiFormFailure(
        error instanceof AiFormError ? error : new AiFormError(503, "AI_UNAVAILABLE"),
        requestId,
      );
    }
  };
}
