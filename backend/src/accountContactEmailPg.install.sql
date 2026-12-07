-- Protected install candidate. Run as the schema owner in one transaction.
-- Provisioning a dedicated Backend login and enabling the route are separate actions.
BEGIN;

CREATE ROLE otr_account_contact_email_gateway NOLOGIN NOINHERIT;
CREATE SCHEMA otr_contact_email;
REVOKE ALL ON SCHEMA otr_contact_email FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE otr_contact_email.account_state (
  account_id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  state jsonb NOT NULL CHECK (jsonb_typeof(state) = 'object')
);

CREATE TABLE otr_contact_email.operations (
  account_id uuid REFERENCES auth.users (id) ON DELETE CASCADE,
  operation_id uuid,
  intent_mac text NOT NULL CHECK (intent_mac ~ '^[a-f0-9]{64}$'),
  receipt jsonb NOT NULL,
  PRIMARY KEY (account_id, operation_id),
  CHECK (
    (jsonb_typeof(receipt) = 'object'
    AND receipt->>'accountId' = account_id::text
    AND receipt->>'operationId' = operation_id::text
    AND receipt->>'status' IN (
      'SEND_UNKNOWN', 'SENT', 'SEND_REJECTED', 'RATE_LIMITED', 'ALREADY_VERIFIED',
      'VERIFIED', 'INVALID_CODE', 'EXHAUSTED', 'EXPIRED', 'CHALLENGE_UNAVAILABLE'
    )) IS TRUE
  )
);

-- Only a keyed recipient digest is held here. It is shared for anti-abuse across Accounts.
CREATE TABLE otr_contact_email.recipient_cooldown (
  recipient_mac text PRIMARY KEY CHECK (recipient_mac ~ '^[a-f0-9]{64}$'),
  next_allowed_at timestamptz NOT NULL
);

REVOKE ALL ON ALL TABLES IN SCHEMA otr_contact_email FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE otr_contact_email.account_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE otr_contact_email.operations ENABLE ROW LEVEL SECURITY;
-- This additional query guard depends on the trusted Backend setting the actor after Auth.
CREATE POLICY account_state_bound ON otr_contact_email.account_state
  TO otr_account_contact_email_gateway
  USING (account_id::text = current_setting('otr.contact_email_account_id', true));
CREATE POLICY operations_bound ON otr_contact_email.operations
  TO otr_account_contact_email_gateway
  USING (account_id::text = current_setting('otr.contact_email_account_id', true));

GRANT USAGE ON SCHEMA otr_contact_email TO otr_account_contact_email_gateway;
GRANT SELECT, INSERT, UPDATE (state) ON otr_contact_email.account_state
  TO otr_account_contact_email_gateway;
GRANT SELECT, INSERT, UPDATE (receipt) ON otr_contact_email.operations
  TO otr_account_contact_email_gateway;
GRANT SELECT, INSERT, UPDATE (next_allowed_at) ON otr_contact_email.recipient_cooldown
  TO otr_account_contact_email_gateway;

COMMIT;
