import { readIsolatedNativeQa } from "../operations/isolatedNativeQa";
import { isolatedNativeQaFetch } from "../operations/isolatedNativeQaFetch";
import { reserveNativeQaGet, QaReadBudgetError } from "./nativeQaReadBudget";
import {
  nativeFetchDiagnostic,
  type NativeFetchDiagnostic,
  type SafeFetchName,
} from "./nativeFetchDiagnostic";
import {
  createRequestBoundary,
  readBoundedJson,
  RequestBoundaryError,
} from "./requestBoundary";
import { z } from "zod";

const apiBaseUrlSchema = z.string().url();
type ApiFetch = (url: string, init: RequestInit) => Promise<Response>;

export type ApiClientOptions = {
  baseUrl?: string;
  accessToken?: string | null;
  accessTokenProvider?: (
    forceRefresh: boolean,
    rejectedToken?: string,
  ) => Promise<string>;
  fetchImplementation?: typeof fetch;
  wrapFetch?: (send: ApiFetch) => ApiFetch;
  timeoutMs?: number;
  signal?: AbortSignal;
  maxResponseBytes?: number;
  assertRequestCurrent?: () => void;
  parseBoundedResponseText?: (text: string) => unknown;
};

export type ApiErrorKind = "http" | "network" | "timeout" | "validation";

export type ApiFailureDiagnostic = {
  method: string;
  route: string;
  kind: ApiErrorKind;
  status?: number;
  code?: string;
  requestId?: string;
  at: string;
  stage?: "AUTH" | "FETCH" | "READ" | "VALIDATE";
  errorName?: SafeFetchName;
  thrownType?: NativeFetchDiagnostic["thrownType"];
  fetchClass?: NativeFetchDiagnostic["fetchClass"];
  nativeDomain?: NativeFetchDiagnostic["nativeDomain"];
  nativeCode?: number;
};
let lastFailure: ApiFailureDiagnostic | null = null;
export function readLastApiFailure() {
  return lastFailure;
}

export class ApiClientError extends Error {
  constructor(
    message: string,
    public readonly kind: ApiErrorKind,
    public readonly status?: number,
    public readonly code?: string,
    public readonly details?: unknown,
    public readonly requestId?: string,
    public readonly retryAfterAt?: number,
  ) {
    super(message);
  }
}

export class ConfirmedRollbackError extends ApiClientError {}

function retryAfterAt(response: Response) {
  if (response.status !== 429 && response.status !== 503) return undefined;
  const header = response.headers?.get?.("retry-after")?.trim();
  if (!header) return undefined;
  const now = Date.now();
  const deadline = /^\d+$/.test(header) ? now + Number(header) * 1000 : Date.parse(header);
  return Number.isSafeInteger(deadline) && deadline >= now ? deadline : undefined;
}

