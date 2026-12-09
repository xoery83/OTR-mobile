import { coreUuid } from "../../src/domain/trip/tripCoreV2";
import {
  guestAdoptionPreflightRequestSchema,
  guestAdoptionPreflightGrantSchema,
  guestAdoptionPreflightV2RequestSchema,
  guestAdoptionPreflightV2GrantSchema,
} from "../../src/domain/auth/guestAdoptionPreflight";
import { validateGuestAdoptionReceipt } from "../../src/domain/auth/guestAdoptionReceipt";
import {
  guestAdoptionContractVersionHeader,
  guestAdoptionStageRequestSchema,
  guestAdoptionStageV2RequestSchema,
  guestAdoptionStageV2ResultSchema,
  guestAdoptionPublicationV2RequestSchema,
  guestAdoptionReceiptV2RequestSchema,
  guestAdoptionStageResultSchema,
  guestAdoptionPublicationRequestSchema,
  guestAdoptionTargetConfirmationHeader,
} from "../../src/data/api/guestAdoptionContracts";
import {
  createRequestBoundary,
  readBoundedJson,
  RequestBoundaryError,
} from "../../src/data/api/requestBoundary";
import { tripCoreSha256Hex } from "../../src/data/repositories/tripCoreSha256";
import { isNormalAccount, type AuthenticatedAccount } from "./authAccountQualification";
import {
  guestAdoptionPreflightBoundary,
  type GuestAdoptionPreflightPort,
} from "./guestAdoptionPreflight";
import { guestAdoptionStatusBoundary } from "./guestAdoptionStatus";
import { guestAdoptionReceiptBoundary } from "./guestAdoptionReceipt";
import { guestAdoptionCancelBoundary } from "./guestAdoptionCancel";
import { createGuestAdoptionTerminalPg } from "./guestAdoptionTerminalPg";
import {
  guestAdoptionStatusV2RequestSchema,
  guestAdoptionStatusV2ResultSchema,
  validateGuestAdoptionReceiptV2,
} from "../../src/domain/auth/guestAdoptionReceiptV2";
import type { GuestAdoptionPrepublishPorts } from "./guestAdoptionCompositePlan";
import { stageGuestAdoptionComposite } from "./guestAdoptionCompositeStage";
import { publishGuestAdoptionPg } from "./guestAdoptionPublicationPg";
import {
  withCorePgStorageTransaction,
  type CorePgConnection,
} from "./tripCoreV2PgStorage";
import type { z } from "zod";

type StageRequest = z.infer<typeof guestAdoptionStageRequestSchema>;
type PublicationRequest = z.infer<typeof guestAdoptionPublicationRequestSchema>;
export type GuestAdoptionHttpPorts = Omit<ReturnType<typeof createGuestAdoptionTerminalPg>, "readStatusV2" | "readReceiptV2" | "cancelV2"> &
  GuestAdoptionPreflightPort & {
    v2?: (user: AuthenticatedAccount, route: string, request: unknown, signal: AbortSignal) => Promise<unknown>;
    stage(
      user: AuthenticatedAccount,
      request: StageRequest,
      signal: AbortSignal,
    ): Promise<unknown>;
    publish(
      user: AuthenticatedAccount,
      request: PublicationRequest,
      signal: AbortSignal,
    ): Promise<unknown>;
  };
export type GuestAdoptionReleasePorts = Required<
  Pick<GuestAdoptionHttpPorts, "v2" | "readStatus" | "readReceipt" | "cancel">
>;
const paths = new Set(["preflight", "stage", "publish", "status", "receipt", "cancel"]);
export function guestAdoptionBodyLimit(pathname: string) {
  const match = /^\/v1\/auth\/guest-adoptions\/([^/]+)$/.exec(pathname);
  return match && paths.has(match[1]) ? (match[1] === "stage" ? 1048576 : 8192) : null;
}
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "private, no-store",
      Vary: "Authorization",
    },
  });
const failure = (status: number, code: string) =>
  reply(status, { error: { code, message: code } });

