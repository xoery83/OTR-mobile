-- Independent read-back. Reports signatures, definition state and authority match only.
BEGIN READ ONLY;
SET LOCAL search_path = pg_catalog;
WITH expected(signature, before_hash, after_hash, owner_name, acl_text, config_text, security_definer) AS (VALUES
    ('public.cp14_context(jsonb,jsonb,text,text[],text)', '19c00ac8b22e654ed5d80a8ed791c9cc7ddcf94f410f8c1f8813552ce92b10ce', '3bbfc3c5f1260e776200b4c814a4f48e9240e3491206a022186a80c5669c5ed8', 'postgres', '{postgres=X/postgres,otr_external_integration_config_writer=X/postgres,otr_external_integration_inbound_writer=X/postgres,otr_external_integration_meter_writer=X/postgres,otr_external_integration_reader=X/postgres}', '{search_path=pg_catalog}', false)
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
