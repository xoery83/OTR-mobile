import { z } from "zod";
import {
  finalizedSettlementSchema,
  personalSettlementReviewResponseSchema,
  settlementPaymentSchema,
  type FinalizedSettlementDto,
  type PersonalSettlementReviewResponse,
  type SettlementPaymentDto,
} from "../../src/data/api/ledgerSettlementContracts";

export const publicSettlementPaymentSchema = z.strictObject(settlementPaymentSchema.shape)
  .omit({ reportedByUserId: true, reportingReason: true, evidenceAssetId: true, notes: true })
  .extend({
    repaymentValuation: z.strictObject(settlementPaymentSchema.shape.repaymentValuation.unwrap().shape)
      .omit({ reason: true, sourceLabel: true }).nullable(),
    discharge: z.strictObject(settlementPaymentSchema.shape.discharge.unwrap().shape)
      .omit({ confirmedByUserId: true, reason: true }).nullable(),
  });
const publicSettlementTransferSchema = z.strictObject(finalizedSettlementSchema.shape.transfers.element.shape)
  .extend({ payments: z.array(publicSettlementPaymentSchema) });
export const publicSettlementAuditEventSchema = z.strictObject(finalizedSettlementSchema.shape.auditEvents.element.shape)
  .omit({ actorUserId: true, reason: true });
export const publicFinalizedSettlementSchema = z.strictObject(finalizedSettlementSchema.shape)
  .omit({ finalizedBy: true, adjustmentReason: true })
  .extend({
    transfers: z.array(publicSettlementTransferSchema),
    auditEvents: z.array(publicSettlementAuditEventSchema),
  });

export const publicPersonalSettlementReviewSchema = z.strictObject(personalSettlementReviewResponseSchema.shape)
  .extend({
    checkpoint: z.strictObject(personalSettlementReviewResponseSchema.shape.checkpoint.unwrap().shape)
      .omit({ reviewerUserId: true }).nullable(),
  });

function projectSettlementPayment({
  reportedByUserId: _reporter,
  reportingReason: _reason,
  evidenceAssetId: _asset,
  notes: _notes,
  repaymentValuation,
  discharge,
  ...payment
}: SettlementPaymentDto): z.infer<typeof publicSettlementPaymentSchema> {
  let publicValuation = null;
  if (repaymentValuation) {
    const { reason: _rateReason, sourceLabel: _rateLabel, ...details } = repaymentValuation;
    publicValuation = details;
  }
  let publicDischarge = null;
  if (discharge) {
    const { confirmedByUserId: _confirmer, reason: _confirmationReason, ...details } = discharge;
    publicDischarge = details;
  }
  return { ...payment, repaymentValuation: publicValuation, discharge: publicDischarge };
}

export function projectPublicMcpSettlement({ finalizedBy: _owner, adjustmentReason: _reason, ...settlement }: FinalizedSettlementDto) {
  return {
    ...settlement,
    transfers: settlement.transfers.map((transfer) => ({
      ...transfer,
      payments: transfer.payments.map(projectSettlementPayment),
    })),
    auditEvents: settlement.auditEvents.map(({ actorUserId: _actor, reason: _auditReason, ...event }) => event),
  };
}

export function projectPublicMcpPersonalSettlementReview(review: PersonalSettlementReviewResponse) {
  if (!review.checkpoint) return publicPersonalSettlementReviewSchema.parse(review);
  const { reviewerUserId: _reviewer, ...checkpoint } = review.checkpoint;
  return publicPersonalSettlementReviewSchema.parse({ ...review, checkpoint });
}
