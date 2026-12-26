import { z } from "zod";
import type { McpAuthorization } from "./server";
import type { FileTools } from "./attachmentTools";

const scope = z.enum(["otr.files.read", "otr.files.write"]);
const decision = z.strictObject({
  version: z.literal("otr.mcp.attachments/2.1"),
  resource: z.url(),
  accountId: z.uuid(),
  clientId: z.uuid(),
  evidenceId: z.uuid(),
  sessionId: z.uuid(),
  policyHash: z.string().regex(/^[a-f0-9]{64}$/),
  generation: z.number().int().positive().safe(),
  explicit: z.literal(true),
  scopes: z
    .array(scope)
    .min(1)
    .max(2)
    .refine((s) => new Set(s).size === s.length),
  expiresAt: z.number().int().positive().safe(),
});
// An Auth-owned file decision is required in addition to the ordinary binding.
// Only the three file tools may consume it. Never widen the original grant.
export type ManagedFiles = {
  audience: { accountId: string; clientId: string };
  tools: FileTools;
  firstParty?: (request: Request, actor: { accountId: string; clientIds: readonly string[]; grantedAt?: string; loginExpiresAt?: number } | null) => Promise<Response>;
  readDecision: (
    subject: Pick<
      McpAuthorization,
      "resource" | "accountId" | "clientId" | "managedConsent"
    >,
    signal: AbortSignal,
  ) => Promise<unknown>;
};
export async function authorizeFile(
  auth: McpAuthorization,
  permission: string,
  signal: AbortSignal,
  read: ManagedFiles["readDecision"],
): Promise<McpAuthorization> {
  signal.throwIfAborted();
  const consent = auth.managedConsent;
  const required = scope.parse(permission);
  if (
    !auth.clientId ||
    !consent ||
    auth.expiresAt <= Date.now() ||
    !auth.scopes.includes(
      required === "otr.files.read" ? "otr.trips.read" : "otr.trips.write",
    )
  )
    throw Error("FILE_CONSENT_REQUIRED");
  const proof = decision.parse(
    await read(
      {
        accountId: auth.accountId,
        clientId: auth.clientId,
        resource: auth.resource,
        managedConsent: { ...consent },
      },
      signal,
    ),
  );
  signal.throwIfAborted();
  if (
    proof.resource !== auth.resource ||
    proof.accountId !== auth.accountId ||
    proof.clientId !== auth.clientId ||
    proof.evidenceId !== consent.evidenceId ||
    proof.sessionId !== consent.sessionId ||
    proof.policyHash !== consent.policyHash ||
    !proof.scopes.includes(required) ||
    Math.min(proof.expiresAt, auth.expiresAt) <= Date.now()
  )
    throw Error("FILE_CONSENT_REQUIRED");
  return {
    ...auth,
    scopes: [...auth.scopes.filter((s) => !s.startsWith("otr.files.")), required],
    fileConsentGeneration: proof.generation,
    expiresAt: Math.min(auth.expiresAt, proof.expiresAt),
  };
}
