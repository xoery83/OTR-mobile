-- Protected migration. Run in the same transaction as the owning standing-scope routines.
-- Existing finite rows retain their acceptance deadlines and original hashes.
DO $expiry$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.flight_activation_scopes'::regclass
      AND conname = 'flight_activation_scopes_expires_at_check'
      AND convalidated
      AND pg_catalog.pg_get_constraintdef(oid) = 'CHECK (isfinite(expires_at))'
  ) THEN
    RAISE EXCEPTION 'STANDING_AI_EXPIRY_PREIMAGE';
  END IF;
END
$expiry$;

ALTER TABLE public.flight_activation_scopes
  DROP CONSTRAINT flight_activation_scopes_expires_at_check,
  ADD CONSTRAINT flight_activation_scopes_expires_at_check
  CHECK (
    isfinite(expires_at)
    OR (
      environment = 'DEV'
      AND workload IN ('UNIVERSAL_IMPORT_V1', 'FLIGHT_ENRICHMENT_V1')
      AND expires_at = 'infinity'::timestamptz
    )
  );