// Only the existing verified JWT middleware may pass user. No mount by default.
export async function guestAdoptionHttpBoundary(
  request: Request,
  user: AuthenticatedAccount,
  mounted?: GuestAdoptionHttpPorts | GuestAdoptionReleasePorts,
): Promise<Response | null> {
  const url = new URL(request.url),
    maximum = guestAdoptionBodyLimit(url.pathname);
  if (maximum === null) return null;
  const route = url.pathname.split("/").at(-1)!;
  if (!isNormalAccount(user)) return failure(403, "NORMAL_ACCOUNT_REQUIRED");
  const actor = coreUuid.parse(user.id),
    trusted = Object.freeze({ id: actor, accountClass: "NORMAL_ACCOUNT" as const });
  const selectedVersion = request.headers.get(guestAdoptionContractVersionHeader);
  if (selectedVersion === "2") return boundaryV2(request, trusted, route, maximum, mounted?.v2);
  if (selectedVersion !== null && selectedVersion !== "1")
    return failure(400, "GUEST_ADOPTION_REQUEST_INVALID");
  const ports = mounted && "preflight" in mounted ? mounted : undefined;
  if (route === "preflight") {
    if (request.headers.get(guestAdoptionTargetConfirmationHeader) !== actor)
      return failure(403, "GUEST_ADOPTION_TARGET_CONFIRMATION_REQUIRED");
    return guestAdoptionPreflightBoundary(request, trusted, ports);
  }
  if (route === "status") return guestAdoptionStatusBoundary(request, trusted, mounted);
  if (route === "receipt") return guestAdoptionReceiptBoundary(request, trusted, mounted);
  if (route === "cancel") return guestAdoptionCancelBoundary(request, trusted, mounted);
  if (url.search) return failure(400, "GUEST_ADOPTION_REQUEST_INVALID");
  if (request.method !== "POST") return failure(405, "GUEST_ADOPTION_METHOD_NOT_ALLOWED");
  if (!ports) return failure(503, "GUEST_ADOPTION_CLOSED");
  // Publication composes several owning operations on the existing 60s Core lease.
  const boundary = createRequestBoundary(route === "publish" ? 60000 : 15000, request.signal);
  try {
    const raw = await readBoundedJson(new Response(request.body), maximum, boundary);
    if (route === "stage") {
      const parsed = guestAdoptionStageRequestSchema.safeParse(raw);
      if (!parsed.success) return failure(400, "GUEST_ADOPTION_REQUEST_INVALID");
      const input = parsed.data,
        g = input.grant;
      if (g.targetAccountId !== actor)
        return failure(403, "GUEST_ADOPTION_TARGET_MISMATCH");
      if (request.headers.get("Idempotency-Key") !== g.adoptionId)
        return failure(400, "GUEST_ADOPTION_REQUEST_INVALID");
      const result = guestAdoptionStageResultSchema.parse(
        await boundary.run(() =>
          ports.stage(trusted, structuredClone(input), boundary.signal),
        ),
      );
      if (
        result.adoptionId !== g.adoptionId ||
        result.sourceGuestLocalId !== g.sourceGuestLocalId ||
        result.targetAccountId !== actor ||
        result.inventorySha256 !== g.inventorySha256 ||
        result.grantId !== g.grantId ||
        result.preparationSha256 !== input.preparation.sha256
      )
        return failure(503, "GUEST_ADOPTION_STAGE_UNVERIFIED");
      boundary.assertCurrent();
      return reply(200, result);
    }
    const parsed = guestAdoptionPublicationRequestSchema.safeParse(raw);
    if (!parsed.success) return failure(400, "GUEST_ADOPTION_REQUEST_INVALID");
    const input = parsed.data;
    if (input.targetAccountId !== actor)
      return failure(403, "GUEST_ADOPTION_TARGET_MISMATCH");
    if (request.headers.get("Idempotency-Key") !== input.adoptionId)
      return failure(400, "GUEST_ADOPTION_REQUEST_INVALID");
    const { planSha256, ...binding } = input;
    const receipt = await boundary.run(async () =>
      validateGuestAdoptionReceipt(
        await ports.publish(trusted, structuredClone(input), boundary.signal),
        binding,
        tripCoreSha256Hex,
      ),
    );
    if (
      receipt.outcome !== "PUBLISHED" ||
      receipt.planSha256 !== planSha256 ||
      new TextEncoder().encode(JSON.stringify(receipt)).byteLength > 1048576
    )
      return failure(503, "GUEST_ADOPTION_PUBLICATION_UNVERIFIED");
    boundary.assertCurrent();
    return reply(200, receipt);
  } catch (error) {
    if (error instanceof RequestBoundaryError) {
      if (error.code === "REQUEST_TIMEOUT")
        return failure(504, "GUEST_ADOPTION_REQUEST_TIMEOUT");
      if (error.code === "REQUEST_CANCELED") return failure(499, "REQUEST_CANCELED");
      return failure(
        error.code === "BODY_LIMIT" ? 413 : 400,
        "GUEST_ADOPTION_REQUEST_INVALID",
      );
    }
    const unknown = [
      "GUEST_ADOPTION_STAGE_OUTCOME_UNKNOWN",
      "GUEST_ADOPTION_PUBLICATION_OUTCOME_UNKNOWN",
    ];
    return failure(
      503,
      error instanceof Error && unknown.includes(error.message)
        ? error.message
        : "GUEST_ADOPTION_UNAVAILABLE",
    );
  } finally {
    boundary.close();
  }
}

