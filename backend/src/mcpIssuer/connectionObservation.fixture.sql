CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role;
CREATE ROLE otr_trip_core_v2_gateway NOLOGIN;
CREATE ROLE otr_trip_metadata_gateway NOLOGIN;
CREATE ROLE otr_trip_create_gateway NOLOGIN;
CREATE ROLE otr_mcp_operation_approval_gateway NOLOGIN;
CREATE SCHEMA auth;
CREATE TABLE auth.users (id uuid PRIMARY KEY, is_anonymous boolean, deleted_at timestamptz, banned_until timestamptz);
CREATE TABLE auth.sessions (id uuid PRIMARY KEY, user_id uuid, oauth_client_id uuid, not_after timestamptz);
CREATE TABLE public.otr_mcp_managed_consents (
  id uuid PRIMARY KEY,
  session_key text UNIQUE,
  state text,
  oauth_session jsonb,
  native_snapshot jsonb,
  policy jsonb,
  consent_expires_at timestamptz,
  decided_at timestamptz,
  revoked_at timestamptz
);
