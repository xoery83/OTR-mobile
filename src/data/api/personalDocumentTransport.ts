import { fetch as expoFetch } from "expo/fetch";
import { z } from "zod";
import {
  assertAccountRequestContext,
  assertAccountRequestGeneration,
  type AccountRequestContext,
} from "../auth/accountRequestContext";
import { sessionAccessToken } from "../auth/sessionAccessToken";
import { createRequestBoundary, readBoundedJson } from "./requestBoundary";
import { personalPage, type PersonalDocument } from "./personalDocumentDirectory";

export function createPersonalDocumentTransport(
  account: () => Promise<string>,
  options: {
    baseUrl?: string;
    fetchImplementation?: typeof fetch;
    tokenProvider?: typeof sessionAccessToken;
  } = {},
) {
  const get = options.fetchImplementation ?? expoFetch;
  const token = options.tokenProvider ?? sessionAccessToken;
  return async (scope: AccountRequestContext) => {
    const base = options.baseUrl ?? process.env.EXPO_PUBLIC_OTR_API_BASE_URL;
    if (scope.tripId || !base || !/^https?:\/\//.test(base))
      throw Error("INBOX_UNAVAILABLE");
    z.uuid().parse(scope.accountId);
    const check = () => assertAccountRequestContext(scope, account);
    const documents: PersonalDocument[] = [];
    let version: string | undefined;
    let after = "";
    let rejectedToken: string | undefined;
    do {
      await check();
      const session = await token({
        expectedUserId: scope.accountId,
        forceRefresh: !!rejectedToken,
        rejectedToken,
      });
      await check();
      if (session.userId !== scope.accountId) throw Error("INBOX_ACCOUNT_CHANGED");
      const boundary = createRequestBoundary(15000, undefined, () =>
        assertAccountRequestGeneration(scope),
      );
      try {
        const suffix = after ? `?after=${after}&version=${version}` : "";
        const response = await boundary.run(() =>
          get(base + "/v2/me/documents" + suffix, {
            method: "GET",
            redirect: "error",
            signal: boundary.signal,
            headers: {
              Authorization: "Bearer " + session.token,
              Accept: "application/json",
            },
          }),
        );
        if (response.status === 401 && !rejectedToken) {
          rejectedToken = session.token;
          continue;
        }
        if (
          response.status !== 200 ||
          !response.headers.get("Cache-Control")?.includes("no-store") ||
          response.headers.get("Vary") !== "Authorization" ||
          response.headers.get("Content-Type")?.split(";")[0] !== "application/json"
        )
          throw Error("INBOX_UNAVAILABLE");
        const page = personalPage.parse(
          await readBoundedJson(response, 256 * 1024, boundary),
        );
        await check();
        if ((version && page.version !== version) || (after && !page.documents.length))
          throw Error("INBOX_STALE");
        version = page.version;
        for (const doc of page.documents) {
          if (
            doc.documentId <= after ||
            doc.documentId !== doc.documentId.toLowerCase() ||
            documents.length >= 20000
          )
            throw Error("INBOX_PAGE_INVALID");
          after = doc.documentId;
          documents.push(doc);
        }
        if (!page.after) return documents;
        if (page.documents.length !== 100 || page.after !== after)
          throw Error("INBOX_PAGE_INVALID");
      } finally {
        boundary.close();
      }
    } while (true);
  };
}