async function boundaryV2(
  request: Request,
  user: AuthenticatedAccount,
  route: string,
  maximum: number,
  run: GuestAdoptionHttpPorts["v2"],
) {
  if (new URL(request.url).search) return failure(400, "GUEST_ADOPTION_REQUEST_INVALID");
  if (request.method !== "POST") return failure(405, "GUEST_ADOPTION_METHOD_NOT_ALLOWED");
  if (!run) return failure(503, "GUEST_ADOPTION_CLOSED");
  if (route === "preflight" && request.headers.get(guestAdoptionTargetConfirmationHeader) !== user.id)
    return failure(403, "GUEST_ADOPTION_TARGET_CONFIRMATION_REQUIRED");
  const boundary = createRequestBoundary(route === "publish" ? 60000 : 15000, request.signal);
  try {
    const raw = await readBoundedJson(new Response(request.body), maximum, boundary);
    if (route === "stage") {
      const parsed = guestAdoptionStageV2RequestSchema.safeParse(raw);
      if (!parsed.success) return failure(400, "GUEST_ADOPTION_REQUEST_INVALID");
      const { grant, preparation } = parsed.data;
      if (grant.targetAccountId !== user.id)
        return failure(403, "GUEST_ADOPTION_TARGET_MISMATCH");
      if (request.headers.get("Idempotency-Key") !== grant.adoptionId)
        return failure(400, "GUEST_ADOPTION_REQUEST_INVALID");
      const result = guestAdoptionStageV2ResultSchema.parse(
        await boundary.run(() => run(user, route, parsed.data, boundary.signal)),
      );
      if (result.adoptionId !== grant.adoptionId || result.targetAccountId !== user.id ||
        result.sourceGuestLocalId !== grant.sourceGuestLocalId || result.inventorySha256 !== grant.inventorySha256 ||
        result.grantId !== grant.grantId || result.preparationSha256 !== preparation.sha256)
        return failure(503, "GUEST_ADOPTION_STAGE_UNVERIFIED");
      boundary.assertCurrent();
      return reply(200, result);
    }
    const inputSchema = route === "preflight" ? guestAdoptionPreflightV2RequestSchema
      : route === "publish" ? guestAdoptionPublicationV2RequestSchema
      : route === "receipt" ? guestAdoptionReceiptV2RequestSchema : guestAdoptionStatusV2RequestSchema;
    const parsed = inputSchema.safeParse(raw);
    if (!parsed.success) return failure(400, "GUEST_ADOPTION_REQUEST_INVALID");
    const input = parsed.data;
    if (input.targetAccountId !== user.id) return failure(403, "GUEST_ADOPTION_TARGET_MISMATCH");
    if ((route === "preflight" || route === "publish" || route === "cancel") &&
      request.headers.get("Idempotency-Key") !== input.adoptionId)
      return failure(400, "GUEST_ADOPTION_REQUEST_INVALID");
    const result = await boundary.run(() => run(user, route, input, boundary.signal));
    boundary.assertCurrent();
    if (route === "preflight") {
      const grant = guestAdoptionPreflightV2GrantSchema.parse(result);
      const expected = guestAdoptionPreflightV2RequestSchema.strip().parse(grant);
      if (JSON.stringify(expected) !== JSON.stringify(input) || Date.parse(grant.expiresAt) <= Date.now())
        throw Error("GUEST_ADOPTION_PREFLIGHT_UNVERIFIED");
      return reply(200, grant);
    }
    const binding = guestAdoptionStatusV2RequestSchema.strip().parse(input);
    if (route === "status") {
      const status = guestAdoptionStatusV2ResultSchema.parse(result);
      if (JSON.stringify(guestAdoptionStatusV2RequestSchema.strip().parse(status)) !== JSON.stringify(binding))
        throw Error("GUEST_ADOPTION_STATUS_UNVERIFIED");
      return reply(200, status);
    }
    const receipt = await boundary.run(() => validateGuestAdoptionReceiptV2(result, binding, tripCoreSha256Hex));
    if ((route === "publish" && (receipt.outcome !== "PUBLISHED" ||
      receipt.planSha256 !== guestAdoptionPublicationV2RequestSchema.parse(input).planSha256)) ||
      (route === "cancel" && receipt.outcome !== "CANCELLED") ||
      (route === "receipt" && !sameReceiptPointer(input, receipt)) ||
      new TextEncoder().encode(JSON.stringify(receipt)).byteLength > 1048576)
      throw Error("GUEST_ADOPTION_PUBLICATION_UNVERIFIED");
    return reply(200, receipt);
  } catch (error) {
    if (error instanceof RequestBoundaryError) {
      if (error.code === "REQUEST_TIMEOUT") return failure(504, "GUEST_ADOPTION_REQUEST_TIMEOUT");
      if (error.code === "REQUEST_CANCELED") return failure(499, "REQUEST_CANCELED");
      return failure(error.code === "BODY_LIMIT" ? 413 : 400, "GUEST_ADOPTION_REQUEST_INVALID");
    }
    const code = error instanceof Error ? error.message : "";
    return failure(503, ["GUEST_ADOPTION_STAGE_OUTCOME_UNKNOWN", "GUEST_ADOPTION_PUBLICATION_OUTCOME_UNKNOWN",
      "GUEST_ADOPTION_CANCEL_OUTCOME_UNKNOWN"]
      .includes(code) ? code : "GUEST_ADOPTION_UNAVAILABLE");
  } finally {
    boundary.close();
  }
}

