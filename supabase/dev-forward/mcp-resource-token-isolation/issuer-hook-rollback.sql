BEGIN;
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '5s';

DO $preimage$
BEGIN
  IF current_database() <> 'postgres' OR current_user <> 'postgres'
    OR NOT EXISTS (
      SELECT 1 FROM pg_proc
      WHERE oid = 'public.otr_mcp_managed_resource_aud(jsonb)'::regprocedure
        AND md5(prosrc) = '63c2d91439b87adf5288105a7484540f'
        AND proowner = 'postgres'::regrole AND NOT prosecdef AND provolatile = 's'
        AND proconfig = ARRAY['search_path=pg_catalog']
        AND proacl::text = '{postgres=X/postgres,supabase_auth_admin=X/postgres}'
    )
    OR EXISTS (
      SELECT 1 FROM pg_attribute
      WHERE attrelid = 'auth.sessions'::regclass AND attname = 'resource' AND NOT attisdropped
    )
  THEN RAISE EXCEPTION 'MCP_RESOURCE_ISSUER_ROLLBACK_DRIFT';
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
 IF claims->>'client_id' = '83504d3f-59d4-43fd-99b1-bebc54c40f7d' THEN
   claims := jsonb_set(claims, '{aud}', to_jsonb('https://api-dev.xoery.art/mcp'::text));
 END IF;
 RETURN jsonb_build_object('claims',claims);
END
$hook$;
COMMIT;
