-- Shared DEV PG17 catalog only. No user or Grant rows.
SELECT
  current_database() = 'postgres' AND current_setting('server_version_num')::int / 10000 = 17
    AND NOT pg_is_in_recovery() AS primary17,
  to_regnamespace('mcp_oauth_state') IS NULL AND NOT EXISTS (
    SELECT FROM pg_roles WHERE rolname IN ('otr_candidate_oauth_runtime','otr_mcp_oauth_state',
      'otr_candidate_consent_gateway','otr_mcp_expense_writer_gateway')
  ) AS vacant,
  (SELECT count(*) = 4 FROM pg_roles WHERE rolcanlogin AND NOT (rolsuper OR rolbypassrls)
    AND rolname IN ('otr_trip_core_v2_gateway','otr_trip_metadata_gateway',
      'otr_trip_create_gateway','otr_mcp_operation_approval_gateway')) AS gateways,
  EXISTS (SELECT FROM pg_roles WHERE rolname='postgres' AND rolcreaterole AND rolbypassrls
    AND has_database_privilege(oid,current_database(),'CREATE')
    AND has_schema_privilege(oid,'auth','USAGE')) AND
  (SELECT count(*)=8 FROM pg_namespace n JOIN pg_class c ON c.relnamespace=n.oid
    JOIN pg_attribute a ON a.attrelid=c.oid
    WHERE n.nspname='auth' AND has_table_privilege('postgres',c.oid,'SELECT') AND NOT a.attisdropped
      AND ((c.relname='users' AND a.attname IN ('id','is_anonymous','deleted_at','banned_until'))
        OR (c.relname='sessions' AND a.attname IN ('id','user_id','not_after','oauth_client_id')))) AS continuity,
  EXISTS (SELECT FROM pg_class WHERE oid='public.otr_mcp_managed_consents'::regclass
    AND relowner='postgres'::regrole AND relrowsecurity AND NOT relforcerowsecurity
    AND md5(relacl::text)='58141c2dee5301ae68952cc5f0abc09a')
    AND (SELECT md5(string_agg(attname || ':' || coalesce(attacl::text,''),',' ORDER BY attnum))
      FROM pg_attribute WHERE attrelid='public.otr_mcp_managed_consents'::regclass
      AND attnum>0 AND NOT attisdropped)='7bcc9200787c2835011f6eae568a00dc' AS consent_acl,
  (SELECT count(*)=3 AND bool_and(polroles=ARRAY['otr_trip_core_v2_gateway'::regrole::oid]
    AND polpermissive AND md5(coalesce(pg_get_expr(polqual,polrelid),'') || ':' ||
      coalesce(pg_get_expr(polwithcheck,polrelid),'')) =
      CASE polname::text || '/' || polcmd::text
        WHEN 'otr_mcp_managed_consents_gateway_insert/a' THEN 'f97ee27ee53b3c6d4919fec2ac6fe592'
        WHEN 'otr_mcp_managed_consents_gateway_read/r' THEN 'df3c525b7b89a9e21c6f4c0708dd0f50'
        WHEN 'otr_mcp_managed_consents_gateway_update/w' THEN '251a4d0ad9679ea5df764064ef236c82'
        ELSE 'mismatch' END)
    FROM pg_policy WHERE polrelid='public.otr_mcp_managed_consents'::regclass
      AND polname<>'shared_dev_mcp_candidate_consent') AND NOT EXISTS (
      SELECT FROM pg_policy WHERE polrelid='public.otr_mcp_managed_consents'::regclass
        AND polname='shared_dev_mcp_candidate_consent') AS hosted_policies,
  (SELECT count(*)=2 FROM pg_proc WHERE prosecdef AND proowner='postgres'::regrole
    AND prorettype='jsonb'::regtype AND (
      (oid=to_regprocedure('public.ledger_execute_expense_v2(uuid,uuid,uuid,jsonb,text,bigint,jsonb,text,jsonb,jsonb,jsonb)')
        AND md5(prosrc)='a54d367c3a3d09ce6a06f437d994b1c5') OR
      (oid=to_regprocedure('public.ledger_add_payment_record_5_1(uuid,uuid,uuid,text,text,jsonb,jsonb)')
        AND md5(prosrc)='816749602348e44afe41297ea95b3fda'))) AS ledger,
  (SELECT count(distinct conname)=7 FROM pg_constraint WHERE connamespace='public'::regnamespace
     AND condeferrable AND conname IN ('expenses_validate_deferred','expense_participants_validate_deferred',
     'expense_splits_validate_deferred','settlement_valuations_validate_deferred','expenses_stage5_rate_state',
     'expense_splits_stage5_rate_state','valuations_stage5_rate_state'))
    AND (SELECT count(*)=3 FROM pg_class WHERE relnamespace='public'::regnamespace
      AND relname IN ('expenses','payment_records','ledger_idempotency_keys')) AS dependencies,
  EXISTS (SELECT FROM pg_namespace n CROSS JOIN LATERAL aclexplode(n.nspacl) a
    WHERE n.nspname='public' AND a.grantee=0 AND a.privilege_type='USAGE')
    AND NOT EXISTS (SELECT FROM pg_default_acl WHERE defaclrole='postgres'::regrole
      AND defaclnamespace=0) AS defaults
