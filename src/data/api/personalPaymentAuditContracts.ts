import { z } from "zod";

// PostgreSQL JSON text preserves the immutable snapshot's numeric(38,18) evidence.
const personalPaymentAuditEventFields = z.strictObject({
  id: z.uuid(),
  recordId: z.uuid(),
  journeyId: z.uuid(),
  priorRevision: z.number().int().positive().safe().nullable(),
  revision: z.number().int().positive().safe(),
  eventType: z.enum(["CREATED", "UPDATED", "DELETED"]),
  actorUserId: z.uuid(),
  actorMemberId: z.uuid(),
  operationId: z.uuid(),
  reason: z.string().max(2000).nullable(),
  changedFields: z.array(z.string()).max(100),
  recordSnapshotJson: z
    .string()
    .min(2)
    .max(1048576)
    .refine((value) => {
      try {
        const parsed = JSON.parse(value);
        return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed);
      } catch {
        return false;
      }
    }),
  createdAt: z.iso.datetime({ offset: true }),
});

function validateAuditSnapshot(
  event: Pick<z.infer<typeof personalPaymentAuditEventFields>,
    "recordSnapshotJson" | "recordId" | "journeyId" | "revision" | "operationId" | "eventType" | "priorRevision">,
  ctx: z.RefinementCtx,
  allowedFields?: ReadonlySet<string>,
) {
  let snapshot: Record<string, unknown>;
  try {
    const value: unknown = JSON.parse(event.recordSnapshotJson);
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    snapshot = value as Record<string, unknown>;
  } catch {
    return;
  }
  if (allowedFields && Object.entries(snapshot).some(([key, value]) =>
    !allowedFields.has(key) || (value !== null && typeof value !== "number" && typeof value !== "string")
  )) {
    ctx.addIssue({ code: "custom", message: "Invalid public audit snapshot fields" });
  }
  if (
    snapshot.id !== event.recordId ||
    snapshot.journey_id !== event.journeyId ||
    snapshot.revision !== event.revision ||
    snapshot.last_operation_id !== event.operationId ||
    (event.eventType === "CREATED"
      ? event.priorRevision !== null || event.revision !== 1
      : event.priorRevision === null || event.revision !== event.priorRevision + 1)
  )
    ctx.addIssue({
      code: "custom",
      message: "Audit snapshot identity/revision mismatch",
    });
}

export const personalPaymentAuditEventSchema = personalPaymentAuditEventFields.superRefine(validateAuditSnapshot);
export type PersonalPaymentAuditEvent = z.infer<typeof personalPaymentAuditEventSchema>;

export const publicPersonalPaymentSnapshotKeys = [
  "id", "journey_id", "owner_member_id", "counterparty_member_id",
  "direction", "amount_minor", "currency", "scale", "occurred_at",
  "economic_date", "economic_date_source", "recorded_equivalent_minor",
  "recorded_equivalent_currency", "recorded_equivalent_scale",
  "reference_rate_decimal", "reference_rate_date", "revision", "deleted_at",
  "last_operation_id", "created_at", "updated_at",
] as const;
const publicSnapshotFields = new Set<string>(publicPersonalPaymentSnapshotKeys);

export const publicPersonalPaymentAuditEventSchema = personalPaymentAuditEventFields
  .omit({ actorUserId: true })
  .extend({ reason: z.null() })
  .superRefine((event, ctx) => validateAuditSnapshot(event, ctx, publicSnapshotFields));
