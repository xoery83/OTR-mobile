-- Dormant extension of the existing Ledger change feed.
-- Install only with the compatible reader and approved erasure integration.
BEGIN;

ALTER TABLE public.ledger_changes DROP CONSTRAINT ledger_changes_entity_type_check;
ALTER TABLE public.ledger_changes ADD CONSTRAINT ledger_changes_entity_type_check CHECK (
  entity_type IN (
    'EXPENSE', 'CORRECTION', 'SETTLEMENT', 'TRANSFER', 'TRANSFER_PAYMENT',
    'HOUSEHOLD', 'RATE_QUOTE', 'PAYMENT_RECORD', 'RECEIPT', 'REVIEW_FINDING',
    'JOURNEY_CURRENCY', 'PERSONAL_SETTLEMENT_PAYMENT',
    'PERSONAL_SETTLEMENT_PAYMENT_ATTACHMENT', 'PERSONAL_SETTLEMENT_PAYMENT_FX_PROJECTION'
  )
  OR (entity_type = 'ACCOUNT_ERASURE' AND revision = 1 AND NOT is_tombstone)
);

COMMIT;
