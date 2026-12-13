import {
  accountDeletionPath,
  accountDeletionConfirmation,
  accountDeletionReceipt,
} from "../../src/data/api/accountDeletionContracts";
import { isSupabaseDevPublicKey } from "../../src/data/auth/devSupabasePublicKey";
import { createRequestBoundary, readBoundedJson } from "../../src/data/api/requestBoundary";
import { isOAuthResourceToken } from "./authResourceTokenBoundary";

type DeletionPort = (token: string, submit: boolean, signal: AbortSignal) => Promise<unknown>;
class DeletionDenied extends Error {}

export function createAccountDeletionPort(config: {
  url: string;
  publishableKey: string;
  fetchImplementation?: typeof fetch;
}): DeletionPort {
  const url = new URL(config.url);
  if (url.href !== "https://tuqigdxrvrerfewsxqgm.supabase.co/" ||
      !isSupabaseDevPublicKey(config.publishableKey))
    throw Error("ACCOUNT_DELETION_DEV_CONFIG_REQUIRED");

  const endpoint = new URL("/rest/v1/rpc/otr_account_deletion_request", url);
  return async (token, submit, signal) => {
    const response = await (config.fetchImplementation ?? fetch)(endpoint, {
      method: "POST",
      headers: {
        apikey: config.publishableKey,
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ p_submit: submit }),
      redirect: "error",
      cache: "no-store",
      signal,
    });
    if (response.status === 403) throw new DeletionDenied();
    if (!response.ok) throw Error("ACCOUNT_DELETION_UNAVAILABLE");
    const boundary = createRequestBoundary(5_000, signal);
    try {
      return await readBoundedJson(response, 2_048, boundary);
    } finally {
      boundary.close();
    }
  };
}

const reply = (status: number, body: unknown) =>
  Response.json(body, { status, headers: { "Cache-Control": "private, no-store", Vary: "Authorization" } });
const failure = (status: number, code: string) => reply(status, { error: { code, message: code } });

const maximumDeletionBodyBytes = 128;

export function accountDeletionBodyRejection(
  method: string | undefined, contentLength: string | null | undefined,
  transferEncoding: string | null | undefined, bytes = 0,
) {
  if (method === "GET" && (bytes > 0 || transferEncoding || (contentLength != null && contentLength !== "0")))
    return 400;
  if (bytes > maximumDeletionBodyBytes || (contentLength != null && Number(contentLength) > maximumDeletionBodyBytes))
    return 413;
  return null;
}

export async function accountDeletionBoundary(
  request: Request,
  accountId: string,
  accessToken: string,
  port?: DeletionPort,
) {
  const url = new URL(request.url);
  if (url.pathname !== accountDeletionPath || url.search) return failure(400, "ACCOUNT_DELETION_INVALID");
  const bodyRejected = accountDeletionBodyRejection(request.method, request.headers.get("Content-Length"),
    request.headers.get("Transfer-Encoding"), request.method === "GET" && request.body ? 1 : 0);
  if (bodyRejected) return failure(bodyRejected, "ACCOUNT_DELETION_INVALID");
  if (!["GET", "POST"].includes(request.method)) return failure(405, "METHOD_NOT_ALLOWED");
  if (isOAuthResourceToken(accessToken)) return failure(403, "ACCOUNT_DELETION_SESSION_REQUIRED");
  if (!port) return failure(503, "ACCOUNT_DELETION_CLOSED");
  const boundary = createRequestBoundary(10_000, request.signal);
  try {
    const submit = request.method === "POST";
    if (submit) {
      try {
        const confirmation = await readBoundedJson(new Response(request.body), maximumDeletionBodyBytes, boundary);
        if (!accountDeletionConfirmation.safeParse(confirmation).success)
          return failure(400, "ACCOUNT_DELETION_INVALID");
      } catch {
        return failure(400, "ACCOUNT_DELETION_INVALID");
      }
    }
    const raw = await boundary.run(() => port(accessToken, submit, boundary.signal));
    if (!submit && raw === null) return reply(200, null);
    const receipt = accountDeletionReceipt.parse(raw);
    if (receipt.accountId !== accountId) return failure(503, "ACCOUNT_DELETION_UNAVAILABLE");
    return reply(200, receipt);
  } catch (error) {
    if (error instanceof DeletionDenied) return failure(403, "ACCOUNT_DELETION_SESSION_REQUIRED");
    return failure(503, "ACCOUNT_DELETION_UNAVAILABLE");
  } finally {
    boundary.close();
  }
}
