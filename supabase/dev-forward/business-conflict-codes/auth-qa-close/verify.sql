-- Independent read-back. Reports signatures, definition state and authority match only.
BEGIN READ ONLY;
SET LOCAL search_path = pg_catalog;
WITH expected(signature, before_hash, after_hash, owner_name, acl_text, config_text, security_definer) AS (VALUES
    ('otr_auth_guest_composite.close_qa_policy(boolean)', '8e5a14177dd5aa4d4a4c41b775e2de1b4d9eddd9b007955768bc9d2f582cb272', '3efc7c5db9563e832edcb5de13de383ea5eb18e50bdf64b47294d834ab42fe16', 'postgres', '{postgres=X/postgres,otr_trip_core_v2_gateway=X/postgres}', '{search_path=pg_catalog}', true)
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
