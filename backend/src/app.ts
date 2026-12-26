import { personalPath } from "./attachments/inbox";
import { uploadPath, type NativeUploadPort } from "./attachments/native";
import { projectPublicMcpPersonalSettlementReview } from "./mcpPublicSettlementProjection";
import { projectPublicMcpPersonalPaymentRecord, projectPublicMcpPersonalPaymentFx } from "./mcpPublicPaymentProjection";
import { isTargetedMemberLinkRoute, targetedMemberLinkBoundary } from "./tripTargetedMemberLinkHttp";
import type { TargetedMemberLinkAuthority } from "../../src/data/api/targetedMemberLinkContracts";
import { accountDeletionBoundary, type createAccountDeletionPort } from "./accountDeletion";
import { accountDeletionPath } from "../../src/data/api/accountDeletionContracts";
import { isTripInvitationLandingHost, tripInvitationLanding } from "./tripInvitationLanding";
import { createTripInvitationPreviewHandler, tripInvitationPreviewPath, type TripInvitationPreviewReader } from "./tripInvitationPreview";
import { tripClaimResolutionBoundary, type ClaimResolutionLog } from "./tripClaimResolutionHttp";
import { tripClaimOriginBoundary } from "./tripClaimOriginHttp";
import { tripGeneralInviteBoundary, type GeneralInviteLog } from "./tripGeneralInviteHttp";
import type { GeneralInviteAuthority } from "../../src/data/api/generalInviteContracts";
import type { ClaimResolutionAuthority } from "../../src/data/api/claimResolutionContracts";
import type { ClaimOriginAuthority } from "../../src/data/api/claimOriginContracts";
import { tripDirectedInviteReadBoundary, type DirectedInviteReadPort } from "./tripDirectedInviteReadHttp";
import { AiFormError, type AiFormProvider } from "./aiFormProvider";
import { aiFormFailure, createAiFormHttp } from "./aiFormHttp";
import { aiFormPath } from "./aiFormProviderContracts";
import type { AiBinding, AiFamily } from "../../src/domain/intelligence/aiFormContracts";
import type { UniversalV3Execution } from "./universalV3Execution";
import { universalV3IntakeBoundary, universalV3IntakePath, type UniversalV3Intake } from "./universalV3Intake";
import { sourcePngPreparationBoundary, type SourcePngPreparationForRequest } from "./sourcePngPreparationHttp";
import { mcpIngressBodyLimit, type McpFailureStage, type McpIngressHandler } from "./mcpIngress";
import { guestAdoptionBodyLimit, guestAdoptionHttpBoundary } from "./guestAdoptionHttp";
import type { GuestAdoptionRuntime } from "./guestAdoptionRuntime";
import { isNormalAccount, type AuthenticatedAccount } from "./authAccountQualification";
import {
  accountProfileBootstrapBoundary,
  type AccountProfileBootstrapPort,
} from "./accountProfileBootstrap";
import { accountProfileBootstrapPath } from "@/data/api/accountProfileContracts";
import { createSelfTripNicknameHttpHandler, isSelfTripNicknamePath, type SelfTripNicknamePort } from "./selfTripNicknameHttp";
import { accountContactEmailPath } from "@/domain/auth/accountContactEmail";
import { accountContactEmailBoundary, isAccountContactEmailPath, type ContactEmailPort } from "./accountContactEmailHttp";
import { privateAccountProfilePath } from "@/data/api/privateAccountProfileContracts";
import {
  isPrivateAccountProfilePath,
  privateAccountProfileBoundary,
  type PrivateAccountProfilePort,
} from "./privateAccountProfile";
import { sourcePdfV4PreparationBoundary } from "./sourcePdfV4PreparationHttp";
import { measureSourcePdfPhase, runSourcePdfTimings } from "./sourcePdfTiming";
import { sourcePdfV2Boundary } from "./sourcePdfV2Http";
import {
  captureRemoteProcessingBoundary,
  type CaptureRemoteProcessingPort,
} from "./captureRemoteProcessingHttp";
import { universalPrepareBoundary } from "./universalPrepareHttp";
import {
  tripPersonCloudCreateBoundary,
  type TripPersonCloudCreatePort,
} from "./tripPersonCloudCreateHttp";
import { tripPersonManagementBoundary } from "./tripPersonManagement";
import { tripMemberClaimBoundary } from "./tripMemberClaimHttp";
import type { MemberClaimAuthorityPort } from "./tripMemberClaimAuthority";
import {
  universalOriginalSourceBoundary,
  createUniversalOriginalSourceConnection,
} from "./universalOriginalSource";
import { createFlightEnrichmentBoundary } from "./flight-enrichment/hostBoundary";
import type { createFlightEnrichmentService } from "./flight-enrichment/service";
import { tripMetadataV2Boundary, type TripMetadataV2Port } from "./tripMetadataV2";
import type { ManagedWriteAdmission } from "./managedWriteAdmission";
import type { PreparedExpenseExecutor, PreparedJourneyCurrencyExecutor, PreparedPaymentRecordExecutor } from "./mcpIssuer/expenseWriter";
import { universalBoundary, type UniversalPort } from "./universalImport";
import { captureCustodyBoundary } from "./captureCustodyHttp";
import type { CaptureMaterialCustody } from "../../src/domain/capture/captureCustody";
import { parseEventJson } from "../../src/domain/trip/eventIntentJson";
import {
  PublicationCatalogError,
  publicationCatalogBody,
  type PublicationAuthResult,
} from "./tripPublicationCatalogRead";
import { createRequestBoundary } from "../../src/data/api/requestBoundary";
import {
  eventCollectionPage,
  parseEventCollectionQuery,
  EventCollectionError,
} from "./tripEventCollection";
import {
  participationIntentCodec,
  participationResultCodec,
} from "./tripPersonParticipationIntent";
import { participationCommandsEnabled } from "../../src/domain/trip/personParticipationCommand";
import {
  participationCapabilities,
  isParticipationLookupForbidden,
  requireParticipationGateway,
  recoverParticipationReceipt,
  type ParticipationGateway,
} from "./tripPersonParticipationRuntime";
import { canonicalCapabilities } from "./tripCanonicalRead";
import {
  flightTextSourceBoundary,
  type FlightTextSourceConnection,
} from "./flightTextSource";
import { coreHttpBoundary, type CoreHttpConnection } from "./tripCoreV2Http";
import { tripMetadataBoundary, type TripMetadataPort } from "./tripMetadata";
import { tripCreateBoundary, type TripCreatePort } from "./tripCreate";
import { tripLifecycleBoundary, type TripLifecyclePort } from "./tripLifecycle";
import { tripItemsBoundary } from "./tripItemsRead";
import { tripMemberProfileDisplayNamesBoundary, tripPeopleBoundary } from "./tripPeopleRead";
import { tripBetaCapabilitiesBoundary, type TripBetaRuntimeAvailability } from "./tripBetaCapabilities";
import { isLedgerBetaReadPath, ledgerBetaReadBoundary } from "./ledgerBetaRead";
import { ledgerOperationReadBoundary, type LedgerOperationQuery } from "./ledgerOperationRead";
import { tripDiscoveryBoundary, type TripDiscoveryPort } from "./tripDiscovery";
import {
  tripDocumentOriginalBoundary,
  type DocumentOriginalReader,
} from "./tripDocumentOriginalHttp";
import {
  canonicalCapabilitiesSchema,
  canonicalEventReadSchema,
  eventOperationReceiptSchema,
  type CanonicalCapabilities,
  type CanonicalEventRead,
  type EventOperationReceipt,
} from "../../src/data/api/tripCanonicalReadContracts";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";

import {
  createExpenseRequestSchema,
  createItineraryItemRequestSchema,
  type CreateExpenseRequest,
  type CreateItineraryItemRequest,
  type CreateSyncResponse,
} from "../../src/data/api/devSyncContracts";
import {
  expenseCommandRequestSchema,
  expenseConflictChainResolutionRequestSchema,
  type ExpenseCommandRequest,
  type ExpenseConflictChainResponse,
  type ExpenseConflictChainResolutionRequest,
  type ExpenseConflictChainResolutionResponse,
  createLedgerCorrectionRequestSchema,
  createLedgerPaymentRecordRequestSchema,
  applyLedgerValuationRequestSchema,
  completeEconomicDateRequestSchema,
  createLedgerExpenseRequestSchema,
  ledgerCorrectionActionRequestSchema,
  lifecycleLedgerExpenseRequestSchema,
  resolveLedgerExpenseConflictRequestSchema,
  type CreateLedgerCorrectionRequest,
  type CreateLedgerExpenseRequest,
  type CreateLedgerPaymentRecordRequest,
  type ApplyLedgerValuationRequest,
  type CompleteEconomicDateRequest,
  type EconomicDateEvidenceResponse,
  type LedgerCorrectionActionRequest,
  type LedgerCorrectionMutationResponse,
  type LifecycleLedgerExpenseRequest,
  type LedgerExpenseMutationResponse,
  type ResolveLedgerExpenseConflictRequest,
  type UpdateLedgerExpenseRequest,
  updateLedgerExpenseRequestSchema,
} from "../../src/data/api/ledgerMutationContracts";
import type {
  LedgerAnalysisResponse,
  LedgerBootstrapResponse,
  LedgerChangesResponse,
  LedgerExpenseListResponse,
  LedgerRateQuoteDto,
  LedgerPaymentRecordDto,
  MyLedgerPeriod,
  MyLedgerResponse,
} from "../../src/data/api/ledgerReadContracts";
import {
  journeyCurrencyCommitRequestSchema,
  journeyCurrencyPreviewRequestSchema,
  type JourneyCurrencyCommit,
  type JourneyCurrencyPreview,
} from "../../src/data/api/ledgerCurrencyContracts";
import {
  createPersonalSettlementCheckpointRequestSchema,
  createPersonalSettlementPaymentRequestSchema,
  correctSettlementPaymentRequestSchema,
  deletePersonalSettlementPaymentRequestSchema,
  publicPersonalPaymentListSchema,
  publicPersonalPaymentReadSchema,
  recordSettlementPaymentRequestSchema,
  settlementAdjustmentFinalizeRequestSchema,
  settlementAdjustmentPreviewRequestSchema,
  settlementCorrectionConfirmRequestSchema,
  settlementCorrectionPreviewRequestSchema,
  settlementPaymentActionRequestSchema,
  settlementFinalizeRequestSchema,
  settlementPreviewRequestSchema,
  updatePersonalSettlementPaymentRequestSchema,
  type CreatePersonalSettlementCheckpointRequest,
  type CreatePersonalSettlementPaymentRequest,
  type CorrectSettlementPaymentRequest,
  type DeletePersonalSettlementPaymentRequest,
  type PersonalSettlementPaymentDto,
  type PersonalSettlementPaymentFxProjectionDto,
  type PersonalSettlementPaymentMutationResponse,
  type PersonalSettlementReviewResponse,
  type RecordSettlementPaymentRequest,
  type SettlementAdjustmentFinalizeRequest,
  type SettlementAdjustmentMutationResponse,
  type SettlementAdjustmentPreviewResponse,
  type SettlementCorrectionConfirmRequest,
  type SettlementCorrectionMutationResponse,
  type SettlementCorrectionPreviewRequest,
  type SettlementCorrectionPreviewResponse,
  type SettlementFinalizeResponse,
  type SettlementPaymentActionRequest,
  type SettlementPaymentMutationResponse,
  type SettlementPreviewResponse,
  type UpdatePersonalSettlementPaymentRequest,
} from "../../src/data/api/ledgerSettlementContracts";
import type {
  ReportingDimension,
  ReportingFilters,
  ReportingScope,
} from "../../src/domain/ledger/reporting";
import {
  completeReceiptRequestSchema,
  createReceiptRequestSchema,
  linkPersonalPaymentAttachmentRequestSchema,
  linkReceiptRequestSchema,
  type CompleteReceiptRequest,
  type CreateReceiptRequest,
  type ReceiptDto,
} from "../../src/data/api/ledgerReceiptContracts";
import {
  ledgerReviewActionRequestSchema,
  ledgerReviewRaiseRequestSchema,
  type LedgerReviewActionDto,
  type LedgerReviewActionRequest,
  type LedgerReviewFindingDto,
  type LedgerReviewRaiseRequest,
} from "../../src/data/api/ledgerReviewContracts";
import {
  ledgerRateLookupRequestSchema,
  type LedgerFxReferenceSnapshotBundle,
  type LedgerRateLookupRequest,
  type LedgerRateLookupResponse,
} from "../../src/data/api/ledgerFxContracts";

import { deriveServerId, type SyncEntityType } from "./serverId";
import type { RateDemandScanResult } from "./rateDemandScanner";

export type AuthenticatedUser = AuthenticatedAccount;

export type StoredCreate = {
  id: string;
  tripId: string;
  createdByUserId: string;
  updatedAt: string;
};

