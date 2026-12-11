BEGIN;
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '5s';

DO $preimage$
BEGIN
  IF current_database() <> 'postgres' OR current_user <> 'postgres'
    OR NOT EXISTS (
      SELECT 1 FROM pg_proc
      WHERE oid = 'public.otr_mcp_managed_resource_aud(jsonb)'::regprocedure
        AND md5(prosrc) = 'dee8def6a5e44faff6491e35103a41e0'
        AND proowner = 'postgres'::regrole AND NOT prosecdef AND provolatile = 's'
        AND proconfig = ARRAY['search_path=pg_catalog']
        AND proacl::text = '{postgres=X/postgres,supabase_auth_admin=X/postgres}'
    )
    OR NOT EXISTS (
      SELECT 1 FROM pg_attribute
      WHERE attrelid = 'auth.sessions'::regclass AND attname = 'resource'
        AND atttypid = 'text'::regtype AND NOT attisdropped
    )
    OR NOT EXISTS (
      SELECT 1 FROM pg_proc
      WHERE oid = 'public.otr_mcp_managed_client_deny()'::regprocedure
        AND md5(prosrc) = 'ffbb6c073b708102a495c654710501b0'
    )
    OR NOT EXISTS (
      SELECT 1 FROM pg_db_role_setting
      WHERE setrole = 'authenticator'::regrole
        AND setdatabase = (SELECT oid FROM pg_database WHERE datname = current_database())
        AND 'pgrst.db_pre_request=public.otr_mcp_managed_client_deny' = ANY(setconfig)
    )
    OR NOT EXISTS (
      SELECT 1 FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
      WHERE p.polrelid = 'storage.objects'::regclass AND p.polname = 'otr_mcp_managed_client_deny'
        AND c.relrowsecurity AND NOT p.polpermissive AND p.polcmd = '*'
        AND p.polroles = ARRAY['authenticated'::regrole::oid]
        AND md5(pg_get_expr(p.polqual,p.polrelid)) = '4df7b83b05657175e94d8d43726db10c'
        AND md5(pg_get_expr(p.polwithcheck,p.polrelid)) = '4df7b83b05657175e94d8d43726db10c'
    )
  THEN RAISE EXCEPTION 'MCP_RESOURCE_ISSUER_PREIMAGE_DRIFT';
  END IF;
END
$preimage$;

CREATE OR REPLACE FUNCTION public.otr_mcp_managed_resource_aud(event jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path TO pg_catalog
AS $hook$
DECLARE claims jsonb := event->'claims';
BEGIN
 IF jsonb_typeof(claims) IS DISTINCT FROM 'object' THEN
   RAISE EXCEPTION 'MCP_AUD_HOOK_INVALID_INPUT';
 END IF;
 IF (
     claims->>'client_id' = '83504d3f-59d4-43fd-99b1-bebc54c40f7d'
     AND claims->'aud' IN ('"authenticated"'::jsonb, '["authenticated"]'::jsonb)
   ) OR (
     nullif(claims->>'client_id', '') IS NOT NULL
     AND nullif(claims->>'session_id', '') IS NOT NULL
     AND claims->>'role' = 'authenticated'
     AND claims->'is_anonymous' = 'false'::jsonb
     AND claims->'aud' = '["authenticated","https://api-dev.xoery.art/mcp"]'::jsonb
   ) THEN
   claims := jsonb_set(claims, '{aud}', to_jsonb('https://api-dev.xoery.art/mcp'::text));
 END IF;
 RETURN jsonb_build_object('claims',claims);
END
$hook$;
COMMIT;
