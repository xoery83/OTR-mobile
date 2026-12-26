import { z } from "zod";
import { createUuid } from "../../domain/localId";
import { createAuthenticatedApiClient } from "../api/authenticatedClient";
import { requireAdoptedUserId } from "./authRepository";
import { assertAccountRequestContext, type AccountScope } from "./accountRequestContext";

const path = "/mcp/file-consent";
const version = "otr.mcp.attachments/2.1";
const snapshot = z.strictObject({
  version: z.literal(version),
  tripId: z.uuid(),
  clientId: z.uuid(),
  evidenceId: z.uuid(),
  expiresAt: z.number().int().positive().safe(),
  generation: z.number().int().nonnegative().safe(),
  scopes: z.array(z.enum(["otr.files.read", "otr.files.write"])).max(2),
  lastOperation: z.uuid().nullable(),
  acknowledged: z.uuid().optional(),
});
export type FileConsentSnapshot = z.infer<typeof snapshot>;
export function fileConsentRepository(scope: AccountScope, signal: AbortSignal) {
  const tripId = process.env.EXPO_PUBLIC_OTR_ATTACHMENT_QA_TRIP;
  const clientId = process.env.EXPO_PUBLIC_OTR_ATTACHMENT_QA_CLIENT;
  if (
    scope.accountId !== process.env.EXPO_PUBLIC_OTR_ATTACHMENT_QA_ACCOUNT ||
    !tripId ||
    !clientId
  )
    throw Error("FILE_CONSENT_UNAVAILABLE");
  const check = async () => {
    await assertAccountRequestContext(scope, requireAdoptedUserId);
    if (signal.aborted) throw Error("FILE_CONSENT_CANCELLED");
  };
  const client = createAuthenticatedApiClient(
    {
      signal,
      maxResponseBytes: 2048,
      wrapFetch: (send) => (url, init) => send(url, { ...init, redirect: "error" }),
    },
    undefined,
    scope,
  );
  const validate = (state: FileConsentSnapshot) => {
    if (
      state.clientId !== clientId ||
      state.tripId !== tripId ||
      state.expiresAt <= Date.now()
    )
      throw Error("FILE_CONSENT_MISMATCH");
    return state;
  };
  async function inspect() {
    await check();
    const state = await client.get(path, snapshot);
    await check();
    return validate(state);
  }
  return {
    inspect,
    async decide(prior: FileConsentSnapshot, mode: "STATUS" | "UPLOAD" | "REVOKE") {
      await check();
      validate(prior);
      const scopes =
        mode === "REVOKE"
          ? []
          : mode === "STATUS"
            ? ["otr.files.read"]
            : ["otr.files.read", "otr.files.write"];
      const operationId = createUuid();
      const change = {
        version,
        clientId,
        tripId,
        evidenceId: prior.evidenceId,
        expectedGeneration: prior.generation,
        operationId,
        scopes,
      };
      // Never resend after a lost response. Recover the original decision by
      // operation ID, then require an independent read of the effective grant.
      await client.post(path, change, snapshot).catch(() => undefined);
      const current = await inspect();
      if (
        current.lastOperation !== operationId ||
        current.evidenceId !== prior.evidenceId ||
        current.generation <= prior.generation ||
        current.scopes.length !== scopes.length ||
        !scopes.every((s) => current.scopes.some((x) => x === s))
      )
        throw Error("FILE_CONSENT_UNCONFIRMED");
      return current;
    },
  };
}