export type DevBackendGateway = {
  discoverTrips?: TripDiscoveryPort["discoverTrips"];
  readImportTripCalendar?(userId: string, tripId: string): Promise<unknown>;
  validatePublicationAccessToken?(
    token: string,
    signal: AbortSignal,
  ): Promise<PublicationAuthResult>;
  readPublicationImportCatalogs?(
    actor: string,
    trip: string,
    signal: AbortSignal,
    version?: 1 | 2,
  ): Promise<string>;

  observeCanonicalEventCollection?(userId: string, tripId: string): Promise<unknown>;
  readCanonicalCapabilities?(
    userId: string,
    tripId: string,
  ): Promise<CanonicalCapabilities>;
  readCanonicalEvent?(
    userId: string,
    tripId: string,
    eventId: string,
    readVersion: string | null,
  ): Promise<CanonicalEventRead | null>;
  readEventOperationReceipt?(
    userId: string,
    tripId: string,
    operationKey: string,
  ): Promise<EventOperationReceipt | null>;
  validateAccessToken(token: string, options?: { includeGoogleContact: true }): Promise<AuthenticatedUser | null>;
  canReadTrip(userId: string, tripId: string): Promise<boolean>;
  canWriteTrip(userId: string, tripId: string): Promise<boolean>;
  canFinalizeSettlement(userId: string, tripId: string): Promise<boolean>;
  bootstrapLedger(userId: string, tripId: string): Promise<LedgerBootstrapResponse>;
  readLedgerCapabilityFacts?(userId: string, tripId: string): Promise<{
    actorAccountId: string;
    tripId: string;
    capabilities: LedgerBootstrapResponse["actor"]["capabilities"];
    hasFinalizedSettlement: boolean;
  }>;
  readPersonalPaymentAudit?(userId: string, tripId: string, recordId: string): Promise<unknown>;
  readLedgerOperation?(
    userId: string, tripId: string, operationId: string, query: LedgerOperationQuery,
  ): Promise<unknown>;
  pullLedgerChanges(
    userId: string,
    tripId: string,
    cursor: string | null,
  ): Promise<LedgerChangesResponse>;
  readLedgerExpenses(
    userId: string,
    tripId: string,
    filters: ReportingFilters,
    limit: number,
    offset: number,
  ): Promise<LedgerExpenseListResponse>;
  readLedgerAnalysis(
    userId: string,
    tripId: string,
    filters: ReportingFilters,
    scope: ReportingScope,
    dimension: ReportingDimension,
  ): Promise<LedgerAnalysisResponse>;
  readMyLedger(
    userId: string,
    period: MyLedgerPeriod,
    from: string | null,
    to: string | null,
    signal?: AbortSignal,
  ): Promise<MyLedgerResponse>;
  readLedgerRateQuotes(
    userId: string,
    tripId: string,
    quoteCurrency: string | null,
    baseCurrency: string | null,
  ): Promise<LedgerRateQuoteDto[]>;
  readReferenceRateSnapshots(userId: string): Promise<LedgerFxReferenceSnapshotBundle>;
  lookupLedgerRate(
    userId: string,
    tripId: string,
    input: LedgerRateLookupRequest,
  ): Promise<LedgerRateLookupResponse>;
  previewJourneyCurrency(
    userId: string,
    tripId: string,
    proposedCurrency: string,
  ): Promise<JourneyCurrencyPreview>;
  previewJourneyCurrencyReadonly?(
    userId: string, tripId: string, proposedCurrency: string,
  ): Promise<JourneyCurrencyPreview>;
  commitJourneyCurrency(
    userId: string,
    tripId: string,
    idempotencyKey: string,
    input: {
      proposedCurrency: string;
      baseSettingsRevision: number;
      previewDigest: string;
    },
  ): Promise<JourneyCurrencyCommit>;
  executeCandidateJourneyCurrency?(
    ...args: [...Parameters<PreparedJourneyCurrencyExecutor>, PreparedJourneyCurrencyExecutor]
  ): Promise<JourneyCurrencyCommit>;
  acquirePendingRateQuotes?(): Promise<RateDemandScanResult>;
  resolveSettlementFx?(
    userId: string,
    tripId: string,
    forceRetry: boolean,
  ): Promise<{
    claimed: number;
    accepted: number;
    unavailableExpenseIds: string[];
    pendingPublicationExpenseIds: string[];
  }>;
  readLedgerReview(
    userId: string,
    tripId: string,
  ): Promise<{
    findings: LedgerReviewFindingDto[];
    actions: LedgerReviewActionDto[];
  }>;
  refreshLedgerReview(
    userId: string,
    tripId: string,
    mode?: "CURRENCY_FOLLOWUP",
  ): Promise<{
    findings: LedgerReviewFindingDto[];
    actions: LedgerReviewActionDto[];
  }>;
  actOnLedgerReviewFinding(
    userId: string,
    tripId: string,
    findingId: string,
    idempotencyKey: string,
    input: LedgerReviewActionRequest,
  ): Promise<{
    finding: LedgerReviewFindingDto;
    action: LedgerReviewActionDto;
    idempotentReplay: boolean;
  }>;
  raiseLedgerReviewFinding(
    userId: string,
    tripId: string,
    idempotencyKey: string,
    input: LedgerReviewRaiseRequest,
  ): Promise<{
    finding: LedgerReviewFindingDto;
    idempotentReplay: boolean;
  }>;
  readPersonalSettlementReview(
    userId: string,
    tripId: string,
  ): Promise<PersonalSettlementReviewResponse>;
  createPersonalSettlementCheckpoint(
    userId: string,
    tripId: string,
    idempotencyKey: string,
    input: CreatePersonalSettlementCheckpointRequest,
  ): Promise<PersonalSettlementReviewResponse & { idempotentReplay: boolean }>;
  previewLedgerSettlement(
    userId: string,
    tripId: string,
    throughTimestamp: string,
  ): Promise<SettlementPreviewResponse>;
  finalizeLedgerSettlement(
    userId: string,
    tripId: string,
    idempotencyKey: string,
    input: { throughTimestamp: string; inputDigest: string },
  ): Promise<SettlementFinalizeResponse>;
  previewSettlementAdjustment(
    userId: string,
    tripId: string,
    rootSettlementId: string,
    throughTimestamp?: string,
  ): Promise<SettlementAdjustmentPreviewResponse>;
  finalizeSettlementAdjustment(
    userId: string,
    tripId: string,
    rootSettlementId: string,
    idempotencyKey: string,
    input: SettlementAdjustmentFinalizeRequest,
  ): Promise<SettlementAdjustmentMutationResponse>;
  previewSettlementCorrection(
    userId: string,
    tripId: string,
    rootSettlementId: string,
    input: SettlementCorrectionPreviewRequest,
  ): Promise<SettlementCorrectionPreviewResponse>;
  finalizeSettlementCorrection(
    userId: string,
    tripId: string,
    rootSettlementId: string,
    idempotencyKey: string,
    input: SettlementCorrectionConfirmRequest,
  ): Promise<SettlementCorrectionMutationResponse>;
  recordSettlementPayment(
    userId: string,
    tripId: string,
    transferId: string,
    idempotencyKey: string,
    input: RecordSettlementPaymentRequest,
  ): Promise<SettlementPaymentMutationResponse>;
  actOnSettlementPayment(
    userId: string,
    tripId: string,
    paymentId: string,
    action: "confirm" | "reject" | "dispute",
    idempotencyKey: string,
    input: SettlementPaymentActionRequest,
  ): Promise<SettlementPaymentMutationResponse>;
  correctSettlementPayment(
    userId: string,
    tripId: string,
    paymentId: string,
    idempotencyKey: string,
    input: CorrectSettlementPaymentRequest,
  ): Promise<SettlementPaymentMutationResponse>;
  readPersonalSettlementPayments(
    userId: string,
    tripId: string,
  ): Promise<PersonalSettlementPaymentDto[]>;
  readPersonalPaymentFxProjections?(
    userId: string,
    tripId: string,
  ): Promise<PersonalSettlementPaymentFxProjectionDto[]>;
  pullPersonalSettlementPaymentChanges(
    userId: string,
    tripId: string,
    cursor: string | null,
  ): Promise<LedgerChangesResponse>;
  createPersonalSettlementPayment(
    userId: string,
    tripId: string,
    operationId: string,
    input: CreatePersonalSettlementPaymentRequest,
  ): Promise<PersonalSettlementPaymentMutationResponse>;
  updatePersonalSettlementPayment(
    userId: string,
    tripId: string,
    paymentId: string,
    operationId: string,
    input: UpdatePersonalSettlementPaymentRequest,
  ): Promise<PersonalSettlementPaymentMutationResponse>;
  deletePersonalSettlementPayment(
    userId: string,
    tripId: string,
    paymentId: string,
    operationId: string,
    input: DeletePersonalSettlementPaymentRequest,
  ): Promise<PersonalSettlementPaymentMutationResponse>;
  executeExpenseCommand(
    userId: string,
    tripId: string,
    expenseId: string,
    key: string,
    input: ExpenseCommandRequest,
  ): Promise<LedgerExpenseMutationResponse>;
  executeCandidateExpenseCommand?(
    userId: string,
    tripId: string,
    expenseId: string,
    key: string,
    input: ExpenseCommandRequest,
    execute: PreparedExpenseExecutor,
  ): Promise<LedgerExpenseMutationResponse>;
  readExpenseConflictChain(
    userId: string,
    tripId: string,
    expenseId: string,
  ): Promise<ExpenseConflictChainResponse>;
  resolveExpenseConflictChain(
    userId: string,
    tripId: string,
    expenseId: string,
    key: string,
    input: ExpenseConflictChainResolutionRequest,
  ): Promise<ExpenseConflictChainResolutionResponse>;
  executeCandidateExpenseResolution?(
    userId: string,
    tripId: string,
    expenseId: string,
    key: string,
    input: ExpenseConflictChainResolutionRequest,
    execute: PreparedExpenseExecutor,
  ): Promise<ExpenseConflictChainResolutionResponse>;
  createLedgerExpense(
    userId: string,
    tripId: string,
    idempotencyKey: string,
    input: CreateLedgerExpenseRequest,
  ): Promise<LedgerExpenseMutationResponse>;
  updateLedgerExpense(
    userId: string,
    tripId: string,
    expenseId: string,
    idempotencyKey: string,
    input: UpdateLedgerExpenseRequest,
  ): Promise<LedgerExpenseMutationResponse>;
  completeLedgerEconomicDate(
    userId: string,
    tripId: string,
    expenseId: string,
    idempotencyKey: string,
    input: CompleteEconomicDateRequest,
  ): Promise<LedgerExpenseMutationResponse>;
  inspectLedgerEconomicDate(
    userId: string,
    tripId: string,
    expenseId: string,
  ): Promise<EconomicDateEvidenceResponse>;
  deleteLedgerExpense(
    userId: string,
    tripId: string,
    expenseId: string,
    idempotencyKey: string,
    input: LifecycleLedgerExpenseRequest,
  ): Promise<LedgerExpenseMutationResponse>;
  restoreLedgerExpense(
    userId: string,
    tripId: string,
    expenseId: string,
    idempotencyKey: string,
    input: LifecycleLedgerExpenseRequest,
  ): Promise<LedgerExpenseMutationResponse>;
  resolveLedgerExpenseConflict(
    userId: string,
    tripId: string,
    expenseId: string,
    idempotencyKey: string,
    input: ResolveLedgerExpenseConflictRequest,
  ): Promise<LedgerExpenseMutationResponse>;
  createLedgerCorrection(
    userId: string,
    tripId: string,
    expenseId: string,
    idempotencyKey: string,
    input: CreateLedgerCorrectionRequest,
  ): Promise<LedgerCorrectionMutationResponse>;
  actOnLedgerCorrection(
    userId: string,
    tripId: string,
    correctionId: string,
    action: "accept" | "reject" | "withdraw",
    idempotencyKey: string,
    input: LedgerCorrectionActionRequest,
  ): Promise<LedgerCorrectionMutationResponse>;
  addLedgerPaymentRecord(
    userId: string,
    tripId: string,
    expenseId: string,
    idempotencyKey: string,
    input: CreateLedgerPaymentRecordRequest,
  ): Promise<{
    entity: LedgerPaymentRecordDto;
    serverId: string;
    revision: 1;
    updatedAt: string;
    idempotentReplay: boolean;
  }>;
  executeCandidatePaymentRecord?(
    userId: string,
    tripId: string,
    expenseId: string,
    idempotencyKey: string,
    input: CreateLedgerPaymentRecordRequest,
    execute: PreparedPaymentRecordExecutor,
  ): ReturnType<DevBackendGateway["addLedgerPaymentRecord"]>;
  applyLedgerValuation(
    userId: string,
    tripId: string,
    expenseId: string,
    idempotencyKey: string,
    input: ApplyLedgerValuationRequest,
  ): Promise<LedgerExpenseMutationResponse>;
  createFinalizedSettlementGuardFixture(
    userId: string,
    tripId: string,
    expenseId: string,
  ): Promise<{ ok: true }>;
  createReceipt(
    userId: string,
    tripId: string,
    receiptId: string,
    input: CreateReceiptRequest,
  ): Promise<{ entity: ReceiptDto; idempotentReplay: boolean }>;
  uploadReceiptContent(
    userId: string,
    tripId: string,
    receiptId: string,
    bytes: Uint8Array,
    mimeType: string,
  ): Promise<{ entity: ReceiptDto; idempotentReplay: boolean }>;
  downloadReceiptContent(
    userId: string,
    tripId: string,
    receiptId: string,
  ): Promise<{ bytes: Uint8Array; mimeType: string }>;
  statReceiptContent(
    userId: string,
    tripId: string,
    receiptId: string,
  ): Promise<{ sizeBytes: number; sha256: string; mimeType: string; objectPath: string }>;
  completeReceipt(
    userId: string,
    tripId: string,
    receiptId: string,
    key: string,
    input: CompleteReceiptRequest,
  ): Promise<{ entity: ReceiptDto; idempotentReplay: boolean }>;
  linkReceipt(
    userId: string,
    tripId: string,
    receiptId: string,
    key: string,
    expenseId: string,
  ): Promise<{ entity: ReceiptDto; idempotentReplay: boolean }>;
  deleteExpenseReceipt(
    userId: string,
    tripId: string,
    receiptId: string,
  ): Promise<{ entity: ReceiptDto; idempotentReplay: boolean }>;
  listPersonalPaymentAttachments(
    userId: string,
    tripId: string,
    paymentId: string,
  ): Promise<ReceiptDto[]>;
  linkPersonalPaymentAttachment(
    userId: string,
    tripId: string,
    paymentId: string,
    receiptId: string,
    key: string,
  ): Promise<{ entity: ReceiptDto; idempotentReplay: boolean }>;
  unlinkPersonalPaymentAttachment(
    userId: string,
    tripId: string,
    paymentId: string,
    receiptId: string,
    key: string,
  ): Promise<{ entity: ReceiptDto; idempotentReplay: boolean }>;
  ocrReceipt(
    userId: string,
    tripId: string,
    receiptId: string,
    key: string,
  ): Promise<{ entity: ReceiptDto; idempotentReplay: boolean }>;
  findExpense(id: string): Promise<StoredCreate | null>;
  createExpense(
    id: string,
    tripId: string,
    userId: string,
    input: CreateExpenseRequest,
  ): Promise<StoredCreate>;
  findItineraryItem(id: string): Promise<StoredCreate | null>;
  createItineraryItem(
    id: string,
    tripId: string,
    userId: string,
    input: CreateItineraryItemRequest,
  ): Promise<StoredCreate>;
};

export type SafeLogEvent = {
  requestId: string;
  route: string;
  method?: string;
  mcpFailureStage?: McpFailureStage;
  generalInvite?: GeneralInviteLog;
  claimResolution?: ClaimResolutionLog;
  status: number;
  durationMs: number;
  singleFlightLeader?: boolean;
  singleFlightJoinCount?: number;
  singleFlightCancelCount?: number;
  requestCancelled?: boolean;
  inFlightKeyCount?: number;
};

export type BackendDependencies = {
  publicMcpLedgerProjection?: boolean;
  managedWriteAdmissionVersion?: 1 | 2;
  /** Optional Auth-owned adapter passed only to the Managed MCP mount. */
  managedNativeConsent?: unknown;
  managedMcpApprovalConnection?: import("./tripCoreV2PgStorage").CorePgConnection;
  managedTripLifecycleForGrant?: (
    grant: Parameters<typeof import("./mcpL3LifecycleAdmission").createMcpL3LifecyclePort>[1],
  ) => TripLifecyclePort;
  managedWriteAdmission?: ManagedWriteAdmission;
  sourcePngPreparationForRequest?: SourcePngPreparationForRequest;
  mcpHttp?: McpIngressHandler;
  sourcePdfV2Port?: Parameters<typeof sourcePdfV2Boundary>[3];
  sourcePdfV2ForRequest?: (
    request: Request,
    actorId: string,
  ) => ReturnType<NonNullable<Parameters<typeof sourcePdfV2Boundary>[4]>>;
  sourcePdfV4PreparationPort?: Parameters<typeof sourcePdfV4PreparationBoundary>[3];
  sourcePdfV4PreparationForRequest?: (
    request: Request,
    actorId: string,
    verifiedAdvance?: import("./sourcePdfV4PreparationHttp").VerifiedPdfAdvance,
  ) => ReturnType<NonNullable<Parameters<typeof sourcePdfV4PreparationBoundary>[4]>>;
  captureRemoteProcessing?: CaptureRemoteProcessingPort;
  tripPersonCloudCreatePort?: TripPersonCloudCreatePort;
  memberClaimPort?: MemberClaimAuthorityPort;
  claimResolutionPort?: ClaimResolutionAuthority;
  claimOriginPort?: ClaimOriginAuthority;
  generalInvitePort?: GeneralInviteAuthority;
  targetedMemberLinkPort?: TargetedMemberLinkAuthority;
  tripInvitationPreviewReader?: TripInvitationPreviewReader;
  directedInviteReadPort?: DirectedInviteReadPort;
  universalImportPort?: UniversalPort;
  universalV3Intake?: UniversalV3Intake;
  universalV3Execution?: UniversalV3Execution;
  universalRuntimeForRequest?(
    request: Request,
    actorId: string,
    requestId?: string,
    normalActor?: boolean,
  ): Promise<{
    universalImportPort?: UniversalPort;
    universalOriginalSourcePort?: ReturnType<
      typeof createUniversalOriginalSourceConnection
    >;
    prepare?(tripId: string, input: unknown): Promise<unknown>;
  }>;
  universalOriginalSourcePort?: ReturnType<
    typeof createUniversalOriginalSourceConnection
  >;
  aiFormProvider?: AiFormProvider;
  flightEnrichmentService?: ReturnType<typeof createFlightEnrichmentService>;
  flightEnrichmentEnabled?: boolean;
  flightEnrichmentAvailable?: Parameters<typeof createFlightEnrichmentBoundary>[0]["available"];
  captureMaterialCustody?: CaptureMaterialCustody;
  accountProfileBootstrapPort?: AccountProfileBootstrapPort;
  privateAccountProfilePort?: PrivateAccountProfilePort;
  accountContactEmailPort?: ContactEmailPort;
  accountDeletionPort?: ReturnType<typeof createAccountDeletionPort>;
  selfTripNicknamePort?: SelfTripNicknamePort;
  tripCreatePort?: TripCreatePort;
  tripMetadataPort?: TripMetadataPort;
  tripMetadataV2Port?: TripMetadataV2Port;
  tripBetaRuntimeAvailability?: TripBetaRuntimeAvailability;
  tripLifecyclePort?: TripLifecyclePort;
  documentOriginalReader?: DocumentOriginalReader;
  documentUploads?: NativeUploadPort;
  privateAttachmentCandidate?: import("../../mcp/managedAttachmentConsent").ManagedFiles;
  coreConnection?: CoreHttpConnection;
  guestAdoptionRuntime?: GuestAdoptionRuntime;
  flightTextSourceConnection?: FlightTextSourceConnection;
  participationGateway?: ParticipationGateway;
  gateway: DevBackendGateway;
  log?: (event: SafeLogEvent) => void;
  now?: () => number;
};

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export class BackendError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

const idempotencyKeyPattern = /^[A-Za-z0-9._:-]{1,200}$/;
const routePattern = /^\/v1\/trips\/([^/]+)\/(expenses|itinerary-items)$/;
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function redactLogRoute(pathname: string) {
  return pathname
    .split("/")
    .map((part) => (uuidPattern.test(part) ? ":id" : part))
    .join("/");
}

function json(status: number, body: unknown) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export function getBearerToken(request: Request) {
  const header = request.headers.get("authorization");
  const match = header?.match(/^Bearer ([^\s]+)$/);
  if (!match) throw new HttpError(401, "AUTH_REQUIRED", "Authentication is required.");
  return match[1];
}

function getIdempotencyKey(request: Request) {
  const value = request.headers.get("idempotency-key") ?? "";
  if (!idempotencyKeyPattern.test(value)) {
    throw new HttpError(
      400,
      "INVALID_IDEMPOTENCY_KEY",
      "A valid Idempotency-Key header is required.",
    );
  }
  return value;
}

function getPersonalPaymentOperationId(request: Request) {
  const value = getIdempotencyKey(request);
  if (!uuidPattern.test(value)) {
    throw new HttpError(
      400,
      "INVALID_IDEMPOTENCY_KEY",
      "Personal Payment operations require a UUID Idempotency-Key.",
    );
  }
  return value;
}

async function parseBody(request: Request) {
  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (contentLength > 32_768) {
    throw new HttpError(413, "PAYLOAD_TOO_LARGE", "The request body is too large.");
  }

  const text = await request.text();
  if (text.length > 32_768) {
    throw new HttpError(413, "PAYLOAD_TOO_LARGE", "The request body is too large.");
  }

  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new HttpError(400, "INVALID_JSON", "The request body must be valid JSON.");
  }
}

async function admitManagedLedgerWrite(
  admit: ManagedWriteAdmission | undefined,
  actor: string,
  tripId: string,
  operationId: string,
  body: unknown,
) {
  if (admit && !(await admit(actor, { tripId, operationId }, body)))
    throw new HttpError(401, "MCP_WRITE_ADMISSION_DENIED", "The grant is no longer current.");
}

