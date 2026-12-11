-- Run only in a freshly provisioned, disposable Supabase Storage candidate database
-- after official migrations and before the first isolated HTTP test.
BEGIN;
DO $gate$
BEGIN
  IF current_database() <> 'mcp_issuer_test' THEN
    RAISE EXCEPTION 'Storage acceptance fixture requires disposable mcp_issuer_test';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_class
    WHERE oid = 'storage.objects'::regclass AND relrowsecurity
  ) THEN
    RAISE EXCEPTION 'Expected official Storage objects schema with RLS enabled';
  END IF;
  IF to_regprocedure('auth.uid()') IS NULL THEN
    RAISE EXCEPTION 'Expected Auth-owned auth.uid() fixture in the disposable database';
  END IF;
END
$gate$;
INSERT INTO storage.buckets (id, name, public)
VALUES ('otr-mcp-storage-acceptance', 'otr-mcp-storage-acceptance', false);

CREATE POLICY mcp_issuer_storage_test_read ON storage.objects
FOR SELECT TO authenticated
USING (
  bucket_id = 'otr-mcp-storage-acceptance'
  AND owner_id = (SELECT auth.uid())::text
  AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
);
CREATE POLICY mcp_issuer_storage_test_create ON storage.objects
FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'otr-mcp-storage-acceptance'
  AND owner_id = (SELECT auth.uid())::text
  AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
);
COMMIT;
