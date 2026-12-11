-- Auth-owned candidate. Apply only in isolation after the issuer storage migration.
-- Requires the owning GoTrue version's account and session lifecycle checks.
BEGIN;

CREATE FUNCTION mcp_oauth_state.mcp_issuer_identity_is_current(p_account uuid, p_session uuid)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
  SELECT CASE
    WHEN p_account IS NULL OR p_session IS NULL THEN 'UNKNOWN'
    WHEN account.id IS NULL OR account.is_anonymous IS DISTINCT FROM FALSE
      OR account.deleted_at IS NOT NULL
      OR account.banned_until > statement_timestamp() THEN 'DISABLED'
    WHEN session.id IS NULL THEN 'REVOKED'
    WHEN session.not_after <= statement_timestamp() THEN 'EXPIRED'
    ELSE 'ACTIVE'
  END
  FROM (VALUES (p_account, p_session)) AS wanted(account_id, session_id)
  LEFT JOIN auth.users AS account ON account.id = wanted.account_id
  LEFT JOIN auth.sessions AS session ON session.id = wanted.session_id
    AND session.user_id = account.id
    AND session.oauth_client_id IS NULL;
$function$;

REVOKE ALL ON FUNCTION mcp_oauth_state.mcp_issuer_identity_is_current(uuid,uuid)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION mcp_oauth_state.mcp_issuer_identity_is_current(uuid,uuid)
TO otr_mcp_oauth_state;
-- The connection snapshot can be owned by postgres while this helper is owned by supabase_admin.
GRANT EXECUTE ON FUNCTION mcp_oauth_state.mcp_issuer_identity_is_current(uuid,uuid)
TO postgres;

COMMIT;