async function mutateJourneyCurrency(
  request: Request,
  gateway: DevBackendGateway,
  admit?: ManagedWriteAdmission,
) {
  const match = new URL(request.url).pathname.match(
    /^\/v2\/trips\/([^/]+)\/ledger\/journey-currency\/(preview|preview-readonly|commit)$/,
  );
  if (!match) throw new HttpError(404, "NOT_FOUND", "The endpoint does not exist.");
  const [, tripId, action] = match;
  assertTripId(tripId);
  const user = action === "preview-readonly"
    ? await authenticateNormalAccount(request, gateway)
    : await authenticate(request, gateway);
  if (!(await gateway.canFinalizeSettlement(user.id, tripId)))
    throw new HttpError(403, "TRIP_WRITE_FORBIDDEN", "Journey owner access is required.");
  const body = await parseBody(request);
  if (action === "preview-readonly") {
    const parsed = journeyCurrencyPreviewRequestSchema.strict().safeParse(body);
    if (new URL(request.url).search || !parsed.success)
      throw new HttpError(400, "INVALID_PAYLOAD", "The request payload is invalid.");
    if (!gateway.previewJourneyCurrencyReadonly)
      throw new HttpError(503, "CAPABILITY_UNAVAILABLE", "The reader is unavailable.");
    return json(200, await gateway.previewJourneyCurrencyReadonly(
      user.id, tripId, parsed.data.proposedCurrency,
    ));
  }
  if (action === "preview") {
    const parsed = journeyCurrencyPreviewRequestSchema.safeParse(body);
    if (!parsed.success)
      throw new HttpError(400, "INVALID_PAYLOAD", "The request payload is invalid.");
    return json(
      200,
      await gateway.previewJourneyCurrency(user.id, tripId, parsed.data.proposedCurrency),
    );
  }
  const parsed = journeyCurrencyCommitRequestSchema.safeParse(body);
  if (!parsed.success)
    throw new HttpError(400, "INVALID_PAYLOAD", "The request payload is invalid.");
  const key = getIdempotencyKey(request);
  await admitManagedLedgerWrite(admit, user.id, tripId, key, body);
  return json(
    200,
    await gateway.commitJourneyCurrency(
      user.id,
      tripId,
      key,
      parsed.data,
    ),
  );
}

async function lookupLedgerRate(request: Request, gateway: DevBackendGateway) {
  const match = new URL(request.url).pathname.match(
    /^\/v2\/trips\/([^/]+)\/ledger\/rate-lookup$/,
  );
  if (!match) throw new HttpError(404, "NOT_FOUND", "The endpoint does not exist.");
  const tripId = match[1];
  const user = await authorizeRead(request, gateway, tripId);
  const input = ledgerRateLookupRequestSchema.safeParse(await parseBody(request));
  if (!input.success)
    throw new HttpError(400, "INVALID_PAYLOAD", "The request payload is invalid.");
  return json(200, await gateway.lookupLedgerRate(user.id, tripId, input.data));
}

async function mutateReceipt(request: Request, gateway: DevBackendGateway) {
  const match = new URL(request.url).pathname.match(
    /^\/v2\/trips\/([^/]+)\/receipts(?:\/([^/]+)(?:\/(content|upload-complete|links|ocr))?)?$/,
  );
  if (!match) throw new HttpError(404, "NOT_FOUND", "The endpoint does not exist.");
  const [, tripId, receiptId, action] = match;
  assertTripId(tripId);
  const user = await authenticate(request, gateway);
  if (!(await gateway.canWriteTrip(user.id, tripId)))
    throw new HttpError(403, "TRIP_WRITE_FORBIDDEN", "Trip write access is required.");
  if (!receiptId) {
    const parsed = createReceiptRequestSchema.safeParse(await parseBody(request));
    if (!parsed.success)
      throw new HttpError(400, "INVALID_PAYLOAD", "The request payload is invalid.");
    const response = await gateway.createReceipt(
      user.id,
      tripId,
      deriveServerId(user.id, "receipt", getIdempotencyKey(request)),
      parsed.data,
    );
    return json(response.idempotentReplay ? 200 : 201, response);
  }
  if (!uuidPattern.test(receiptId))
    throw new HttpError(400, "INVALID_RECEIPT_ID", "The receipt id is invalid.");
  if (!action && request.method === "DELETE")
    return json(200, await gateway.deleteExpenseReceipt(user.id, tripId, receiptId));
  if (action === "content" && request.method === "PUT") {
    const length = Number(request.headers.get("content-length") ?? "0");
    if (length > 15 * 1024 * 1024)
      throw new HttpError(413, "PAYLOAD_TOO_LARGE", "The receipt is too large.");
    return json(
      200,
      await gateway.uploadReceiptContent(
        user.id,
        tripId,
        receiptId,
        new Uint8Array(await request.arrayBuffer()),
        request.headers.get("content-type") ?? "application/octet-stream",
      ),
    );
  }
  const key = getIdempotencyKey(request);
  if (action === "upload-complete") {
    const parsed = completeReceiptRequestSchema.safeParse(await parseBody(request));
    if (!parsed.success)
      throw new HttpError(400, "INVALID_PAYLOAD", "The request payload is invalid.");
    return json(
      200,
      await gateway.completeReceipt(user.id, tripId, receiptId, key, parsed.data),
    );
  }
  if (action === "links") {
    const parsed = linkReceiptRequestSchema.safeParse(await parseBody(request));
    if (!parsed.success)
      throw new HttpError(400, "INVALID_PAYLOAD", "The request payload is invalid.");
    return json(
      200,
      await gateway.linkReceipt(user.id, tripId, receiptId, key, parsed.data.expenseId),
    );
  }
  if (action === "ocr")
    return json(200, await gateway.ocrReceipt(user.id, tripId, receiptId, key));
  throw new HttpError(404, "NOT_FOUND", "The endpoint does not exist.");
}

async function readReceiptContent(request: Request, gateway: DevBackendGateway) {
  const match = new URL(request.url).pathname.match(
    /^\/v2\/trips\/([^/]+)\/receipts\/([^/]+)\/content$/,
  );
  if (!match) throw new HttpError(404, "NOT_FOUND", "The endpoint does not exist.");
  const [, tripId, receiptId] = match;
  assertTripId(tripId);
  const user = await authenticate(request, gateway);
  if (!uuidPattern.test(receiptId))
    throw new HttpError(400, "INVALID_RECEIPT_ID", "The receipt id is invalid.");
  if (request.method === "HEAD") {
    const stat = await gateway.statReceiptContent(user.id, tripId, receiptId);
    return new Response(null, {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
        "Content-Type": stat.mimeType,
        "Content-Length": String(stat.sizeBytes),
        "X-OTR-SHA-256": stat.sha256,
        "X-OTR-Object-Key": stat.objectPath,
      },
    });
  }
  const content = await gateway.downloadReceiptContent(user.id, tripId, receiptId);
  return new Response(content.bytes as BodyInit, {
    status: 200,
    headers: { "Cache-Control": "no-store", "Content-Type": content.mimeType },
  });
}

async function mutateLedgerReview(request: Request, gateway: DevBackendGateway) {
  requireReviewProtocol(request);
  const pathname = new URL(request.url).pathname;
  const refresh = pathname.match(/^\/v2\/trips\/([^/]+)\/ledger\/review\/refresh$/);
  if (refresh) {
    const user = await authorizeRead(request, gateway, refresh[1]);
    return json(200, {
      ...(await gateway.refreshLedgerReview(user.id, refresh[1])),
      reviewProtocol: 2,
    });
  }
  const raise = pathname.match(/^\/v2\/trips\/([^/]+)\/review-findings$/);
  if (raise) {
    const user = await authorizeRead(request, gateway, raise[1]);
    const parsed = ledgerReviewRaiseRequestSchema.safeParse(await parseBody(request));
    if (!parsed.success)
      throw new HttpError(400, "INVALID_PAYLOAD", "The request payload is invalid.");
    const response = await gateway.raiseLedgerReviewFinding(
      user.id,
      raise[1],
      getIdempotencyKey(request),
      parsed.data,
    );
    return json(response.idempotentReplay ? 200 : 201, {
      ...response,
      reviewProtocol: 2,
    });
  }
  const match = pathname.match(
    /^\/v2\/trips\/([^/]+)\/review-findings\/([^/]+)\/actions$/,
  );
  if (!match) throw new HttpError(404, "NOT_FOUND", "The endpoint does not exist.");
  const [, tripId, findingId] = match;
  assertTripId(tripId);
  if (!uuidPattern.test(findingId))
    throw new HttpError(400, "INVALID_FINDING_ID", "The finding id is invalid.");
  const user = await authenticate(request, gateway);
  if (!(await gateway.canReadTrip(user.id, tripId)))
    throw new HttpError(403, "TRIP_READ_FORBIDDEN", "Trip read access is required.");
  const parsed = ledgerReviewActionRequestSchema.safeParse(await parseBody(request));
  if (!parsed.success)
    throw new HttpError(400, "INVALID_PAYLOAD", "The request payload is invalid.");
  return json(200, {
    ...(await gateway.actOnLedgerReviewFinding(
      user.id,
      tripId,
      findingId,
      getIdempotencyKey(request),
      parsed.data,
    )),
    reviewProtocol: 2,
  });
}

async function personalSettlementReview(
  request: Request,
  gateway: DevBackendGateway,
  publicMcpLedgerProjection = false,
) {
  const match = new URL(request.url).pathname.match(
    /^\/v2\/trips\/([^/]+)\/settlement-review$/,
  );
  if (!match) throw new HttpError(404, "NOT_FOUND", "The endpoint does not exist.");
  const tripId = match[1];
  const user = await authorizeRead(request, gateway, tripId);
  if (request.method === "GET") {
    const review = await gateway.readPersonalSettlementReview(user.id, tripId);
    return json(200, publicMcpLedgerProjection ? projectPublicMcpPersonalSettlementReview(review) : review);
  }
  const parsed = createPersonalSettlementCheckpointRequestSchema.safeParse(
    await parseBody(request),
  );
  if (!parsed.success)
    throw new HttpError(400, "INVALID_PAYLOAD", "The request payload is invalid.");
  const result = await gateway.createPersonalSettlementCheckpoint(
    user.id,
    tripId,
    getIdempotencyKey(request),
    parsed.data,
  );
  return json(result.idempotentReplay ? 200 : 201, result);
}

function assertOriginalCreate(stored: StoredCreate, tripId: string, userId: string) {
  if (stored.tripId !== tripId || stored.createdByUserId !== userId) {
    throw new HttpError(409, "IDEMPOTENCY_CONFLICT", "The idempotency key conflicts.");
  }
}

function createResponse(stored: StoredCreate, idempotentReplay: boolean) {
  return {
    serverId: stored.id,
    version: 1,
    updatedAt: stored.updatedAt,
    idempotentReplay,
  } satisfies CreateSyncResponse;
}

async function readPublicationBoundary(request: Request, gateway: DevBackendGateway) {
  const url = new URL(request.url);
  const match = url.pathname.match(/^\/v2\/trips\/([^/]*)\/source-import-catalogs$/);
  if (request.method !== "GET")
    throw new HttpError(405, "METHOD_NOT_ALLOWED", "GET is required.");
  if (
    !match ||
    !/^[0-9a-f-]{36}$/.test(match[1]) ||
    !z.uuid().safeParse(match[1]).success
  )
    throw new HttpError(400, "INVALID_TRIP_ID", "The Trip id is invalid.");
  if (
    url.search ||
    request.body !== null ||
    (request.headers.get("content-length") ?? "0") !== "0" ||
    request.headers.has("transfer-encoding")
  )
    throw new HttpError(
      400,
      "INVALID_PUBLICATION_READ",
      "A body and query are not supported.",
    );
  const requestedCatalogVersion = request.headers.get(
    "X-OTR-Publication-Catalog-Version",
  );
  if (requestedCatalogVersion !== "1" && requestedCatalogVersion !== "2")
    throw new HttpError(
      426,
      "UNSUPPORTED_PUBLICATION_CATALOG_VERSION",
      "Catalog version1 or version2 is required.",
    );
  const token = getBearerToken(request);
  if (!gateway.validatePublicationAccessToken || !gateway.readPublicationImportCatalogs)
    throw new PublicationCatalogError(
      503,
      "PUBLICATION_MEMBERSHIP_TRANSPORT_UNAVAILABLE",
    );
  const boundary = createRequestBoundary(15000, request.signal);
  async function phase<T>(work: (signal: AbortSignal) => Promise<T>) {
    const phaseBoundary = createRequestBoundary(5000, boundary.signal);
    try {
      return await boundary.run(() =>
        phaseBoundary.run(() => work(phaseBoundary.signal)),
      );
    } finally {
      phaseBoundary.close();
    }
  }
  try {
    const auth = await phase((signal) =>
      gateway.validatePublicationAccessToken!(token, signal),
    );
    if (auth.disposition === "REJECTED")
      throw new HttpError(401, "INVALID_SESSION", "The session is invalid.");
    if (auth.disposition !== "VERIFIED" || !z.uuid().safeParse(auth.user.id).success)
      throw new PublicationCatalogError(503, "PUBLICATION_AUTH_UNAVAILABLE");
    if (!(await phase(() => gateway.canReadTrip(auth.user.id, match[1]))))
      throw new HttpError(403, "TRIP_READ_FORBIDDEN", "Trip read access is required.");
    const body = await phase((signal) =>
      requestedCatalogVersion === "2"
        ? gateway.readPublicationImportCatalogs!(auth.user.id, match[1], signal, 2)
        : gateway.readPublicationImportCatalogs!(auth.user.id, match[1], signal),
    );
    // The gateway returns canonical bounded text, never arbitrary HTTP error details.
    if (Buffer.byteLength(body, "utf8") > 4194304)
      throw new PublicationCatalogError(503, "IMPORT_READ_RESOURCE_LIMIT");
    let original;
    try {
      original = parseEventJson(body, 4194304);
    } catch {
      throw new PublicationCatalogError(503, "PUBLICATION_MEMBERSHIP_INTEGRITY");
    }
    const checked = publicationCatalogBody(
      original,
      auth.user.id,
      match[1],
      requestedCatalogVersion === "2" ? 2 : 1,
    );
    boundary.assertCurrent();
    return new Response(checked, {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "private, no-store",
        Vary: "Authorization",
      },
    });
  } finally {
    boundary.close();
  }
}

export async function authenticate(
  request: Request,
  gateway: DevBackendGateway,
  options?: { includeGoogleContact: true },
) {
  const token = getBearerToken(request);
  const user = await (options ? gateway.validateAccessToken(token, options) : gateway.validateAccessToken(token));
  if (!user) throw new HttpError(401, "INVALID_SESSION", "The session is invalid.");
  return user;
}

export async function authenticateNormalAccount(
  request: Request,
  gateway: DevBackendGateway,
  options?: { includeGoogleContact: true },
) {
  const user = await authenticate(request, gateway, options);
  if (!isNormalAccount(user))
    throw new HttpError(
      403,
      "NORMAL_ACCOUNT_REQUIRED",
      "A registered account is required.",
    );
  return user;
}

