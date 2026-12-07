import type { z } from "zod";
import type {
  ClaimResolutionCommand, ClaimResolutionScope, claimCreatePersonContextSchema,
  claimRequestSnapshotSchema, claimResolutionRecoveryInputSchema, claimResolutionRecoverySchema,
  claimResolutionRequestIndexSchema, claimResolutionRequestViewSchema, claimResolutionResultSchema,
  pendingClaimPreviewInputSchema, pendingClaimPreviewSchema, directedAccountJoinIndexSchema,
} from "@/domain/auth/claimResolutionContracts";

export * from "@/domain/auth/claimResolutionContracts";

export interface ClaimResolutionAuthority {
  readCreatePersonContext?(scope: ClaimResolutionScope, requestId: string):
    Promise<z.infer<typeof claimCreatePersonContextSchema> | null>;
  readProvisionalView?(scope: ClaimResolutionScope, requestId: string):
    Promise<import("./claimProvisionalContracts").ClaimProvisionalView | null>;
  listDirectedAccountJoins?(scope: ClaimResolutionScope, afterRequestId: string | null):
    Promise<z.infer<typeof directedAccountJoinIndexSchema> | null>;
  listRequests?(
    scope: ClaimResolutionScope, afterRequestId: string | null,
  ): Promise<z.infer<typeof claimResolutionRequestIndexSchema> | null>;
  readRequestView?(
    scope: ClaimResolutionScope, requestId: string,
  ): Promise<z.infer<typeof claimResolutionRequestViewSchema> | null>;
  previewPendingClaim(
    scope: ClaimResolutionScope,
    input: z.infer<typeof pendingClaimPreviewInputSchema>,
  ): Promise<z.infer<typeof pendingClaimPreviewSchema> | null>;
  submitPendingClaim(
    scope: ClaimResolutionScope,
    command: Extract<ClaimResolutionCommand, { kind: "SUBMIT_PENDING_CLAIM" }>,
  ): Promise<z.infer<typeof claimResolutionResultSchema>>;
  resolveClaimRequest(
    scope: ClaimResolutionScope,
    command: Extract<ClaimResolutionCommand, { kind: "RESOLVE_CLAIM_REQUEST" }>,
  ): Promise<z.infer<typeof claimResolutionResultSchema>>;
  consentToResolution(
    scope: ClaimResolutionScope,
    command: Extract<ClaimResolutionCommand, { kind: "CONSENT_TO_RESOLUTION" }>,
  ): Promise<z.infer<typeof claimResolutionResultSchema>>;
  readRequest(
    scope: ClaimResolutionScope,
    requestId: string,
  ): Promise<z.infer<typeof claimRequestSnapshotSchema> | null>;
  recoverOperation(
    scope: ClaimResolutionScope,
    original: z.infer<typeof claimResolutionRecoveryInputSchema>,
  ): Promise<z.infer<typeof claimResolutionRecoverySchema>>;
}