export function createApiClient(options: ApiClientOptions = {}) {
  const baseUrl = apiBaseUrlSchema.parse(
    options.baseUrl ?? process.env.EXPO_PUBLIC_OTR_API_BASE_URL,
  );
  const isolatedQa = readIsolatedNativeQa();
  if (isolatedQa && baseUrl !== isolatedQa.apiOrigin)
    throw Error("MCP_ISOLATED_QA_API_ORIGIN_MISMATCH");
  // An unreviewed transport may contain dispatch guards. Refuse it rather than dropping them.
  if (isolatedQa && options.fetchImplementation)
    throw Error("MCP_ISOLATED_QA_FETCH_OVERRIDE_FORBIDDEN");
  const send: ApiFetch = isolatedQa
    ? (url: string, init: RequestInit) =>
      isolatedNativeQaFetch(isolatedQa.apiOrigin, url, init, options.assertRequestCurrent)
    : options.fetchImplementation ?? fetch;
  const fetchImplementation = options.wrapFetch?.(send) ?? send;
  const timeoutMs = options.timeoutMs ?? 15_000;

  async function request<T>(
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    path: string,
    responseSchema: z.ZodType<T>,
    body?: unknown,
    headers?: Record<string, string>,
  ): Promise<T> {
    if (options.maxResponseBytes !== undefined || options.signal !== undefined) {
      return boundedRequest(method, path, responseSchema, body, headers);
    }
    const serializedBody = body === undefined ? undefined : JSON.stringify(body);

    async function send(accessToken?: string | null) {
      options.assertRequestCurrent?.();
      reserveNativeQaGet(method, path, baseUrl);
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);

      try {
        return await fetchImplementation(`${baseUrl}${path}`, {
          method,
          headers: {
            ...(body === undefined ? {} : { "Content-Type": "application/json" }),
            ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
            ...headers,
          },
          body: serializedBody,
          signal: controller.signal,
        });
      } catch (error) {
        if (controller.signal.aborted)
          throw new ApiClientError("OTR API request timed out.", "timeout");
        throw new ApiClientError(
          "OTR API is unavailable.",
          "network",
          undefined,
          undefined,
          error,
        );
      } finally {
        clearTimeout(timeout);
      }
    }

    try {
      let accessToken = options.accessTokenProvider
        ? await options.accessTokenProvider(false)
        : options.accessToken;
      let response = await send(accessToken);
      if (response.status === 401 && options.accessTokenProvider) {
        accessToken = await options.accessTokenProvider(true, accessToken ?? undefined);
        response = await send(accessToken);
      }
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          error?: { code?: string; message?: string; requestId?: string };
        } | null;
        throw new ApiClientError(
          safeServerMessage(body?.error?.message) ??
            `OTR API request failed: ${response.status}`,
          "http",
          response.status,
          body?.error?.code,
          body,
          body?.error?.requestId ?? response.headers?.get?.("x-request-id") ?? undefined,
          retryAfterAt(response),
        );
      }

      const payload = await response.json();
      try {
        return responseSchema.parse(payload);
      } catch (error) {
        if (error instanceof z.ZodError) {
          throw new ApiClientError(
            "OTR API returned an invalid response.",
            "validation",
            response.status,
            error.issues
              .slice(0, 3)
              .map((issue) => {
                const value = issue.path.reduce<unknown>(
                  (current, key) =>
                    current && typeof current === "object"
                      ? (current as Record<PropertyKey, unknown>)[key]
                      : undefined,
                  payload,
                );
                const length =
                  typeof value === "string" && issue.code === "invalid_format"
                    ? `(${value.length} chars)`
                    : "";
                return `${issue.path.join(".")}:${issue.code}${length}`;
              })
              .join(","),
            undefined,
            response.headers?.get?.("x-request-id") ?? undefined,
          );
        }

        throw error;
      }
    } catch (error) {
      const failure =
        error instanceof ApiClientError
          ? error
          : error instanceof QaReadBudgetError
            ? new ApiClientError(
                "OTR QA read budget is closed.",
                "network",
                undefined,
                error.code,
              )
            : new ApiClientError("OTR API is unavailable.", "network");
      lastFailure = {
        method,
        route: path.split("?")[0].replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, ":id"),
        kind: failure.kind,
        status: failure.status,
        code: failure.code,
        requestId: failure.requestId,
        at: new Date().toISOString(),
      };
      console.info(JSON.stringify({ event: "api_request_failed", ...lastFailure }));
      throw failure;
    }
  }

  async function boundedRequest<T>(
    method: string,
    path: string,
    schema: z.ZodType<T>,
    body?: unknown,
    headers?: Record<string, string>,
    binary?: Uint8Array<ArrayBuffer>,
  ): Promise<T> {
    let diagnosticHttpCode: string | undefined;
    let stage: "AUTH" | "FETCH" | "READ" | "VALIDATE" = "AUTH";
    const boundary = createRequestBoundary(
      timeoutMs,
      options.signal,
      options.assertRequestCurrent,
    );
    try {
      const maximum = options.maxResponseBytes ?? 4194304;
      if (!Number.isSafeInteger(maximum) || maximum < 1)
        throw new RequestBoundaryError("BODY_LIMIT");
      let token = options.accessTokenProvider
        ? await boundary.run(() => options.accessTokenProvider!(false))
        : options.accessToken;
      async function send() {
        stage = "FETCH";
        return boundary.run(() => {
          reserveNativeQaGet(method, path, baseUrl);
          return fetchImplementation(`${baseUrl}${path}`, {
            method,
            redirect: "error",
            signal: boundary.signal,
            headers: {
              ...(body === undefined ? {} : { "Content-Type": "application/json" }),
              ...(token ? { Authorization: `Bearer ${token}` } : {}),
              ...headers,
            },
            body: binary ?? (body === undefined ? undefined : JSON.stringify(body)),
          });
        });
      }
      let response = await send();
      if (response.status === 401 && options.accessTokenProvider) {
        void response.body?.cancel().catch(() => undefined);
        stage = "AUTH";
        token = await boundary.run(() =>
          options.accessTokenProvider!(true, token ?? undefined),
        );
        response = await send();
      }
      stage = "READ";
      const payload = binary && response.status === 204 ? undefined : await readBoundedJson(
        response,
        response.ok ? maximum : 8192,
        boundary,
        response.ok ? options.parseBoundedResponseText : undefined,
      ).catch((error: unknown) => {
        if (![409, 429, 503].includes(response.status)) throw error;
        // Keep the status and retry advice. The body is still unverified.
        boundary.assertCurrent();
        return null;
      });
      if (!response.ok) {
        const error = z
          .object({
            error: z.object({
              code: z.string(),
              requestId: z.uuid().optional().catch(undefined),
              details: z.strictObject({ inputId: z.uuid() }).optional().catch(undefined),
            }),
          })
          .safeParse(payload);
        const requestId =
          (error.success ? error.data.error.requestId : undefined) ??
          z.uuid().safeParse(response.headers?.get?.("x-request-id")).data;
        if (
          error.success &&
          [
            "NOT_VISIBLE",
            "CORE_REPLAY_UNAVAILABLE",
            "CORE_CAPABILITY_CLOSED",
            "CORE_READ_UNAVAILABLE",
            "CORE_EXECUTION_UNAVAILABLE",
            "INVALID_PAYLOAD",
            "UNSUPPORTED_CLIENT",
            "OPERATION_REUSE_MISMATCH",
            "REVISION_CONFLICT",
            "GRAPH_CHANGED",
            "INVALID_BASE_VECTOR",
            "INVALID_TARGET_KIND",
          ].includes(error.data.error.code)
        )
          diagnosticHttpCode = error.data.error.code;
        // The first Form execution GET has no intake yet. Its caller still
        // checks the scoped capability before sending materials.
        const missingFormExecution = response.status === 404 && method === "GET" &&
          /^\/v2\/import-batches\/[^/?]+\/interpretations\/intake\?/.test(path) &&
          /[?&]execution=1(?:&|$)/.test(path) && /[?&]form=[^&]+/.test(path);
        const busyCoreCollection = response.status === 503 && method === "GET" &&
          /^\/v2\/trips\/[0-9a-f-]{36}\/core\/collection$/.test(path);
        const unavailableClaimPreview = response.status === 503 && method === "POST" &&
          /^\/v2\/trips\/[0-9a-f-]{36}\/claim-requests\/preview$/.test(path);
        const missingDirectedInvitation = response.status === 404 && method === "GET" &&
          /^\/v1\/account\/directed-invitations\/[0-9a-f-]{36}$/i.test(path);
        const privateProfileConflict = response.status === 409 && method === "POST" &&
          path === "/v1/account/private-profile/operations";
        const code =
          error.success &&
          ([
            "AUTH_REQUIRED",
            "INVALID_SESSION",
            "TRIP_READ_FORBIDDEN",
            "PUBLICATION_AUTH_UNAVAILABLE",
            "PUBLICATION_MEMBERSHIP_TRANSPORT_UNAVAILABLE",
            "IMPORT_READ_RESOURCE_LIMIT",
            "PUBLICATION_MEMBERSHIP_INTEGRITY",
            "INVALID_TRIP_ID",
            "INVALID_PUBLICATION_READ",
            "UNSUPPORTED_PUBLICATION_CATALOG_VERSION",
            "METHOD_NOT_ALLOWED",
            "BACKEND_UNAVAILABLE",
            "UNIVERSAL_IMPORT_CLOSED",
            "UNIVERSAL_CONTEXT_UNAVAILABLE",
            "TASK_NOT_FOUND",
            "UNIVERSAL_ORIGINAL_BYTES_REQUIRED",
          ].includes(error.data.error.code) ||
            (error.data.error.code === "CORE_CONNECTION_BUSY" && busyCoreCollection) ||
            (error.data.error.code === "CLAIM_RESOLUTION_UNAVAILABLE" && unavailableClaimPreview) ||
            (error.data.error.code === "DIRECTED_INVITE_NOT_VISIBLE" && missingDirectedInvitation) ||
            (privateProfileConflict &&
              ["PROFILE_CONFLICT", "PROFILE_OPERATION_COLLISION"].includes(error.data.error.code)) ||
            (error.data.error.code === "UNIVERSAL_V3_INTAKE_UNAVAILABLE" && missingFormExecution) ||
            (error.data.error.code === "NOT_FOUND" && method === "GET" &&
              /^\/v2\/import-batches\/[^/?]+\/interpretations\/intake\/capability(?:\?|$)/.test(path)))
            ? error.data.error.code
            : undefined;
        throw new ApiClientError(
          "OTR API read is unavailable.",
          "http",
          response.status,
          code,
          code === "UNIVERSAL_ORIGINAL_BYTES_REQUIRED" && error.success
            ? error.data.error.details
            : undefined,
          requestId,
          retryAfterAt(response),
        );
      }
      stage = "VALIDATE";
      const parsed = schema.safeParse(payload);
      if (!parsed.success)
        throw new ApiClientError(
          "OTR API returned an invalid response.",
          "validation",
          response.status,
          "INVALID_RESPONSE",
        );
      boundary.assertCurrent();
      return parsed.data;
    } catch (error) {
      const failure =
        error instanceof ApiClientError
          ? error
          : error instanceof QaReadBudgetError
            ? new ApiClientError(
                "OTR QA read budget is closed.",
                "network",
                undefined,
                error.code,
              )
            : error instanceof RequestBoundaryError
              ? new ApiClientError(
                  "OTR API read is unavailable.",
                  error.code === "REQUEST_TIMEOUT" ? "timeout" : "validation",
                  undefined,
                  error.code,
                )
              : new ApiClientError("OTR API read is unavailable.", "network");
      // Same metadata-only diagnostic as ordinary requests. Never retain payload, headers or error.details.
      lastFailure = {
        method,
        route: path.split("?")[0].replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, ":id"),
        kind: failure.kind,
        status: failure.status,
        code: failure.code ?? diagnosticHttpCode,
        requestId: failure.requestId,
        stage,
        errorName:
          error instanceof Error &&
          ["TypeError", "Error", "AbortError"].includes(error.name)
            ? (error.name as "TypeError" | "Error" | "AbortError")
            : undefined,
        ...((stage as NonNullable<ApiFailureDiagnostic["stage"]>) === "FETCH"
          ? nativeFetchDiagnostic(error)
          : {}),
        at: new Date().toISOString(),
      };
      console.info(JSON.stringify({ event: "api_request_failed", ...lastFailure }));
      throw failure;
    } finally {
      boundary.close();
    }
  }

  return {
    get<T>(
      path: string,
      responseSchema: z.ZodType<T>,
      headers?: Record<string, string>,
    ): Promise<T> {
      return request("GET", path, responseSchema, undefined, headers);
    },
    post<T>(
      path: string,
      body: unknown,
      responseSchema: z.ZodType<T>,
      headers?: Record<string, string>,
    ): Promise<T> {
      return request("POST", path, responseSchema, body, headers);
    },
    put<T>(
      path: string,
      body: unknown,
      responseSchema: z.ZodType<T>,
      headers?: Record<string, string>,
    ): Promise<T> {
      if (body instanceof Uint8Array && headers?.["Content-Type"] === "application/octet-stream")
        return boundedRequest("PUT", path, responseSchema, undefined, {
          ...headers,
          "Content-Length": String(body.byteLength),
        }, new Uint8Array(body));
      return request("PUT", path, responseSchema, body, headers);
    },
    patch<T>(
      path: string,
      body: unknown,
      responseSchema: z.ZodType<T>,
      headers?: Record<string, string>,
    ): Promise<T> {
      return request("PATCH", path, responseSchema, body, headers);
    },
    delete<T>(
      path: string,
      body: unknown,
      responseSchema: z.ZodType<T>,
      headers?: Record<string, string>,
    ): Promise<T> {
      return request("DELETE", path, responseSchema, body, headers);
    },
  };
}

function safeServerMessage(message: unknown) {
  if (typeof message !== "string") return undefined;
  return message
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/[A-Za-z0-9_-]{80,}/g, "[redacted]")
    .slice(0, 300);
}