async function retainedPngBoundary(
  request: Request,
  url: URL,
  gateway: DevBackendGateway,
  read: CoreHttpConnection["readRetainedPng"],
  requestId: string,
) {
  const headers = { "Cache-Control": "private, no-store", Vary: "Authorization" };
  const denied = (status: number) => new Response(null, { status, headers });
  const ids = /^\/v2\/import-batches\/([^/]+)\/interpretations\/([^/]+)$/.exec(url.pathname);
  const tripId = url.searchParams.get("tripId");
  if (request.method !== "GET") return denied(405);
  if (
    !ids || !uuidPattern.test(ids[1]) || !uuidPattern.test(ids[2]) ||
    !tripId || !uuidPattern.test(tripId) ||
    url.searchParams.size !== 2 || url.searchParams.get("retainedOriginal") !== "1" ||
    request.body || request.headers.has("Range") || request.headers.has("Content-Encoding") ||
    request.headers.has("Transfer-Encoding") ||
    ![null, "0"].includes(request.headers.get("Content-Length"))
  )
    return denied(400);
  try {
    const actor = await authenticateNormalAccount(request, gateway);
    const assertCurrent = async () => {
      request.signal.throwIfAborted();
      const current = await authenticateNormalAccount(request, gateway);
      if (current.id !== actor.id || !(await gateway.canReadTrip(actor.id, tripId)))
        throw new HttpError(403, "TRIP_READ_FORBIDDEN", "Trip read is forbidden.");
      request.signal.throwIfAborted();
    };
    await assertCurrent();
    if (!read) return denied(503);
    const bytes = await read({ accountId: actor.id, tripId, batchId: ids[1], taskId: ids[2] }, assertCurrent);
    if (!bytes) return denied(404);
    await assertCurrent();
    const body = Buffer.from(bytes);
    return new Response(body, {
      headers: {
        ...headers,
        "Content-Type": "image/png",
        "Content-Length": String(body.byteLength),
        ETag: '"' + createHash("sha256").update(body).digest("hex") + '"',
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof HttpError) return denied(error.status);
    const message = error instanceof Error ? error.message : "";
    const category =
      message === "CORE_CAPABILITY_CLOSED" || message === "CORE_PRINCIPAL_UNAVAILABLE"
        ? "CORE_GATE"
        : message === "SOURCE_ACCESS_DENIED"
          ? "SOURCE_ACCESS"
          : message === "UNIVERSAL_SOURCE_IMAGE_UNQUALIFIED" || message === "UNIVERSAL_SOURCE_CHANGED"
            ? "SOURCE_INTEGRITY"
            : message === "UNIVERSAL_PUBLICATION_CHANGED" || message === "UNIVERSAL_RESULT_UNAVAILABLE"
              ? "PUBLICATION"
              : "UNAVAILABLE";
    console.info(JSON.stringify({ event: "universal_retained_png_read_failed", requestId, category }));
    return denied(503);
  }
}

function assertTripId(tripId: string) {
  if (!uuidPattern.test(tripId)) {
    throw new HttpError(400, "INVALID_TRIP_ID", "The trip id is invalid.");
  }
}

async function authorizeRead(
  request: Request,
  gateway: DevBackendGateway,
  tripId: string,
) {
  assertTripId(tripId);
  const user = await authenticate(request, gateway);
  if (!(await gateway.canReadTrip(user.id, tripId))) {
    throw new HttpError(403, "TRIP_READ_FORBIDDEN", "Trip read access is required.");
  }
  return user;
}

async function participationBoundary(
  request: Request,
  gateway: DevBackendGateway,
  connection?: ParticipationGateway,
) {
  const url = new URL(request.url);
  const match = url.pathname.match(
    /^\/v2\/trips\/([^/]+)\/(?:persons\/([^/]+)\/participation-commands|person-participation-operations\/([^/]+)|person-participation-capabilities)$/,
  )!;
  const [, trip, person, operation] = match;
  assertTripId(trip);
  const receiptLookup = !!operation && request.method === "GET";
  let actor;
  try {
    actor = await authenticate(request, gateway);
  } catch (error) {
    if (receiptLookup && error instanceof HttpError && error.status === 401)
      throw new HttpError(401, "UNAUTHENTICATED", "Authentication is required.");
    throw error;
  }
  if (
    url.search ||
    ![person, operation].every((id) => id === undefined || uuidPattern.test(id))
  )
    throw new HttpError(400, "INVALID_PAYLOAD", "The participation request is invalid.");
  if (!(await gateway.canReadTrip(actor.id, trip))) {
    if (receiptLookup)
      throw new HttpError(
        403,
        "PARTICIPATION_FORBIDDEN",
        "Organizer authority is required.",
      );
    throw new HttpError(404, "READ_UNAVAILABLE", "The requested read is unavailable.");
  }
  if (!person && !operation && request.method === "GET")
    return json(200, await participationCapabilities(connection));
  if (person && request.method === "POST") {
    let intent;
    try {
      intent = participationIntentCodec(await request.text()).command;
    } catch {
      throw new HttpError(400, "INVALID_PAYLOAD", "The participation intent is invalid.");
    }
    if (
      intent.actorUserId !== actor.id ||
      intent.tripId !== trip ||
      intent.personId !== person ||
      request.headers.get("Idempotency-Key") !== intent.operationId
    )
      throw new HttpError(
        400,
        "PARTICIPATION_SCOPE_MISMATCH",
        "The participation intent scope is invalid.",
      );
    // Fixed POST boundary exists, but no execution is reachable before a separately
    // reviewed activation. An open injected database gate cannot activate HTTP.
    if (!participationCommandsEnabled)
      throw new HttpError(
        503,
        "PARTICIPATION_COMMANDS_DISABLED",
        "Participation commands are disabled.",
      );
    const admitted = await requireParticipationGateway(connection);
    if (!admitted || admitted.state.commandVersion !== 1 || admitted.state.gateClosed)
      throw new HttpError(
        503,
        "PARTICIPATION_COMMANDS_DISABLED",
        "Participation commands are disabled.",
      );
    const raw = await admitted.connection.setParticipation(
      actor.id,
      JSON.stringify(intent),
    );
    return json(
      200,
      participationResultCodec(raw, actor.id, trip, intent.operationId, intent).result,
    );
  }
  if (operation && request.method === "GET") {
    const admitted = await requireParticipationGateway(connection);
    if (
      !admitted ||
      admitted.state.commandVersion !== 1 ||
      admitted.state.receiptVersion !== 1
    )
      throw new HttpError(
        503,
        "REPLAY_UNAVAILABLE",
        "Historic participation recovery is unavailable.",
      );
    let result;
    try {
      result = await recoverParticipationReceipt(
        admitted.connection,
        actor.id,
        trip,
        operation,
      );
    } catch (error) {
      if (isParticipationLookupForbidden(error))
        throw new HttpError(
          403,
          "PARTICIPATION_FORBIDDEN",
          "Organizer authority is required.",
        );
      throw new HttpError(
        503,
        "REPLAY_UNAVAILABLE",
        "Historic participation recovery is unavailable.",
      );
    }
    if (!result)
      throw new HttpError(
        404,
        "OPERATION_NOT_FOUND",
        "The exact operation was not found.",
      );
    return json(200, result);
  }
  throw new HttpError(405, "METHOD_NOT_ALLOWED", "The method is unsupported.");
}

async function readCanonicalBoundary(request: Request, gateway: DevBackendGateway) {
  const url = new URL(request.url);
  const match = url.pathname.match(
    /^\/v2\/trips\/([^/]+)\/(canonical-events|canonical-event-operations)(?:\/([^/]+))?$/,
  )!;
  const [, tripId, resource, target] = match;
  assertTripId(tripId);
  const user = await authenticate(request, gateway);
  const unavailable = () =>
    new HttpError(404, "READ_UNAVAILABLE", "The requested read is unavailable.");
  if (!(await gateway.canReadTrip(user.id, tripId))) throw unavailable();
  if (request.method !== "GET")
    throw new HttpError(
      503,
      "CANONICAL_WRITES_DISABLED",
      "Canonical Event commands are disabled.",
    );
  if (resource === "canonical-events" && target === "snapshot") {
    if (
      request.headers.get("X-OTR-Canonical-Event-Collection-Version") !== "1" ||
      request.headers.get("X-OTR-Canonical-Event-Read-Version") !== "1"
    )
      return json(200, {
        collectionContractVersion: 1,
        disposition: "WITHHELD",
        reason: "UNSUPPORTED_CLIENT",
      });
    const cursor = parseEventCollectionQuery(url);
    const observation = (await gateway.observeCanonicalEventCollection?.(
      user.id,
      tripId,
    )) ?? { disposition: "WITHHELD", reason: "COLLECTION_CERTIFICATION_UNAVAILABLE" };
    return json(200, eventCollectionPage(observation, user.id, tripId, cursor));
  }
  if (url.search)
    throw new HttpError(400, "INVALID_PAYLOAD", "Read query parameters are unsupported.");
  if (resource === "canonical-events" && target === "capabilities")
    return json(
      200,
      canonicalCapabilitiesSchema.parse(
        (await gateway.readCanonicalCapabilities?.(user.id, tripId)) ??
          (await canonicalCapabilities(false)),
      ),
    );
  if (!target || !uuidPattern.test(target)) throw unavailable();
  if (resource === "canonical-event-operations") {
    if (!gateway.readEventOperationReceipt)
      throw new HttpError(
        503,
        "REPLAY_UNAVAILABLE",
        "Historic operation recovery is unavailable.",
      );
    const receipt = await gateway.readEventOperationReceipt(user.id, tripId, target);
    if (!receipt) throw unavailable();
    const parsed = eventOperationReceiptSchema.parse(receipt);
    if (
      parsed.trip_id !== tripId ||
      parsed.actor_account_id !== user.id ||
      parsed.operation_key !== target
    )
      throw unavailable();
    return json(200, parsed);
  }
  const readVersion = request.headers.get("X-OTR-Canonical-Event-Read-Version");
  if (readVersion !== "1")
    return json(200, {
      readVersion: 1,
      disposition: "WITHHELD",
      reason: "UNSUPPORTED_CLIENT",
    });
  if (!gateway.readCanonicalEvent)
    throw new HttpError(
      503,
      "READ_UNAVAILABLE",
      "Canonical Event reads are unavailable.",
    );
  const result = await gateway.readCanonicalEvent(user.id, tripId, target, readVersion);
  if (!result) throw unavailable();
  const parsed = canonicalEventReadSchema.parse(result);
  if (
    parsed.disposition === "READ_ONLY" &&
    (parsed.event.trip_id !== tripId || parsed.event.id !== target)
  )
    throw unavailable();
  return json(200, parsed);
}

async function createEntity(
  request: Request,
  gateway: DevBackendGateway,
  entityType: SyncEntityType,
  tripId: string,
) {
  const user = await authenticate(request, gateway);
  const input = await parseBody(request);
  const parsed =
    entityType === "expense"
      ? createExpenseRequestSchema.safeParse(input)
      : createItineraryItemRequestSchema.safeParse(input);

  if (!parsed.success) {
    throw new HttpError(400, "INVALID_PAYLOAD", "The request payload is invalid.");
  }
  assertTripId(tripId);
  if (!(await gateway.canWriteTrip(user.id, tripId))) {
    throw new HttpError(403, "TRIP_WRITE_FORBIDDEN", "Trip write access is required.");
  }

  const idempotencyKey = getIdempotencyKey(request);
  const serverId = deriveServerId(user.id, entityType, idempotencyKey);
  const existing =
    entityType === "expense"
      ? await gateway.findExpense(serverId)
      : await gateway.findItineraryItem(serverId);

  if (existing) {
    assertOriginalCreate(existing, tripId, user.id);
    return json(200, createResponse(existing, true));
  }

  const stored =
    entityType === "expense"
      ? await gateway.createExpense(
          serverId,
          tripId,
          user.id,
          parsed.data as CreateExpenseRequest,
        )
      : await gateway.createItineraryItem(
          serverId,
          tripId,
          user.id,
          parsed.data as CreateItineraryItemRequest,
        );

  return json(201, createResponse(stored, false));
}

function isTypedCommandBody(body: unknown): boolean {
  return !!body && typeof body === "object" && "envelope" in body;
}
async function executeTypedExpense(
  gateway: DevBackendGateway,
  userId: string,
  tripId: string,
  expenseId: string,
  key: string,
  body: unknown,
  expectedType: ExpenseCommandRequest["envelope"]["patchOrIntent"]["type"],
  admit?: ManagedWriteAdmission,
) {
  const parsed = expenseCommandRequestSchema.safeParse(body);
  if (
    !parsed.success ||
    parsed.data.envelope.idempotencyKey !== key ||
    parsed.data.envelope.patchOrIntent.type !== expectedType
  )
    throw new HttpError(
      400,
      "INVALID_PAYLOAD",
      "A matching typed intent and idempotency key are required.",
    );
  await admitManagedLedgerWrite(admit, userId, tripId, key, body);
  return json(
    200,
    await gateway.executeExpenseCommand(userId, tripId, expenseId, key, parsed.data),
  );
}

async function createLedgerExpense(
  request: Request,
  gateway: DevBackendGateway,
  admit?: ManagedWriteAdmission,
) {
  const url = new URL(request.url);
  const match = url.pathname.match(/^\/v2\/trips\/([^/]+)\/expenses$/);
  if (!match) throw new HttpError(404, "NOT_FOUND", "The endpoint does not exist.");

  const [, tripId] = match;
  const user = await authenticate(request, gateway);
  const input = await parseBody(request);
  if (isTypedCommandBody(input)) {
    assertTripId(tripId);
    if (!(await gateway.canWriteTrip(user.id, tripId)))
      throw new HttpError(403, "TRIP_WRITE_FORBIDDEN", "Trip write access is required.");
    const key = getIdempotencyKey(request);
    return executeTypedExpense(
      gateway,
      user.id,
      tripId,
      deriveServerId(user.id, "expense", `ledger-v2:${tripId}:${key}`),
      key,
      input,
      "CREATE",
      admit,
    );
  }
  const parsed = createLedgerExpenseRequestSchema.safeParse(input);
  if (!parsed.success) {
    throw new HttpError(400, "INVALID_PAYLOAD", "The request payload is invalid.");
  }
  assertTripId(tripId);
  if (!(await gateway.canWriteTrip(user.id, tripId))) {
    throw new HttpError(403, "TRIP_WRITE_FORBIDDEN", "Trip write access is required.");
  }

  const key = getIdempotencyKey(request);
  await admitManagedLedgerWrite(admit, user.id, tripId, key, input);
  const response = await gateway.createLedgerExpense(
    user.id,
    tripId,
    key,
    parsed.data,
  );
  return json(response.idempotentReplay ? 200 : 201, response);
}

async function mutateLedgerExpense(
  request: Request,
  gateway: DevBackendGateway,
  admit?: ManagedWriteAdmission,
) {
  const url = new URL(request.url);
  const match = url.pathname.match(
    /^\/v2\/trips\/([^/]+)\/expenses\/([^/]+)(?:\/(restore))?$/,
  );
  if (!match) throw new HttpError(404, "NOT_FOUND", "The endpoint does not exist.");

  const [, tripId, expenseId, action] = match;
  assertTripId(tripId);
  if (!uuidPattern.test(expenseId)) {
    throw new HttpError(400, "INVALID_EXPENSE_ID", "The expense id is invalid.");
  }

  const input = await parseBody(request);
  if (isTypedCommandBody(input)) {
    const user = await authenticate(request, gateway);
    if (!(await gateway.canWriteTrip(user.id, tripId)))
      throw new HttpError(403, "TRIP_WRITE_FORBIDDEN", "Trip write access is required.");
    return executeTypedExpense(
      gateway,
      user.id,
      tripId,
      expenseId,
      getIdempotencyKey(request),
      input,
      request.method === "PUT"
        ? "UPDATE"
        : request.method === "DELETE"
          ? "DELETE"
          : "RESTORE",
      admit,
    );
  }
  const parsed =
    request.method === "PUT"
      ? updateLedgerExpenseRequestSchema.safeParse(input)
      : lifecycleLedgerExpenseRequestSchema.safeParse(input);
  if (!parsed.success) {
    throw new HttpError(400, "INVALID_PAYLOAD", "The request payload is invalid.");
  }

  const user = await authenticate(request, gateway);
  if (!(await gateway.canWriteTrip(user.id, tripId))) {
    throw new HttpError(403, "TRIP_WRITE_FORBIDDEN", "Trip write access is required.");
  }

  const idempotencyKey = getIdempotencyKey(request);
  await admitManagedLedgerWrite(admit, user.id, tripId, idempotencyKey, input);
  if (request.method === "PUT") {
    return json(
      200,
      await gateway.updateLedgerExpense(
        user.id,
        tripId,
        expenseId,
        idempotencyKey,
        parsed.data as UpdateLedgerExpenseRequest,
      ),
    );
  }
  if (request.method === "DELETE") {
    return json(
      200,
      await gateway.deleteLedgerExpense(
        user.id,
        tripId,
        expenseId,
        idempotencyKey,
        parsed.data as LifecycleLedgerExpenseRequest,
      ),
    );
  }
  if (request.method === "POST" && action === "restore") {
    return json(
      200,
      await gateway.restoreLedgerExpense(
        user.id,
        tripId,
        expenseId,
        idempotencyKey,
        parsed.data as LifecycleLedgerExpenseRequest,
      ),
    );
  }
  throw new HttpError(404, "NOT_FOUND", "The endpoint does not exist.");
}

async function completeLedgerEconomicDate(request: Request, gateway: DevBackendGateway) {
  const match = new URL(request.url).pathname.match(
    /^\/v2\/trips\/([^/]+)\/expenses\/([^/]+)\/economic-date$/,
  );
  if (!match) throw new HttpError(404, "NOT_FOUND", "The endpoint does not exist.");
  const [, tripId, expenseId] = match;
  assertTripId(tripId);
  if (!uuidPattern.test(expenseId))
    throw new HttpError(400, "INVALID_EXPENSE_ID", "The expense id is invalid.");
  if (request.method === "GET") {
    const user = await authorizeRead(request, gateway, tripId);
    return json(200, await gateway.inspectLedgerEconomicDate(user.id, tripId, expenseId));
  }
  const parsed = completeEconomicDateRequestSchema.safeParse(await parseBody(request));
  if (!parsed.success)
    throw new HttpError(400, "INVALID_PAYLOAD", "The request payload is invalid.");
  const user = await authenticate(request, gateway);
  if (!(await gateway.canWriteTrip(user.id, tripId)))
    throw new HttpError(403, "TRIP_WRITE_FORBIDDEN", "Trip write access is required.");
  return json(
    200,
    await gateway.completeLedgerEconomicDate(
      user.id,
      tripId,
      expenseId,
      getIdempotencyKey(request),
      parsed.data,
    ),
  );
}

async function readExpenseConflicts(request: Request, gateway: DevBackendGateway) {
  const match = new URL(request.url).pathname.match(
    /^\/v2\/trips\/([^/]+)\/expenses\/([^/]+)\/conflicts$/,
  );
  if (!match) throw new HttpError(404, "NOT_FOUND", "The endpoint does not exist.");
  const [, tripId, expenseId] = match;
  if (!uuidPattern.test(expenseId))
    throw new HttpError(400, "INVALID_EXPENSE_ID", "The expense id is invalid.");
  const user = await authorizeRead(request, gateway, tripId);
  return json(200, await gateway.readExpenseConflictChain(user.id, tripId, expenseId));
}

async function resolveLedgerExpenseConflict(
  request: Request,
  gateway: DevBackendGateway,
  admit?: ManagedWriteAdmission,
) {
  const match = new URL(request.url).pathname.match(
    /^\/v2\/trips\/([^/]+)\/expenses\/([^/]+)\/conflict-resolution$/,
  );
  if (!match) throw new HttpError(404, "NOT_FOUND", "The endpoint does not exist.");
  const [, tripId, expenseId] = match;
  assertTripId(tripId);
  if (!uuidPattern.test(expenseId)) {
    throw new HttpError(400, "INVALID_EXPENSE_ID", "The expense id is invalid.");
  }
  const body = await parseBody(request);
  if (
    body &&
    typeof body === "object" &&
    "contractVersion" in body &&
    body.contractVersion === 2
  ) {
    const parsed = expenseConflictChainResolutionRequestSchema.safeParse(body);
    if (!parsed.success)
      throw new HttpError(
        400,
        "INVALID_PAYLOAD",
        "A valid typed chain resolution is required.",
      );
    const user = await authenticate(request, gateway);
    if (!(await gateway.canWriteTrip(user.id, tripId)))
      throw new HttpError(403, "TRIP_WRITE_FORBIDDEN", "Trip write access is required.");
    const key = getIdempotencyKey(request);
    await admitManagedLedgerWrite(admit, user.id, tripId, key, body);
    return json(
      200,
      await gateway.resolveExpenseConflictChain(
        user.id,
        tripId,
        expenseId,
        key,
        parsed.data,
      ),
    );
  }
  const parsed = resolveLedgerExpenseConflictRequestSchema.safeParse(body);
  if (!parsed.success) {
    throw new HttpError(400, "INVALID_PAYLOAD", "The request payload is invalid.");
  }
  const user = await authenticate(request, gateway);
  if (!(await gateway.canWriteTrip(user.id, tripId))) {
    throw new HttpError(403, "TRIP_WRITE_FORBIDDEN", "Trip write access is required.");
  }
  const key = getIdempotencyKey(request);
  await admitManagedLedgerWrite(admit, user.id, tripId, key, body);
  return json(
    200,
    await gateway.resolveLedgerExpenseConflict(
      user.id,
      tripId,
      expenseId,
      key,
      parsed.data,
    ),
  );
}

async function mutateLedgerCorrection(request: Request, gateway: DevBackendGateway) {
  const path = new URL(request.url).pathname;
  const createMatch = path.match(
    /^\/v2\/trips\/([^/]+)\/expenses\/([^/]+)\/corrections$/,
  );
  const actionMatch = path.match(
    /^\/v2\/trips\/([^/]+)\/corrections\/([^/]+)\/(accept|reject|withdraw)$/,
  );
  if (!createMatch && !actionMatch) {
    throw new HttpError(404, "NOT_FOUND", "The endpoint does not exist.");
  }
  const tripId = (createMatch ?? actionMatch)![1];
  const targetId = (createMatch ?? actionMatch)![2];
  assertTripId(tripId);
  if (!uuidPattern.test(targetId)) {
    throw new HttpError(400, "INVALID_ENTITY_ID", "The entity id is invalid.");
  }
  const user = await authenticate(request, gateway);
  if (!(await gateway.canWriteTrip(user.id, tripId))) {
    throw new HttpError(403, "TRIP_WRITE_FORBIDDEN", "Trip write access is required.");
  }
  const idempotencyKey = getIdempotencyKey(request);
  if (createMatch) {
    const parsed = createLedgerCorrectionRequestSchema.safeParse(
      await parseBody(request),
    );
    if (!parsed.success) {
      throw new HttpError(400, "INVALID_PAYLOAD", "The request payload is invalid.");
    }
    return json(
      201,
      await gateway.createLedgerCorrection(
        user.id,
        tripId,
        targetId,
        idempotencyKey,
        parsed.data,
      ),
    );
  }
  const parsed = ledgerCorrectionActionRequestSchema.safeParse(await parseBody(request));
  if (!parsed.success) {
    throw new HttpError(400, "INVALID_PAYLOAD", "The request payload is invalid.");
  }
  return json(
    200,
    await gateway.actOnLedgerCorrection(
      user.id,
      tripId,
      targetId,
      actionMatch![3] as "accept" | "reject" | "withdraw",
      idempotencyKey,
      parsed.data,
    ),
  );
}

async function createFinalizedGuardFixture(request: Request, gateway: DevBackendGateway) {
  const url = new URL(request.url);
  const match = url.pathname.match(
    /^\/v2\/dev\/trips\/([^/]+)\/expenses\/([^/]+)\/finalized-guard-fixture$/,
  );
  if (!match) throw new HttpError(404, "NOT_FOUND", "The endpoint does not exist.");
  const [, tripId, expenseId] = match;
  assertTripId(tripId);
  if (!uuidPattern.test(expenseId)) {
    throw new HttpError(400, "INVALID_EXPENSE_ID", "The expense id is invalid.");
  }
  const user = await authenticate(request, gateway);
  if (!(await gateway.canWriteTrip(user.id, tripId))) {
    throw new HttpError(403, "TRIP_WRITE_FORBIDDEN", "Trip write access is required.");
  }
  return json(
    200,
    await gateway.createFinalizedSettlementGuardFixture(user.id, tripId, expenseId),
  );
}

async function createLedgerEvidence(
  request: Request,
  gateway: DevBackendGateway,
  admit?: ManagedWriteAdmission,
) {
  const match = new URL(request.url).pathname.match(
    /^\/v2\/trips\/([^/]+)\/expenses\/([^/]+)\/(payment-records|valuations)$/,
  );
  if (!match) throw new HttpError(404, "NOT_FOUND", "The endpoint does not exist.");
  const [, tripId, expenseId, resource] = match;
  assertTripId(tripId);
  if (!uuidPattern.test(expenseId))
    throw new HttpError(400, "INVALID_EXPENSE_ID", "The expense id is invalid.");
  const user = await authenticate(request, gateway);
  if (!(await gateway.canWriteTrip(user.id, tripId)))
    throw new HttpError(403, "TRIP_WRITE_FORBIDDEN", "Trip write access is required.");
  const body = await parseBody(request);
  const idempotencyKey = getIdempotencyKey(request);
  if (resource === "payment-records") {
    const parsed = createLedgerPaymentRecordRequestSchema.safeParse(body);
    if (!parsed.success)
      throw new HttpError(400, "INVALID_PAYLOAD", "The request payload is invalid.");
    await admitManagedLedgerWrite(admit, user.id, tripId, idempotencyKey, body);
    const response = await gateway.addLedgerPaymentRecord(
      user.id,
      tripId,
      expenseId,
      idempotencyKey,
      parsed.data,
    );
    return json(response.idempotentReplay ? 200 : 201, response);
  }
  if (isTypedCommandBody(body))
    return executeTypedExpense(
      gateway,
      user.id,
      tripId,
      expenseId,
      idempotencyKey,
      body,
      "APPLY_VALUATION",
      admit,
    );
  const parsed = applyLedgerValuationRequestSchema.safeParse(body);
  if (!parsed.success)
    throw new HttpError(400, "INVALID_PAYLOAD", "The request payload is invalid.");
  await admitManagedLedgerWrite(admit, user.id, tripId, idempotencyKey, body);
  return json(
    200,
    await gateway.applyLedgerValuation(
      user.id,
      tripId,
      expenseId,
      idempotencyKey,
      parsed.data,
    ),
  );
}

async function mutateLedgerSettlement(request: Request, gateway: DevBackendGateway) {
  const match = new URL(request.url).pathname.match(
    /^\/v2\/trips\/([^/]+)\/settlements(?:\/(preview|fx-preflight))?$/,
  );
  if (!match) throw new HttpError(404, "NOT_FOUND", "The endpoint does not exist.");
  const [, tripId, action] = match;
  assertTripId(tripId);
  const user = await authenticate(request, gateway);
  if (action === "preview") {
    if (!(await gateway.canReadTrip(user.id, tripId))) {
      throw new HttpError(403, "TRIP_READ_FORBIDDEN", "Trip read access is required.");
    }
    const parsed = settlementPreviewRequestSchema.safeParse(await parseBody(request));
    if (!parsed.success)
      throw new HttpError(400, "INVALID_PAYLOAD", "The request payload is invalid.");
    return json(
      200,
      await gateway.previewLedgerSettlement(
        user.id,
        tripId,
        parsed.data.throughTimestamp,
      ),
    );
  }
  if (!(await gateway.canFinalizeSettlement(user.id, tripId))) {
    throw new HttpError(
      403,
      "TRIP_WRITE_FORBIDDEN",
      "Organizer settlement access is required.",
    );
  }
  if (action === "fx-preflight") {
    if (!gateway.resolveSettlementFx)
      throw new HttpError(503, "UNAVAILABLE", "Settlement FX preflight unavailable.");
    const body = z
      .object({ forceRetry: z.boolean().optional() })
      .safeParse(request.body ? await parseBody(request) : {});
    if (!body.success)
      throw new HttpError(400, "INVALID_PAYLOAD", "The request payload is invalid.");
    return json(
      200,
      await gateway.resolveSettlementFx(user.id, tripId, body.data.forceRetry ?? false),
    );
  }
  const body = await parseBody(request);
  const parsed = settlementFinalizeRequestSchema.safeParse(body);
  if (!parsed.success)
    throw new HttpError(400, "INVALID_PAYLOAD", "The request payload is invalid.");
  const response = await gateway.finalizeLedgerSettlement(
    user.id,
    tripId,
    getIdempotencyKey(request),
    parsed.data,
  );
  return json(response.idempotentReplay ? 200 : 201, response);
}

async function mutateSettlementPayment(request: Request, gateway: DevBackendGateway) {
  const pathname = new URL(request.url).pathname;
  const record = pathname.match(/^\/v2\/trips\/([^/]+)\/transfers\/([^/]+)\/payments$/);
  const action = pathname.match(
    /^\/v2\/trips\/([^/]+)\/transfer-payments\/([^/]+)\/(confirm|reject|dispute|correct)$/,
  );
  if (!record && !action)
    throw new HttpError(404, "NOT_FOUND", "The endpoint does not exist.");
  const tripId = (record ?? action)![1];
  assertTripId(tripId);
  const user = await authenticate(request, gateway);
  const body = await parseBody(request);
  const idempotencyKey = getIdempotencyKey(request);

  if (record) {
    const parsed = recordSettlementPaymentRequestSchema.safeParse(body);
    if (!parsed.success)
      throw new HttpError(400, "INVALID_PAYLOAD", "The request payload is invalid.");
    const response = await gateway.recordSettlementPayment(
      user.id,
      tripId,
      record[2],
      idempotencyKey,
      parsed.data,
    );
    return json(response.idempotentReplay ? 200 : 201, response);
  }

  if (action![3] === "correct") {
    const parsed = correctSettlementPaymentRequestSchema.safeParse(body);
    if (!parsed.success)
      throw new HttpError(400, "INVALID_PAYLOAD", "The request payload is invalid.");
    const response = await gateway.correctSettlementPayment(
      user.id,
      tripId,
      action![2],
      idempotencyKey,
      parsed.data,
    );
    return json(response.idempotentReplay ? 200 : 201, response);
  }

  const parsed = settlementPaymentActionRequestSchema.safeParse(body);
  if (!parsed.success)
    throw new HttpError(400, "INVALID_PAYLOAD", "The request payload is invalid.");
  return json(
    200,
    await gateway.actOnSettlementPayment(
      user.id,
      tripId,
      action![2],
      action![3] as "confirm" | "reject" | "dispute",
      idempotencyKey,
      parsed.data,
    ),
  );
}

async function readPersonalSettlementPayment(
  request: Request,
  gateway: DevBackendGateway,
  publicMcpLedgerProjection: boolean,
) {
  const url = new URL(request.url);
  const attachmentMatch = url.pathname.match(
    /^\/v2\/trips\/([^/]+)\/ledger\/personal-payments\/([^/]+)\/attachments$/,
  );
  if (attachmentMatch) {
    const [, tripId, paymentId] = attachmentMatch;
    assertTripId(tripId);
    if (!uuidPattern.test(paymentId))
      throw new HttpError(
        400,
        "INVALID_PAYMENT_ID",
        "The Personal Payment id is invalid.",
      );
    const user = await authenticate(request, gateway);
    return json(200, {
      attachments: await gateway.listPersonalPaymentAttachments(
        user.id,
        tripId,
        paymentId,
      ),
    });
  }
  const match = url.pathname.match(
    /^\/v2\/trips\/([^/]+)\/ledger\/personal-payments(?:\/([^/]+))?$/,
  );
  if (!match) throw new HttpError(404, "NOT_FOUND", "The endpoint does not exist.");
  const [, tripId, resource] = match;
  assertTripId(tripId);
  const user = await authenticate(request, gateway);

  if (resource === "changes") {
    return json(
      200,
      await gateway.pullPersonalSettlementPaymentChanges(
        user.id,
        tripId,
        url.searchParams.get("cursor"),
      ),
    );
  }

  const [payments, projections] = await Promise.all([
    gateway.readPersonalSettlementPayments(user.id, tripId),
    gateway.readPersonalPaymentFxProjections?.(user.id, tripId) ?? Promise.resolve([]),
  ]);
  if (resource) {
    if (!uuidPattern.test(resource)) {
      throw new HttpError(
        400,
        "INVALID_PAYMENT_ID",
        "The Personal Payment id is invalid.",
      );
    }
    const record = payments.find((payment) => payment.id === resource);
    if (!record) {
      throw new HttpError(404, "ENTITY_NOT_FOUND", "The Personal Payment was not found.");
    }
    const recordProjections = projections.filter((projection) => projection.paymentId === resource);
    return json(200, publicMcpLedgerProjection
      ? publicPersonalPaymentReadSchema.parse({
          record: projectPublicMcpPersonalPaymentRecord(record),
          projections: recordProjections.map(projectPublicMcpPersonalPaymentFx),
        })
      : { record, projections: recordProjections });
  }

  const counterpartyMemberId = url.searchParams.get("counterpartyMemberId");
  if (counterpartyMemberId && !uuidPattern.test(counterpartyMemberId)) {
    throw new HttpError(400, "INVALID_FILTER", "The counterparty filter is invalid.");
  }
  const deleted = url.searchParams.get("includeDeleted");
  if (deleted && !["true", "false"].includes(deleted)) {
    throw new HttpError(400, "INVALID_FILTER", "The deleted filter is invalid.");
  }
  const filteredPayments = payments.filter(
    (payment) =>
      (!counterpartyMemberId || payment.counterpartyMemberId === counterpartyMemberId) &&
      (deleted === "true" || payment.deletedAt === null),
  );
  const filteredPaymentIds = new Set(filteredPayments.map((payment) => payment.id));
  const response = {
    payments: filteredPayments,
    projections: projections.filter((projection) => filteredPaymentIds.has(projection.paymentId)),
    serverTime: new Date().toISOString(),
  };
  return json(200, publicMcpLedgerProjection
    ? publicPersonalPaymentListSchema.parse({
        ...response,
        payments: filteredPayments.map(projectPublicMcpPersonalPaymentRecord),
        projections: response.projections.map(projectPublicMcpPersonalPaymentFx),
      })
    : response);
}

async function linkPersonalPaymentAttachment(
  request: Request,
  gateway: DevBackendGateway,
) {
  const match = new URL(request.url).pathname.match(
    /^\/v2\/trips\/([^/]+)\/ledger\/personal-payments\/([^/]+)\/attachments$/,
  );
  if (!match) throw new HttpError(404, "NOT_FOUND", "The endpoint does not exist.");
  const [, tripId, paymentId] = match;
  assertTripId(tripId);
  if (!uuidPattern.test(paymentId))
    throw new HttpError(400, "INVALID_PAYMENT_ID", "The Personal Payment id is invalid.");
  const parsed = linkPersonalPaymentAttachmentRequestSchema.safeParse(
    await parseBody(request),
  );
  if (!parsed.success)
    throw new HttpError(400, "INVALID_PAYLOAD", "The request payload is invalid.");
  const user = await authenticate(request, gateway);
  return json(
    201,
    await gateway.linkPersonalPaymentAttachment(
      user.id,
      tripId,
      paymentId,
      parsed.data.receiptId,
      getIdempotencyKey(request),
    ),
  );
}

async function unlinkPersonalPaymentAttachment(
  request: Request,
  gateway: DevBackendGateway,
) {
  const match = new URL(request.url).pathname.match(
    /^\/v2\/trips\/([^/]+)\/ledger\/personal-payments\/([^/]+)\/attachments\/([^/]+)$/,
  );
  if (!match) throw new HttpError(404, "NOT_FOUND", "The endpoint does not exist.");
  const [, tripId, paymentId, receiptId] = match;
  assertTripId(tripId);
  if (!uuidPattern.test(paymentId) || !uuidPattern.test(receiptId))
    throw new HttpError(400, "INVALID_ATTACHMENT_ID", "The attachment id is invalid.");
  const user = await authenticate(request, gateway);
  return json(
    200,
    await gateway.unlinkPersonalPaymentAttachment(
      user.id,
      tripId,
      paymentId,
      receiptId,
      getIdempotencyKey(request),
    ),
  );
}

async function mutatePersonalSettlementPayment(
  request: Request,
  gateway: DevBackendGateway,
) {
  const match = new URL(request.url).pathname.match(
    /^\/v2\/trips\/([^/]+)\/ledger\/personal-payments(?:\/([^/]+))?$/,
  );
  if (!match) throw new HttpError(404, "NOT_FOUND", "The endpoint does not exist.");
  const [, tripId, paymentId] = match;
  assertTripId(tripId);
  if (paymentId && !uuidPattern.test(paymentId)) {
    throw new HttpError(400, "INVALID_PAYMENT_ID", "The Personal Payment id is invalid.");
  }
  const user = await authenticate(request, gateway);
  const body = await parseBody(request);
  const operationId = getPersonalPaymentOperationId(request);

  if (request.method === "POST" && !paymentId) {
    const parsed = createPersonalSettlementPaymentRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new HttpError(400, "INVALID_PAYLOAD", "The request payload is invalid.");
    }
    const response = await gateway.createPersonalSettlementPayment(
      user.id,
      tripId,
      operationId,
      parsed.data,
    );
    return json(response.idempotentReplay ? 200 : 201, response);
  }
  if (!paymentId) throw new HttpError(404, "NOT_FOUND", "The endpoint does not exist.");
  if (request.method === "PATCH") {
    const parsed = updatePersonalSettlementPaymentRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new HttpError(400, "INVALID_PAYLOAD", "The request payload is invalid.");
    }
    return json(
      200,
      await gateway.updatePersonalSettlementPayment(
        user.id,
        tripId,
        paymentId,
        operationId,
        parsed.data,
      ),
    );
  }
  if (request.method === "DELETE") {
    const parsed = deletePersonalSettlementPaymentRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new HttpError(400, "INVALID_PAYLOAD", "The request payload is invalid.");
    }
    return json(
      200,
      await gateway.deletePersonalSettlementPayment(
        user.id,
        tripId,
        paymentId,
        operationId,
        parsed.data,
      ),
    );
  }
  throw new HttpError(404, "NOT_FOUND", "The endpoint does not exist.");
}

