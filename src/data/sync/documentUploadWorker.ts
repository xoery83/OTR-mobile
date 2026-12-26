import { fetch as expoFetch } from "expo/fetch";
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";
import { z } from "zod";
import { sessionAccessToken } from "../auth/sessionAccessToken";
import {
  assertAccountRequestContext,
  assertAccountRequestGeneration,
  type AccountRequestContext,
} from "../auth/accountRequestContext";
import { createRequestBoundary, readBoundedJson } from "../api/requestBoundary";
import {
  describeUpload,
  uploadRequest,
  uploadStatus,
  type DocumentUpload,
} from "../api/documentUpload";
import { createTripDocumentOriginalTransport } from "../api/tripDocumentOriginalTransport";

export type DocumentTransfer = {
  operationId: string;
  request: DocumentUpload;
  scope: AccountRequestContext;
};
type Options = {
  baseUrl?: string;
  fetchImplementation?: typeof fetch;
  tokenProvider?: typeof sessionAccessToken;
};
export function createDocumentUploadWorker(
  account: () => Promise<string>,
  options: Options = {},
) {
  const transport = options.fetchImplementation ?? expoFetch;
  const token = options.tokenProvider ?? sessionAccessToken;
  const base = options.baseUrl ?? process.env.EXPO_PUBLIC_OTR_API_BASE_URL;
  if (!base || !/^https?:\/\//.test(base)) throw Error("UPLOAD_API_UNAVAILABLE");
  return async (
    job: DocumentTransfer,
    readLocal: () => Promise<Uint8Array | null>,
    isCurrent: () => Promise<boolean>,
  ) => {
    const data = uploadRequest.parse(job.request);
    const { scope } = job;
    const op = z.uuid().parse(job.operationId);
    const target = scope.tripId ? "trips/" + z.uuid().parse(scope.tripId) : "me";
    const url = base + "/v2/" + target + "/document-uploads/" + op;
    async function check() {
      await assertAccountRequestContext(scope, account);
      if (!(await isCurrent())) throw Error("UPLOAD_RETIRED");
      assertAccountRequestGeneration(scope);
    }
    async function call(
      method: "POST" | "PUT" | "GET",
      path: string,
      sessionId?: string,
      bytes?: Uint8Array,
    ) {
      await check();
      const auth = await token({ expectedUserId: scope.accountId });
      await check();
      if (auth.userId !== scope.accountId) throw Error("UPLOAD_ACCOUNT_CHANGED");
      const boundary = createRequestBoundary(90000, undefined, () =>
        assertAccountRequestGeneration(scope),
      );
      try {
        const response = await boundary.run(() =>
          transport(url + path, {
            method,
            redirect: "error",
            signal: boundary.signal,
            headers: {
              Authorization: "Bearer " + auth.token,
              ...(method !== "POST" && {
                "X-OTR-Document-Upload": JSON.stringify(describeUpload(data)),
              }),
              ...(sessionId && { "X-OTR-Upload": sessionId }),
              ...(method !== "GET" && {
                "Content-Type": bytes ? data.mediaType : "application/json",
              }),
            },
            body: bytes
              ? Uint8Array.from(bytes).buffer
              : method === "POST"
                ? JSON.stringify(data)
                : undefined,
          }),
        );
        if (method === "GET" && response.status === 404) return null;
        if (response.status !== 200)
          throw Error(response.status === 409 ? "UPLOAD_CONFLICT" : "UPLOAD_UNAVAILABLE");
        const state = uploadStatus.parse(await readBoundedJson(response, 4096, boundary));
        if (
          state.operationId !== op ||
          state.documentId !== data.documentId ||
          state.contentVersion !== data.contentVersion ||
          (sessionId && state.sessionId !== sessionId) ||
          (["VERIFIED", "BOUND"].includes(state.state) &&
            (state.sha256 !== data.sha256 || state.byteSize !== data.byteSize))
        )
          throw Error("UPLOAD_RESPONSE_MISMATCH");
        await check();
        return state;
      } finally {
        boundary.close();
      }
    }
    // A dropped response always returns to the same operation on the next worker run.
    let status = await call("GET", "");
    if (status?.state !== "BOUND") status = await call("POST", "");
    if (status?.state === "RESERVED" || status?.state === "RECEIVING") {
      const bytes = await readLocal();
      if (
        !bytes ||
        bytes.byteLength !== data.byteSize ||
        bytesToHex(sha256(bytes)) !== data.sha256
      )
        throw Error("UPLOAD_LOCAL_INTEGRITY");
      status = await call("PUT", "/content", status.sessionId, bytes);
    }
    if (status?.state === "VERIFIED")
      status = await call("POST", "/commit", status.sessionId);
    if (status?.state !== "BOUND" || !status.receiptId) throw Error("UPLOAD_UNKNOWN");
    await check();
    const transportReader = createTripDocumentOriginalTransport(account, options);
    const identity = {
      documentId: data.documentId,
      contentVersion: data.contentVersion,
      sha256: data.sha256,
      byteSize: data.byteSize,
    };
    const original = scope.tripId
      ? await transportReader.read({ ...identity, tripId: scope.tripId })
      : await transportReader.readInbox(scope.accountId, identity);
    await check();
    if (!original) throw Error("UPLOAD_READBACK_REQUIRED");
    return { state: "SERVER_VERIFIED" as const, receipt: status };
  };
}
