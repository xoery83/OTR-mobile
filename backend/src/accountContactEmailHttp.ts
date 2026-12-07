import { coreUuid } from "../../src/domain/trip/tripCoreV2";
import {
  accountContactEmailCommandSchema,
  accountContactEmailPath,
} from "../../src/domain/auth/accountContactEmail";
import {
  createRequestBoundary,
  readBoundedJson,
} from "../../src/data/api/requestBoundary";
import { isNormalAccount, type AuthenticatedAccount } from "./authAccountQualification";
import {
  AccountContactEmailError,
  type createAccountContactEmailAuthority,
} from "./accountContactEmailAuthority";

export type ContactEmailPort = ReturnType<typeof createAccountContactEmailAuthority>;

export function isAccountContactEmailPath(pathname: string) {
  const operations = accountContactEmailPath + "/operations";
  return pathname === accountContactEmailPath || pathname === operations ||
    (pathname.startsWith(operations + "/") &&
      coreUuid.safeParse(pathname.slice(operations.length + 1)).success);
}

const reply = (status: number, value: unknown) =>
  Response.json(value, {
    status,
    headers: { "Cache-Control": "private, no-store", Vary: "Authorization" },
  });
const failure = (status: number, code: string) => reply(status, { error: { code } });

// Closed unless the owning runtime supplies an authenticated Account and qualified durable port.
export async function accountContactEmailBoundary(
  request: Request,
  account: AuthenticatedAccount,
  port?: ContactEmailPort,
) {
  const url = new URL(request.url);
  const operations = accountContactEmailPath + "/operations";
  const original = url.pathname.startsWith(operations + "/")
    ? coreUuid.safeParse(url.pathname.slice(operations.length + 1))
    : null;
  if (url.search || (original && !original.success))
    return failure(400, "CONTACT_EMAIL_INVALID");
  if (![accountContactEmailPath, operations].includes(url.pathname) && !original)
    return failure(404, "CONTACT_EMAIL_NOT_FOUND");
  if (!isNormalAccount(account))
    return failure(403, "CONTACT_EMAIL_NORMAL_ACCOUNT_REQUIRED");
  if (!port) return failure(503, "CONTACT_EMAIL_CLOSED");
  const boundary = createRequestBoundary(15_000, request.signal);
  try {
    if (request.method === "GET" && url.pathname === accountContactEmailPath) {
      const snapshot = await boundary.run(() => port.read(account));
      if (snapshot.accountId !== account.id)
        return failure(503, "CONTACT_EMAIL_RESULT_BINDING");
      return reply(200, snapshot);
    }
    if (request.method === "GET" && original?.success) {
      const receipt = await boundary.run(() => port.recover(account, original.data));
      if (!receipt) return reply(200, { status: "ABSENT_UNCONFIRMED" });
      if (receipt.accountId !== account.id || receipt.operationId !== original.data)
        return failure(503, "CONTACT_EMAIL_RESULT_BINDING");
      return reply(200, { status: "RECORDED", receipt });
    }
    if (request.method === "POST" && url.pathname === operations) {
      const input = accountContactEmailCommandSchema.safeParse(
        await readBoundedJson(new Response(request.body), 4096, boundary).catch(
          () => null,
        ),
      );
      if (
        !input.success ||
        input.data.operationId !== request.headers.get("Idempotency-Key")
      )
        return failure(400, "CONTACT_EMAIL_INVALID");
      const receipt = await boundary.run(() =>
        port.execute(account, input.data, boundary.signal),
      );
      if (
        receipt.accountId !== account.id ||
        receipt.operationId !== input.data.operationId
      )
        return failure(503, "CONTACT_EMAIL_RESULT_BINDING");
      return reply(200, receipt);
    }
    return failure(405, "METHOD_NOT_ALLOWED");
  } catch (error) {
    if (error instanceof AccountContactEmailError && error.code === "OPERATION_MISMATCH")
      return failure(409, "CONTACT_EMAIL_OPERATION_MISMATCH");
    return failure(503, "CONTACT_EMAIL_UNAVAILABLE");
  } finally {
    boundary.close();
  }
}