async function mutateSettlementAdjustment(request: Request, gateway: DevBackendGateway) {
  const match = new URL(request.url).pathname.match(
    /^\/v2\/trips\/([^/]+)\/settlements\/([^/]+)\/adjustments(?:\/(preview))?$/,
  );
  if (!match) throw new HttpError(404, "NOT_FOUND", "The endpoint does not exist.");
  const [, tripId, rootSettlementId, action] = match;
  assertTripId(tripId);
  assertTripId(rootSettlementId);
  const user = await authenticate(request, gateway);
  if (!(await gateway.canReadTrip(user.id, tripId))) {
    throw new HttpError(403, "TRIP_READ_FORBIDDEN", "Trip read access is required.");
  }
  const body = await parseBody(request);
  if (action === "preview") {
    const parsed = settlementAdjustmentPreviewRequestSchema.safeParse(body);
    if (!parsed.success)
      throw new HttpError(400, "INVALID_PAYLOAD", "The request payload is invalid.");
    return json(
      200,
      await gateway.previewSettlementAdjustment(
        user.id,
        tripId,
        rootSettlementId,
        parsed.data.throughTimestamp,
      ),
    );
  }
  const parsed = settlementAdjustmentFinalizeRequestSchema.safeParse(body);
  if (!parsed.success)
    throw new HttpError(400, "INVALID_PAYLOAD", "The request payload is invalid.");
  const response = await gateway.finalizeSettlementAdjustment(
    user.id,
    tripId,
    rootSettlementId,
    getIdempotencyKey(request),
    parsed.data,
  );
  return json(response.idempotentReplay ? 200 : 201, response);
}

