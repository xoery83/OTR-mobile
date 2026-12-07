-- Independent read-back. Reports signatures, definition state and authority match only.
BEGIN READ ONLY;
SET LOCAL search_path = pg_catalog;
WITH expected(signature, before_hash, after_hash, owner_name, acl_text, config_text, security_definer) AS (VALUES
    ('public.trip_metadata_update_command(uuid,uuid,uuid,jsonb)', 'c8d7e13831b104e5dbc02ddcf79bc6f32b156fab8fd47459772e6e89ef746b6c', 'fd7a62240db7af5c992a85a8c27653f0ed3d0700d4fd61ff7d6b0849552fabc6', 'postgres', '{postgres=X/postgres,otr_trip_metadata_gateway=X/postgres,otr_trip_core_v2_gateway=X/postgres}', '{search_path=pg_catalog}', true),
    ('public.mcp_managed_l3_trip_delete_approval(text,uuid,uuid,jsonb,boolean,uuid)', '416ebe3fa4c8205158a20d2bfe54e623e7cca5dbc32517607ede67f98fbbbf07', '0cb4424296fce119cba6b9887012870b8e4278ae68b339429102a458f312e039', 'postgres', '{postgres=X/postgres,otr_mcp_operation_approval_gateway=X/postgres}', '{search_path=pg_catalog}', true),
    ('public.trip_person_cloud_create_command(uuid,uuid,uuid,jsonb)', '541938a776b9415b869e02158722ffe3880ce31699b52a197383673d27288616', 'e2f348a55ad085887aca14d1f21137002cd8fe6376f1e3cd69ac9ede724c6112', 'postgres', '{postgres=X/postgres,otr_trip_person_command_gateway=X/postgres,otr_trip_core_v2_gateway=X/postgres}', '{search_path=pg_catalog}', true)
), checked AS (
  SELECT expected.*, p.oid,
         encode(sha256(convert_to(pg_get_functiondef(p.oid), 'UTF8')), 'hex') AS actual_hash,
         p.oid IS NOT NULL
           AND pg_get_userbyid(p.proowner)::text IS NOT DISTINCT FROM owner_name
           AND p.proacl::text IS NOT DISTINCT FROM acl_text
           AND p.proconfig::text IS NOT DISTINCT FROM config_text
           AND p.prosecdef IS NOT DISTINCT FROM security_definer AS authority_matches
    FROM expected LEFT JOIN pg_proc p ON p.oid = to_regprocedure(expected.signature)
)
SELECT signature,
       CASE WHEN oid IS NULL THEN 'MISSING'
            WHEN actual_hash = before_hash THEN 'EXACT_PREIMAGE'
            WHEN actual_hash = after_hash THEN 'EXACT_POSTIMAGE'
            ELSE 'DRIFT' END AS definition_state,
       authority_matches
  FROM checked ORDER BY signature;
COMMIT;