function sameReceiptPointer(input: unknown, receipt: { receiptId: string; receiptSha256: string }) {
  const expected = guestAdoptionReceiptV2RequestSchema.parse(input);
  return expected.receiptId === receipt.receiptId && expected.receiptSha256 === receipt.receiptSha256;
}

// Host supplies its EXISTING shared Core connection after the protected Gate.
// This factory reads no credential file, creates no driver or alternate authority.
export function createGuestAdoptionHttpPorts(
  connection: CorePgConnection,
  prepublish?: GuestAdoptionPrepublishPorts,
): GuestAdoptionHttpPorts {
  const terminal = createGuestAdoptionTerminalPg(connection, !!prepublish);
  return {
    ...terminal,
    ...(prepublish && {
      async v2(user: AuthenticatedAccount, route: string, raw: unknown, signal: AbortSignal) {
        if (route === "status") return terminal.readStatusV2(user.id, raw, signal);
        if (route === "receipt") return terminal.readReceiptV2(user.id, raw, signal);
        if (route === "cancel") return terminal.cancelV2(user.id, raw, signal);
        if (route === "publish") return publishGuestAdoptionPg(connection, user, raw, signal, prepublish);
        if (route === "stage") {
          const input = guestAdoptionStageV2RequestSchema.parse(raw);
          const staged = await stageGuestAdoptionComposite(connection, user, {
            grant: input.grant, preparationSha256: input.preparation.sha256,
          }, input.preparation, signal, prepublish);
          return {
            ...guestAdoptionStatusV2RequestSchema.strip().parse(input.grant),
            status: "STAGED",
            grantId: input.grant.grantId,
            preparationSha256: input.preparation.sha256,
            planSha256: staged.sha256,
          };
        }
        if (route !== "preflight") throw Error("GUEST_ADOPTION_V2_OWNING_PORT_CLOSED");
        const input = guestAdoptionPreflightV2RequestSchema.parse(raw);
        if (input.targetAccountId !== user.id) throw Error("GUEST_ADOPTION_TARGET_MISMATCH");
        return withCorePgStorageTransaction(connection, tripCoreSha256Hex, async ({ lease }) => {
          signal.throwIfAborted();
          const result = (await lease.query(
            "SELECT otr_auth_guest_composite.confirm_and_issue($1::uuid,$2::jsonb,true) AS result",
            [user.id, JSON.stringify(input)],
          )).rows[0]?.result;
          signal.throwIfAborted();
          return guestAdoptionPreflightV2GrantSchema.parse(result);
        });
      },
    }),
    async preflight(actor, raw, signal) {
      const request = guestAdoptionPreflightRequestSchema.parse(raw);
      if (request.targetAccountId !== actor)
        throw Error("GUEST_ADOPTION_TARGET_MISMATCH");
      const current = () => {
        if (signal.aborted) throw Error("REQUEST_CANCELED");
      };
      current();
      return withCorePgStorageTransaction(
        connection,
        tripCoreSha256Hex,
        async (context) => {
          current();
          const grant = guestAdoptionPreflightGrantSchema.parse(
            (
              await context.lease.query(
                "SELECT otr_auth_guest_composite.confirm_and_issue($1::uuid,$2::jsonb,true) AS result",
                [actor, JSON.stringify(request)],
              )
            ).rows[0]?.result,
          );
          current();
          return grant;
        },
      );
    },
    async stage(user, input, signal) {
      const plan = await stageGuestAdoptionComposite(
        connection,
        user,
        { grant: input.grant, preparationSha256: input.preparation.sha256 },
        input.preparation,
        signal,
      );
      const {
        resources: _resources,
        status: _status,
        policyVersion: _policy,
        expiresAt: _expires,
        ...binding
      } = input.grant;
      return {
        ...binding,
        status: "STAGED",
        preparationSha256: input.preparation.sha256,
        planSha256: plan.sha256,
      };
    },
    publish: (user, input, signal) =>
      publishGuestAdoptionPg(connection, user, input, signal),
  };
}
