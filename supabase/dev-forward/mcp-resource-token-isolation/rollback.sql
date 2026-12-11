BEGIN;
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '5s';

DO $preimage$
BEGIN
  IF current_database() <> 'postgres' OR current_user <> 'postgres'
    OR NOT EXISTS (
      SELECT 1 FROM pg_proc
      WHERE oid = 'public.otr_mcp_managed_client_deny()'::regprocedure
        AND md5(prosrc) = 'ffbb6c073b708102a495c654710501b0'
        AND proowner = 'postgres'::regrole AND NOT prosecdef AND provolatile = 's'
        AND proconfig = ARRAY['search_path=pg_catalog']
        AND proacl::text = '{postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'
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
        AND c.relrowsecurity AND c.relowner = 'supabase_storage_admin'::regrole
        AND NOT p.polpermissive AND p.polcmd = '*'
        AND p.polroles = ARRAY['authenticated'::regrole::oid]
        AND md5(pg_get_expr(p.polqual,p.polrelid)) = '4df7b83b05657175e94d8d43726db10c'
        AND md5(pg_get_expr(p.polwithcheck,p.polrelid)) = '4df7b83b05657175e94d8d43726db10c'
    )
  THEN RAISE EXCEPTION 'MCP_RESOURCE_ISOLATION_ROLLBACK_DRIFT';
  END IF;
END
$preimage$;

CREATE OR REPLACE FUNCTION public.otr_mcp_managed_client_deny()
RETURNS void LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path TO pg_catalog
AS $guard$
BEGIN
 IF nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'client_id'
 = '83504d3f-59d4-43fd-99b1-bebc54c40f7d' THEN
   RAISE insufficient_privilege USING MESSAGE = 'Request denied';
 END IF;
END
$guard$;

ALTER POLICY otr_mcp_managed_client_deny ON storage.objects
USING (((SELECT auth.jwt())->>'client_id') IS DISTINCT FROM '83504d3f-59d4-43fd-99b1-bebc54c40f7d')
WITH CHECK (((SELECT auth.jwt())->>'client_id') IS DISTINCT FROM '83504d3f-59d4-43fd-99b1-bebc54c40f7d');

NOTIFY pgrst, 'reload config';
COMMIT;