async function mutateSettlementCorrection(request: Request, gateway: DevBackendGateway) {
  const match = new URL(request.url).pathname.match(
    /^\/v2\/trips\/([^/]+)\/settlements\/([^/]+)\/corrections(?:\/(confirm))?$/,
  );
  if (!match) throw new HttpError(404, "NOT_FOUND", "The endpoint does not exist.");
  const [, tripId, rootSettlementId, action] = match;
  assertTripId(tripId);
  assertTripId(rootSettlementId);
  const user = await authenticate(request, gateway);
  if (!(await gateway.canFinalizeSettlement(user.id, tripId))) {
    throw new HttpError(403, "TRIP_WRITE_FORBIDDEN", "Organizer access is required.");
  }
  const body = await parseBody(request);
  if (!action) {
    const parsed = settlementCorrectionPreviewRequestSchema.safeParse(body);
    if (!parsed.success)
      throw new HttpError(400, "INVALID_PAYLOAD", "The request payload is invalid.");
    return json(
      200,
      await gateway.previewSettlementCorrection(
        user.id,
        tripId,
        rootSettlementId,
        parsed.data,
      ),
    );
  }
  const parsed = settlementCorrectionConfirmRequestSchema.safeParse(body);
  if (!parsed.success)
    throw new HttpError(400, "INVALID_PAYLOAD", "The request payload is invalid.");
  const response = await gateway.finalizeSettlementCorrection(
    user.id,
    tripId,
    rootSettlementId,
    getIdempotencyKey(request),
    parsed.data,
  );
  return json(response.idempotentReplay ? 200 : 201, response);
}

async function readEntity(
  request: Request,
  gateway: DevBackendGateway,
  readMyLedger: DevBackendGateway["readMyLedger"] = gateway.readMyLedger,
  publicMcpLedgerProjection = false,
) {
  const url = new URL(request.url);
  if (url.pathname === "/v2/ledger/reference-rate-snapshots") {
    const user = await authenticate(request, gateway);
    const provider = url.searchParams.get("provider");
    if (provider && provider !== "ECB")
      throw new HttpError(400, "INVALID_PROVIDER", "The rate provider is invalid.");
    return json(200, await gateway.readReferenceRateSnapshots(user.id));
  }
  if (
    /^\/v2\/trips\/[^/]+\/ledger\/personal-payments(?:\/[^/]+(?:\/attachments)?)?$/.test(
      url.pathname,
    )
  ) {
    return readPersonalSettlementPayment(request, gateway, publicMcpLedgerProjection);
  }
  if (url.pathname === "/v2/me/ledger") {
    const user = await authenticate(request, gateway);
    if (url.searchParams.has("reportingCurrency")) {
      throw new HttpError(
        422,
        "REPORTING_CURRENCY_UNSUPPORTED",
        "Stage 6 does not convert across Journey currencies.",
      );
    }
    const period = url.searchParams.get("period") as MyLedgerPeriod | null;
    if (!period || !["30D", "YEAR", "ALL"].includes(period)) {
      throw new HttpError(400, "INVALID_PERIOD", "A valid My Ledger period is required.");
    }
    const from = url.searchParams.get("from");
    const to = url.searchParams.get("to");
    if (period !== "ALL" && (!validDate(from) || !validDate(to))) {
      throw new HttpError(400, "INVALID_PERIOD", "Bounded periods need UTC from/to.");
    }
    return json(
      200,
      await readMyLedger(
        user.id,
        period,
        period === "ALL" ? null : from,
        period === "ALL" ? null : to,
        request.signal,
      ),
    );
  }

  const review = url.pathname.match(/^\/v2\/trips\/([^/]+)\/ledger\/review$/);
  if (review) {
    requireReviewProtocol(request);
    const user = await authorizeRead(request, gateway, review[1]);
    return json(200, {
      ...(await gateway.readLedgerReview(user.id, review[1])),
      reviewProtocol: 2,
    });
  }

  const expenses = url.pathname.match(/^\/v2\/trips\/([^/]+)\/expenses$/);
  if (expenses) {
    const [, tripId] = expenses;
    const user = await authorizeRead(request, gateway, tripId);
    const requestedLimit = Number(url.searchParams.get("limit") ?? 50);
    if (!Number.isInteger(requestedLimit) || requestedLimit < 1) {
      throw new HttpError(400, "INVALID_LIMIT", "The page limit is invalid.");
    }
    return json(
      200,
      await gateway.readLedgerExpenses(
        user.id,
        tripId,
        reportingFilters(url),
        Math.min(requestedLimit, 100),
        decodePageCursor(url.searchParams.get("cursor")),
      ),
    );
  }

  const analysis = url.pathname.match(/^\/v2\/trips\/([^/]+)\/ledger\/analysis$/);
  if (analysis) {
    const [, tripId] = analysis;
    const user = await authorizeRead(request, gateway, tripId);
    const scope = url.searchParams.get("scope") as ReportingScope | null;
    const dimension = url.searchParams.get("dimension") as ReportingDimension | null;
    if (!scope || !["MINE", "GROUP"].includes(scope)) {
      throw new HttpError(400, "INVALID_SCOPE", "The reporting scope is invalid.");
    }
    if (
      !dimension ||
      !["CATEGORY", "DAY", "PAYER", "PARTICIPANT", "CURRENCY"].includes(dimension)
    ) {
      throw new HttpError(400, "INVALID_DIMENSION", "The analysis dimension is invalid.");
    }
    return json(
      200,
      await gateway.readLedgerAnalysis(
        user.id,
        tripId,
        reportingFilters(url),
        scope,
        dimension,
      ),
    );
  }

  const match = url.pathname.match(
    /^\/v2\/trips\/([^/]+)\/ledger\/(bootstrap|changes|rate-quotes)$/,
  );
  if (!match) throw new HttpError(404, "NOT_FOUND", "The endpoint does not exist.");

  const [, tripId, resource] = match;
  const user = await authorizeRead(request, gateway, tripId);
  if (resource === "bootstrap") {
    const response = await gateway.bootstrapLedger(user.id, tripId);
    if (!supportsReviewProtocol(request)) {
      const { reviewFindings: _findings, reviewActions: _actions, ...safe } = response;
      return json(200, safe);
    }
    return json(200, { ...response, reviewProtocol: 2 });
  }
  if (resource === "rate-quotes") {
    return json(
      200,
      await gateway.readLedgerRateQuotes(
        user.id,
        tripId,
        url.searchParams.get("quoteCurrency"),
        url.searchParams.get("baseCurrency"),
      ),
    );
  }
  const response = await gateway.pullLedgerChanges(
    user.id,
    tripId,
    url.searchParams.get("cursor"),
  );
  if (!supportsReviewProtocol(request)) {
    const { reviewFindings: _findings, reviewActions: _actions, ...safe } = response;
    return json(200, {
      ...safe,
      changes: response.changes.filter(
        (change) => change.entityType !== "REVIEW_FINDING",
      ),
    });
  }
  return json(200, { ...response, reviewProtocol: 2 });
}

function supportsReviewProtocol(request: Request) {
  return request.headers.get("X-Review-Protocol") === "2";
}

function requireReviewProtocol(request: Request) {
  if (!supportsReviewProtocol(request))
    throw new HttpError(
      426,
      "REVIEW_PROTOCOL_UPGRADE_REQUIRED",
      "Update the app to use Review 2.0.",
    );
}

function validDate(value: string | null): value is string {
  return Boolean(value && Number.isFinite(Date.parse(value)));
}

function decodePageCursor(cursor: string | null) {
  if (!cursor) return 0;
  try {
    const value = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as {
      sequence?: unknown;
    };
    if (typeof value.sequence !== "number" || value.sequence < 0) throw new Error();
    return value.sequence;
  } catch {
    throw new HttpError(400, "INVALID_CURSOR", "The page cursor is invalid.");
  }
}

function reportingFilters(url: URL): ReportingFilters {
  const value = (name: string) => url.searchParams.get(name) || undefined;
  const from = value("from");
  const to = value("to");
  const query = value("query");
  const category = value("category");
  const payerMemberId = value("payerMemberId");
  const participantMemberId = value("participantMemberId");
  const currency = value("currency");
  const businessStatus = value("businessStatus");
  const syncStatus = value("syncStatus");
  const conflict = value("conflict");
  const valuation = value("valuation");
  const receipt = value("receipt");
  if ((from && !validDate(from)) || (to && !validDate(to)) || (from && to && from >= to))
    throw new HttpError(400, "INVALID_FILTER", "The date filter is invalid.");
  if (query && query.length > 200)
    throw new HttpError(400, "INVALID_FILTER", "The search query is too long.");
  if (category && category.length > 100)
    throw new HttpError(400, "INVALID_FILTER", "The category filter is too long.");
  if (
    (payerMemberId && !uuidPattern.test(payerMemberId)) ||
    (participantMemberId && !uuidPattern.test(participantMemberId))
  )
    throw new HttpError(400, "INVALID_FILTER", "The member filter is invalid.");
  if (currency && !/^[A-Z]{3}$/.test(currency))
    throw new HttpError(400, "INVALID_FILTER", "The currency filter is invalid.");
  if (
    businessStatus &&
    !["DRAFT", "ACCEPTED", "RATE_REQUIRED", "DELETED"].includes(businessStatus)
  )
    throw new HttpError(400, "INVALID_FILTER", "The business status filter is invalid.");
  if (
    syncStatus &&
    ![
      "SYNCED",
      "PENDING_CREATE",
      "PENDING_UPDATE",
      "PENDING_DELETE",
      "FAILED",
      "CONFLICT",
    ].includes(syncStatus)
  )
    throw new HttpError(400, "INVALID_FILTER", "The sync status filter is invalid.");
  if (conflict && !["OPEN", "NONE"].includes(conflict))
    throw new HttpError(400, "INVALID_FILTER", "The conflict filter is invalid.");
  if (valuation && !["VALUED", "RATE_REQUIRED"].includes(valuation))
    throw new HttpError(400, "INVALID_FILTER", "The valuation filter is invalid.");
  if (receipt && !["HAS", "HAS_NOT"].includes(receipt))
    throw new HttpError(400, "INVALID_FILTER", "The receipt filter is invalid.");
  return {
    from,
    to,
    query,
    category,
    payerMemberId,
    participantMemberId,
    currency,
    businessStatus,
    syncStatus,
    conflict: conflict as ReportingFilters["conflict"],
    valuation: valuation as ReportingFilters["valuation"],
    receipt: receipt as ReportingFilters["receipt"],
  };
}

export function createDevBackendHandler({
  publicMcpLedgerProjection,
  managedNativeConsent,
  managedWriteAdmission,
  sourcePngPreparationForRequest,
  mcpHttp,
  sourcePdfV2Port,
  sourcePdfV2ForRequest,
  sourcePdfV4PreparationPort,
  sourcePdfV4PreparationForRequest,
  captureRemoteProcessing,
  tripPersonCloudCreatePort,
  memberClaimPort,
  claimResolutionPort,
  claimOriginPort,
  generalInvitePort,
  targetedMemberLinkPort,
  tripInvitationPreviewReader,
  directedInviteReadPort,
  universalImportPort,
  universalV3Intake,
  universalV3Execution,
  universalRuntimeForRequest,
  aiFormProvider,
  flightEnrichmentService,
  flightEnrichmentEnabled = false,
  flightEnrichmentAvailable,
  universalOriginalSourcePort,
  captureMaterialCustody,
  accountProfileBootstrapPort,
  privateAccountProfilePort,
  accountContactEmailPort,
  accountDeletionPort,
  selfTripNicknamePort,
  tripCreatePort,
  tripMetadataPort,
  tripMetadataV2Port,
  tripBetaRuntimeAvailability,
  tripLifecyclePort,
  documentOriginalReader,
  documentUploads,
  flightTextSourceConnection,
  coreConnection,
  guestAdoptionRuntime,
  participationGateway,
  gateway,
  log,
  now = Date.now,
}: BackendDependencies) {
  const aiFormHttp = aiFormProvider && createAiFormHttp(aiFormProvider);
  const selfTripNicknameHttp = selfTripNicknamePort
    ? createSelfTripNicknameHttpHandler(gateway, selfTripNicknamePort)
    : undefined;
  type MyLedgerFlight = {
    promise: ReturnType<DevBackendGateway["readMyLedger"]>;
    joinCount: number;
    cancelCount: number;
    waiterCount: number;
    controller: AbortController;
  };
  const myLedgerFlights = new Map<string, MyLedgerFlight>();
  const readMyLedgerSingleFlight = (
    userId: string,
    period: MyLedgerPeriod,
    from: string | null,
    to: string | null,
    signal: AbortSignal,
    observe: (leader: boolean, flight: MyLedgerFlight, keyCount: number) => void,
  ) => {
    const key = JSON.stringify([userId, period, from, to]);
    const existing = myLedgerFlights.get(key);
    let flight: MyLedgerFlight;
    if (existing) {
      existing.joinCount += 1;
      observe(false, existing, myLedgerFlights.size);
      flight = existing;
    } else {
      const controller = new AbortController();
      const promise = Promise.resolve().then(() =>
        gateway.readMyLedger(userId, period, from, to, controller.signal),
      );
      flight = { promise, joinCount: 0, cancelCount: 0, waiterCount: 0, controller };
      myLedgerFlights.set(key, flight);
      observe(true, flight, myLedgerFlights.size);
      const clear = () => {
        if (myLedgerFlights.get(key) === flight) myLedgerFlights.delete(key);
      };
      void promise.then(clear, clear);
    }
    flight.waiterCount++;
    return new Promise<MyLedgerResponse>((resolve, reject) => {
      let settled = false;
      const finish = () => {
        if (settled) return false;
        settled = true;
        signal.removeEventListener("abort", abort);
        flight.waiterCount--;
        if (flight.waiterCount === 0 && myLedgerFlights.get(key) === flight) {
          myLedgerFlights.delete(key);
          flight.controller.abort();
        }
        return true;
      };
      const abort = () => {
        flight.cancelCount++;
        if (finish()) reject(signal.reason ?? new Error("My Ledger request cancelled."));
      };
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) {
        abort();
        return;
      }
      void flight.promise.then(
        (value) => {
          if (finish()) resolve(value);
        },
        (error) => {
          if (finish()) reject(error);
        },
      );
    });
  };
  const authorizeAiForm = async (
    actorId: string, tripId: string, family: AiFamily, binding: AiBinding,
  ) => {
    const read = coreConnection?.read?.advisoryAccess;
    if (!read) throw new AiFormError(503, "AI_ACCESS_UNAVAILABLE");
    if (!(await gateway.canWriteTrip(actorId, tripId)))
      throw new AiFormError(403, "TRIP_FORBIDDEN");
    const access = await read(
      actorId, tripId, binding.mode === "EDIT" ? binding.targetItemId.toLowerCase() : undefined,
    );
    if (!access) throw new AiFormError(403, "TRIP_FORBIDDEN");
    if (binding.mode !== "EDIT") return;
    if (!access.item || access.item.family !== family)
      throw new AiFormError(403, "AI_EDIT_FORBIDDEN");
    if (access.item.revision !== binding.targetRevision)
      throw new AiFormError(409, "AI_EDIT_STALE");
  };

  const readTripInvitationPreview = createTripInvitationPreviewHandler(tripInvitationPreviewReader);

  return async function handle(request: Request) {
    const startedAt = now();
    const requestId = randomUUID();
    let route = "unknown";
    let mcpMethod: string | undefined;
    let mcpFailureStage: McpFailureStage | undefined;
    let generalInvite: GeneralInviteLog | undefined;
    let claimResolution: ClaimResolutionLog | undefined;
    let response: Response;
    let myLedgerFlightLog:
      { leader: boolean; flight: MyLedgerFlight; keyCount: number } | undefined;

    try {
      const url = new URL(request.url);
      const invitationLanding = tripInvitationLanding(request, url);
      if (url.pathname === tripInvitationPreviewPath) {
        route = tripInvitationPreviewPath;
        response = await readTripInvitationPreview(request, url, isTripInvitationLandingHost(url));
      } else if (invitationLanding) {
        route = url.pathname;
        response = invitationLanding;
      } else if (mcpHttp && mcpIngressBodyLimit(url.pathname, request.method, !!managedNativeConsent) !== null) {
        // Admission above bounds paths; approval identity never enters the log.
        route = url.pathname.startsWith("/mcp/operation-approvals/")
          ? "/mcp/operation-approvals/:operation" : url.pathname;
        mcpMethod = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "CONNECT", "TRACE"]
          .includes(request.method) ? request.method : "OTHER";
        response = (await mcpHttp(request, (stage) => {
          mcpFailureStage = stage;
        })) ?? new Response(null, { status: 404 });
      } else if (guestAdoptionBodyLimit(url.pathname) !== null) {
        route = "/v1/auth/guest-adoptions/:operation";
        const actor = await authenticateNormalAccount(request, gateway);
        response = (await guestAdoptionHttpBoundary(
          request,
          actor,
          guestAdoptionRuntime &&
            (!guestAdoptionRuntime.scope || guestAdoptionRuntime.scope.accountId === actor.id)
            ? guestAdoptionRuntime.ports : undefined,
        ))!;
      } else if (selfTripNicknameHttp && isSelfTripNicknamePath(url.pathname)) {
        route = "/v1/trips/:tripId/persons/:personId/self-nickname/:resource";
        response = (await selfTripNicknameHttp(request))!;
      } else if (url.pathname === accountDeletionPath) {
        route = accountDeletionPath;
        const actor = await authenticateNormalAccount(request, gateway);
        response = await accountDeletionBoundary(request, actor.id, getBearerToken(request), accountDeletionPort);
      } else if (isAccountContactEmailPath(url.pathname)) {
        route = accountContactEmailPath;
        const actor = await authenticateNormalAccount(request, gateway, { includeGoogleContact: true });
        response = await accountContactEmailBoundary(request, actor, accountContactEmailPort);
      } else if (isPrivateAccountProfilePath(url.pathname)) {
        route = privateAccountProfilePath;
        const actor = await authenticateNormalAccount(request, gateway);
        response = await privateAccountProfileBoundary(
          request,
          actor,
          privateAccountProfilePort,
        );
      } else if (url.pathname === accountProfileBootstrapPath) {
        route = accountProfileBootstrapPath;
        const actor = await authenticateNormalAccount(request, gateway);
        response = await accountProfileBootstrapBoundary(
          request,
          actor,
          accountProfileBootstrapPort,
        );
      } else if (aiFormPath.test(url.pathname)) {
        const [, rawTripId, action] = aiFormPath.exec(url.pathname)!;
        const tripId = rawTripId.toLowerCase();
        route = "/v2/trips/:tripId/" + action;
        if (request.method !== "POST")
          response = aiFormFailure(new AiFormError(405, "METHOD_NOT_ALLOWED"));
        else if (!uuidPattern.test(tripId) || url.search)
          response = aiFormFailure(new AiFormError(400, "AI_REQUEST_INVALID"));
        else if (!aiFormHttp)
          response = aiFormFailure(new AiFormError(503, "AI_PROVIDER_UNAVAILABLE"));
        else {
          const actor = await authenticateNormalAccount(request, gateway);
          response = await aiFormHttp(request, action, actor.id, async (family, binding) => {
            await authorizeAiForm(actor.id, tripId, family, binding);
          });
        }
      } else if (
        /^\/v1\/trips\/[^/]+\/flight-enrichment(?:\/capabilities)?$/.test(url.pathname)
      ) {
        route = "/v1/trips/:tripId/flight-enrichment";
        response = (await createFlightEnrichmentBoundary({
          service: flightEnrichmentService,
          enabled: flightEnrichmentEnabled,
          available: flightEnrichmentAvailable,
          resolve: async (req, tripId) => {
            const actor = await authorizeRead(req, gateway, tripId);
            if (!isNormalAccount(actor))
              throw new Error("ENRICHMENT_NORMAL_ACCOUNT_REQUIRED");
            return {
              accountId: actor.id,
              actorId: actor.id,
              tripId,
              authFence: requestId,
              assertCurrent: async () => {
                req.signal.throwIfAborted();
                const current = await authorizeRead(req, gateway, tripId);
                if (current.id !== actor.id || !isNormalAccount(current))
                  throw new Error("ENRICHMENT_AUTH_CHANGED");
              },
            };
          },
        })(request))!;
      } else if (
        /^\/v2\/capture-jobs\/[^/]+\/inputs\/[^/]+\/processing\/[^/]+$/.test(url.pathname)
      ) {
        route = "/v2/capture-jobs/:jobId/inputs/:inputId/processing/:taskId";
        const actor = await authenticate(request, gateway);
        response = await captureRemoteProcessingBoundary(
          request,
          actor.id,
          captureRemoteProcessing,
        );
      } else if (universalV3IntakePath.test(url.pathname)) {
        route = "/v2/import-batches/:batchId/interpretations/intake";
        const actor = await authenticate(request, gateway);
        response = await universalV3IntakeBoundary(
          request,
          actor.id,
          async (account, trip) => {
            if (!isNormalAccount(actor) || !(await gateway.canReadTrip(account, trip))) return false;
            return !universalV3Execution?.accountMetered ||
              !!(await coreConnection?.read?.advisoryAccess?.(account, trip));
          },
          universalV3Intake,
          universalV3Execution && {
            ...universalV3Execution,
            async available(scope, currentRequest) {
              if (universalV3Execution.ordinary)
                return universalV3Execution.available(scope, currentRequest);
              const capability = await coreConnection?.read?.capabilities?.(scope.accountId, scope.tripId);
              return capability?.activationState === "ENABLED" &&
                capability.enabledAdmissionModes.includes("MANUAL") &&
                capability.enabledCommands.includes("CREATE_ITEM") &&
                await universalV3Execution.available(scope, currentRequest);
            },
          },
          universalV3Execution?.ordinary
            ? async (account, trip) => {
              if (!isNormalAccount(actor) || !(await gateway.canWriteTrip(account, trip))) return false;
              return !universalV3Execution.accountMetered ||
                !!(await coreConnection?.read?.advisoryAccess?.(account, trip));
            }
            : undefined,
          async ({ family, binding }) => {
            if (!isNormalAccount(actor)) throw new AiFormError(403, "TRIP_FORBIDDEN");
            await authorizeAiForm(actor.id, url.searchParams.get("tripId")!.toLowerCase(), family, binding);
          },
          universalV3Execution?.structuredIntake && gateway.readImportTripCalendar
            ? async ({ accountId, tripId }) => {
                const read = coreConnection?.read?.advisoryAccess;
                if (!read || !(await read(accountId, tripId))) return null;
                const dates = await gateway.readImportTripCalendar!(accountId, tripId);
                return (await read(accountId, tripId)) ? dates : null;
              }
            : undefined,
        );
      } else if (
        /^\/v2\/import-batches\/[^/]+\/interpretations(?:\/[^/]+)?$/.test(url.pathname)
      ) {
        route = "/v2/import-batches/:batchId/interpretations";
        if (url.searchParams.has("retainedOriginal")) {
          route = "/v2/import-batches/:batchId/interpretations/:taskId/retained-original";
          response = await retainedPngBoundary(request, url, gateway, coreConnection?.readRetainedPng, requestId);
        } else {
          const prepare = url.pathname.endsWith("/prepare");
          const execute = async () => {
            const actor = await measureSourcePdfPhase("auth", () => authenticate(request, gateway));
            const runtime = await universalRuntimeForRequest?.(
              request, actor.id, requestId, isNormalAccount(actor),
            );
            const canReadTrip = (a: string, t: string) =>
              measureSourcePdfPhase("trip_access", () => gateway.canReadTrip(a, t));
            return prepare
              ? universalPrepareBoundary(request, actor.id, canReadTrip, runtime?.prepare)
              : universalBoundary(
                  request, actor.id, canReadTrip, runtime?.universalImportPort ?? universalImportPort,
                );
          };
          response = prepare
            ? await runSourcePdfTimings(requestId, "start-resume", execute)
            : await execute();
        }
      } else if (
        /^\/v2\/trips\/[^/]+\/universal-source-originals\/png\/(?:result|execute|reconcile)$/.test(
          url.pathname,
        )
      ) {
        route = "/v2/trips/:tripId/universal-source-originals/png/:action";
        const actor = await authenticate(request, gateway);
        response = await sourcePngPreparationBoundary(
          request,
          actor.id,
          (a, t) => gateway.canReadTrip(a, t),
          sourcePngPreparationForRequest,
        );
      } else if (
        /^\/v2\/trips\/[^/]+\/sources\/[^/]+\/representations\/[^/]+\/pdf-v4\/[^/]+\/(?:prepare|reserve|finish|stage|dispatch|observe-retained|advance|status)$/.test(
          url.pathname,
        )
      ) {
        route =
          "/v2/trips/:tripId/sources/:sourceId/representations/:representationId/pdf-v4/:operationId/:resource";
        const action = url.pathname.split("/").at(-1);
        const pdfRequest =
          action === "advance"
            ? new Request(request, {
                signal: AbortSignal.any([request.signal, AbortSignal.timeout(180000)]),
              })
            : request;
        const execute = async () => {
          const authorize = action === "advance" ? authenticateNormalAccount : authenticate;
          const actor = await measureSourcePdfPhase("auth", () =>
            authorize(pdfRequest, gateway),
          );
          return sourcePdfV4PreparationBoundary(
            pdfRequest,
            actor.id,
            (a, t) =>
              measureSourcePdfPhase("trip_access", () => gateway.canReadTrip(a, t)),
            sourcePdfV4PreparationPort,
            sourcePdfV4PreparationForRequest
              ? (proof) => proof
                ? sourcePdfV4PreparationForRequest(pdfRequest, actor.id, proof)
                : sourcePdfV4PreparationForRequest(pdfRequest, actor.id)
              : undefined,
          );
        };
        response =
          action === "dispatch" || action === "observe-retained" || action === "advance"
            ? await runSourcePdfTimings(requestId, action, execute)
            : await execute();
      } else if (
        /^\/v2\/trips\/[^/]+\/sources\/pdf-v2\/(?:verify-original|register-derived|seal)$/.test(
          url.pathname,
        )
      ) {
        route = "/v2/trips/:tripId/sources/pdf-v2/:resource";
        const actor = await authenticate(request, gateway);
        response = await sourcePdfV2Boundary(
          request,
          actor.id,
          (a, t) => gateway.canReadTrip(a, t),
          sourcePdfV2Port,
          sourcePdfV2ForRequest
            ? () => sourcePdfV2ForRequest(request, actor.id)
            : undefined,
        );
      } else if (
        /^\/v2\/trips\/[^/]+\/universal-source-originals\/(?:acquire|result)$/.test(
          url.pathname,
        )
      ) {
        route = "/v2/trips/:tripId/universal-source-originals/:resource";
        const actor = await authenticate(request, gateway);
        const runtime = await universalRuntimeForRequest?.(request, actor.id);
        response = await universalOriginalSourceBoundary(
          request,
          actor.id,
          (a, t) => gateway.canReadTrip(a, t),
          runtime?.universalOriginalSourcePort ?? universalOriginalSourcePort,
        );
      } else if (/^\/v2\/trips\/[^/]+\/general-invite-operations(?:\/(?:recovery|delivery))?$/.test(url.pathname)) {
        route = "/v2/trips/:tripId/general-invite-operations/:resource";
        const actor = await authenticateNormalAccount(request, gateway);
        response = await tripGeneralInviteBoundary(request, actor, generalInvitePort, (event) => { generalInvite = event; });
      } else if (isTargetedMemberLinkRoute(url.pathname)) {
        route = "/v2/trips/:tripId/targeted-member-link";
        const actor = await authenticateNormalAccount(request, gateway);
        response = await targetedMemberLinkBoundary(request, actor, targetedMemberLinkPort, async (signal) => {
          const profile = await accountProfileBootstrapPort?.ensure(actor.id, getBearerToken(request), signal);
          if (profile?.accountId !== actor.id || !profile.ready) throw Error("ACCOUNT_PROFILE_UNVERIFIED");
        });
      } else if (/^\/v2\/trips\/[^/]+\/claim-origins\/(?:verify|[^/]+\/requests\/[^/]+\/people)$/.test(url.pathname)) {
        route = "/v2/trips/:tripId/claim-origins/verify";
        const actor = await authenticateNormalAccount(request, gateway);
        response = await tripClaimOriginBoundary(request, actor, claimOriginPort);
      } else if (/^\/v2\/trips\/[^/]+\/(?:claim-requests(?:\/(?:preview|[^/]+(?:\/(?:decision-view|create-person-context|provisional))?))?|claim-request-operations(?:\/recovery)?)$/.test(url.pathname)) {
        route = "/v2/trips/:tripId/claim-requests/:resource";
        const actor = await authenticateNormalAccount(request, gateway);
        response = await tripClaimResolutionBoundary(
          request,
          actor,
          claimResolutionPort,
          async (signal) => {
            const profile = await accountProfileBootstrapPort?.ensure(
              actor.id, getBearerToken(request), signal,
            );
            if (profile?.accountId !== actor.id || !profile.ready)
              throw Error("ACCOUNT_PROFILE_UNVERIFIED");
          },
          (event) => { claimResolution = event; },
        );
      } else if (
        /^\/v2\/trips\/[^/]+\/(?:directed-invite-recipients|directed-invitations)$/.test(url.pathname) ||
        /^\/v1\/account\/directed-invitations(?:\/[^/]+)?$/.test(url.pathname)
      ) {
        route = url.pathname.endsWith("/directed-invite-recipients")
          ? "/v2/trips/:tripId/directed-invite-recipients"
          : url.pathname.startsWith("/v2/trips/")
            ? "/v2/trips/:tripId/directed-invitations"
            : url.pathname === "/v1/account/directed-invitations"
              ? "/v1/account/directed-invitations"
              : "/v1/account/directed-invitations/:inviteId";
        const actor = await authenticateNormalAccount(request, gateway);
        response = await tripDirectedInviteReadBoundary(request, actor, directedInviteReadPort);
      } else if (
        /^\/v2\/trips\/[^/]+\/member-claim-operations(?:\/recovery)?$/.test(url.pathname)
      ) {
        route = "/v2/trips/:tripId/member-claim-operations/:resource";
        const actor = await authenticateNormalAccount(request, gateway);
        response = await tripMemberClaimBoundary(request, actor, memberClaimPort);
      } else if (/^\/v2\/trips\/[^/]+\/people\/[^/]+\/management(?:\/operations\/[^/]+)?$/.test(url.pathname)) {
        route = "/v2/trips/:tripId/people/:personId/management";
        const actor = await authenticateNormalAccount(request, gateway);
        response = await tripPersonManagementBoundary(request, actor.id, tripPersonCloudCreatePort?.management);
      } else if (
        !(request.method === "GET" && url.pathname.endsWith("/people")) &&
        /^\/v2\/trips\/[^/]+\/(?:people|person-create-operations\/[^/]+)$/.test(
          url.pathname,
        )
      ) {
        route = "/v2/trips/:tripId/people/:resource";
        response = await runSourcePdfTimings(
          requestId, request.method === "POST" ? "person-write" : "person-receipt-read",
          async () => {
            const actor = await measureSourcePdfPhase("auth", () => authenticateNormalAccount(request, gateway));
            return tripPersonCloudCreateBoundary(
              request,
              actor.id,
              (a, t) => measureSourcePdfPhase("trip_access", () => gateway.canReadTrip(a, t)),
              tripPersonCloudCreatePort,
            );
          },
        );
      } else if (/^\/v2\/capture-inputs\/[^/]+\/material$/.test(url.pathname)) {
        route = "/v2/capture-inputs/:inputId/material";
        const actor = await authenticate(request, gateway);
        response = await captureCustodyBoundary(
          request,
          actor.id,
          captureMaterialCustody,
        );
      } else if (/^\/v2\/trips\/[^/]+\/capabilities$/.test(url.pathname)) {
        route = "/v2/trips/:tripId/capabilities";
        response = await runSourcePdfTimings(requestId, "trip-beta-capabilities", async () => {
          const actor = await measureSourcePdfPhase("auth", () => authenticateNormalAccount(request, gateway));
          return tripBetaCapabilitiesBoundary(request, actor.id, gateway, coreConnection?.read, tripBetaRuntimeAvailability);
        });
      } else if (/^\/v2\/trips\/[^/]+\/people\/display-names$/.test(url.pathname)) {
        route = "/v2/trips/:tripId/people/display-names";
        const actor = await authenticateNormalAccount(request, gateway);
        response = await tripMemberProfileDisplayNamesBoundary(request, actor.id, coreConnection?.read?.memberProfileDisplayNames);
      } else if (/^\/v2\/trips\/[^/]+\/people$/.test(url.pathname)) {
        route = "/v2/trips/:tripId/people";
        response = await runSourcePdfTimings(requestId, "trip-people", async () => {
          const actor = await measureSourcePdfPhase("auth", () => authenticateNormalAccount(request, gateway));
          return tripPeopleBoundary(
            request, actor.id,
            (a, t) => measureSourcePdfPhase("trip_access", () => gateway.canReadTrip(a, t)),
            coreConnection?.read,
            tripPersonCloudCreatePort?.existingOwnerV2,
            coreConnection?.memberAccess ? true : undefined,
            tripPersonCloudCreatePort?.additive?.available,
          );
        });
      } else if (/^\/v2\/trips\/[^/]+\/items(?:\/[^/]+(?:\/lifecycle)?)?$/.test(url.pathname)) {
        route = "/v2/trips/:tripId/items/:itemId";
        const actor = await authenticateNormalAccount(request, gateway);
        response = await tripItemsBoundary(
          request, actor.id, (a, t) => gateway.canReadTrip(a, t), coreConnection?.read,
        );
      } else if (url.pathname === "/v2/trips" && request.method === "GET") {
        route = "/v2/trips:list";
        const actor = await authenticateNormalAccount(request, gateway);
        response = await tripDiscoveryBoundary(
          request,
          actor.id,
          gateway.discoverTrips
            ? { discoverTrips: gateway.discoverTrips.bind(gateway) }
            : undefined,
        );
      } else if (
        /^\/v2\/trips\/[^/]+\/metadata$/.test(url.pathname) ||
        /^\/v2\/trip-metadata-operations\/[^/]+$/.test(url.pathname)
      ) {
        route = "/v2/trips/:tripId/metadata";
        const execute = async () => {
          const actor = await measureSourcePdfPhase("auth", () => authenticateNormalAccount(request, gateway));
          return ["2", "3"].includes(request.headers.get("OTR-Trip-Metadata-Version") ?? "")
            ? tripMetadataV2Boundary(
                request,
                actor.id,
                tripMetadataV2Port,
                managedWriteAdmission,
              )
            : tripMetadataBoundary(request, actor.id, tripMetadataPort);
        };
        response =
          request.method === "GET" && /^\/v2\/trips\/[^/]+\/metadata$/.test(url.pathname)
            ? await runSourcePdfTimings(requestId, "metadata-read", execute)
            : request.method === "POST" && managedWriteAdmission
              ? await runSourcePdfTimings(requestId, "metadata-write", execute)
              : await execute();
      } else if (/^\/v2\/trips\/[^/]+\/(?:delete|delete-operations\/[^/]+)$/.test(url.pathname)) {
        route = "/v2/trips/:tripId/delete";
        const actor = await authenticateNormalAccount(request, gateway);
        response = await tripLifecycleBoundary(
          request, actor.id, tripLifecyclePort, managedWriteAdmission, true,
        );
      } else if (/^\/v2\/trips\/[^/]+\/(?:lifecycle|lifecycle-operations\/[^/]+)$/.test(url.pathname)) {
        route = "/v2/trips/:tripId/lifecycle";
        const actor = await authenticateNormalAccount(request, gateway);
        response = await tripLifecycleBoundary(
          request, actor.id, tripLifecyclePort, managedWriteAdmission,
        );
      } else if (
        url.pathname === "/v2/trips" ||
        /^\/v2\/trip-create-operations\/[^/]+$/.test(url.pathname) ||
        /^\/v2\/trips\/[^/]+\/create-receipt$/.test(url.pathname)
      ) {
        route = "/v2/trips:create";
        const actor = await authenticateNormalAccount(request, gateway);
        const execute = () =>
          tripCreateBoundary(request, actor.id, tripCreatePort, managedWriteAdmission);
        response =
          request.method === "GET" && /^\/v2\/trips\/[^/]+\/create-receipt$/.test(url.pathname)
            ? await runSourcePdfTimings(requestId, "parent-receipt-read", execute)
            : await execute();
      } else if (uploadPath.test(url.pathname) || personalPath.test(url.pathname)) {
        route = personalPath.test(url.pathname) ? "/v2/me/documents" : "/v2/:scope/document-uploads/:operation";
        const actor = await authenticateNormalAccount(request, gateway);
        response = documentUploads && !managedWriteAdmission
          ? await documentUploads(request, actor.id)
          : new Response(null, {status:404,headers:{"Cache-Control":"private, no-store"}});
      } else if (/^\/v2\/trips\/[^/]+\/documents\/[^/]+\/original$/.test(url.pathname)) {
        route = "/v2/trips/:tripId/documents/:documentId/original";
        const actor = await authenticate(request, gateway);
        response = await tripDocumentOriginalBoundary(
          request,
          actor.id,
          (a, t) => gateway.canReadTrip(a, t),
          documentOriginalReader,
        );
      } else if (
        /^\/v2\/trips\/[^/]+\/sources\/(?:acquire|runs\/publish)$/.test(url.pathname)
      ) {
        route = "/v2/trips/:tripId/sources/:resource";
        const actor = await authenticate(request, gateway);
        response = await flightTextSourceBoundary(
          request,
          actor.id,
          (a, t) => gateway.canReadTrip(a, t),
          flightTextSourceConnection,
        );
      } else if (/^\/v2\/trips\/[^/]+\/core\//.test(url.pathname)) {
        route = "/v2/trips/:tripId/core/:resource";
        const actor = await authenticateNormalAccount(request, gateway);
        const execute = () =>
          coreHttpBoundary(
            request,
            actor.id,
            (a, t) => gateway.canReadTrip(a, t),
            coreConnection,
            managedWriteAdmission,
          );
        response =
          await runSourcePdfTimings(requestId,
            url.pathname.endsWith("/capabilities") ? "core-capabilities" :
              url.pathname.endsWith("/commands") ? "core-command" :
                /\/core\/operations\//.test(url.pathname) ? "core-receipt" : "core-read",
            execute);
      } else if (/^\/v2\/trips\/[^/]*\/source-import-catalogs$/.test(url.pathname)) {
        route = "/v2/trips/:tripId/source-import-catalogs";
        response = await readPublicationBoundary(request, gateway);
      } else if (
        /^\/v2\/trips\/[^/]+\/(?:persons\/[^/]+\/participation-commands|person-participation-operations\/[^/]+|person-participation-capabilities)$/.test(
          url.pathname,
        )
      ) {
        route = "/v2/trips/:tripId/participation-runtime";
        response = await participationBoundary(request, gateway, participationGateway);
      } else if (
        /^\/v2\/trips\/[^/]+\/(canonical-events|canonical-event-operations)(?:\/[^/]+)?$/.test(
          url.pathname,
        )
      ) {
        route = "/v2/trips/:tripId/canonical-read/:target";
        response = await readCanonicalBoundary(request, gateway);
      } else if (request.method === "GET" && url.pathname === "/health") {
        route = "health";
        response = json(200, { status: "ok", environment: "development" });
      } else if (
        ["GET", "HEAD"].includes(request.method) &&
        /\/v2\/trips\/[^/]+\/receipts\/[^/]+\/content$/.test(url.pathname)
      ) {
        route = "/v2/trips/:tripId/receipts/:receiptId/content";
        response = await readReceiptContent(request, gateway);
      } else if (
        ["GET", "POST"].includes(request.method) &&
        /^\/v2\/trips\/[^/]+\/settlement-review$/.test(url.pathname)
      ) {
        route = "/v2/trips/:tripId/settlement-review";
        response = await personalSettlementReview(request, gateway, publicMcpLedgerProjection);
      } else if (
        ["GET", "POST"].includes(request.method) &&
        /^\/v2\/trips\/[^/]+\/expenses\/[^/]+\/economic-date$/.test(url.pathname)
      ) {
        route = "/v2/trips/:tripId/expenses/:expenseId/economic-date";
        response = await completeLedgerEconomicDate(request, gateway);
      } else if (
        request.method === "GET" &&
        /\/expenses\/[^/]+\/conflicts$/.test(url.pathname)
      ) {
        route = "/v2/trips/:tripId/expenses/:expenseId/conflicts";
        response = await readExpenseConflicts(request, gateway);
      } else if (/^\/v2\/trips\/[^/]+\/ledger\/operations\/[^/]+$/.test(url.pathname)) {
        route = "/v2/trips/:tripId/ledger/operations/:operationId";
        const actor = await authenticateNormalAccount(request, gateway);
        response = await ledgerOperationReadBoundary(request, actor.id, gateway);
      } else if (request.method === "GET" && isLedgerBetaReadPath(url.pathname, url.searchParams)) {
        route = redactLogRoute(url.pathname);
        const actor = await authenticateNormalAccount(request, gateway);
        response = await ledgerBetaReadBoundary(request, actor.id, gateway, publicMcpLedgerProjection);
      } else if (request.method === "GET" && url.pathname.startsWith("/v2/")) {
        route = redactLogRoute(url.pathname);
        response = await readEntity(
          request,
          gateway,
          (userId, period, from, to) => readMyLedgerSingleFlight(
            userId,
            period,
            from,
            to,
            request.signal,
            (leader, flight, keyCount) => {
              myLedgerFlightLog = { leader, flight, keyCount };
            },
          ),
          publicMcpLedgerProjection,
        );
      } else if (
        request.method === "POST" &&
        /^\/v2\/trips\/[^/]+\/ledger\/personal-payments\/[^/]+\/attachments$/.test(
          url.pathname,
        )
      ) {
        route = "/v2/trips/:tripId/ledger/personal-payments/:id/attachments";
        response = await linkPersonalPaymentAttachment(request, gateway);
      } else if (
        request.method === "DELETE" &&
        /^\/v2\/trips\/[^/]+\/ledger\/personal-payments\/[^/]+\/attachments\/[^/]+$/.test(
          url.pathname,
        )
      ) {
        route = "/v2/trips/:tripId/ledger/personal-payments/:id/attachments/:assetId";
        response = await unlinkPersonalPaymentAttachment(request, gateway);
      } else if (
        ["POST", "PATCH", "DELETE"].includes(request.method) &&
        /^\/v2\/trips\/[^/]+\/ledger\/personal-payments(?:\/[^/]+)?$/.test(url.pathname)
      ) {
        route = "/v2/trips/:tripId/ledger/personal-payments/:id";
        response = await mutatePersonalSettlementPayment(request, gateway);
      } else if (
        request.method === "POST" &&
        /^\/v2\/trips\/[^/]+\/ledger\/rate-lookup$/.test(url.pathname)
      ) {
        route = "/v2/trips/:tripId/ledger/rate-lookup";
        response = await lookupLedgerRate(request, gateway);
      } else if (
        request.method === "POST" &&
        /^\/v2\/trips\/[^/]+\/ledger\/journey-currency\/(preview|preview-readonly|commit)$/.test(
          url.pathname,
        )
      ) {
        route = "/v2/trips/:tripId/ledger/journey-currency/:action";
        response = await mutateJourneyCurrency(request, gateway, managedWriteAdmission);
      } else if (
        request.method === "POST" &&
        (/^\/v2\/trips\/[^/]+\/review-findings$/.test(url.pathname) ||
          /\/v2\/trips\/[^/]+\/review-findings\/[^/]+\/actions$/.test(url.pathname) ||
          /\/v2\/trips\/[^/]+\/ledger\/review\/refresh$/.test(url.pathname))
      ) {
        route = "/v2/trips/:tripId/review-findings";
        response = await mutateLedgerReview(request, gateway);
      } else if (
        ["POST", "PUT", "DELETE"].includes(request.method) &&
        /\/v2\/trips\/[^/]+\/receipts/.test(url.pathname)
      ) {
        route = "/v2/trips/:tripId/receipts";
        response = await mutateReceipt(request, gateway);
      } else if (
        request.method === "POST" &&
        /^\/v2\/trips\/[^/]+\/settlements(?:\/(?:preview|fx-preflight))?$/.test(
          url.pathname,
        )
      ) {
        route = "/v2/trips/:tripId/settlements";
        response = await mutateLedgerSettlement(request, gateway);
      } else if (
        request.method === "POST" &&
        /^\/v2\/trips\/[^/]+\/settlements\/[^/]+\/corrections(?:\/confirm)?$/.test(
          url.pathname,
        )
      ) {
        route = "/v2/trips/:tripId/settlements/:rootId/corrections";
        response = await mutateSettlementCorrection(request, gateway);
      } else if (
        request.method === "POST" &&
        /^\/v2\/trips\/[^/]+\/settlements\/[^/]+\/adjustments(?:\/preview)?$/.test(
          url.pathname,
        )
      ) {
        route = "/v2/trips/:tripId/settlements/:rootId/adjustments";
        response = await mutateSettlementAdjustment(request, gateway);
      } else if (
        request.method === "POST" &&
        (/^\/v2\/trips\/[^/]+\/transfers\/[^/]+\/payments$/.test(url.pathname) ||
          /^\/v2\/trips\/[^/]+\/transfer-payments\/[^/]+\/(confirm|reject|dispute|correct)$/.test(
            url.pathname,
          ))
      ) {
        route = "/v2/trips/:tripId/transfer-payments";
        response = await mutateSettlementPayment(request, gateway);
      } else if (
        request.method === "POST" &&
        /^\/v2\/trips\/[^/]+\/settlements\/[^/]+\/reopen$/.test(url.pathname)
      ) {
        route = "/v2/trips/:tripId/settlements/:id/reopen";
        throw new HttpError(
          409,
          "SETTLEMENT_REOPEN_NOT_ALLOWED",
          "Finalized Settlements are never reopened.",
        );
      } else if (request.method === "POST" && url.pathname.startsWith("/v2/dev/")) {
        route = "/v2/dev/trips/:tripId/expenses/:expenseId/finalized-guard-fixture";
        response = await createFinalizedGuardFixture(request, gateway);
      } else if (
        request.method === "POST" &&
        /\/expenses\/[^/]+\/(payment-records|valuations)$/.test(url.pathname)
      ) {
        route = "/v2/trips/:tripId/expenses/:expenseId/evidence";
        response = await createLedgerEvidence(request, gateway, managedWriteAdmission);
      } else if (
        request.method === "POST" &&
        url.pathname.endsWith("/conflict-resolution")
      ) {
        route = "/v2/trips/:tripId/expenses/:expenseId/conflict-resolution";
        response = await resolveLedgerExpenseConflict(request, gateway, managedWriteAdmission);
      } else if (
        request.method === "POST" &&
        (url.pathname.endsWith("/corrections") ||
          /\/corrections\/[^/]+\/(accept|reject|withdraw)$/.test(url.pathname))
      ) {
        route = "/v2/trips/:tripId/corrections";
        response = await mutateLedgerCorrection(request, gateway);
      } else if (
        ["PUT", "DELETE"].includes(request.method) ||
        (request.method === "POST" && /\/expenses\/[^/]+\/restore$/.test(url.pathname))
      ) {
        route = "/v2/trips/:tripId/expenses/:expenseId";
        response = await mutateLedgerExpense(request, gateway, managedWriteAdmission);
      } else if (request.method === "POST" && url.pathname.startsWith("/v2/")) {
        route = "/v2/trips/:tripId/expenses";
        response = await createLedgerExpense(request, gateway, managedWriteAdmission);
      } else {
        const match = url.pathname.match(routePattern);
        if (request.method !== "POST" || !match) {
          throw new HttpError(404, "NOT_FOUND", "The endpoint does not exist.");
        }

        const [, tripId, resource] = match;
        route = resource;
        response = await createEntity(
          request,
          gateway,
          resource === "expenses" ? "expense" : "itinerary",
          tripId,
        );
      }
    } catch (error) {
      const normalized =
        error instanceof PublicationCatalogError
          ? new HttpError(error.status, error.code, error.message)
          : error instanceof EventCollectionError
            ? new HttpError(error.status, error.code, error.message)
            : error instanceof HttpError
              ? error
              : error instanceof BackendError
                ? new HttpError(error.status, error.code, error.message, error.details)
                : new HttpError(
                    503,
                    "BACKEND_UNAVAILABLE",
                    "The backend is unavailable.",
                  );
      const cause = error instanceof Error ? error.cause : null;
      const stage = cause && typeof cause === "object" && "stage" in cause ? cause.stage : null;
      const expenseFailure = ["expense_replay", "expense_causal_base", "expense_execute"].some(
        (value) => value === stage,
      );
      const settlementReviewFailure =
        route === "/v2/trips/:tripId/settlement-review" &&
        request.method === "GET" &&
        [
          "settlement_review_preview_reference",
          "settlement_review_finalized_head",
          "settlement_review_preview_source",
          "settlement_review_preview_projection",
          "settlement_review_lineage",
          "settlement_review_financial_source",
          "settlement_review_expense_titles",
          "settlement_review_statement",
          "settlement_review_checkpoint",
          "settlement_review_members",
          "settlement_review_coverage",
        ].some((value) => value === stage);
      if (normalized.status === 503 && (expenseFailure || settlementReviewFailure)) {
        const code =
          cause && typeof cause === "object" && "databaseCode" in cause ? cause.databaseCode : null;
        console.error(
          JSON.stringify({
            level: "error",
            event: expenseFailure ? "expense_backend_failure" : "settlement_review_backend_failure",
            requestId,
            stage,
            databaseCode:
              typeof code === "string" && /^(?:[A-Z0-9]{5}|PGRST[0-9]{3})$/.test(code)
                ? code
                : null,
          }),
        );
      }
      response = json(normalized.status, {
        error: {
          code: normalized.code,
          message: normalized.message,
          requestId,
          ...(normalized.details &&
          typeof normalized.details === "object" &&
          "error" in normalized.details
            ? ((normalized.details as { error: Record<string, unknown> }).error ?? {})
            : {}),
        },
      });
    }

    if (route === "/v2/trips/:tripId/source-import-catalogs") {
      response.headers.set("Cache-Control", "private, no-store");
      response.headers.set("Vary", "Authorization");
    }
    response.headers.set("X-Request-Id", requestId);
    log?.({
      requestId,
      route,
      ...(mcpMethod ? { method: mcpMethod } : {}),
      ...(mcpFailureStage && response.status >= 500 ? { mcpFailureStage } : {}),
      ...(generalInvite ? { generalInvite } : {}),
      ...(claimResolution ? { claimResolution } : {}),
      status: response.status,
      durationMs: now() - startedAt,
      ...(myLedgerFlightLog
        ? {
            singleFlightLeader: myLedgerFlightLog.leader,
            singleFlightJoinCount: myLedgerFlightLog.flight.joinCount,
            singleFlightCancelCount: myLedgerFlightLog.flight.cancelCount,
            requestCancelled: request.signal.aborted,
            inFlightKeyCount: myLedgerFlightLog.keyCount,
          }
        : {}),
    });
    return response;
  };
}
